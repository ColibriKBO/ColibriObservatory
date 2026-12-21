"""Local device adapters. Imported by the site station only. No automatic activation."""
import csv, os, json, re, shutil, time, subprocess, threading, queue
from concurrent.futures import Future, TimeoutError as FutureTimeout
from pathlib import Path
from common import ROOT,POWER,BIRDS,need,real,enum,geometry,Refusal,secret,fmt
import sky

def owners(allow_acp=False):
    """Advisory process exclusion. Local confirmation of sole authority is also required."""
    try:
        rows=subprocess.run([str(Path(os.environ["SystemRoot"])/"System32/tasklist.exe"),"/FO","CSV","/NH"],
            capture_output=True,encoding="mbcs",errors="replace",timeout=2,check=True,creationflags=0x08000000)
        names={row[0].lower() for row in csv.reader(rows.stdout.splitlines()) if row and row[0].lower().endswith(".exe")}
        if not names:return None,"Process check failed"
        prefixes=("flipilot","colibrigrab","maxim_dl","maxim dl","phd2","acpscheduler","scheduler","apcc") 
        hits=sorted(n for n in names if n.startswith(prefixes) or (n=="acp.exe" and not allow_acp))
        return bool(hits),", ".join(hits)[:100] if hits else "No known conflict"
    except Exception:return None,"Process check failed"

class RelayRead:
    """GET-only observer. No user/password on the command line or in the report."""
    def __init__(self,bird,login):
        self.addr=POWER[bird]
        self.login=login
        self.stop=threading.Event()
        self.last=None
        threading.Thread(target=self.run,daemon=True).start()
    def run(self):
        while not self.stop.is_set():
            try:
                text=self.login.replace("\\","\\\\").replace('"','\\"')
                need(not any(c in text for c in "\r\n\0"),"Invalid credentials")
                path=Path(os.environ["SystemRoot"])/"System32/curl.exe"
                r=subprocess.run([str(path),"-q","--digest","--noproxy","*","--connect-timeout","3",
                    "--max-time","6","--silent","--fail","--config","-",
                    "http://"+self.addr+"/restapi/relay/outlets/all;/physical_state/"],
                    input=('user = "'+text+'"\n').encode(),capture_output=True,timeout=8,check=True,creationflags=0x08000000)
                v=json.loads(r.stdout)
                need(isinstance(v,list) and len(v)>=3 and all(type(i) is bool for i in v[:3]),"Unknown relay response")
                self.last=(time.monotonic(),v[:3])
            except Exception:self.last=None
            self.stop.wait(4)
    def read(self):
        info=self.last
        return info[1] if info and time.monotonic()-info[0]<9 else [None]*3

