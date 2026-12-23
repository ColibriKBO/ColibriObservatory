"""Passive local mount review. No COM, serial, driver activation or network calls."""
from datetime import datetime, timezone
from pathlib import Path
import json, os, re, time

from feeds import shared, tail, equipment, weather, read_json, clean, require
from inventory import station, scan
from aptrace import transitions

FORMAT='colibri.mount.review.1'
FIELDS=('mount','atPark','tracking','slewing','alt','az','dome','inferred','shutter',
        'rotating','domeAz','slaved','weatherConnected','available','safe')
LIMIT=8*1024*1024
KEYS={
    'Unpark from':('unparkfrom','unparkfromposition','unparkposition','defaultunparkposition'),
    'Park to':('parkto','parktoposition','parkposition','defaultparkposition'),
    'Tracking on unpark':('enablemounttrackingonunpark','enabletrackingonunpark','trackingonunpark',
                          'trackonunpark','starttrackingonunpark','enabletrackonunpark'),
}
def utc(t):
    return datetime.fromtimestamp(t,timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')
def numeric(x):
    return type(x) in (float,int) and 946684800<=x<=4102444800
def matches(e):
    return (e.get('mount') is True and e.get('atPark') is True and e.get('tracking') is False
            and e.get('slewing') is False and type(e.get('alt')) in (int,float)
            and type(e.get('az')) in (int,float) and abs(e['alt'])<=2 and abs(e['az']-90)<=2)
def baseline(e):
    if not isinstance(e,dict) or e.get('source')!='ACP' or not numeric(e.get('t')):return None
    out={key:clean(key,e.get(key)) for key in FIELDS}
    if out['mount'] is not True:
        for k in ('atPark','tracking','slewing','alt','az'):out[k]=None
    if out['dome'] is not True:
        for k in ('shutter','rotating','domeAz','slaved'):out[k]=None
    if out['weatherConnected'] is not True or out['available'] is not True:out['safe']=None
    out.update(t=e['t'],park2=matches(out))
    return out

def archived(path,bird):
    with shared(path) as f:data=f.read(LIMIT+1)
    require(len(data)<=LIMIT,'The selected report exceeds 8 MiB.')
    report=json.loads(data)
    require(report['format']=='colibri.monitor.5' and report['state']['local']==bird,
            'Choose a station report saved on this PC.')
    state=report['state']
    v=state['peers'][bird]['value']
    require(v and v['bird']==bird,'Station mismatch or missing sample.')
    b=baseline(v['eq'])
    require(b and numeric(state['now']) and 0<=state['now']-b['t']<=10,
            'No recent ACP sample at the time of that report.')
    return b

def keyname(text):
    if not isinstance(text,str) or len(text)>80:return None
    norm=re.sub('[ _.-]','',text.lower())
    for label,names in KEYS.items():
        if norm in names:return label
def candidate(val):
    # A file can contain multiple obsolete profiles. Never decode position enums.
    if type(val) not in (str,int,float):return 'unrecognized'
    val=str(val).strip().lower()
    if re.fullmatch(r'-?\d{1,3}(?:\.0)?',val):return 'raw '+val
    if re.fullmatch(r"(?:last ?parked|don'?t ?unpark|park ?[1-5]|true|false|yes|no|on|off|current position)",val):
        return val
    return 'unrecognized'

def settings_entries(data):
    if not data.startswith(b'SQLite format 3\x00'):
        if data.startswith((b'\xff\xfe',b'\xfe\xff')):text=data.decode('utf-16','replace')
        else:text=data.decode('utf-8-sig','replace')
        for line in text.splitlines()[:20000]:
            if len(line)>256:continue
            name,sep,value=line.partition('=')
            if sep and keyname(name):yield keyname(name),candidate(value)
        return
    # Query only a private in-memory copy. Never open the live database with sqlite.
    import sqlite3
    db=sqlite3.connect(':memory:')
    try:
        if not hasattr(db,'deserialize'):raise ValueError('Needs Python 3.11 SQLite support')
        db.deserialize(data)
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA temp_store=MEMORY')
        limit=time.monotonic()+0.8
        db.set_progress_handler(lambda:int(time.monotonic()>limit),500)
        for (tbl,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND sql LIKE 'CREATE TABLE%' LIMIT 50"):
            if not re.fullmatch(r'[a-zA-Z0-9_ ]{1,64}',tbl):continue
            cols=[x[1] for x in db.execute(f'PRAGMA table_info("{tbl}")') if re.fullmatch(r'[a-zA-Z0-9_ ]{1,64}',x[1])]
            key=next((x for x in cols if x.lower() in ('name','key','setting','settingname','keyname','property','parameter')),None)
            val=next((x for x in cols if x.lower() in ('value','settingvalue','keyvalue','data','propertyvalue')),None)
            use=[x for x in cols if keyname(x)]
            if key and val:use.extend([key,val])
            if not use:continue
            query=','.join('substr("'+x+'",1,90)' for x in use)
            for row in db.execute(f'SELECT {query} FROM "{tbl}" LIMIT 2500'):
                fields=dict(zip(use,row))
                if key and val and keyname(fields[key]):yield keyname(fields[key]),candidate(fields[val])
                for k,v in fields.items():
                    if keyname(k):yield keyname(k),candidate(v)
    finally:db.close()

def inspect_files(home):
    # Only fixed vendor locations. Return no raw lines, profile names, paths or identifiers.
    files=[]
    for name in ('Settings.apdb','AP.ini'):
        p=home/name
        try:
            stamp=p.stat()
            row={'file':name,'modified':utc(stamp.st_mtime),'hints':{}}
            if stamp.st_size>LIMIT:raise ValueError()
            if any(Path(str(p)+suffix).exists() for suffix in ('-wal','-journal')):
                row['state']='database has a journal, skipped'
            else:
                with shared(p) as f:data=f.read(LIMIT+1)
                if len(data)>LIMIT or p.stat().st_mtime_ns!=stamp.st_mtime_ns:raise ValueError()
                hits={}
                for label,value in settings_entries(data):hits.setdefault(label,set()).add(value)
                row['hints']={label:sorted(vals)[:6] for label,vals in hits.items()}
                row['state']='file hints only' if hits else 'no recognized fields'
        except FileNotFoundError:continue
        except Exception:row={'file':name,'state':'unreadable, changing or unsupported','hints':{}}
        files.append(row)
    return files

def driver_history(home):
    # Report only exact property / Boolean pairs, never infer commands from prose.
    records=[]
    try:
        paths=[p for folder in (home,home/'Logs') for p in folder.glob('AP_ASCOM_*.log') if p.is_file()]
        for p in sorted(paths,key=lambda p:p.stat().st_mtime,reverse=True)[:3]:
            props=[]
            lines=tail(p,256*1024)
            for line in lines:
                if len(line)>2048:continue
                for m in re.finditer(r'\b(AtPark|Tracking|Slewing|Connected)\s*[:=]\s*(true|false)\b',line,re.I):
                    k=m[1].lower()
                    v=m[2].lower()=='true'
                    props.append((k,v))
            summary={k:sorted(set(v for key,v in props if key==k)) for k in sorted(set(k for k,v in props))}
            records.append(dict(modified=utc(p.stat().st_mtime),mentions=summary,order=transitions(lines)))
    except OSError:pass
    return records

def create(bird,folder,homes,weather_dir,report=None):
    now=time.time()
    try:registered='mount' in scan()[0]
    except Exception:registered=None
    if report is not None:
        b=archived(report,bird)
        origin='saved station report'
    else:
        b=baseline(equipment(folder,bird,now))
        origin='recent ACP file' if b else 'no recent ACP sample'
    wx=weather(weather_dir,now)
    files=[];logs=[]
    for source,home in homes:
        files.extend(dict(x,location=source) for x in inspect_files(home))
        logs.extend(dict(x,location=source) for x in driver_history(home))
    return dict(format=FORMAT,machine=bird,version='0.6.0',utc=utc(now),mode='FILES ONLY',
                driverRegistered=registered,driverFiles=files,logTails=logs,
                origin=origin,acp=b,weatherFile=wx['current']['state'],
                alert=wx['current'].get('alert'),weatherFlags=wx['flags'],
                profileVerified=False,connectionAttempted=False)

def items(d):
    yes=lambda v:'Yes' if v is True else 'No' if v is False else 'Unknown'
    r={'Review UTC':d['utc'],'Mount driver registered':yes(d['driverRegistered']),
       'Active driver settings':'Unverified · no connection attempted','ACP source':d['origin']}
    if d['acp']:
        b=d['acp']
        r.update({'ACP sample':utc(b['t']),'Parked / tracking / slewing':' / '.join(yes(b[k]) for k in ('atPark','tracking','slewing')),
                  'Park 2 estimate':'Consistent' if b['park2'] is True else 'Unconfirmed',
                  'Shutter at sample':{0:'Open',1:'Closed',2:'Opening',3:'Closing',4:'Error'}.get(b['shutter'],'Unknown'),
                  'Dome rotating / slaved':yes(b['rotating'])+' / '+yes(b['slaved']),'ACP Weather.Safe at sample':yes(b['safe'])})
    r['WeatherPlot at review']=d['weatherFile']+' · alert '+str(d['alert'] if d['alert'] is not None else 'unknown')
    r['File notices']=', '.join(d['weatherFlags']) or 'None logged'
    for f in d['driverFiles']:
        title=f['location']+' '+f['file']
        r[title]=f['state']+(' · '+str(f['modified']) if 'modified' in f else '')
        for k,v in f['hints'].items():r[title+' · '+k]=', '.join(v)
    if not d['driverFiles']:r['Driver settings files']='Not found at checked locations'
    for i,f in enumerate(d['logTails']):
        r['Log tail '+str(i+1)+' · '+f['modified']]=', '.join(k+' '+ '/'.join(yes(x) for x in vals) for k,vals in f['mentions'].items()) or 'No recognized Boolean properties'
        if f.get('order'):
            r['File '+str(i+1)+' in reading order']=' > '.join((x['clock'] or '#'+str(x['row']))+' '+x['field']+' '+yes(x['value']) for x in f['order'])
    return r

def run(report=None):
    bird=station()
    base=Path(os.environ['LOCALAPPDATA'])
    folder=base/'ColibriControl05'/'Station'
    folder.mkdir(parents=True,exist_ok=True)
    homes=[('ProgramData',Path(os.environ['ProgramData'])/'Astro-Physics/ASCOM'),
           ('VirtualStore',base/'VirtualStore/ProgramData/Astro-Physics/ASCOM')]
    d=create(bird,folder,homes,Path('D:/Logs/Weather'),report)
    path=folder/(bird+'-mount-review-'+datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S-%f')+'.json')
    with path.open('x',encoding='utf8') as f:json.dump(d,f,ensure_ascii=True,allow_nan=False,indent=2)
    print('\nColibri Control 0.6.0 | '+bird+' | MOUNT REVIEW | FILES ONLY')
    for key,val in items(d).items():print(key+'  |  '+str(val))
    print('File hints and log mentions can be historical. No connection or equipment commands.')
    print('Keep ACP and weather protection in place. No authorization for motion.')
    print('Saved',path)
    print('Share just the mount-review JSON if needed. Do not send the full station folder.')
    return path

if __name__=='__main__':
    import sys
    try:
        if len(sys.argv)>2:raise ValueError('Drop just one station report.')
        run(Path(sys.argv[1]) if len(sys.argv)==2 and sys.argv[1] else None)
    except Exception as e:
        print('Review incomplete. No driver connection attempted.',type(e).__name__,str(e)[:160])
        sys.exit(1)
