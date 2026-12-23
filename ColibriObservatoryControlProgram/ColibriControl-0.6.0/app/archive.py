"""Local review of older Colibri reports. These records never enter station status."""
import json, csv, math, io, statistics, re, datetime as dt
from plans import BIRDS
from feeds import require

def short(v):
    return 'Unknown' if v is None else str(v)[:140]

def direct(lines):
    seen={'mount':[],'dome':[]}
    ended={}
    release={}
    failures=[]
    bird=None
    for row in lines:
        if not row.strip():continue
        record=json.loads(row)
        k=record['device']
        data=record['result']
        if k=='inventory':
            require(not bird and data['machine'] in BIRDS,'One station run per file.')
            bird=data['machine']
        else:
            require(bird and k in seen,'Expected a direct monitor JSONL with an inventory header.')
            if isinstance(data,dict):
                seen[k].append((record['utc'],data))
                release[k]=False
            elif data=='Released':release[k]=True
            elif data=='Ended':ended[k]=True
            elif isinstance(data,str) and data.startswith('!'):failures.append(k+' '+short(data))
    require(bird,'No station header.')
    items={}
    for k,r in seen.items():
        if not r and k not in ended and k not in release:continue
        items[k+' samples']=len(r)
        if r:
            t,d=r[-1]
            items[k+' last UTC']=short(t)
            items[k+' driver']=short(d.get('Name'))
            items[k+' connected samples']=sum(x.get('Connected') is True for _,x in r)
            fields=['AtPark','Tracking','Slewing','Altitude','Azimuth','CanSlewAsync'] if k=='mount' else ['ShutterStatus','Slaved','CanSlave','Slewing','Azimuth','CanSetAzimuth']
            for key in fields:items[k+' '+key]=short(d.get(key))
        items[k+' release']='Driver reported released' if release.get(k) else 'Unconfirmed'
        items[k+' worker']='Ended' if ended.get(k) else 'No end record'
    items['Errors']=' | '.join(failures[-5:]) or 'None logged'
    return dict(title=bird+' · Direct ASCOM session',items=items)

def analyze(text):
    if not isinstance(text,str) or not 0<len(text)<8000000:raise ValueError('Select one report under 8 MB.')
    t=text.lstrip('\ufeff \t\r\n')
    if t.startswith('{'):
        try:d=json.loads(t)
        except json.JSONDecodeError:return direct(t.splitlines())
        if 'device' in d:return direct([t])
        b=d.get('machine')
        require(b in BIRDS,'Expected an inventory, ACP survey or direct monitor file.')
        if d.get('format')=='colibri.dome.trace.1':
            r=d['summary']
            require(len(d['samples'])==r['count']<=300,'Bad sample count.')
            items={k:short(r.get(k)) for k in ('phase','reason','count','firstAz','lastAz','offset','travel','baseline','settled')}
            items['Observations']=' · '.join(r['notes']) or 'No flags recorded'
            return dict(title=b+' · Dome recording',summary='Historical azimuth measurements only. No movement authorization.',items=items)
        if d.get('format')=='colibri.mount.review.1':
            from mount_check import items
            require(d.get('mode')=='FILES ONLY' and d.get('connectionAttempted') is False,'Expected a file review.')
            try:return dict(title=b+' · Mount file review',summary='File hints cannot confirm active driver settings.',items=items(d))
            except Exception:raise ValueError('Invalid mount review.')
        if d.get('format')=='colibri.survey.2':
            r=d['samples'][-1]
            require(r['bird']==b,'Station mismatch.')
            items={'Samples':len(d['samples']),'Last sample UTC':short(r['utc']),'Version':short(d.get('version'))}
            for k in ['mount','atPark','tracking','slewing','alt','az','slaved','shutter','domeAz','canRotate','canSlave','available','safe']:
                items[k]=short(r.get(k))
            return dict(title=b+' · ACP survey',items=items)
        if d.get('version')=='0.4.1':
            items={'UTC':short(d.get('utc'))}
            for k in ['mount','dome']:items[k]=short(d['drivers'].get(k))+' · '+('registered' if k in d['hosts'] else 'host unavailable')
            for k,v in d['weather'].items():items[short(k)]=short(v)
            return dict(title=b+' · Driver inventory',items=items)
        raise ValueError('Use Overview to open a 0.5.x or 0.6.0 report.')
    return paired(t)

def isotime(t):
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z",t): raise ValueError("Bad UTC")
    return dt.datetime.fromisoformat(t[:-1]+"+00:00")

def paired(text):
    rows=csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    required={"frame","camera_counter","camera_utc","host_receipt_utc","camera_minus_host_ms","gps_locked","gps_error"}
    if not required.issubset(rows.fieldnames or []): raise ValueError("Not a PairedUTC CSV.")
    last=None
    prev=None
    n=unlocked=gps_error=bad=counter=frame=bad_date=0
    flag_mismatch=0
    offsets=[]
    intervals=[]
    for n,row in enumerate(rows,1):
        if n>100000: raise ValueError("Read one run at a time, up to 100,000 rows.")
        try:
            c=int(row["camera_counter"])
            locked=int(row["gps_locked"])
            err=int(row["gps_error"])
            if not 0<=c<=65535 or locked not in (0,1) or err not in (0,1): raise ValueError()
            frame+=int(int(row["frame"])!=n)
            if row.get("gps_control"):
                status=int(row["gps_control"],0)
                flag_mismatch+=int((int(bool(status&64)),status&1)!=(locked,err))
        except (TypeError,ValueError,KeyError) as e: raise ValueError(f"Invalid frame or flags in row {n}.") from e
        unlocked+=1-locked
        gps_error+=err
        if prev is not None and c!=(prev+1)%65536: counter+=1
        prev=c
        try:
            cam=isotime(row["camera_utc"])
            host=isotime(row["host_receipt_utc"])
            off=float(row["camera_minus_host_ms"])
            if not math.isfinite(off): raise ValueError()
            if abs((cam-host).total_seconds())>86400: bad_date+=1
            if last is not None: intervals.append(round((cam-last).total_seconds()*1000,4))
            offsets.append(off)
            last=cam
        except (ValueError,TypeError,OverflowError):
            bad+=1
            last=None
    if not n: raise ValueError("No frame rows.")
    def median(a): return round(statistics.median(a),4) if a else "—"
    return dict(title="Paired UTC · timing audit",summary="Host receipt is later than exposure. Flag counts and offsets do not establish absolute exposure time or synchronization.",
        items={"Rows":n,"Frame index mismatches":frame,"Counter discontinuities":counter,
               "Invalid UTC or offset":bad,"Over one day apart":bad_date,"GPS lock bit clear":unlocked,
               "GPS error bit set":gps_error,"Flag decode mismatch":flag_mismatch,
               "Median cadence (ms)":median(intervals),"Longest interval (ms)":max(intervals,default="—"),
               "Non-increasing UTC":sum(v<=0 for v in intervals),"Median camera − host (ms)":median(offsets)})

