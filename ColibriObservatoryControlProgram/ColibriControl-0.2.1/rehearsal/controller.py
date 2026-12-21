"""Deterministic rehearsal sequencer. Physical device actuation is deliberately absent."""
from copy import deepcopy
import sky
from plans import BIRDS,KINDS,DEMO,EXAMPLE,RCD,RESERVE,estimate,pointing,validate_many
from safety import readback

SHUTDOWN=("Park mount","Close shutter","Park dome")
IDLE=("Standby","Complete","Review","Recovery","Partial")
FAULTS=("weather","stale","crash","park","shutter","disk","solver","gps","focus","corrupt","camera","model","power","link","flip","clock")

def fresh():
    return dict(phase="Standby",due=0,since=0,job=None,done=[],progress={},error="",warn="",flags=[],
        shutter="Closed",mount="Park 2",tracking=False,slaved=False,dome="Parked",pier="—",
        camera="Idle",focus="Pending",residual=None,attempts=0,frames=0,free=8*1024**4,used=0,
        darks=0,bias=0,init=False,test=False,lastsolve=0,connected=True,park=True,alt=0,az=90,
        weather="Clear",gps="Unverified",clearance=False,lastAction="",reason="",early=False,operations=[],
        lastjob=None,scienceStart=None,closedVerified=False,offset=None)

def new_state(jobs=None,speed=30):
    jobs=validate_many([deepcopy(EXAMPLE)] if jobs is None else jobs)
    return dict(clock=sky.epoch(jobs[0]["start"]) if jobs else DEMO, running=False, speed=speed,
        jobs=jobs, units={b:fresh() for b in BIRDS}, weather="Clear",halt=False,session=0)