class LocalSolve:
    """Optional target-minus-image solver. Requires one unique fresh image in a dedicated folder."""
    def __init__(self,options,folder):
        self.script=Path(options["script"]).resolve(strict=True)
        self.python=Path(options["python"]).resolve(strict=True)
        self.images=Path(options["images"]).resolve(strict=True)
        need(self.images.is_dir() and self.script.name=="astrometry_correction.py" and self.script.is_file()
            and self.python.is_file(),"Verify solver and dedicated exposure directory.")
        self.cwd=Path(options["cwd"]).resolve(strict=True)
        self.folder=folder
        self.proc=None
        self.out=None
        self.disabled=False
    def files(self):
        files={}
        for i,f in enumerate(self.images.iterdir()):
            need(i<1000,"Use a small dedicated solving directory.")
            if f.suffix.lower() in (".fits",".fit",".rcd",".fts") and f.is_file() and not f.is_symlink():
                st=f.stat()
                files[str(f)]=(st.st_mtime_ns,st.st_size)
        return files
    def start(self,target):
        need(not self.disabled and self.proc is None,"Solver unavailable.")
        self.prior=self.files()
        self.started=time.time_ns()
        self.out=(self.folder/("solve-"+secret()[:12]+".txt")).open("xb")
        args=[str(self.python),"-u",str(self.script),str(target["ra"]),str(target["dec"])]
        self.proc=subprocess.Popen(args,cwd=str(self.cwd),shell=False,stdin=subprocess.DEVNULL,
                    stdout=self.out,stderr=subprocess.STDOUT,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
    def result(self):
        code=self.proc.poll()
        if code is None:return None
        self.out.close()
        path=Path(self.out.name)
        self.proc=None
        need(code==0 and path.stat().st_size<2_000_000,"Solver failed or output too large.")
        fresh=[v for k,v in self.files().items() if v!=self.prior.get(k)]
        need(len(fresh)==1 and self.started<=fresh[0][0]<=time.time_ns() and fresh[0][1]>=2880,
            "One fresh solve image was not verified. Inspect the image path.")
        text=path.read_text(encoding="utf-8-sig",errors="replace").strip()
        matches=re.fullmatch(r"\s*([+-]?[\d.]+(?:[eE][+-]?\d+)?)\s+([+-]?[\d.]+(?:[eE][+-]?\d+)?)\s*",
                             text.splitlines()[-1] if text else "")
        need(matches,"No final two-number solution.")
        pair=tuple(float(x) for x in matches.groups())
        need(pair!=(0.,0.),"Ambiguous zero solution. Inspect solver output.")
        return pair
    def cancel(self):
        self.disabled=True
        if self.proc is not None and self.proc.poll() is None:
            self.proc.terminate()
        if self.out:self.out.close()
        self.proc=None

class Base:
    def __init__(self,bird,write,options,power=None,solver=None):
        self.bird,self.can_write,self.options,self.relays,self.solver=bird,write,options,power,solver
        self.referenced=False
    def utc(self):return time.time()
    def decorate(self,s,acp=False):
        s["busy"],s["owner"]=owners(acp)
        if acp and s.get("cameraConnected") is not False:
            s.update(busy=True,owner="ACP camera attached or unknown")
        if self.relays:s["power"]=self.relays.read()
        if self.solver:s["solver"]=not self.solver.disabled
        else:s["solver"]=False
        try:s["freeGiB"]=int(shutil.disk_usage("D:/").free/2**30)
        except OSError:s["freeGiB"]=None
        s["model"]="File present only" if Path(r"C:\Users\Public\Documents\ACP Config\Active.clb").is_file() else "Unverified"
        if s.get("dome") is not True or not real(s.get("domeAz"),0,360): self.referenced=False
        elif s.get("home") is True or s.get("domePark") is True:self.referenced=True
        s["known"]=self.referenced
        return s
    def solve_start(self,t):
        need(self.can_write and self.solver,"No solver authorized.")
        self.solver.start(t)
    def solve_result(self):return self.solver.result()
    def solve_cancel(self):
        if self.solver:self.solver.cancel()
    def finish(self):
        if self.relays:self.relays.stop.set()
        if self.solver and self.solver.proc:self.solver.cancel()

class STA:
    """COM objects stay on a single apartment. Quarantine on timeout. Never enqueue a retry."""
    def __init__(self,progid,connect=True):
        self.progid=progid
        self.connect=connect
        self.broken=False
        self.q=queue.Queue(maxsize=1)
        self.ready=Future()
        self.thread=threading.Thread(target=self.loop,daemon=True)
        self.thread.start()
        try:self.ready.result(timeout=18)
        except Exception:
            self.broken=True
            raise Refusal("Cannot initialize "+progid+". Check the local ASCOM profile and Python bitness.")
    def loop(self):
        import pythoncom
        pythoncom.CoInitialize()
        try:
            from win32com.client import Dispatch
            obj=Dispatch(self.progid)
            if self.connect:
                if obj.Connected is not True:obj.Connected=True
                need(obj.Connected is True,"Driver unconnected.")
            self.ready.set_result(True)
            while not self.broken:
                pythoncom.PumpWaitingMessages()
                try:item=self.q.get(timeout=.1)
                except queue.Empty:continue
                if item is None:break
                fn,future,expiry=item
                try:
                    need(not self.broken and time.monotonic()<=expiry,"Call expired.")
                    future.set_result(fn(obj))
                except Exception as e:future.set_exception(Refusal("ASCOM call failed on "+self.progid+" ("+type(e).__name__+"). Inspect locally."))
            del obj
        except Exception:
            if not self.ready.done():self.ready.set_exception(Refusal("Driver initialization failed."))
        finally:pythoncom.CoUninitialize()
    def call(self,fn,limit=1.7):
        need(not self.broken and self.thread.is_alive(),"Quarantined driver "+self.progid)
        future=Future()
        self.q.put_nowait((fn,future,time.monotonic()+limit))
        try:return future.result(timeout=limit)
        except FutureTimeout:
            self.broken=True
            raise Refusal(self.progid+" did not return. Outcome UNKNOWN. Check the device locally.")
    def close(self):
        self.broken=True
        self.thread.join(.3)

MOUNT={"mount":"Connected","atPark":"AtPark","tracking":"Tracking","slewing":"Slewing",
    "alt":"Altitude","az":"Azimuth","ra":"RightAscension","dec":"Declination","lst":"SiderealTime",
    "lat":"SiteLatitude","lon":"SiteLongitude","eq":"EquatorialSystem","pier":"SideOfPier",
    "canSlew":"CanSlewAsync","canPark":"CanPark","canUnpark":"CanUnpark","canTrack":"CanSetTracking"}
DOME={"dome":"Connected","shutter":"ShutterStatus","domeAz":"Azimuth","rotating":"Slewing",
    "slaved":"Slaved","canSlave":"CanSlave","home":"AtHome","domePark":"AtPark","canHome":"CanFindHome",
    "canRotate":"CanSetAzimuth","canDomePark":"CanPark","canShutter":"CanSetShutter"}
NUMERIC={"alt","az","ra","dec","lst","lat","lon","domeAz","focus","focusTemp","maxStep"}
ENUMS={"eq","pier","shutter"}
def fields(dev,mapping):
    out={}
    for key,name in mapping.items():
        try:
            x=getattr(dev,name)
            if key in ENUMS: x=x if type(x) is int else None
            elif key in NUMERIC:
                x=float(x)*(15 if key in ("lst","ra") else 1) if real(x,-1e8,1e8) else None
            else:x=x if type(x) is bool else None
        except Exception:x=None
        out[key]=x
    return out

def transform(dev,ra,dec,t,reverse):
    dev.SiteLatitude=sky.LAT
    dev.SiteLongitude=sky.LON
    dev.SiteElevation=sky.ELEV
    dev.Refraction=False
    dev.JulianDateUTC=sky.jd(t)
    if reverse:
        dev.SetTopocentric(ra/15,dec)
        return dev.RAJ2000*15,dev.DecJ2000
    dev.SetJ2000(ra/15,dec)
    return dev.RATopocentric*15,dev.DECTopocentric

def telescope_command(d,op,arg):
    need(d.Connected is True,"Mount lost.")
    if op=="unpark":d.Unpark()
    elif op=="park":d.Park()
    elif op in ("track","off"):d.Tracking=op=="track"
    elif op=="slew":
        need(d.Slewing is False and d.AtPark is False and d.Tracking is True,"Mount state changed.")
        need(d.DestinationSideOfPier(arg["driverRA"]/15,arg["driverDec"])==arg["pier"],"Pier prediction changed.")
        d.SlewToCoordinatesAsync(arg["driverRA"]/15,arg["driverDec"])
    elif op=="abort_mount":
        need(d.Slewing is True and d.AtPark is False,"No ordinary mount slew reported.")
        d.AbortSlew()
    else:raise Refusal("Unsupported mount command.")

def dome_command(d,op,arg):
    need(d.Connected is True,"Dome lost.")
    if op=="open":
        need(d.ShutterStatus==1,"Opening requires closed readback.")
        d.OpenShutter()
    elif op=="close":
        need(d.ShutterStatus==0,"Closure requires open readback.")
        d.CloseShutter()
    elif op=="rotate":d.SlewToAzimuth(float(arg))
    elif op=="home":d.FindHome()
    elif op=="domepark":d.Park()
    elif op in ("follow","release"):d.Slaved=op=="follow"
    elif op=="abort_dome":
        need(d.Slewing is True and enum(d.ShutterStatus,(0,1)),"No ordinary rotation reported.")
        d.AbortSlew()
    else:raise Refusal("Unsupported dome command.")

class Native(Base):
    def __init__(self,bird,write,options,power=None,solver=None):
        super().__init__(bird,write,options,power,solver)
        self.kind="native" if write else "observe"
        self.devices={}
        ids=options["drivers"]
        if write:
            for role in ("mount","dome","safety","focuser"):
                pid=ids.get(role,"")
                need(isinstance(pid,str) and not any(x in pid.lower() for x in
                    ("simulator","scopesim.","domesim.")),"Simulator IDs cannot be used in a supervised hardware profile.")
        for name in ("mount","dome","safety","focuser"):
            if name in ("safety","focuser") and not ids.get(name):
                need(name!="safety" or not write,"ASCOM SafetyMonitor required.")
                continue
            pid=ids[name]
            need(re.fullmatch(r"[A-Za-z0-9_.-]{3,110}",pid),"Invalid ProgID.")
            self.devices[name]=STA(pid)
        try:self.devices["transform"]=STA("ASCOM.Astrometry.Transform.Transform",False)
        except Refusal:pass
    def read(self):
        ids=self.options["drivers"]
        s=dict(issues=[],driver=ids["mount"],enclosure=ids["dome"],source=ids.get("safety") or "None",
            capability="Direct ASCOM")
        for group,properties in (("mount",MOUNT),("dome",DOME),("safety",{"available":"Connected","safe":"IsSafe"}),
                                  ("focuser",{"focus":"Position","focusTemp":"Temperature","maxStep":"MaxStep"})):
            if group in self.devices:
                try:s.update(self.devices[group].call(lambda d,attrs=properties:fields(d,attrs)))
                except Refusal as e:s["issues"].append(str(e))
        if "transform" not in self.devices:s["issues"].append("ASCOM Transform unavailable. No projection or slew.")
        if s.get("canSlave") is False and s.get("slaved") is None and self.options.get("confirmedUnslaved") is True:
            s["slaved"]=False
        if s.get("canSlave") is False:s["issues"].append("Dome following unavailable. Check the slaving hub.")
        return self.decorate(s)
    def convert(self,ra,dec,t,reverse):
        need("transform" in self.devices,"ASCOM Transform unavailable.")
        return self.devices["transform"].call(lambda d:transform(d,ra,dec,t,reverse))
    def project(self,tgt,s):
        return geometry(tgt,s,self.utc(),self.convert,
            lambda ra,dec:self.devices["mount"].call(lambda d:d.DestinationSideOfPier(ra/15,dec)))
    def j2000(self,s):
        return (s["ra"],s["dec"]) if s["eq"]==2 else self.convert(s["ra"],s["dec"],self.utc(),True)
    def act(self,op,arg=None):
        need(self.can_write,"Read-only adapter.")
        if op not in ("off","park","close","release","abort_mount","abort_dome"):
            need(self.devices["safety"].call(lambda d:d.Connected is True and d.IsSafe is True),"Safety monitor veto.")
        if op in ("unpark","park","track","off","slew","abort_mount"):
            self.devices["mount"].call(lambda d:telescope_command(d,op,arg),limit=3)
        else:self.devices["dome"].call(lambda d:dome_command(d,op,arg),limit=3)
    def finish(self):
        super().finish()
        for obj in self.devices.values():obj.close()
