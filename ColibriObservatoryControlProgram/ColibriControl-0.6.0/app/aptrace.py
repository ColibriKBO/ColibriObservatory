"""Bounded AP debug-log observations. Never used as live state or as an interlock."""
from pathlib import Path
import re,os
from feeds import tail
PROP=re.compile(r'\b(AtPark|Connected|Tracking|Slewing)\s*[:=]\s*(true|false)\b',re.I)
CLOCK=re.compile(r'\b([012]\d:[0-5]\d:[0-5]\d(?:[.,]\d{1,6})?)')
def transitions(lines):
    last={};events=[]
    for n,line in enumerate(lines,1):
        if len(line)>2048:continue
        for m in PROP.finditer(line):
            key=m[1].lower();value=m[2].lower()=='true'
            if last.get(key) is value:continue
            stamp=CLOCK.search(line)
            events.append(dict(row=n,clock=stamp[1] if stamp else None,field=key,
                before=last.get(key),value=value))
            last[key]=value
    return events[-18:]

def ap_logs(folder):
    try:
        paths=[p for group in (folder,folder/'Logs') for p in group.glob('AP_ASCOM_*.log') if p.is_file()]
        output=[]
        for path in sorted(paths,key=lambda p:p.stat().st_mtime_ns,reverse=True)[:3]:
            try:
                t=path.stat().st_mtime
                output.append(dict(t=t,rows=transitions(tail(path,256*1024))))
            except OSError:continue
        return output
    except OSError:return []

def local_logs():
    if not os.environ.get('ProgramData'):return []
    return ap_logs(Path(os.environ['ProgramData'])/'Astro-Physics/ASCOM')
