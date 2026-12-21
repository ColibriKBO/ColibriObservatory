"""Run on one telescope PC. Read-only by default. Never launches ACP or changes startup settings."""
import argparse, sys, socket, threading, os, time, json, ctypes, getpass, shutil
from pathlib import Path
from contextlib import ExitStack
from common import (ROOT,VERSION,PORT,BIRDS,need,fmt,real,enum,park2,closed,value_error,Refusal,safe_weather)
from console import protect
from wire import Receiver,context,ipv4
from station import Node
from guardian import atomic
from devices import Native,LocalSolve,RelayRead,owners
from bridge import Bridge
from integrations import inventory
from policy import connected,idle

def local():
    a=socket.gethostname().split(".")[0].upper()
    need(os.name=="nt" and a in BIRDS and a==os.environ.get("COMPUTERNAME","").upper(),"Use the matching named Windows telescope PC.")
    return a

def blockers(s):
    tests=[
        (s.get("mount") is True,"Mount connection"),
        (s.get("dome") is True,"Dome connection"),
        (park2(s),"AP Park 2 agreement"),
        (closed(s),"Shutter CLOSED with no rotation"),
        (s.get("known") is True,"Dome reference unverified in this session. No observed home or park with valid azimuth."),
        (s.get("canShutter") is True,"Shutter control capability"),
        (s.get("canPark") is True and s.get("canUnpark") is True,"Park and unpark capability"),
        (s.get("canSlew") is True and s.get("canTrack") is True,"Async slew and tracking"),
        (s.get("clockOK") is True,"Station sidereal time and UTC agreement"),
        (s.get("busy") is False,"Exclusive access to camera and telescope"),
        (enum(s.get("eq"),(1,2)),"Driver equatorial frame")]
    out=[msg for ok,msg in tests if not ok]
    if s.get("slaveConflict") is True:
        out.append("Dome slaving getters disagree. Existing ACP state must be checked locally.")
    elif type(s.get("slaved")) is not bool:
        out.append("Slaving state unknown. Check ACP Enable Slaving. No assumption about following.")
    elif s["slaved"] is True:
        out.append("Slaving is on. Manual opening in this build requires confirmed off.")
    if s.get("canSlave") is False:
        out.append("Dome.CanSlave reports false for this interface. ACP client following may be separate.")
    elif s.get("canSlave") is not True:
        out.append("Following capability unverified. No Boolean CanSlave readback.")
    if s.get("canRotate") is not True:
        out.append("Manual azimuth control "+("reported unsupported." if s.get("canRotate") is False else "unverified."))
    if "weatherConnected" in s and s["weatherConnected"] is not True:
        out.append("ACP weather connection "+("off." if s["weatherConnected"] is False else "unknown.")+" Weather safety unverified.")
    elif s.get("available") is not True:
        out.append("Weather availability unconfirmed. Weather safety unverified.")
    elif s.get("safe") is False:
        out.append("Weather source reports UNSAFE.")
    elif not safe_weather(s):
        out.append("Weather safety reading unavailable or stale.")
    return out

