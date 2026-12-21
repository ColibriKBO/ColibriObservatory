"""Predicates shared by review, command dispatch and verification. No network or COM."""
import math
import sky
from common import need, real, enum, park2, closed, safe_weather, LABELS, TARGETS, PROTECT

def connected(s):
    need(s.get("mount") is True,"Mount disconnected or unknown.")
    need(real(s.get("lat"),sky.LAT-.02,sky.LAT+.02) and real(s.get("lon"),sky.LON-.02,sky.LON+.02),
         "Driver site does not match Elginfield.")
    need(s.get("dome") is True,"Dome disconnected or unknown.")

def idle(s):
    need(s.get("slewing") is False,"Mount in motion or missing motion status.")
    need(s.get("rotating") is False,"Dome in motion or missing motion status.")
    need(enum(s.get("shutter"),(0,1)),"Shutter is moving, unavailable or reporting a fault.")

def observe(s):
    need(safe_weather(s),"Unsafe, missing or stale weather.")
    need(real(s.get("sun"),-90,-18),"Sun above −18° or time/site data missing.")
    need(s.get("busy") is False,"Camera or competing controller active, or process check unavailable.")
    need(s.get("clockOK") is True,"Station time inconsistent with local sidereal time.")
    if s.get("power") is not None:
        need(s["power"][0] is True,"Mount relay does not report ON.")

def followable(s):
    need(s.get("slaved") is True or (s.get("canSlave") is True and s.get("slaved") is False),
         "No verified dome following. Configure a calibrated slaving hub.")

def check_projection(p,s):
    need(real(p.get("alt"),10,85),"Target outside the manual 10°–85° altitude window.")
    need(real(p.get("moon"),16,180),"Moon separation below 16° including planning margin.")
    need(real(p.get("sun"),-90,-18),"Sky is not dark.")
    need(real(p.get("dec"),-89.9,89.9),"Target too close to a coordinate pole.")
    need(enum(p.get("pier"),(0,1)),"DestinationSideOfPier unavailable.")
    need(real(p.get("ha"),-180,180) and abs(p["ha"]-1.25)>1.0,
         "Within four sidereal minutes of the configured HA +5 min transition. Recheck after the flip window.")
    if s.get("atPark") is False:
        need(enum(s.get("pier"),(0,1)),"Current pier side unavailable.")

def at_open(s):
    need(enum(s.get("shutter"),(0,)),"Open the shutter and confirm it is fully open first.")

