"""Shared station and console protocol. No device activation on import."""
from pathlib import Path
from math import atan2, asin, degrees, radians, sin, cos, isfinite
import datetime, json, os, re, secrets, time
import sky
from plans import BIRDS, coord, number

VERSION="0.2.1"
ROOT=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"ColibriControl02"
PORT=dict(zip(BIRDS,(49741,49742,49743)))
POWER=dict(zip(BIRDS,("10.0.20.49","10.0.20.29","10.0.20.69")))
LABELS={"open":"Open shutter","close":"Close shutter","home":"Find dome home","domepark":"Park dome",
        "rotate":"Rotate dome","follow":"Enable slaving","release":"Disable slaving",
        "unpark":"Unpark mount","track":"Start tracking","off":"Stop tracking","park":"Park mount",
        "slew":"Slew","center":"Slew & center","recenter":"Recenter in place",
        "secure":"Park & close","abort":"Abort ordinary motion"}
TARGETS=("slew","center","recenter")
PROTECT=("park","close","secure","off","release")
SHUTTER=("Open","Closed","Opening","Closing","Error")
SIDES=("East","West")
SITE="Elginfield"
DEMO_TIME=sky.epoch("2026-12-21T04:15:00Z")
PRESETS=[
    {"name":"M42 · Orion Nebula","ra":"05:35:17.3","dec":"-05:23:28"},
    {"name":"Survey field 01 · example","ra":"05:52:00","dec":"+32:30:00"},
    {"name":"Occultation star · example","ra":"11:27:53.6","dec":"-00:55:10.7"}
]

class Refusal(ValueError):
    """A precondition was not satisfied. No new action should be started."""

def need(condition,message):
    if not condition: raise Refusal(message)

def real(x,lo,hi):
    return type(x) in (float,int) and isfinite(x) and lo<=x<=hi

def enum(x,values):
    return type(x) is int and x in values

def fmt(t=None):
    return datetime.datetime.fromtimestamp(time.time() if t is None else t, datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")

def secret():
    return secrets.token_hex(24)

def safe_name(s):
    need(isinstance(s,str) and 1<=len(s.strip())<=80 and all(c.isprintable() for c in s),"Use a short field name.")
    return s.strip()

def target(raw):
    need(isinstance(raw,dict),"Target required.")
    name=safe_name(raw.get("name") or "Manual field")
    if raw.get("frame")=="horizontal":
        alt,az=number(raw["alt"]),number(raw["az"])
        need(0<=az<360 and -90<=alt<=90,"Use altitude −90…90° and azimuth 0…<360°.")
        return dict(name=name,frame="horizontal",alt=alt,az=az)
    need(raw.get("frame")=="j2000","Choose J2000 or horizontal coordinates.")
    return dict(name=name,frame="j2000",ra=coord(raw["ra"],True),dec=coord(raw["dec"]))

def parse_action(data):
    need(isinstance(data,dict),"Malformed request.")
    op=data.get("op")
    need(type(op) is str and op in LABELS,"Unknown operation.")
    out={"op":op}
    if op in TARGETS:
        out["target"]=target(data.get("target"))
        if op!="slew": need(out["target"]["frame"]=="j2000","Centering requires a fixed J2000 target.")
    elif op=="rotate":
        x=number(data.get("az"))
        need(0<=x<360,"Enter an azimuth in [0, 360).")
        out["az"]=x
    return out

def altaz_to_topo(alt,az,lst,lat):
    a,z,l=map(radians,(alt,az,lat))
    d=asin(max(-1,min(1,sin(a)*sin(l)+cos(a)*cos(l)*cos(z))))
    h=atan2(-sin(z)*cos(a),sin(a)*cos(l)-cos(a)*sin(l)*cos(z))
    return (lst-degrees(h))%360,degrees(d)

def topo_to_altaz(ra,dec,lst,lat):
    h,d,l=map(radians,(lst-ra,dec,lat))
    a=asin(max(-1,min(1,sin(l)*sin(d)+cos(l)*cos(d)*cos(h))))
    z=atan2(-cos(d)*sin(h),sin(d)*cos(l)-cos(d)*cos(h)*sin(l))
    return degrees(a),degrees(z)%360,sky.wrap(lst-ra)

def geometry(tgt,s,utc,convert,destination):
    """J2000 to driver frame. RA is degrees internally. Convert to hours ONLY at COM boundary."""
    lst=s.get("lst")
    need(real(lst,0,360) and real(s.get("lat"),-90,90),"No valid sidereal time or latitude.")
    need(enum(s.get("eq"),(1,2)),"Unverified ASCOM EquatorialSystem.")
    if tgt["frame"]=="horizontal":
        topo=altaz_to_topo(tgt["alt"],tgt["az"],lst,s["lat"])
        j2=convert(*topo,utc,True)
    else:
        j2=(tgt["ra"],tgt["dec"])
        topo=convert(*j2,utc,False)
    for ra,dec in (j2,topo):
        need(real(ra,0,360) and ra<360 and real(dec,-90,90),"Invalid coordinate conversion.")
    alt,az,ha=topo_to_altaz(*topo,lst,s["lat"])
    pair=topo if s["eq"]==1 else j2
    pier=destination(*pair)
    return dict(name=tgt["name"],ra=j2[0],dec=j2[1],driverRA=pair[0],driverDec=pair[1],
        alt=alt,az=az,ha=ha,moon=sky.separation(topo,sky.moon(utc)),pier=pier,
        sun=sky.horizontal(*sky.sun(utc),utc)[0],frame=tgt["frame"])

def park2(s):
    return (s.get("mount") is True and s.get("atPark") is True and s.get("tracking") is False
        and s.get("slewing") is False and real(s.get("alt"),-2,2) and real(s.get("az"),88,92))

def closed(s):
    return s.get("dome") is True and enum(s.get("shutter"),(1,)) and s.get("rotating") is False

def safe_weather(s):
    return (s.get("available") is True and s.get("safe") is True
            and ("weatherAge" not in s or real(s["weatherAge"],0,5)))

def value_error(e):
    if isinstance(e,(Refusal,ValueError,KeyError)): return str(e)[:220]
    return type(e).__name__+" · inspect the station log"

