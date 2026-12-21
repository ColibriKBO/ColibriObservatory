"""A clock-driven test double behind the SAME station protocol and interlocks as COM."""
import time
import sky
from common import DEMO_TIME,geometry,altaz_to_topo,topo_to_altaz,BIRDS,need

class Sim:
    kind="demo"
    can_write=True
    def __init__(self,bird,clock=time.monotonic,scale=1):
        self.bird,self.clock,self.scale=bird,clock,scale
        self.origin=clock()
        self.tasks={}
        self.block=None
        self.requests=[]
        self.s=dict(mount=True,dome=True,eq=1,atPark=True,tracking=False,slewing=False,
            alt=0.,az=90.,pier=1,canSlew=True,canPark=True,canUnpark=True,canTrack=True,
            shutter=1,domeAz=90.,rotating=False,slaved=False,canSlave=True,canHome=True,
            canDomePark=True,canRotate=True,canShutter=True,home=True,domePark=True,
            known=True,lat=sky.LAT,lon=sky.LON,available=True,safe=True,source="Trial weather",
            owner="Idle (simulated)",busy=False,focus=51600+BIRDS.index(bird)*1200,focusTemp=-2.1,
            maxStep=[270000,148150,None][BIRDS.index(bird)],power=[True]*3,
            model="Simulated",driver="AP1600 test double",enclosure="MaxDome II test double",
            solver=True,freeGiB=8192,issues=[],capability="Test bench",weatherAge=0)
        self.err=(0.014,-.008)
        self.action_time=None
        self.fixed=None
        self.last=self.origin

    def utc(self): return DEMO_TIME+self.clock()-self.origin
    def schedule(self,name,duration,**values):
        self.tasks[name]=(self.clock()+duration*self.scale,values)
    def read(self):
        now=self.clock()
        s=self.s
        for k,(t,result) in list(self.tasks.items()):
            if now>=t:
                del self.tasks[k]
                if k=="park" and self.block=="park":
                    s.update(slewing=False,atPark=None,alt=None,az=None)
                    self.fixed=None
                elif k=="shutter" and self.block=="shutter": s.update(shutter=4)
                else:
                    if k=="scope": self.fixed=(result["ra"],result["dec"])
                    if k=="park": self.fixed=None
                    s.update(result)
        s["lst"]=sky.lst(self.utc())
        if self.fixed and s["tracking"] and not s["slewing"]:
            s["alt"],s["az"],_=topo_to_altaz(*self.fixed,s["lst"],s["lat"])
            if s["slaved"] and not s["rotating"]:s["domeAz"]=s["az"]
        if not s["tracking"] and s["alt"] is not None:
            s["ra"],s["dec"]=altaz_to_topo(s["alt"],s["az"],s["lst"],s["lat"])
        s["available"]=self.block!="stale"
        s["safe"]=s["available"] and self.block!="weather"
        s["busy"]=self.block=="camera"
        s["owner"]="ColibriGrab" if s["busy"] else "Idle (simulated)"
        s["weatherAge"]=60 if not s["available"] else 0
        result=dict(s)
        if self.block=="link": return dict(issues=["Driver connection lost"],available=False,safe=None)
        return result
    def project(self,target,s):
        return geometry(target,s,self.utc(),sky.precess,
            lambda ra,dec:0 if sky.wrap(s["lst"]-ra)>1.25 else 1)
    def j2000(self,s): return sky.precess(s["ra"],s["dec"],self.utc(),True)
    def act(self,op,arg=None):
        self.requests.append((op,arg))
        s=self.s
        if op in ("open","close"):
            s["shutter"]=2 if op=="open" else 3
            self.schedule("shutter",2.8,shutter=0 if op=="open" else 1)
        elif op=="park":
            s.update(tracking=False,slewing=True)
            self.schedule("park",3,atPark=True,slewing=False,alt=0.,az=90.,tracking=False)
        elif op=="unpark": self.schedule("unpark",.65,atPark=False)
        elif op in ("track","off"):
            s["tracking"]=op=="track"
            self.fixed=(s["ra"],s["dec"]) if s["tracking"] else None
        elif op=="slew":
            s["slewing"]=True
            self.schedule("scope",3,ra=arg["driverRA"],dec=arg["driverDec"],pier=arg["pier"],slewing=False)
            if s["slaved"]:
                s.update(rotating=True,home=False,domePark=False)
                self.schedule("dome",3.3,domeAz=arg["az"],rotating=False)
        elif op in ("rotate","home","domepark"):
            s.update(rotating=True,home=False,domePark=False)
            self.schedule("dome",2,domeAz=90. if op!="rotate" else arg,
                          rotating=False,home=op=="home",domePark=op=="domepark",known=True)
        elif op in ("follow","release"): s.update(slaved=op=="follow")
        elif op=="abort_mount":
            self.tasks.pop("scope",None)
            s["slewing"]=False
        elif op=="abort_dome":
            self.tasks.pop("dome",None)
            s["rotating"]=False
        else: raise ValueError("Unexpected simulated call.")
    def solve_start(self,target):
        self.action_time=self.clock()+self.scale*1.4
    def solve_result(self):
        if self.clock()<self.action_time: return None
        need(self.block!="solve","Synthetic solver failed.")
        x,y=self.err
        self.err=(x*.08,y*.08)
        return x,y
    def solve_cancel(self): self.action_time=None
    def fault(self,name):
        need(name in ("weather","stale","link","camera","park","shutter","solve","clear"),"Unknown test fault.")
        self.block=name if name!="clear" else None
    def finish(self): pass