class Controller:
    def __init__(self,state=None):
        self.s=state if state is not None else new_state()
        self.events=[]

    def log(self,b,msg,level="info"):
        self.events.append((self.s["clock"],b,level,msg))
        if b in BIRDS: self.s["units"][b]["lastAction"]=msg

    @property
    def t(self): return self.s["clock"]

    def reset(self,jobs):
        if self.s["running"]: raise ValueError("Stop this rehearsal before changing the queue.")
        old=self.s
        self.s=new_state(jobs,old["speed"])
        self.s["session"]=old["session"]+1
        self.log("ARRAY","Rehearsal reset. No physical state inferred.")

    def start(self):
        s=self.s
        if not s["jobs"]: raise ValueError("Add a job to the night plan.")
        if s["running"]: raise ValueError("Rehearsal is already running.")
        if s["halt"] or any(u["phase"]!="Standby" for u in s["units"].values()):
            raise ValueError("Reset the rehearsal before starting a new run.")
        s["running"]=True
        self.log("ARRAY","Simulation started. No hardware connections.")
        self.tick()

    def recover(self):
        if not self.s["running"]: return
        self.s["running"]=False
        self.s["halt"]=True
        for b,u in self.s["units"].items():
            if u["phase"] not in IDLE: self.lost(b,u,"Controller interrupted. Last command outcome unknown.")
        self.log("ARRAY","Interrupted session latched. Automatic restart blocked.","critical")

    def lost(self,b,u,why):
        u.update(phase="Recovery",connected=False,clearance=False,tracking=None,park=None,alt=None,az=None,
                 camera="Unknown",shutter="Unknown",dome="Unknown",slaved=None,pier="—",
                 mount="Unknown",closedVerified=False,error=why,due=0)
        self.log(b,why+" No park or closure confirmed. Verify independently.","critical")

    def phase(self,b,u,name,duration,msg):
        u.update(phase=name,due=self.t+duration,since=self.t)
        self.log(b,msg)

    def fault(self,b,f):
        if f not in FAULTS or b not in BIRDS: raise ValueError("Choose a telescope and fault.")
        u=self.s["units"][b]
        if not self.s["running"] or (f not in ("weather","stale") and u["phase"] in IDLE):
            raise ValueError("Run a rehearsal and select an active telescope first.")
        if f in ("weather","stale"):
            self.s["weather"]="Unsafe" if f=="weather" else "Stale"
            for x in self.s["units"].values(): x["weather"]=self.s["weather"]
            self.stop("Weather unsafe" if f=="weather" else "Weather feed stale",True)
            return
        if f=="shutter" and u["shutter"]=="Closed": raise ValueError("Inject after the shutter opens.")
        if f=="park" and u["park"] is True: raise ValueError("Inject after unpark.")
        if f=="focus" and u["focus"]!="Pending": raise ValueError("Inject before the initial focus finishes.")
        if f in u["flags"]: return
        u["flags"].append(f)
        self.log(b,"Injected fault · "+f,"warn")
        if f in ("crash","link","power"):
            self.lost(b,u,{"crash":"Telescope PC restarted.","link":"Device telemetry lost.","power":"Mount power lost."}[f])
        elif f=="gps":
            u.update(gps="Flag anomaly",warn="GPS flags changed. Timing needs review.")
            self.log(b,"Preserve camera and host UTC. No automatic timestamp replacement.","warn")
        elif f in ("disk","clock","camera","model","corrupt"):
            self.stop_one(b,u,{"disk":"Disk reserve reached","clock":"UTC discontinuity","camera":"Camera ownership conflict",
                      "model":"Pointing model unavailable","corrupt":"RCD count or size failed"}[f],False,True)
        elif f in ("park","shutter"): self.stop_one(b,u,"Shutdown fault drill",False,True)
        elif f=="solver" and u["phase"] not in SHUTDOWN:
            if u["phase"]=="Science":
                self.stop_one(b,u,"Pointing verification lost",False,True)
        elif f=="flip" and u["phase"]=="Science": self.log(b,"Pier-side disagreement queued for the next boundary.","warn")
        self.settle()

    def stop(self,msg="Operator stop",emergency=False):
        if not self.s["running"]: return
        self.s["halt"]=True
        self.log("ARRAY",msg,"critical" if emergency else "warn")
        for b,u in self.s["units"].items():
            self.stop_one(b,u,msg,emergency,True)
        self.settle()

    def stop_one(self,b,u,reason,emergency=False,hold=False):
        if u["phase"] in ("Recovery","Review","Complete","Partial"): return
        if hold: u["error"]=reason
        if u["phase"] in SHUTDOWN:
            if emergency: self.log(b,"Shutdown underway. No duplicate commands or interruption of park.","warn")
            return
        if u["phase"]=="Standby":
            if hold: u.update(phase="Review",reason=reason)
            return
        self.log(b,reason,"warn" if hold else "info")
        if u["camera"]!="Idle":
            self.log(b,"Stop requested. Partial capture excluded from completed counts.","warn")
        u.update(camera="Idle",reason=reason,slaved=False,closedVerified=False)
        if emergency and u["clearance"]:
            self.log(b,"Simulated independent clearance permits weather closure first.","warn")
        order=["Close shutter","Park mount"] if emergency and u["clearance"] else ["Park mount","Close shutter"]
        u["operations"]=order+["Park dome"]
        self.next_step(b,u)

    def begin_step(self,b,u,step):
        if step=="Park mount":
            u.update(mount="Parking",tracking=False)
            self.phase(b,u,step,18,"Park requested. Awaiting Park 2 and tracking readback.")
        elif step=="Close shutter":
            u["shutter"]="Closing"
            self.phase(b,u,step,15,"Closure requested. Awaiting shutter switch.")
        else:
            u["dome"]="Parking"
            self.phase(b,u,step,10,"Both checks passed. Parking dome.")

    def next_step(self,b,u):
        while u["operations"]:
            step=u["operations"].pop(0)
            if step=="Park mount" and u["park"] is True and u["tracking"] is False: continue
            if step=="Close shutter" and u["shutter"]=="Closed": continue
            if step=="Close shutter" and not (u["park"] is True or u["clearance"]):
                self.log(b,"No shutter clearance evidence. Operator intervention required.","critical")
                continue
            if step=="Park dome" and (u["park"] is not True or u["shutter"]!="Closed" or u["tracking"] is not False):
                self.log(b,"Dome rotation inhibited. Park or closure unconfirmed.","critical")
                continue
            if step=="Park dome" and u["dome"]=="Parked": continue
            self.begin_step(b,u,step)
            return
        result=readback(dict(connected=u["connected"],atPark=u["park"],tracking=u["tracking"],
                 slewing=False,alt=u["alt"],az=u["az"],shutter=1 if u["shutter"]=="Closed" else None,
                 domeMoving=False if u["dome"]=="Parked" else None))
        u["closedVerified"]=result["standby"]
        if not result["standby"]: u["error"]="Shutdown incomplete · "+", ".join(result["missing"])
        u["phase"]="Review" if u["error"] else "Standby"
        if u.get("ending") and not u["error"] and result["standby"] and not self.s["halt"]:
            u.update(camera="MaxIm DL",ending=False)
            self.phase(b,u,"End darks",600,"Verified shutdown. Taking 10 closed-shutter 60 s darks.")
        else:
            u.update(job=None,due=0,ending=False)
        self.log(b,"Shutdown checks passed in simulation." if result["standby"] else u["error"],
                 "ok" if result["standby"] else "critical")

    def finish_step(self,b,u):
        if u["phase"]=="Park mount":
            if "park" in u["flags"]:
                u.update(mount="Unconfirmed",park=None,alt=None,az=None)
                self.log(b,"Park timed out. No successful park readback.","critical")
            else:
                u.update(mount="Park 2",tracking=False,park=True,alt=0,az=90,pier="—")
                self.log(b,"Park 2 read back. Tracking off.","ok")
        elif u["phase"]=="Close shutter":
            if "shutter" in u["flags"]:
                u["shutter"]="Unconfirmed"
                self.log(b,"Shutter switch failed to confirm closure.","critical")
            else:
                u["shutter"]="Closed"
                self.log(b,"Shutter closed switch confirmed.","ok")
        else: u["dome"]="Parked"
        self.next_step(b,u)

    def pending(self,b,u):
        return [(i,p) for i,p in enumerate(self.s["jobs"]) if b in p["birds"] and i not in u["done"]]

    def finished(self,b,u):
        if any(u["progress"].get(str(i),0)<self.s["jobs"][i]["runs"] for i in u["done"]):
            u.update(phase="Partial",warn="One or more windows ended short of requested science.")
            self.log(b,u["warn"],"warn")
        else: u["phase"]="Complete"

    def dispatch(self,b,u):
        if self.s["halt"]: return
        jobs=self.pending(b,u)
        if not jobs:
            if u["done"]: self.finished(b,u)
            return
        eligible=[(i,p) for i,p in jobs if sky.epoch(p["start"])<=self.t]
        if not eligible: return
        i,p=min(eligible,key=lambda x:(KINDS.index(x[1]["kind"]),x[1]["start"]))
        if p.get("until") and self.t>=sky.epoch(p["until"]):
            u["done"].append(i)
            self.log(b,p["name"]+" · window expired, skipped.","warn")
            return
        if p["kind"]!="occultation" and any(j["kind"]=="occultation" and 0<sky.epoch(j["start"])-self.t<240 for _,j in jobs):
            return
        u.update(job=i,lastjob=i,residual=None,closedVerified=False,scienceStart=None,reason="",early=False)
        u["progress"].setdefault(str(i),0)
        holds=sky.evaluate(p,self.t)["holds"]
        if p["kind"]=="occultation" and self.t>sky.epoch(p["start"]): holds.append("Missed occultation start")
        if self.s["weather"]!="Clear": holds.append("Weather unavailable")
        if u["free"]<RESERVE+estimate(p)+(0 if u["test"] else RCD*2400): holds.append("Insufficient disk reserve")
        if u["park"] is not True or u["tracking"] is not False or u["shutter"]!="Closed": holds.append("Standby unverified")
        if holds:
            u.update(phase="Review",error=" · ".join(holds))
            self.log(b,"Start inhibited · "+u["error"],"critical")
            return
        self.phase(b,u,"Preflight",4,p["name"]+" · checking weather, power 1–3, Park 2 and camera ownership.")

    def spend(self,u,n):
        u["free"]-=n
        u["used"]+=n

    def acquire(self,b,u,p):
        if p["kind"] in ("survey","single") and u["bias"]==0:
            u["camera"]="ColibriGrab"
            self.phase(b,u,"Bias",3,"Collecting 50 bias frames.")
        else:
            u.update(shutter="Opening",camera="Idle",dome="Opening")
            self.phase(b,u,"Opening",16,"Opening shutter. Motion remains inhibited until open.")

    def point(self,b,u,phase):
        u.update(attempts=0,residual=None,camera="Solver",offset=[0.012,-.005] if phase=="Pointing" else [.003,.0015])
        self.phase(b,u,phase,8,"Solving in place. No nominal slew." if phase=="Reacquire" else "Solving first image. Tolerance 10″.")

    def solve(self,b,u,p):
        if "solver" in u["flags"]: return self.stop_one(b,u,"No valid plate solution",False,True)
        u["attempts"]+=1
        off=u["offset"]
        result=pointing(f"{off[0]} {off[1]}",0,p["ra"],p["dec"],p["dec"])
        u["residual"]=round(result["error"],2)
        if not result["verified"]:
            if u["attempts"]>=5: return self.stop_one(b,u,"Pointing limit reached",False,True)
            u["offset"]=[x*.1 for x in off]
            self.phase(b,u,u["phase"],7,f"Residual {u['residual']}″. Correct and solve again without sync.")
            return
        self.log(b,f"Field verified at {u['residual']}″.","ok")
        u.update(camera="Idle",lastsolve=self.t)
        if u["focus"]=="Pending" and p["kind"] in ("survey","single"):
            u["camera"]="ColibriFocus"
            self.phase(b,u,"Autofocus",25,"Coarse focus on first field. Enforce Seletek travel limits.")
        else:
            if p["kind"] in ("occultation","opposition"): u["focus"]="Manual"
            self.boundary(b,u,p)

    def boundary(self,b,u,p):
        count=u["progress"][str(u["job"])]
        if count>=p["runs"]:
            if p["kind"]=="opposition" and u.get("endDarkFor")!=u["job"]:
                # Closed-shutter calibration after normal, verified shutdown.
                u["endDarkFor"]=u["job"]
                u["ending"]=True
            u["done"].append(u["job"])
            return self.stop_one(b,u,"Requested science complete")
        if p.get("until") and self.t+60>sky.epoch(p["until"]):
            u["done"].append(u["job"])
            return self.stop_one(b,u,"Insufficient time for another full run")
        if p["kind"]!="occultation":
            if any(j["kind"]=="occultation" and sky.epoch(j["start"])-self.t<=115 for _,j in self.pending(b,u)):
                return self.stop_one(b,u,"Yielding to occultation reservation")
        why=sky.evaluate(p,self.t+60)["holds"]
        if why: return self.stop_one(b,u,", ".join(why),False,True)
        if self.s["weather"]!="Clear" or u["park"] is not False or not u["tracking"] or not u["slaved"] or u["shutter"]!="Open":
            return self.stop_one(b,u,"Acquisition interlock failed",True,True)
        if u["free"]<RESERVE+(RCD*2400 if p["kind"]!="opposition" else 11*(2048**2*2+5760)): return self.stop_one(b,u,"Disk reserve reached",False,True)
        if p["kind"]!="occultation":
            ha=sky.sky(p["ra"],p["dec"],self.t)["ha"]
            next_ha=sky.sky(p["ra"],p["dec"],self.t+75)["ha"]
            if u["pier"]=="W" and ha<=1.25<next_ha and next_ha-ha<1:
                self.phase(b,u,"Flip hold",max(1,int((1.25-ha)*240)+2),"Waiting across HA +5 min. Exposure blocked.")
                return
            if (u["pier"]=="W" and ha>1.25) or "flip" in u["flags"]:
                if "flip" in u["flags"]: u["flags"].remove("flip")
                self.phase(b,u,"Flip",26,"Destination side changed. Verify pier side, dome and pointing.")
                return
            if self.t-u["lastsolve"]>=1800:
                return self.point(b,u,"Reacquire")
        elif u["scienceStart"] is None:
            if self.t>=sky.epoch(p["event"]): return self.stop_one(b,u,"Event missed during setup",False,True)
            first=sky.sky(p["ra"],p["dec"],self.t)["ha"]
            last=first+p["runs"]*60*360.985647/86400
            if first<=1.25<=last: return self.stop_one(b,u,"Event crosses flip window",False,True)
        if count==0 or (p["kind"] in ("survey","single") and count%15==0):
            if u.get("darkFor")!=[u["job"],count]:
                u["camera"]="MaxIm DL" if p["kind"]=="opposition" else "ColibriGrab"
                self.phase(b,u,"Darks",600 if p["kind"]=="opposition" else 3,"Collecting 10 dark frames.")
                return
        if u["scienceStart"] is None:
            u["scienceStart"]=self.t
            if p["kind"]=="occultation": self.log(b,"One continuous burst. Minute markers are accounting only.")
        u["camera"]="MaxIm DL" if p["kind"]=="opposition" else "ColibriGrab"
        self.phase(b,u,"Science",60,f"{p['name']} · minute {count+1}/{p['runs']} · "+("1 × 60 s" if p["kind"]=="opposition" else "2,400 × 25 ms"))

    def advance_unit(self,b,u):
        ph=u["phase"]
        if ph=="Standby": return self.dispatch(b,u)
        if ph in IDLE: return
        if ph in SHUTDOWN:
            if self.t>=u["due"]: self.finish_step(b,u)
            return
        p=self.s["jobs"][u["job"]]
        if ph=="End darks":
            if any(j["kind"]=="occultation" and sky.epoch(j["start"])-self.t<=120 for _,j in self.pending(b,u)):
                u["warn"]="End darks skipped for event."
                self.log(b,u["warn"],"warn")
            elif self.t>=u["due"]:
                u["darks"]+=10
                self.spend(u,10*(2048**2*2+5760))
                self.log(b,"End darks complete.","ok")
            else: return
            u.update(phase="Standby",job=None,due=0,camera="Idle")
            return
        if self.s["weather"]!="Clear": return self.stop_one(b,u,"Weather unavailable",True,True)
        if p.get("until") and self.t>=sky.epoch(p["until"]) and (ph!="Science" or self.t<u["due"]):
            u["done"].append(u["job"])
            return self.stop_one(b,u,"End of observing window")
        if p["kind"]!="occultation" and any(j["kind"]=="occultation" and sky.epoch(j["start"])-self.t<=46 for _,j in self.pending(b,u)):
            return self.stop_one(b,u,"Yielding to timed event")
        if self.t%5==0 or self.t>=u["due"]:
            pos=sky.evaluate(p,self.t)
            if pos["holds"]: return self.stop_one(b,u,", ".join(pos["holds"]),False,True)
            if u["tracking"]: u.update(alt=pos["alt"],az=pos["az"])
        if ph=="Camera test" and self.t-u["since"]==15:
            self.log(b,"Pilot release verified after 15 s. ColibriGrab retains ownership.")
        if self.t<u["due"]: return
        if ph=="Preflight":
            if u["test"]: return self.acquire(b,u,p)
            u["camera"]="FLI Pilot"
            self.phase(b,u,"Pilot warmup",25,"Outlets 1–3 verified. Warming FLI Pilot for 25 s.")
        elif ph=="Pilot warmup":
            u["camera"]="ColibriGrab"
            self.phase(b,u,"Camera test",60,"Closed-shutter startup test · 2,400 darks, 25 ms, −10 °C, filter 1.")
        elif ph=="Camera test":
            u.update(test=True,camera="Idle")
            self.spend(u,RCD*2400)
            self.log(b,"Simulated startup count and sizes passed. No pixel or timing claim.","ok")
            self.acquire(b,u,p)
        elif ph=="Bias":
            u["bias"]=50
            self.spend(u,50*RCD)
            self.acquire(b,u,p)
        elif ph=="Opening":
            u.update(shutter="Open",clearance=self.s.get("assumeClearance",False),slaved=True,dome="Following",park=False,mount="Slewing",tracking=True)
            self.phase(b,u,"Slew",22,"Shutter open and slaving confirmed. J2000 → topocentric slew.")
        elif ph in ("Slew","Flip"):
            ha=sky.sky(p["ra"],p["dec"],self.t)["ha"]
            u.update(mount="Tracking",pier="E" if ha>1.25 or ph=="Flip" else "W")
            self.point(b,u,"Pointing")
        elif ph in ("Pointing","Reacquire"): self.solve(b,u,p)
        elif ph=="Autofocus":
            if "focus" in u["flags"]:
                u.update(focus="Fallback",warn="Focus unverified. Prior position restored.")
                self.log(b,u["warn"],"warn")
            else: u["focus"]="Verified"
            u["camera"]="Idle"
            self.boundary(b,u,p)
        elif ph=="Darks":
            u["darkFor"]=[u["job"],u["progress"][str(u["job"])]]
            u["darks"]+=10
            self.spend(u,(2048**2*2+5760 if p["kind"]=="opposition" else RCD)*10)
            u["camera"]="Idle"
            self.boundary(b,u,p)
        elif ph=="Flip hold": self.boundary(b,u,p)
        elif ph=="Science":
            n=1 if p["kind"]=="opposition" else 2400
            u["frames"]+=n
            u["progress"][str(u["job"])]+=1
            self.spend(u,n*(2048**2*2+5760 if n==1 else RCD))
            u["camera"]="Idle"
            if p.get("event") and self.t-60<sky.epoch(p["event"])<=self.t:
                self.log(b,"Event falls inside this simulated burst. No GPS precision claim.","ok")
            self.boundary(b,u,p)

    def settle(self):
        if all(u["phase"] in IDLE and (u["phase"]!="Standby" or self.s["halt"] or not self.pending(b,u))
               for b,u in self.s["units"].items()):
            for b,u in self.s["units"].items():
                if u["phase"]=="Standby" and u["done"]: self.finished(b,u)
            self.s["running"]=False
            self.log("ARRAY","Rehearsal stopped. Review individual outcomes.")

    def tick(self,seconds=1):
        for _ in range(seconds):
            if not self.s["running"]: break
            for b,u in self.s["units"].items(): self.advance_unit(b,u)
            self.settle()
            if self.s["running"]: self.s["clock"]+=1

    def view(self):
        s=deepcopy(self.s)
        for p in s["jobs"]:
            p["position"]=sky.evaluate(p,self.t)
            p["startpos"]=sky.evaluate(p,sky.epoch(p["start"]))
            p["bytes"]=estimate(p)
        return s