def survey(bird,node,folder):
    values=[]
    for i in range(3):
        node.poll()
        s=dict(node.sample)
        values.append(s)
        print("Sample",i+1,"| Check:",", ".join(blockers(s)) or "no basic holds")
        time.sleep(.5)
    checks=blockers(s)
    transforms={}
    if s.get("mount") is True and real(s.get("ra"),0,360) and real(s.get("dec"),-90,90) and enum(s.get("eq"),(1,2)):
        try:
            ra,dec=node.driver.j2000(s)
            projected=node.driver.project(dict(name="Current direction",ra=ra,dec=dec,frame="j2000"),s)
            transforms={"destinationPier":projected["pier"],"driverRA":projected["driverRA"],"driverDec":projected["driverDec"]}
            import sky
            delta=sky.separation((s["ra"],s["dec"]),(projected["driverRA"],projected["driverDec"]))
            transforms["roundTripArcsec"]=round(3600*delta,3)
            if not enum(projected["pier"],(0,1)):checks.append("Pier prediction unavailable at current direction")
            if delta>.01:checks.append("Transform round-trip mismatch")
        except Exception as e:checks.append("Coordinate or pier query unavailable · "+value_error(e))
    else:checks.append("Insufficient information to check the coordinate transform")
    if not all(x.get("mount") is True and x.get("dome") is True for x in values):checks.append("At least one incomplete sample")
    keys=("mount","atPark","tracking","slewing","dome","rotating","shutter","home","domePark",
          "slaved","canSlave","canRotate","weatherConnected","weatherAvailable","available","safe")
    changed=[k for k in keys if len({repr(x.get(k)) for x in values})>1]
    if changed:checks.append("Readbacks changed across samples. Inspect "+", ".join(changed)+".")
    for item in reversed(values[:-1]):
        for warning in blockers(item):
            if warning not in checks and "Earlier sample - "+warning not in checks:
                checks.append("Earlier sample - "+warning)
    inv=inventory()["items"]
    notes=[]
    if not real(s.get("sun"),-90,-18):notes.append("Darkness requirement unmet or unknown. Opening and observing held.")
    if inv.get("SafetyMonitor registrations","").strip().lower()=="ascom.simulator.safetymonitor":
        notes.append("Only a simulator SafetyMonitor was listed. Direct ASCOM weather protection is unverified. ACP Weather is separate.")
    for note in notes:print("Operating note |",note)
    report=dict(format="colibri.survey.2",machine=bird,version=VERSION,utc=fmt(),adapter=node.kind,
        inventory=inv,samples=values,check=checks,projection=transforms,operatingNotes=notes,changes=changed)
    path=folder/(bird+"-survey-"+time.strftime("%Y%m%d-%H%M%S")+".json")
    atomic(path,report)
    print("Read-only report saved to",path,flush=True)
    print("Check in the desktop console under Equipment > Inspect survey.")
    return path

def attest(bird,node,minutes):
    need(bird==node.bird and node.driver.can_write and node.kind in ("native","bridge"),"No matching supervised adapter.")
    need(5<=minutes<=60,"Choose a 5 to 60 minute supervised session.")
    s=node.refresh()
    print("Observed status\n",json.dumps(s,indent=2))
    print("Review before operating:",", ".join(blockers(s)) or "physical commissioning still required")
    def initial():
        s=node.refresh()
        connected(s)
        idle(s)
        need(park2(s) and closed(s) and s.get("slaved") is False,"Start only from positively verified Park 2, closed and unslaved.")
        need(s.get("busy") is False and s.get("clockOK") is True,"Check system ownership and clocks.")
        need(safe_weather(s),"Safe weather source required.")
        need(s.get("canPark") is True and s.get("canShutter") is True,"Required return and shutter controls missing.")
        need(not node.bad_disk,"Journal unavailable.")
    initial()
    if node.dirty.exists() or node.alarm:
        print("An earlier session needs review. Inspect motion, journal and reference before proceeding.")
        need(input("After independent inspection, type RECONCILED "+bird+" > ")=="RECONCILED "+bird,"Prior incident unresolved.")
        initial()
        if node.dirty.exists():
            node.dirty.rename(node.folder/("reviewed-"+node.session[:12]+".json"))
        node.alarm=""
        node.event("review","Earlier session reconciled by local operator")
    print("Confirm all of the following in person on "+bird+".")
    print("  1. I matched this mount, dome and live cameras and proved the reference and Park 2.")
    print("  2. This station exclusively owns motion. No Scheduler or other controller is active.")
    print("  3. I proved weather freshness, independent closure and limits, including PC loss.")
    print("  4. I verified geometry, clearances and emergency controls and will supervise continuously.")
    print("  5. I will secure BEFORE expiry. An alarm or expiry does not park or close the system.")
    need(input("Type ARM "+bird+" "+str(minutes)+" to authorize this session > ")=="ARM "+bird+" "+str(minutes),"Session not armed.")
    initial()
    node.active=True
    node.armed_until=node.clock()+minutes*60
    node.event("armed","Local authorization · "+str(minutes)+" minutes")

