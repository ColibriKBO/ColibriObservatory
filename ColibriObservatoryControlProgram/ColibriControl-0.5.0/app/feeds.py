"""Only local, bounded reads of previously written observatory records."""
import os, time, json, re, math, shutil
from datetime import datetime, timezone
from pathlib import Path

def shared(path):
    if os.name!="nt":
        return path.open('rb')
    import ctypes, msvcrt
    from ctypes import wintypes as wt
    create=ctypes.WinDLL("kernel32",use_last_error=True).CreateFileW
    create.argtypes=[wt.LPCWSTR,wt.DWORD,wt.DWORD,wt.LPVOID,wt.DWORD,wt.DWORD,wt.HANDLE]
    create.restype=wt.HANDLE
    # Existing files, generic read only, share reads, writes and log rotation.
    h=create(str(path),0x80000000,7,None,3,0,None)
    if h==ctypes.c_void_p(-1).value:raise ctypes.WinError(ctypes.get_last_error())
    try: fd=msvcrt.open_osfhandle(h,os.O_RDONLY|os.O_BINARY)
    except OSError:
        ctypes.windll.kernel32.CloseHandle(wt.HANDLE(h))
        raise
    return os.fdopen(fd,'rb')

def tail(path,size=8192):
    with shared(path) as f:
        n=f.seek(0,2)
        start=max(0,n-size)
        f.seek(start)
        data=f.read(size)
    if start:data=data.partition(b'\n')[2]
    return data.decode('ascii','replace').strip().splitlines()

def require(cond,why='Invalid record'):
    if not cond:raise ValueError(why)

def numbers(a):
    out=list(map(float,a))
    require(all(math.isfinite(x) and abs(x)<1e12 for x in out))
    return out

def history_row(line):
    t,out,rh,wind,direction,rain,sky,ground,alert,mag=numbers(line.split(','))
    require(946684800<=t<=4102444800 and -100<=out<=80 and 0<=rh<=100 and wind>=0 and rain>=0 and alert in (0,1))
    return dict(t=t,temp=out,rh=rh,wind=wind,direction=direction,rain=rain,sky=sky,ground=ground,
                alert=int(alert),mag=mag if mag!=-999 else None)

def current_row(line):
    a=line.split()
    require(len(a)==21 and a[2:4]==['C','K'],'Unknown WeatherPlot layout')
    # weatherplot.py writes dt.now(), i.e. local PC time, not necessarily UTC.
    t=datetime.strptime(' '.join(a[:2]),'%Y-%m-%d %H:%M:%S.%f').timestamp()
    values=numbers(a[4:])
    cloud,rain,alert=map(int,(a[15],a[17],a[20]))
    require(cloud in (1,2,3) and rain in (0,3) and alert in (0,1),'Unexpected flag')
    require(0<=values[4]<=100)
    return dict(t=t,sky=values[0],ground=values[1],obs=values[2],wind=values[3],rh=values[4],dew=values[5],
                cloud=cloud,rain=rain,alert=alert)

def cloud_row(line):
    t,sky,ground=numbers(line.split(','))
    require(946684800<=t<=4102444800)
    return dict(t=t,sky=sky,ground=ground,delta=round(sky-ground,2))

def feed(path,parse,now):
    try:
        row=parse(tail(path)[-1])
        age=now-row['t']
        return dict(**row,state='future' if age < -5 else 'stale' if age>120 else 'recent')
    except FileNotFoundError:return dict(state='missing')
    except OSError:return dict(state='unreadable')
    except (IndexError,ValueError,OverflowError):return dict(state='invalid')

def weather(root,now):
    c=feed(root/'weather-current.log',current_row,now)
    h=feed(root/'Weather/weather.log',history_row,now)
    s=feed(root/'CloudMonitor/current-cloud.log',cloud_row,now)
    flags=[]
    for label,r in [('WeatherPlot',c),('History',h),('Cloud file',s)]:
        if r['state']!='recent':flags.append(label+' '+r['state'])
    if c['state']=='recent':
        if c['alert']:flags.append('WeatherPlot alert')
        if c['rain']:flags.append('Rain flag set')
        if c['cloud']>1:flags.append('Cloud flag '+str(c['cloud']))
        if (c['rain'] or c['cloud']>1) and not c['alert']:flags.append('Flag conflict')
    if h['state']=='recent':
        if h['mag'] is None:
            flags.append('Polaris unavailable')
            if s['state']!='recent':flags.append('Fallback source unavailable or stale')
        if h['rain'] and not h['alert']:flags.append('History rain conflict')
        if c['state']=='recent':
            if abs(c['t']-h['t'])>45:flags.append('Weather timestamps differ')
            elif c['alert']!=h['alert']:flags.append('Alert mismatch')
    return dict(current=c,history=h,cloud=s,flags=flags)

