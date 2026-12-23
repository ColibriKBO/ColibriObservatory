"""Read-only local measurement of an independently operated dome. No command path."""
import math, time, datetime, threading
from mount_check import matches
from feeds import require
from transport import save

DURATION=180
def angle(x):
    return type(x) in (int,float) and math.isfinite(x) and 0<=x<=360
def delta(prev,now):
    return (now-prev+180)%360-180
def holds(e,w):
    reasons=[]
    if e.get('observer') is not True:reasons.append('Continuous ACP sample missing')
    if not matches(e):reasons.append('Park 2, tracking off and idle mount unconfirmed')
    if e.get('dome') is not True or e.get('shutter')!=1:reasons.append('Closed shutter unconfirmed')
    if e.get('slaved') is not False:reasons.append('Slaving enabled or unknown')
    if not angle(e.get('domeAz')) or type(e.get('rotating'))!=bool:reasons.append('Dome position or motion unknown')
    if e.get('canRotate') is not True:reasons.append('Rotation capability unknown')
    if e.get('weatherConnected') is not True or e.get('available') is not True or e.get('safe') is not True:
        reasons.append('ACP weather unsafe or unknown')
    c=w.get('current',{});h=w.get('history',{})
    if (any(r.get('state')!='recent' or r.get('alert')!=0 or r.get('rain')!=0 for r in (c,h))
           or c.get('cloud')!=1 or w.get('flags')):
        reasons.append('Weather file warnings or incomplete data')
    return reasons

class Recorder:
    def __init__(self,base,bird):
        self.base,self.bird=base,bird
        self.lock=threading.RLock()
        self.record=None
        self.active=False
    def begin(self):
        with self.lock:
            require(not self.active,'Recording already in progress.')
            self.started=time.monotonic()
            self.rows=[]
            self.last=None
            self.run=0
            self.motion=False
            self.path=self.base/(self.bird+'-dome-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S-%f')+'.json')
            self.record=dict(start=time.time(),file=self.path.name,count=0,offset=0.,travel=0.,notes=[],
                phase='Waiting for samples',settled=0,baseline=0,complete=False,saveError=False)
            self.active=True
    def brief(self):
        with self.lock:
            if self.record is None:return None
            return dict(self.record,active=self.active,notes=list(self.record['notes']))
    def flag(self,text):
        if text not in self.record['notes']:self.record['notes'].append(text)
    def finish(self,reason='Operator ended recording'):
        with self.lock:
            if not self.active:return
            self.active=False
            r=self.record
            r['end']=time.time()
            r['reason']=reason
            r['complete']=bool(self.motion and r['settled']>=3 and r['baseline']>=5 and not r['notes'])
            r['phase']='Recorded sequence' if r['complete'] else 'Review required' if r['notes'] else 'Incomplete sequence'
            try:save(self.path,dict(format='colibri.dome.trace.1',machine=self.bird,summary=r,samples=self.rows))
            except (OSError,ValueError):r['saveError']=True
    def observe(self,e,w,now):
        with self.lock:
            if not self.active:return
            r=self.record
            if time.monotonic()-self.started>DURATION:
                self.finish('Time limit');return
            if e.get('observer') is not True or not 0<=now-e.get('t',0)<=8:
                self.flag('Telemetry lost')
                self.finish('Sample expired');return
            t=e['t']
            if self.last and self.last['t']==t:return
            if t<r['start']:return
            if self.last and not 0<t-self.last['t']<=5.5:
                self.flag('Sampling gap');self.finish('Clock or feed discontinuity');return
            warnings=holds(e,w)
            for note in warnings:self.flag(note)
            row={k:e.get(k) for k in ('t','atPark','tracking','slewing','alt','az','shutter','slaved','domeAz','rotating','safe','inferred')}
            row['notes']=warnings
            self.rows.append(row);r['count']+=1
            az=e.get('domeAz')
            if e.get('shutter')!=1 or not matches(e) or not angle(az) or type(e.get('rotating'))!=bool:
                self.finish('Mount, shutter or position check failed');return
            if self.last:
                step=delta(self.last['domeAz'],az)
                if abs(step)>=90:
                    self.flag('Ambiguous azimuth change');self.finish('Discontinuous angle');return
                r['offset']+=step;r['travel']+=abs(step)
            else:
                r['firstAz']=az
                step=0
            r['lastAz']=az
            moving=e['rotating'] or abs(step)>.2
            if moving:
                if r['baseline']<5:self.flag('Motion before five stationary samples')
                if warnings:self.flag('Motion with unresolved checks')
                self.motion=True
                r['settled']=0;r['phase']='Motion observed'
            elif self.motion:
                r['settled']+=1;r['phase']='Monitoring stop'
                if r['settled']>=3:
                    if r['travel']<.2:self.flag('No measurable azimuth change')
                    self.finish('Three stationary samples after motion')
            else:
                r['baseline']+=1
                r['phase']='Recording stationary dome' if r['baseline']>=5 else 'Recording baseline'
            self.last=row