def station_loop(node,srv):
    t=threading.Thread(target=node.run,daemon=True)
    t.start()
    network=threading.Thread(target=srv.serve_forever,daemon=True)
    network.start()
    pulse=node.folder/"pulse.json"
    print("Local station listening on",srv.server_address,"| Ctrl+C stops service. No automatic parking.")
    last=None
    try:
        while t.is_alive() and network.is_alive():
            try:
                with node.lock:
                    snap=node.snapshot()
                    s=snap["sample"]
                    healthy=bool(not snap["alarm"] and s.get("mount") is True and s.get("dome") is True
                        and s.get("available") is True and enum(s.get("shutter"),(0,1,2,3)))
                    atomic(pulse,dict(unix=time.time(),ok=healthy,bird=node.bird))
                    status=(s.get("park2"),s.get("shutter"),s.get("tracking"),s.get("safe"),snap["alarm"],snap["armed"])
                if status!=last:
                    print("Park2, shutter, tracking, safe, alarm, armed",status,flush=True)
                    last=status
                time.sleep(1)
            except KeyboardInterrupt:
                with node.lock:
                    unsafe=node.active and (node.job is not None or not (park2(node.sample) and closed(node.sample)))
                    node.pending=None
                    if unsafe:node.trip("Station shutdown requested before secure. Protective operations only.")
                    else:node.active=False
                if unsafe:
                    print("ATTENTION | Unsecured or active. Keep monitoring. Use local emergency procedures.")
                    if input("To end monitoring only, type EXIT "+node.bird+" > ")!="EXIT "+node.bird:continue
                    with node.lock:
                        node.active=False
                        node.mark("Operator left before shutdown confirmed")
                return
    finally:
        node.stopping.set()
        srv.shutdown()
        t.join(4)
        atomic(pulse,dict(unix=time.time(),ok=False,bird=node.bird))

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("adapter",choices=("acp","native"),nargs="?",default="acp")
    p.add_argument("--arm",action="store_true",help="Local confirmation required. Hardware capable.")
    p.add_argument("--minutes",type=int,default=20)
    p.add_argument("--survey",action="store_true",help="Read locally without opening a network listener.")
    p.add_argument("--folder",type=Path)
    p.add_argument("--settings",type=Path)
    p.add_argument("--read-relays",action="store_true")
    p.add_argument("--solver",action="store_true")
    a=p.parse_args()
    b=local()
    need(5<=a.minutes<=60,"Choose a 5 to 60 minute supervised session.")
    need(not (a.arm and a.survey),"Local surveys are read-only.")
    need(not a.solver or a.arm,"Solver requires supervised authorization.")
    folder=ROOT/"Station"
    keys=a.folder or ROOT/"Pairing"/b
    settings=a.settings or ROOT/"station.json"
    opts=json.loads(settings.read_text(encoding="utf-8-sig")) if settings.is_file() else {}
    with ExitStack() as stack:
        stack.enter_context(protect(folder))
        if not a.survey:
            need((keys/"endpoint.json").is_file(),"Missing "+str(keys/"endpoint.json")+". Transfer only this bird's pairing folder.")
            peer=json.loads((keys/"endpoint.json").read_text())
            need(peer["bird"]==b,"Wrong station credentials.")
            bind=ipv4(peer["address"])
            # Reserve the site endpoint before hardware activation.
            srv=stack.enter_context(Receiver(None,(bind,PORT[b]),peer["console"],ctx=context(keys,True)))
        print("Colibri Control",VERSION,"|",b,"|",a.adapter,"|",("ARM REQUESTED" if a.arm else "READ ONLY"))
        relay=solver=None
        if a.read_relays:
            user=input("Local Digest username > ")
            login=user+":"+getpass.getpass("Local password, not saved > ")
            relay=RelayRead(b,login)
        if a.solver:
            need(input("Verified fresh exposure, Python, offsets and camera ownership? Type SOLVER "+b+" > ")=="SOLVER "+b,
                "No solver authorization.")
            solver=LocalSolve(opts["solver"],folder)
        if a.adapter=="native":
            need("drivers" in opts,"Create "+str(settings)+" from station.example.json with VERIFIED local ProgIDs.")
            print(json.dumps(opts["drivers"],indent=2))
            print("Connecting drivers can initialize devices. Disconnect ACP and other clients first.")
            need(input("Type CONNECT "+b+" for local ASCOM activation > ")=="CONNECT "+b,"Not authorized.")
            need(owners(False)[0] is False,"Competing process detected or ownership not established.")
            import pythoncom
            driver=Native(b,a.arm,opts,relay,solver)
        else:driver=Bridge(b,a.arm,opts,relay,solver)
        stack.callback(driver.finish)
        if a.adapter=="acp":driver.wait_for_acp()
        node=Node(b,driver,folder)
        if a.survey:
            survey(b,node,folder)
            return
        if a.arm:attest(b,node,a.minutes)
        srv.node=node
        station_loop(node,srv)
if __name__=="__main__":
    try:main()
    except (OSError,Refusal,KeyError,ImportError,ValueError) as e:raise SystemExit("Station stopped | "+str(e))