def choose(op,s,p=None):
    """Build all resources and actions in order. Shutters are never opened by a slew."""
    connected(s)
    if op=="off":
        need(s.get("slewing") is False and s.get("tracking") is True and s.get("canTrack") is True,
             "Stop tracking requires a stationary tracking mount with CanSetTracking.")
        return ["off"]
    idle(s)
    if op not in PROTECT: observe(s)
    need(s.get("busy") is False,"Camera busy or controller ownership not established.")
    if op in ("open","close","rotate","home","domepark"):
        need(park2(s),"Confirm physical Park 2, AtPark, no motion and tracking off.")
        need(s.get("slaved") is False,"Disable dome slaving first.")
        if op in ("open","close"):
            need(s.get("canShutter") is True,"Driver cannot control the shutter.")
            need(s["shutter"]==(1 if op=="open" else 0),"Shutter already at destination.")
            if op=="open": need(s.get("known") is True,"Home or verify the dome azimuth reference first.")
        elif op=="home": need(s.get("canHome") is True,"Driver does not support homing.")
        elif op=="domepark": need(s.get("canDomePark") is True and s.get("known") is True,"Dome cannot park or is not referenced.")
        else: need(s.get("canRotate") is True and s.get("known") is True,"Dome cannot rotate or is not referenced.")
        return [op]
    if op in ("park","secure"):
        result=[]
        if not park2(s):
            need(s.get("atPark") is False,"Inconsistent parked state. Inspect the physical reference.")
            need(s.get("canPark") is True,"Mount does not report CanPark.")
            need(type(s.get("tracking")) is bool,"Unknown tracking state.")
            need(real(s.get("alt"),-2,90) and real(s.get("az"),0,360),"Unknown mount position.")
            at_open(s)
            result.append("park")
        if op=="secure":
            need(type(s.get("slaved")) is bool,"Dome following state unknown.")
            if s["slaved"]:
                need(s.get("canSlave") is True,"Cannot release slaving.")
                result.append("release")
            if s["shutter"]==0:
                need(s.get("canShutter") is True,"Cannot control shutter.")
                result.append("close")
        need(result,"Already in the requested state. No motion needed.")
        return result
    if op=="release":
        need(s.get("slaved") is True and s.get("canSlave") is True,"Slaving already off or unsupported.")
        need(park2(s),"Park the mount before releasing slaving.")
        return ["release"]
    at_open(s)
    need(s.get("known") is True,"Unknown dome reference. Check home and azimuth.")
    followable(s)
    if op=="follow":
        need(s["slaved"] is False,"Slaving already enabled.")
        need(park2(s),"Set slaving while parked.")
        return ["follow"]
    if op=="unpark":
        need(s.get("canPark") is True,"Require a verified means of return before unpark.")
        need(park2(s) and s.get("canUnpark") is True,"Unpark requires confirmed Park 2 and CanUnpark.")
        need(s["slaved"] is True,"Enable dome following before unpark.")
        return ["unpark"]
    if op=="track":
        need(s.get("canPark") is True,"Park capability unavailable.")
        need(s.get("atPark") is False and s.get("tracking") is False and s.get("canTrack") is True and s["slaved"],
             "Tracking requires unparked mount, tracking off, slaving and CanSetTracking.")
        return ["track"]
    need(op in TARGETS and p is not None,"Unknown action or missing coordinates.")
    check_projection(p,s)
    need(s.get("canPark") is True,"Return-to-park capability unavailable.")
    need(s.get("canSlew") is True,"Asynchronous equatorial slews are unavailable.")
    if op in ("center","recenter"):
        need(s.get("solver") is True,"Commission the local fresh-image solver and its camera ownership first.")
    if op=="recenter":
        need(s.get("tracking") is True and s.get("atPark") is False and s["slaved"] is True,
             "Recenter requires active tracking and slaving. No nominal slew will be issued.")
        need(s["pier"]==p["pier"],"Recenter cannot cross the pier.")
        need(real(s.get("ra"),0,360) and real(s.get("dec"),-90,90)
             and sky.separation((s["ra"],s["dec"]),(p["driverRA"],p["driverDec"]))<=1.0,
             "Current position is more than 1° from the requested field. Use Slew & center.")
        return ["solve"]
    steps=[]
    if not s["slaved"]:
        need(park2(s),"Enable dome following while parked first.")
        steps.append("follow")
    if s.get("atPark") is True:
        need(park2(s) and s.get("canUnpark") is True,"Unconfirmed Park 2 or unpark unsupported.")
        steps.append("unpark")
    else:
        need(s.get("atPark") is False,"Unknown mount park flag.")
    if s.get("tracking") is False:
        need(s.get("canTrack") is True,"Tracking control unavailable.")
        steps.append("track")
    else: need(s.get("tracking") is True,"Tracking status unavailable.")
    return steps+["slew"]+(["solve"] if op=="center" else [])

def verify_step(op,s,arg):
    if op=="open":return enum(s.get("shutter"),(0,)) and s.get("rotating") is False and park2(s)
    if op=="close":return closed(s) and park2(s)
    if op=="park":return park2(s) and s.get("rotating") is False
    if op=="unpark":return s.get("atPark") is False and s.get("slewing") is False and s.get("rotating") is False
    if op in ("follow","release"):return s.get("slaved") is (op=="follow") and s.get("rotating") is False
    if op in ("track","off"):return s.get("tracking") is (op=="track")
    if op=="home":return s.get("home") is True and s.get("rotating") is False
    if op=="domepark":return s.get("domePark") is True and s.get("rotating") is False
    if op=="rotate":return s.get("rotating") is False and real(s.get("domeAz"),0,360) and abs(sky.wrap(s["domeAz"]-arg))<2
    if op=="slew":
        return (s.get("slewing") is False and s.get("rotating") is False and s.get("tracking") is True
          and s.get("slaved") is True and s.get("atPark") is False and s.get("pier")==arg["pier"]
          and real(s.get("ra"),0,360) and real(s.get("dec"),-90,90) and real(s.get("alt"),10,85)
          and sky.separation((s["ra"],s["dec"]),(arg["driverRA"],arg["driverDec"]))<.25)
    if op=="abort_mount":return s.get("slewing") is False
    if op=="abort_dome":return s.get("rotating") is False
    return False

