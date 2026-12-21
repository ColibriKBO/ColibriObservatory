"""Local ACP script transport. One request at a time in a fresh per-user directory.
The ACP readback script contains no device-command branches. No evaluation of script text.
"""
import os, shutil, time, json
from pathlib import Path
from common import ROOT,secret,need,Refusal,geometry,real,enum
from devices import Base
import sky

def normalize_monitor(s):
    """Read-only reporting patch 2. Accept only exact Boolean representations."""
    r=s.get("acpReads")
    if not isinstance(r,dict):return
    s["monitorPatch"]=2
    s["telemetryVariant"]="patch 1" if "domeInferred" in s else "original 0.2.1"
    s["issues"].append("Monitor patch 2 | telemetry "+s["telemetryVariant"])
    def flag(key):
        x=r.get(key)
        if type(x) is bool:return x
        if x=="true":return True
        if x=="false":return False
        return None
    if not (s.get("dome") is True and flag("Dome.Connected") is not False and
            enum(s.get("shutter"),(0,1,2,3)) and type(s.get("rotating")) is bool and s.get("canShutter") is True):
        s.update(slaved=None,canRotate=None,canSlave=None)
        return
    def pick(field,*keys):
        vals=[flag(k) for k in keys]+[s.get(field)]
        options={v for v in vals if type(v) is bool}
        if len(options)>1:
            if field=="slaved":s["slaveConflict"]=True
            s["issues"].append("Conflicting ACP readings for "+field)
        return next(iter(options)) if len(options)==1 else None
    s["slaved"]=None if s.get("slaveConflict") is True else pick("slaved","Dome.Slaved","Dome.Slave","Dome.slave")
    s["canRotate"]=pick("canRotate","Dome.CanSlew","Dome.CanSetAzimuth")
    s["canSlave"]=flag("Dome.CanSlave")

class Bridge(Base):
    def __init__(self,bird,write,options,power=None,solver=None,root=ROOT):
        super().__init__(bird,write,options,power,solver)
        self.kind="bridge" if write else "acp"
        self.key=secret()
        self.base=root/"ACP"
        self.folder=self.base/self.key
        self.path=self.base/(self.kind+".txt")
        self.folder.mkdir(parents=True,mode=0o700)
        self.end=False
        temp=self.folder/"start.txt"
        temp.write_text("|".join([bird,self.key,str(int(time.time()*1000))]),encoding="ascii")
        os.replace(temp,self.path)
    def wait_for_acp(self):
        script="ColibriSupervised.js" if self.can_write else "ColibriTelemetry.js"
        print("\nIn the idle ACP console on THIS computer, run windows\\"+script)
        print("Waiting up to three minutes. The station cannot accept network commands yet.",flush=True)
        start=time.monotonic()
        while not (self.folder/"ready").is_file():
            need(time.monotonic()-start<180,"ACP did not attach.")
            time.sleep(.3)
        self.path.unlink(missing_ok=True)
    def request(self,op,a=0,b=0,pier=-1):
        need(not self.end,"ACP session ended. Inspect and restart locally.")
        need(self.can_write or op in ("read","forward","reverse","destination"),"ACP monitoring only.")
        rid=secret()
        temp=self.folder/(rid+".tmp")
        req=self.folder/"request.txt"
        reply=self.folder/(rid+".json")
        started=time.monotonic()
        try:
            need(not req.exists(),"Previous ACP call still pending.")
            temp.write_text("|".join(map(str,[rid,int(time.time()*1000),op,a,b,pier])),encoding="ascii")
            os.replace(temp,req)
            while not reply.is_file():
                need(time.monotonic()-started<3,"ACP call did not return. Outcome unknown. Check locally.")
                time.sleep(.025)
            need(reply.stat().st_size<16384,"Invalid ACP message.")
            doc=json.loads(reply.read_text(encoding="ascii"))
            reply.unlink()
            need(doc.get("id")==rid and doc.get("bird")==self.bird,"Wrong ACP response.")
        except Exception:
            self.end=True
            try:req.unlink(missing_ok=True)
            except OSError:pass
            raise
        need(doc.get("ok") is True,"ACP refused "+op+". Read the local ACP console.")
        return doc
    def read(self):
        s=self.request("read")
        s.update(issues=[],driver="ACP telescope",enclosure="ACP dome",source="ACP Weather",
             capability="ACP script session")
        if self.kind=="acp" and not self.can_write:normalize_monitor(s)
        if not s.get("canSlew"):s["issues"].append("No confirmed asynchronous slew support.")
        if not s.get("canShutter"):s["issues"].append("Shutter capability missing or unsupported.")
        if not isinstance(s.get("acpReads"),dict):
            # A 0.2.0 script incorrectly derived CanSlave from the type of Slave.
            s.update(slaved=None,canSlave=None,available=None,safe=None)
            s["issues"].append("Legacy ACP script. Start the matching 0.2.1 script instead.")
        if s.get("slaveConflict") is True:s["issues"].append("Dome following getters disagree. Motion held.")
        elif type(s.get("slaved")) is not bool:s["issues"].append("ACP Dome.Slave unreadable. Check ACP's Enable Slaving indicator.")
        if s.get("canSlave") is None:s["issues"].append("Dome.CanSlave unavailable. Permission to change slaving remains unverified.")
        if s.get("canRotate") is None:s["issues"].append("Dome.CanSetAzimuth unavailable. Rotation capability unverified.")
        if s.get("weatherConnected") is False:s["issues"].append("ACP reports its weather connection is off.")
        elif s.get("weatherAvailable") is not True:s["issues"].append("Weather availability unverified.")
        return self.decorate(s,True)
    def convert(self,ra,dec,t,reverse):
        doc=self.request("reverse" if reverse else "forward",ra,dec)
        return doc["ra"],doc["dec"]
    def project(self,tgt,s):
        need(s.get("mount") is True,"ACP telescope unavailable.")
        return geometry(tgt,s,self.utc(),self.convert,
            lambda ra,dec:self.request("destination",ra,dec)["pier"])
    def j2000(self,s):
        return (s["ra"],s["dec"]) if s["eq"]==2 else self.convert(s["ra"],s["dec"],self.utc(),True)
    def act(self,op,arg=None):
        need(self.can_write,"Read-only adapter.")
        if op=="slew":self.request(op,arg["driverRA"],arg["driverDec"],arg["pier"])
        elif op=="rotate":self.request(op,arg)
        else:self.request(op)
    def finish(self):
        super().finish()
        self.end=True
        try:
            if self.path.exists() and self.key in self.path.read_text():self.path.unlink()
            (self.folder/"request.txt").unlink(missing_ok=True)
            (self.folder/"stop").touch()
        except OSError:pass
