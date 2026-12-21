"""One command owner on each PC. Journal intent first, wait for actual readback.
This module has no general-purpose invocation, file upload or shell RPC.
"""
from collections import deque
from pathlib import Path
import copy, json, math, os, threading, time
import sky
import policy
from common import (LABELS,PROTECT,TARGETS,DEMO_TIME,Refusal,closed,enum,
                    fmt,need,park2,parse_action,real,safe_weather,secret,value_error,target)
from guardian import atomic

def sign_state(s):
    return tuple(s.get(k) for k in ("mount","dome","eq","atPark","tracking","slaved","shutter",
        "home","domePark","slewing","rotating","pier","known","driver","enclosure","source"))

class Node:
    def __init__(self,bird,driver,folder,clock=time.monotonic,arm_minutes=0,needs_review=False):
        self.bird=bird
        self.driver=driver
        self.kind=driver.kind
        self.folder=Path(folder)
        self.folder.mkdir(exist_ok=True,parents=True)
        self.logpath=self.folder/"station.jsonl"
        self.dirty=self.folder/"attention.json"
        self.clock=clock
        self.lock=threading.RLock()
        self.cancel=threading.Event()
        self.stopping=threading.Event()
        self.alarm=""
        self.session=secret()
        self.start=clock()
        self.start_wall=driver.utc()
        self.armed_until=clock()+60*arm_minutes if arm_minutes else None
        self.events=deque(maxlen=65)
        self.pending=None
        self.job=None
        self.sample={}
        self.lastpoll=None
        self.lastclient=None
        self.last_result=""
        self.last_error=""
        self.last_solve=None
        self.bad_disk=False
        self.exposed=False
        self.low_since=None
        self.sim=self.kind=="demo"
        self.scale=driver.scale if self.sim else 1.
        self.active=bool(arm_minutes and driver.can_write)
        if self.dirty.exists() or needs_review:
            self.alarm="Previous session unresolved. Inspect locally before rearming."
            self.active=False
        self.event("start",self.kind+" · "+("supervised" if self.active else "monitor only"))
        self.poll()
    def event(self,level,message):
        entry=dict(utc=fmt(),at=fmt(self.driver.utc()),bird=self.bird,mode=self.kind,level=level,
                   text=str(message)[:500],job=self.job["id"] if self.job else None)
        self.events.appendleft(entry)
        if not self.sim: print(entry["utc"],level,entry["text"],flush=True)
        try:
            with self.logpath.open("a",encoding="utf-8") as f:
                f.write(json.dumps(entry,ensure_ascii=True)+"\n")
                f.flush()
                os.fsync(f.fileno())
        except OSError:
            self.bad_disk=True
            self.alarm="Local journal failed. Use site controls."
    def mark(self,reason):
        try:
            atomic(self.dirty,dict(bird=self.bird,utc=fmt(),reason=reason,mode=self.kind))
            self.exposed=True
        except OSError:
            self.bad_disk=True
            raise Refusal("Cannot persist command intent. Use site controls.")
    def clear_if_secured(self):
        if (self.job is None and not self.alarm and not self.bad_disk and self.exposed
            and park2(self.sample) and closed(self.sample) and self.sample.get("slaved") is False):
            self.dirty.unlink(missing_ok=True)
            self.exposed=False
    def trip(self,reason):
        if not self.alarm:
            self.alarm=str(reason)
            self.event("alarm",self.alarm)
            if self.active:
                try:self.mark(self.alarm)
                except Refusal: pass
        self.pending=None
    def refresh(self):
        start=self.clock()
        try: s=self.driver.read()
        except Exception as e: s=dict(issues=[value_error(e)])
        t=self.driver.utc()
        if self.clock()-start>4:
            s=dict(issues=["Driver sample exceeded four seconds. Treat all states as unknown."])
        s.update(utc=fmt(t),sun=sky.horizontal(*sky.sun(t),t)[0])
        s["clockOK"]=(real(s.get("lst"),0,360) and abs(sky.wrap(s["lst"]-sky.lst(t)))<.5
                      and abs(t-self.start_wall-(self.clock()-self.start))<3)
        s["park2"]=park2(s)
        s["closed"]=closed(s)
        self.sample=s
        self.lastpoll=start
        return s
    def fresh(self,force=False):
        if force or self.lastpoll is None or self.clock()-self.lastpoll>.65: self.refresh()
        need(self.clock()-self.lastpoll<=4,"Stale device sample.")
        return self.sample
    def can_operate(self,op):
        need(self.active and self.driver.can_write,"Station is read-only. Arming is local to the telescope PC.")
        need(not self.bad_disk,"Journal unavailable. Use site controls.")
        if op not in PROTECT:
            need(not self.alarm,"Station alarm latched. Protective operations only.")
            need(self.clock()<self.armed_until,"Station arm window expired. Protective operations only.")
    def describe(self,action,s):
        op=action["op"]
        self.can_operate(op)
        p=self.driver.project(action["target"],s) if op in TARGETS else None
        steps=policy.choose(op,s,p)
        return steps,p
    def review(self,q):
        self.pending=None
        need(not self.job,"Busy. Finish or abort the current operation.")
        a=parse_action(q)
        s=self.fresh(force=True)
        steps,p=self.describe(a,s)
        code=secret()
        self.pending=dict(token=code,until=self.clock()+25,action=a,steps=steps,state=sign_state(s),point=p)
        return dict(code=code,steps=steps,point=p,action=a,session=self.session,ttl=25,
            pier=s.get("pier"),weather=safe_weather(s),shutter=s.get("shutter"),atPark=s.get("atPark"))
    def commit(self,code):
        ticket=self.pending
        need(ticket is not None and type(code) is str and code==ticket["token"],"No matching unused review.")
        self.pending=None
        need(not self.job and self.clock()<ticket["until"],"Expired review.")
        s=self.fresh(force=True)
        a=ticket["action"]
        steps,p=self.describe(a,s)
        need(sign_state(s)==ticket["state"] and steps==ticket["steps"],"Device state changed. Review again.")
        if p:
            prior=ticket["point"]
            need(sky.separation((p["driverRA"],p["driverDec"]),(prior["driverRA"],prior["driverDec"]))<.2,"Target changed during review.")
            need(p["pier"]==ticket["point"]["pier"],"Destination pier changed.")
            if a["op"]=="recenter":
                need(p["pier"]==s["pier"],"Cannot recenter across a flip.")
        need(self.clock()<ticket["until"],"Review expired during readback.")
        ident=secret()[:12]
        self.mark(a["op"]+" · "+ident)
        # A fresh, authenticated operator commit is itself evidence of contact.
        # The first monitor poll can precede the first browser view.
        self.lastclient=self.clock()
        self.cancel.clear()
        self.last_solve=None
        self.last_result=""
        self.last_error=""
        self.job=dict(id=ident,action=a,sequence=steps.copy(),step=None,started=self.clock(),
            current=None,point=p,stable=0,tries=0,previous=None,nominal=None,target=a.get("target"))
        self.event("accepted",json.dumps(a,ensure_ascii=True)+" → "+", ".join(steps))
        need(not self.bad_disk,"Failed to write local journal.")
        self.next_step()
        return dict(job=ident,accepted=True,result=self.last_result,error=self.last_error)
    def next_step(self):
        j=self.job
        if not j: return
        if not j["sequence"]:
            self.last_result=LABELS[j["action"]["op"]]+" · confirmed by readback"
            self.event("done",self.last_result)
            self.job=None
            self.clear_if_secured()
            return
        task=j["sequence"].pop(0)
        # Never dispatch the next part from the sample that completed the previous part.
        j.update(step=None,next=task,stable=0)
    def dispatch(self):
        j=self.job
        step=j["next"]
        op=j["action"]["op"]
        self.can_operate(op)
        s=self.fresh(force=True)
        need(not self.cancel.is_set(),"Cancelled before dispatch.")
        if op not in PROTECT: policy.observe(s)
        arg=None
        if step in ("solve","slew"):
            policy.connected(s)
            policy.idle(s)
            policy.at_open(s)
            need(s.get("tracking") is True and s.get("atPark") is False and s.get("slaved") is True,"Tracking or slaving lost.")
            p=self.driver.project(j["target"],s)
            policy.check_projection(p,s)
            need(p["pier"]==j["point"]["pier"],"Unreviewed pier change.")
            if step=="slew":
                if not j["tries"]:
                    old=j["point"]
                    need(sky.separation((p["driverRA"],p["driverDec"]),(old["driverRA"],old["driverDec"]))<1.0,"Target drifted too far. Review again.")
                need(s.get("canSlew") is True,"Asynchronous slew capability lost.")
                if j["tries"]:need(p["pier"]==s.get("pier"),"Correction would cross the pier.")
                arg=p
                if j["nominal"] is None: j["nominal"]=(p["ra"],p["dec"])
            else:
                need(s.get("solver") is True and s.get("busy") is False,"Solver or camera unavailable.")
                need(p["pier"]==s.get("pier") and real(s.get("alt"),10,85),"Mount no longer on expected side or elevation.")
                if j["nominal"] is None:
                    policy.choose("recenter",s,p)
                    j["nominal"]=self.driver.j2000(s)
                j["tries"]+=1
        else:
            if step=="track" and s.get("tracking") is True:
                self.event("info","Unpark already enabled tracking.")
                self.next_step()
                return
            # Re-evaluate individual command preconditions after each previous action.
            policy.choose(step,s)
            if step=="rotate":arg=j["action"]["az"]
        need(self.clock()-self.lastpoll<=4,"Stale readback at dispatch.")
        if op not in PROTECT:
            need(self.lastclient is not None and self.clock()-self.lastclient<=10,"Console heartbeat lost.")
        self.event("request",step+(" · "+json.dumps(arg) if arg is not None else ""))
        need(not self.bad_disk and not self.cancel.is_set(),"Action cancelled or journal unavailable.")
        self.can_operate(op)
        need(self.clock()-self.lastpoll<=4,"Sample expired while journaling.")
        limit={"track":15,"off":15,"unpark":35,"release":30,"follow":180,"solve":155,
               "open":180,"close":180,"rotate":180,"park":180,"slew":180}.get(step,180)
        j.update(step=step,current=arg,issued=self.clock(),deadline=self.clock()+max(3,limit*self.scale),stable=0)
        if step=="solve": self.driver.solve_start(j["action"]["target"])
        else: self.driver.act(step,arg)
    def solve_tick(self,s):
        j=self.job
        policy.at_open(s)
        need(s.get("slewing") is False and s.get("tracking") is True and s.get("slaved") is True and
            s.get("rotating") is False and s.get("pier")==j["point"]["pier"],"Motion or pier change during solve.")
        offsets=self.driver.solve_result()
        if offsets is None: return
        dra,ddec=offsets
        orig=j["action"]["target"]
        err=3600*math.hypot(dra*math.cos(math.radians(orig["dec"])),ddec)
        need(real(err,0,3600) and max(abs(dra),abs(ddec))<=1,"Implausible correction. No movement.")
        self.last_solve=round(err,3)
        self.event("solve",f"Solution {j['tries']} · residual {err:.2f} arcsec")
        if err<=10:
            self.next_step()
            return
        need(j["tries"]<5,"Solve limit reached. Pointing unverified.")
        if j["previous"] is not None: need(err<j["previous"],"Solution did not improve. No further corrections.")
        j["previous"]=err
        ra,dec=j["nominal"]
        next_t=target(dict(name=orig["name"],frame="j2000",ra=(ra+dra)%360,dec=dec+ddec))
        need(sky.separation((next_t["ra"],next_t["dec"]),(orig["ra"],orig["dec"]))<=1,"Cumulative correction out of bounds.")
        j["nominal"]=(next_t["ra"],next_t["dec"])
        j["target"]=next_t
        j["sequence"]=["slew","solve"]
        self.next_step()
    def fail(self,reason):
        j=self.job
        self.last_error=str(reason)
        self.event("failed",str(reason)+" · readbacks required")
        self.trip(reason)
        # An unknown outcome must never cause a retry or an interruption of Park.
        if j and j["step"]=="solve":
            try:self.driver.solve_cancel()
            except Exception as e: self.event("alarm",value_error(e))
        if j and j["step"] in ("slew","home","rotate","domepark"):
            try:
                s=self.sample
                if j["step"]=="slew" and s.get("slewing") is True and s.get("atPark") is False:
                    self.event("stop","AbortSlew requested for owned slew only.")
                    self.driver.act("abort_mount")
                elif j["step"]!="slew" and s.get("rotating") is True and enum(s.get("shutter"),(0,1)):
                    self.event("stop","AbortSlew requested for owned dome rotation only.")
                    self.driver.act("abort_dome")
            except Exception as e: self.event("alarm","Abort unconfirmed · "+value_error(e))
        self.job=None
        self.cancel.clear()
    def advance(self,s):
        j=self.job
        if not j:return
        step=j["step"]
        if self.cancel.is_set() and step not in ("park","close","open","abort_mount","abort_dome"):
            self.fail("Operator cancellation. Verify motion locally.")
            return
        if step is None:
            self.dispatch()
            return
        need(self.clock()<j["deadline"],step+" timeout. Do not repeat without inspection.")
        policy.connected(s)
        need(self.clock()-self.lastpoll<=4,"Telemetry expired.")
        if j["action"]["op"] not in PROTECT:
            if self.alarm:
                if step not in ("open",):raise Refusal(self.alarm)
            elif step!="solve":policy.observe(s)
            if step in ("unpark","track","slew","solve","follow"):policy.at_open(s)
            if step in ("unpark","track","slew","solve"):
                need(s.get("slaved") is True,"Slaving lost during motion.")
            if step=="slew":
                need(s.get("tracking") is True and s.get("atPark") is False,"Mount state changed during slew.")
        if step=="solve":
            self.solve_tick(s)
            return
        if step in ("open","close"):
            need(park2(s),"Mount moved during shutter operation.")
            need(enum(s.get("shutter"),(0,1,2,3)),"Shutter fault or missing limit switch.")
        if step in ("rotate","domepark","home"):need(park2(s),"Mount left Park 2 during rotation.")
        if step=="park" and s.get("atPark") is True and s.get("slewing") is False and not park2(s) and self.clock()>j["issued"]+5:
            raise Refusal("Parked flag disagrees with Park 2 geometry or tracking.")
        settled=policy.verify_step(step,s,j["current"])
        # Require separate samples and settling time. A return from COM is not evidence.
        if settled:
            if not j["stable"]:j["stableAt"]=self.clock()
            j["stable"]+=1
        else:j["stable"]=0
        delay=(2.5 if step in ("slew","follow","park","rotate") else .5)*self.scale
        if j["stable"]>=2 and self.clock()-j["stableAt"]>=delay:
            proof={k:s.get(k) for k in ("atPark","tracking","slewing","alt","az","pier","shutter","domeAz","rotating","slaved","safe","available")}
            self.event("verified",step+" · stable readback · "+json.dumps(proof,separators=(",",":")))
            self.next_step()
    def poll(self):
        with self.lock:
            try:
                s=self.refresh()
                if self.active:
                    working=self.job or self.exposed or not (park2(s) and closed(s))
                    if working:
                        if s.get("mount") is not True or s.get("dome") is not True:
                            self.trip("Hardware communication unconfirmed.")
                        elif not safe_weather(s) and not closed(s):
                            self.trip("Weather unsafe or unavailable. Check independent closure immediately.")
                        elif not s.get("clockOK"):
                            self.trip("Clock discrepancy. Verify UTC.")
                        elif not closed(s) and s["sun"]>-18:
                            self.trip("End of darkness. Secure the station.")
                        elif self.lastclient is not None and self.clock()-self.lastclient>12:
                            self.trip("Console heartbeat lost. Inspect locally.")
                        elif self.clock()>self.armed_until:
                            self.trip("Arm window expired. Protective controls only.")
                        elif s.get("shutter")==4:
                            self.trip("Shutter error. Inspect locally.")
                    if not self.job and working:
                        if closed(s) and not park2(s):self.trip("Shutter closed, mount park unconfirmed. Inspect locally.")
                        if s.get("tracking") is True:
                            if s.get("shutter")!=0 or s.get("slaved") is not True or s.get("atPark") is not False:
                                self.trip("Tracking without verified open shutter, slaving and unpark. Inspect immediately.")
                            if not real(s.get("alt"),10,85):
                                if self.low_since is None:self.low_since=self.clock()
                                if self.clock()-self.low_since>15:self.trip("Tracking outside altitude window. Inspect immediately.")
                            else:self.low_since=None
                        else:self.low_since=None
                        if s.get("slewing") is True or not enum(s.get("shutter"),(0,1)):
                            self.trip("Uncommanded or unknown motion. Inspect locally.")
                        if not closed(s) and s.get("busy") is not False:
                            self.trip("Controller or camera conflict. Inspect locally.")
                    if self.job:self.advance(s)
                    self.clear_if_secured()
            except Exception as e:
                if self.job:self.fail(value_error(e))
                else:self.trip(value_error(e))
    def run(self):
        while not self.stopping.wait(.25 if self.sim else .65):self.poll()
    def snapshot(self):
        s=dict(self.sample)
        j=self.job
        active=None if not j else dict(op=j["action"]["op"],id=j["id"],step=j["step"] or j["next"],
            remaining=j["sequence"],elapsed=round(self.clock()-j["started"],1))
        age=self.clock()-self.lastpoll if self.lastpoll is not None else 999
        return dict(sample=s if age<=4 else {},age=round(age,2),active=active,
            boot=self.session,armed=bool(self.active and not self.alarm and self.clock()<self.armed_until),
            protect=bool(self.active and not self.bad_disk),armSeconds=max(0,int((self.armed_until or 0)-self.clock())),
            alarm=self.alarm or ("Stale telemetry" if age>4 else ""),result=self.last_result,error=self.last_error,
            residual=self.last_solve,events=list(self.events)[:24])
    def handle(self,q):
        need(type(q) is dict,"Bad message.")
        verb=q.get("verb")
        if verb=="abort":
            # Flag first, including when a driver has temporarily monopolized the station thread.
            running=self.job
            if running and running["id"]==q.get("job") and running["step"] not in ("open","close","park") and running["action"]["op"] not in PROTECT:
                self.cancel.set()
        with self.lock:
            if verb=="status":
                if q.get("watch") is True: self.lastclient=self.clock()
                return self.snapshot()
            if verb=="project":
                req=target(q["target"])
                s=self.fresh()
                return self.driver.project(req,s)
            if verb in ("review","commit"):
                try:
                    return self.review(q["action"]) if verb=="review" else self.commit(q["code"])
                except Exception as e:
                    self.event("refused",verb+" · "+value_error(e))
                    raise
            if verb=="abort":
                self.pending=None
                need(running and running["id"]==q.get("job"),"No matching owned operation to cancel.")
                need(running["step"] not in ("park","open","close") and running["action"]["op"] not in PROTECT,"Do not interrupt shutter travel or parking. Use the site emergency procedure if dangerous.")
                return {"requested":True,"message":"Cancellation requested. Verify physical motion."}
            if verb=="fault" and self.sim:
                self.driver.fault(q.get("fault"))
                self.poll()
                return self.snapshot()
            if verb=="reset" and self.sim:
                from sim import Sim
                self.driver=Sim(self.bird,self.clock,self.scale)
                self.start,self.start_wall=self.clock(),self.driver.utc()
                self.session=secret()
                self.alarm=self.last_error=self.last_result=""
                self.low_since=self.last_solve=self.job=self.pending=None
                self.active=True
                self.armed_until=self.clock()+86400
                self.cancel.clear()
                self.refresh()
                self.dirty.unlink(missing_ok=True)
                self.exposed=False
                self.event("start","Reset test bench.")
                return self.snapshot()
            raise Refusal("Unknown or unavailable operation.")

