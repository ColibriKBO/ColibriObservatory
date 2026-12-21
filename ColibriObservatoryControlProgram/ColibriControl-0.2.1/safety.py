"""Evidence at a particular instant. No stored snapshot constitutes authority to move."""
import math
import re
import sky
from plans import BIRDS

def real(v):
    return type(v) in (int,float) and math.isfinite(v)

def readback(s):
    a,z=s.get("alt"),s.get("az")
    checks={
        "mount connected":s.get("connected") is True,
        "AtPark":s.get("atPark") is True,
        "tracking off":s.get("tracking") is False,
        "mount stationary":s.get("slewing") is False,
        "Park 2 geometry":real(a) and real(z) and abs(a)<=2 and 88<=z<=92,
        "shutter closed":type(s.get("shutter")) is int and s["shutter"]==1,
        "dome stationary":s.get("domeMoving") is False}
    return {"standby":all(checks.values()),"checks":checks,"missing":[k for k,v in checks.items() if not v]}

def ap_log(text):
    def find(pattern):
        hit=re.search(pattern,text,re.MULTILINE|re.IGNORECASE)
        return hit[1].upper() if hit else "Unknown"
    ctrl=find(r"^# Controller: *(GTOCP[3456])\b")
    ver=find(r"^# AP ASCOM Driver - *([0-9.]+)")
    fw=find(r"RX='(VCP[3456]-P\d\d-\d\d)#'")
    note="Check controller, release notes and actual timer configuration."
    if ctrl=="GTOCP4" and fw.startswith("VCP4-P"):
        v=tuple(map(int,fw[6:].split("-")))
        note=("Below APCC's P02-02 requirement for a selected Safety Park position." if v<(2,2)
              else "Meets the historical firmware minimum only. Timer activation, updates and Park 2 remain unverified.")
    return dict(title="Astro-Physics driver log",summary=note,items={"Controller":ctrl,"Firmware":fw,"AP driver":ver,
        "Timer armed":"Unknown","Park 2 confirmed":"Unknown"})

def interpret(d):
    if not isinstance(d,dict) or d.get("machine") not in BIRDS: raise ValueError("Expected a report from a named Colibri telescope PC.")
    b=d["machine"].title()
    if d.get("format")=="colibri.readback.1":
        r=readback(d)
        when=sky.utc(sky.epoch(d["utc"]))
        return dict(title=b+" · ACP snapshot",summary="Historical sample only · "+when,
            items={**{k:"Confirmed" if v else "Unconfirmed" for k,v in r["checks"].items()},
                   "Weather at sample":"Safe" if d.get("available") is True and d.get("safe") is True else "Unsafe or unavailable",
                   "Camera in ACP":"Released" if d.get("cameraConnected") is False else "Owned or unknown",
                   "Combined standby":"Matched at sample" if r["standby"] else "Unconfirmed"})
    if d.get("format")=="colibri.inventory.1":
        return dict(title=b+" · PC inventory",summary="Presence on disk or in the registry does not establish connectivity.",
                    items={str(k)[:80]:str(v)[:200] for k,v in list(d["items"].items())[:70]})
    if d.get("schema")==1 and isinstance(d.get("checks"),dict):
        fields={"restart":"Windows reboot","weather_script":"Weather process","power":"Power outlets","telescope":"Mount",
                "focuser":"Focuser","weather_connection":"Weather link","pointing":"Pointing initialization",
                "camera":"Camera initialization","ready":"Startup readiness"}
        items={}
        for k,label in fields.items():
            c=d["checks"].get(k,{})
            x=c.get("state") if isinstance(c,dict) else None
            items[label]=x if x in ("passed","failed","pending","running","skipped","observed","not_verified") else "unknown"
        return dict(title=b+" · Startup checklist",summary="Historical result · "+str(d.get("updatedUtc","unknown"))[:24]+
            " · Does not prove current weather, pointing or science acquisition.",items=items)
    if d.get("format")=="colibri.guard.1":
        return dict(title=b+" · Watchdog report",summary="Saved sample. No independent physical park confirmation.",
            items={k:str(d.get(k,"Unknown"))[:120] for k in ("utc","status","source","last_packet_utc","incident","age_seconds","park")})
    if d.get("format")=="colibri.audit.1":
        return dict(title=b+" · RCD audit",summary="Structural checks only. Pixel data and absolute timing remain unverified.",
                    items={k:str(v)[:120] for k,v in list(d["items"].items())[:40]})
    raise ValueError("Unsupported report. Select an inventory, checklist, ACP snapshot, RCD audit or watchdog status.")
