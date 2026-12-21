"""Validated plans, RunColibri scheduler import and solver interface."""
import csv
import math
import re
import sky

BIRDS=("GREENBIRD","REDBIRD","BLUEBIRD")
KINDS=("occultation","survey","single","opposition")
DEMO=sky.epoch("2026-12-21T03:00:00Z")
RCD=12583296
RESERVE=2*1024**4
EXAMPLE=dict(name="Survey field 01",kind="survey",ra=88.0,dec=32.5,start=sky.utc(DEMO),runs=36,birds=list(BIRDS))

def number(n):
    if isinstance(n,bool) or not isinstance(n,(str,int,float)) or len(str(n))>50:
        raise ValueError("Expected a number.")
    v=float(n)
    if not math.isfinite(v): raise ValueError("Non-finite number.")
    return v

def coord(v,ra=False):
    if isinstance(v,str) and ":" in v:
        if not re.fullmatch(r"[+-]?\d{1,2}:\d\d:\d\d(\.\d+)?",v.strip()):
            raise ValueError("Use HH:MM:SS or signed DD:MM:SS.")
        d,m,s=map(number,v.strip().lstrip("+-").split(":"))
        if m>=60 or s>=60: raise ValueError("Minutes and seconds must be below 60.")
        x=(d+m/60+s/3600)*(-1 if v.strip().startswith("-") else 1)*(15 if ra else 1)
    else: x=number(v)
    if not ((0<=x<360) if ra else (-90<=x<=90)):
        raise ValueError("RA must be in [0, 360) degrees and Dec in [−90, +90].")
    return x

def normalize(p):
    if not isinstance(p,dict): raise ValueError("A plan must be an object.")
    kind=p.get("kind")
    if kind not in KINDS: raise ValueError("Unknown observation mode.")
    birds=p.get("birds")
    if (not isinstance(birds,list) or not 1<=len(birds)<=3 or
        any(b not in BIRDS for b in birds) or len(set(birds))!=len(birds)):
        raise ValueError("Choose one or more distinct telescopes.")
    if kind=="opposition" and len(birds)!=1:
        raise ValueError("Assign the anti-solar survey to one telescope.")
    name=p.get("name")
    if not isinstance(name,str) or not re.fullmatch(r"[\w][\w .+()/-]{0,63}",name.strip()):
        raise ValueError("Supply a short field name starting with a letter or digit.")
    start=sky.epoch(p.get("start"))
    count=number(p.get("runs"))
    if count!=int(count) or not 1<=count<=900: raise ValueError("Use 1–900 whole science minutes.")
    ra,dec=sky.opposition(start) if kind=="opposition" else (coord(p.get("ra"),True),coord(p.get("dec")))
    plan=dict(name=name.strip(),kind=kind,birds=birds,ra=ra,dec=dec,start=sky.utc(start),runs=int(count))
    if p.get("until"):
        end=sky.epoch(p["until"])
        if end<=start or end>start+86400: raise ValueError("The end must be within a day after the start.")
        plan["until"]=sky.utc(end)
    if kind=="occultation":
        event=sky.epoch(p.get("event"))
        if not start < event < start+count*60: raise ValueError("Event UTC must fall inside the requested window.")
        if p.get("until") and event>=end: raise ValueError("Event falls after the hard stop.")
        plan["event"]=sky.utc(event)
    return plan

def validate_many(plans):
    if not isinstance(plans,list) or len(plans)>100: raise ValueError("Use a list of up to 100 jobs.")
    out=sorted((normalize(p) for p in plans),key=lambda p:(p["start"],KINDS.index(p["kind"])))
    for i,a in enumerate(out):
        for b in out[i+1:]:
            if (a["kind"]==b["kind"]=="occultation" and set(a["birds"])&set(b["birds"]) and
                sky.epoch(b["start"]) < sky.epoch(a["start"])+a["runs"]*60+150):
                raise ValueError("Overlapping occultation reservations on the same telescope.")
    return out

def schedule(text,birds,night_end):
    if not isinstance(text,str): raise ValueError("Paste the scheduler text.")
    begin,end="=== SCHEDULE BEGIN ===","=== SCHEDULE END ==="
    lines=[s.strip() for s in text.splitlines() if s.strip()]
    if lines.count(begin)!=1 or lines.count(end)!=1 or lines.index(begin)>=lines.index(end):
        raise ValueError("Expected one complete SCHEDULE BEGIN / END block.")
    rows=list(csv.reader(lines[lines.index(begin)+1:lines.index(end)],strict=True))
    if not 2<=len(rows)<=101 or len(rows[0])<10: raise ValueError("Expected a header and 1–100 rows with ten columns.")
    headers=[re.sub(r"[^a-z]","",v.lower()) for v in rows[0]]
    if not (headers[1] in ("ra","radeg","radegrees") and headers[2] in ("dec","decdeg","decdegrees") and headers[3] in ("jd","startjd","jdstart")):
        raise ValueError("Expected name, RA degrees, Dec degrees and start JD in the first four columns.")
    parsed=[]
    for i,row in enumerate(rows[1:],1):
        if len(row)<10: raise ValueError(f"Incomplete scheduler row {i}.")
        ra,dec,j,*other=map(number,row[1:10])
        if not 2451544.5<=j<2488069.5: raise ValueError("Julian date outside 2000–2099.")
        start=round((j-2440587.5)*86400)
        if parsed and start<=parsed[-1][0]: raise ValueError("Schedule must be strictly chronological.")
        parsed.append((start,row[0].strip(),ra,dec))
    finish=sky.epoch(night_end)
    jobs=[]
    for i,(t,name,ra,dec) in enumerate(parsed):
        stop=parsed[i+1][0] if i+1<len(parsed) else finish
        jobs.append(dict(kind="survey",name=name,ra=ra,dec=dec,start=sky.utc(t),until=sky.utc(stop),
                         birds=birds,runs=(stop-t)//60))
    return validate_many(jobs)

def pointing(text,exit_code,command_ra,command_dec,target_dec):
    """Parse target minus image offsets (degrees). Never send commands or sync."""
    match=re.fullmatch(r"\s*([+-]?[\d.]+(?:[eE][+-]?\d+)?)\s+([+-]?[\d.]+(?:[eE][+-]?\d+)?)\s*",text.strip().splitlines()[-1] if text.strip() else "")
    if exit_code!=0 or not match: raise ValueError("No unambiguous final solve result.")
    dra,ddec=map(number,match.groups())
    err=math.hypot(dra*math.cos(math.radians(coord(target_dec))),ddec)
    if math.hypot(dra,ddec)>2: raise ValueError("Correction exceeds 2° coordinate bound.")
    return dict(error=err*3600,verified=err*3600<=10,ra=(coord(command_ra,True)+dra)%360,dec=coord(coord(command_dec)+ddec))

def estimate(p):
    count=p["runs"]
    if p["kind"]=="opposition": return (count+20)*(2048**2*2+5760)
    return RCD*(count*2400+ (10 if p["kind"]=="occultation" else 50+10*((count+14)//15)))