class Trends:
    """Bounded, timestamp-based history. Cache until rotation or a file change."""
    def __init__(self,folder):
        self.base=folder
        self.key=None
        self.rows=[]
        self.rejected=0
        self.failures=0
    def read(self,now):
        src=self.base/'weather.log'
        day=datetime.fromtimestamp(now-86400).strftime('%Y-%m-%d')
        sources=[self.base/('weather.log.'+day),src]
        signature=[]
        for f in sources:
            try:
                st=f.stat()
                signature.append((str(f),st.st_size,st.st_mtime_ns))
            except OSError:signature.append(None)
        if signature!=self.key:
            found={}
            self.rejected=self.failures=0
            for path,key in zip(sources,signature):
                if not key:continue
                try:lines=tail(path,512*1024)
                except OSError:
                    self.failures+=1
                    continue
                for line in lines[-4096:]:
                    try:r=history_row(line)
                    except (ValueError,OverflowError):
                        self.rejected+=1
                        continue
                    found[r['t']]=[int(r['t']),r['temp'],r['rh'],r['mag'],r['wind'],r['rain'],r['alert']]
            self.rows=[found[k] for k in sorted(found)]
            self.key=None if self.failures else signature
        data=[v for v in self.rows if now-86400<=v[0]<=now+5][-3600:]
        return dict(rows=data,rejected=self.rejected,failures=self.failures)

def last_run(folder):
    """Expose recognised fields only. No arbitrary log lines leave this machine."""
    try:
        paths=folder.glob('*-ACP.log')
        path=max(paths,key=lambda p:p.stat().st_mtime_ns)
        modified=path.stat().st_mtime
        lines=tail(path,192*1024)
    except (OSError,ValueError):return None
    fields=[]
    for line in lines:
        if len(line)>1024 or 'INFO:' not in line:continue
        stamp=line.split('INFO:')[0].strip()
        try:
            t=datetime.strptime(stamp,'%a %b %d %H:%M:%S UTC %Y').replace(tzinfo=timezone.utc).timestamp()
        except ValueError:t=None
        f=re.search(r'INFO:\s*Field Name:\s*([A-Za-z0-9_.+ -]{1,56})\s*$',line)
        if f:fields.append(dict(name=f[1].strip(),t=t,errors=[]))
        if not fields:continue
        e=re.search(r'INFO:\s*Pointing error\s+(\d{1,7}(?:\.\d{1,6})?)\s+arcsec',line)
        if e:
            fields[-1]['errors'].append(float(e[1]))
            fields[-1]['errors']=fields[-1]['errors'][-10:]
        a=re.search(r'Target Alt/Az is:\s*Alt\.\s*=\s*([-\d.]{1,10})\s+Az\.\s*=\s*([-\d.]{1,10})',line)
        if a:
            try:fields[-1]['altaz']=numbers(a.groups())
            except ValueError:pass
    return dict(modified=modified,fields=fields[-8:])

def read_json(path):
    with shared(path) as f:b=f.read(16385)
    require(len(b)<=16384)
    return json.loads(b)

MOUNT=dict(Connected='mount',AtPark='atPark',Slewing='slewing',Tracking='tracking',Altitude='alt',Azimuth='az',RightAscension='ra',Declination='dec',SideOfPier='pier',CanSlewAsync='canSlew',CanPark='canPark',CanUnpark='canUnpark')
DOME=dict(Connected='dome',ShutterStatus='shutter',Azimuth='domeAz',AtPark='domePark',AtHome='home',Slewing='rotating',Slaved='slaved',CanSlave='canSlave',CanSetAzimuth='canRotate',CanSetShutter='canShutter')
LIMITS=dict(alt=(-90,90),az=(0,360),domeAz=(0,360),ra=(0,24),dec=(-90,90),pier=(-1,1),shutter=(0,4))

def clean(key,v):
    if key not in LIMITS:return v if type(v)==bool else None
    a,b=LIMITS[key]
    if type(v) not in (float,int) or not a<=v<=b:return None
    if key in ('shutter','pier') and type(v)!=int:return None
    return v

def equipment(local,bird,now):
    out={'source':None}
    try:
        d=read_json(local/'direct.json')
        require(d['bird']==bird and 0<=now-d['t']<=9)
        if d['active']:
            out=dict(source='ASCOM',t=d['t'],status='Connecting or no recent sample')
            for label,keys in [('mount',MOUNT),('dome',DOME)]:
                if label not in d:continue
                item=d[label]
                if 0<=now-item['t']<=8 and item['data'].get('Connected') is True:
                    out.update({v:clean(v,item['data'].get(k)) for k,v in keys.items()})
                    out['t']=min(item['t'],out['t'])
                    out['status']='Direct driver sample'
            return out
    except (OSError,LookupError,TypeError,ValueError,AttributeError,RecursionError):pass
    try:
        d=read_json(local/'acp.json')
        require(d['bird']==bird and d['state']=='sample' and 0<=now-d['t']<=10)
        out=dict(source='ACP',t=d['t'],status='ACP sample')
        for key in set(MOUNT.values())|set(DOME.values())|{'safe','available','weatherConnected','cameraConnected','inferred'}:
            out[key]=clean(key,d.get(key))
        if out['mount'] is not True:
            for k in MOUNT.values():
                if k!='mount':out[k]=None
        if out['dome'] is not True:
            for k in DOME.values():
                if k!='dome':out[k]=None
        if out['weatherConnected'] is not True or out['available'] is not True:out['safe']=None
    except (OSError,LookupError,TypeError,ValueError,RecursionError):pass
    return out

def health(e,w):
    flags=list(w['flags'])
    if e.get('source'):
        if e.get('shutter')==4:flags.append('Shutter error')
        if e['source']=='ACP':
            if e.get('safe') is False:flags.append('ACP reports unsafe')
            if e.get('safe') is None:flags.append('ACP weather unknown')
            c=w['current']
            if c['state']=='recent' and e.get('safe') is not None and c['alert']==int(e['safe']):
                flags.append('ACP and WeatherPlot disagree')
    return flags
