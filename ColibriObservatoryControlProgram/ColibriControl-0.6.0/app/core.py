import os,time,threading,sys,socket,ssl,shutil,datetime,json,subprocess
from pathlib import Path
from collections import deque
from feeds import weather,Trends,health,last_run,equipment,require
from inventory import scan,IDS
from transport import BIRDS,BUILD as VERSION,PORT,Receiver,Link,load,save,tls,generate
import sky,plans,readback,live,commission,aptrace

def free(d):
    try:return round(shutil.disk_usage(d).free/2**40,2)
    except OSError:return None

def local_inventory():
    try:
        hosts,w=scan()
        return {**{p:('Registered' if k in hosts else 'Not found') for k,p in IDS.items()},
            **{k:', '.join(v[:12])[:512] if v else 'None found' for k,v in w.items() if k!='desktop'}}
    except (OSError,ImportError,KeyError):return {'ASCOM inventory':'Unavailable'}

class Journal:
    def __init__(self,base):
        self.lock=threading.RLock()
        self.rows=deque(maxlen=160)
        self.file=base/'events.json'
        self.error=False
        if self.file.exists():
            try:
                r=load(self.file)
                if type(r)==list:self.rows.extend(r[:160])
            except (OSError,ValueError):self.error=True
        self.states={}
    def track(self,bird,key,msg):
        with self.lock:
            if self.states.get((bird,key))==msg:return
            self.states[bird,key]=msg
            self.rows.appendleft(dict(bird=bird,t=time.time(),kind=key,text=msg))
            try:save(self.file,list(self.rows));self.error=False
            except OSError:self.error=True
    def observe(self,b,s):
        self.track(b,'Feeds',' · '.join(s['issues']) or 'No file warnings')
        self.track(b,'Equipment',s['eq']['source'] or 'No equipment sample')
        if s.get('observer'):self.track(b,'Observer',s['observer']['state']+' · '+s['observer']['mode'])
        if s.get('trace'):self.track(b,'Dome record',s['trace']['phase'])
        e=s['eq']
        if e.get('source'):
            self.track(b,'Readback','Shutter {} · Parked {} · Tracking {}'.format(
                {0:'open',1:'closed',2:'opening',3:'closing',4:'error'}.get(e.get('shutter'),'unknown'),
                e.get('atPark') if e.get('atPark') is not None else 'unknown',
                e.get('tracking') if e.get('tracking') is not None else 'unknown'))
            self.track(b,'Motion','Slewing {} · Dome rotating {} · Slaved {}'.format(*[e.get(k) if type(e.get(k))==bool else 'unknown' for k in ('slewing','rotating','slaved')]))
        if s.get('run') and s['run']['fields']:
            self.track(b,'Last logged field',s['run']['fields'][-1]['name'])
    def view(self):
        with self.lock:return list(self.rows)

class Source:
    def __init__(self,bird,base,logroot=Path('D:/Logs')):
        self.bird,self.base,self.root=bird,base,logroot
        self.trends=Trends(logroot/'Weather/Weather')
        self.info=local_inventory()
        self.history={}
        self.status={}
        self.slow=-1e6
        self.last_run=None
        self.disk=None
        self.historytime=-1e6
        self.problem=None
        self.direct=None
        self.readback=readback.Session()
        self.monitor=live.Monitor(bird,base)
        self.recorder=commission.Recorder(base,bird)
        self.exclusive=threading.RLock()
        self.logs=[]
    def public(self,key):
        return self.status if key=='status' else self.history

    def heartbeat(self,state):
        f=self.base/'heartbeat.txt'
        temp=f.with_suffix('.new')
        temp.write_text(f'{self.bird}|{time.time()}|{state}',encoding='ascii')
        os.replace(temp,f)
    def refresh(self):
        now=time.time()
        tick=time.monotonic()
        busy=self.direct is not None and self.direct.poll() is None
        try:self.heartbeat("direct" if busy else "observer" if self.monitor.busy() else "monitor")
        except OSError:self.problem="Local heartbeat could not be written."
        else:self.problem=None
        w=weather(self.root/'Weather',now)
        e=equipment(self.base,self.bird,now)
        view=self.monitor.view()
        if view['busy']:
            e=self.monitor.current(time.time()) or {'source':None}
        if busy and e.get('source')=='ACP':e={'source':None}
        self.recorder.observe(e,w,time.time())
        issues=health(e,w)
        if self.problem:issues.append(self.problem)
        if tick-self.slow>=15:
            self.last_run=last_run(self.root/'ACP')
            self.logs=aptrace.local_logs()
            self.disk=free(self.root.parent)
            self.slow=tick
        if tick-self.historytime>=25:
            self.history=dict(t=now,**self.trends.read(now))
            self.historytime=tick
        self.status=dict(bird=self.bird,t=now,wx=w,eq=e,issues=issues,disk=self.disk,inventory=self.info,
                         run=self.last_run,driverWindow=busy,readback=self.readback.observe(self.base,self.bird,e,now),
                         build=VERSION,observer=view,trace=self.recorder.brief(),holds=commission.holds(e,w),
                         apLogs=self.logs)
        return self.status
    def local_readout(self,q):
        with self.exclusive:
            op=q.get('task')
            if op=='end':
                self.recorder.finish('Readout stopped')
                self.monitor.end()
            elif op=='finish':self.recorder.finish()
            elif op=='record':
                e=self.monitor.current(time.time())
                require(self.monitor.mode=='both' and e and e.get('dome') is True and e.get('mount') is True,'Start both ACP feeds and wait for a fresh sample.')
                self.recorder.begin()
            elif op=='channels':
                require(not self.recorder.active,'Finish the recording first.')
                self.monitor.channels(q.get('mode'))
            elif op in ('active','assist'):
                require(self.direct is None or self.direct.poll() is not None,'Close the maintenance diagnostic first.')
                require(not equipment(self.base,self.bird,time.time()).get('source'),'Another readback is active. Let it finish.')
                self.monitor.start(op,q.get('mode'))
            else:raise ValueError('Unknown readout request.')
            return True
    def local_driver(self,device='mount'):
        with self.exclusive:
            if device not in ('mount','dome'):raise ValueError('Unknown device')
            if device=='mount' and self.bird=='GREENBIRD':
                print('Greenbird tracking on unpark is enabled. No direct mount connection in this build.');return
            if self.monitor.busy() or self.recorder.active:
                print('Readout is active. Keep ACP in control.');return
            if self.direct is not None and self.direct.poll() is None:
                print('Driver window already active.');return
            if equipment(self.base,self.bird,time.time()).get('source'):
                print('Equipment readback active. Leave protection in place.');return
            print('Attended maintenance only. Verify parked and closed with site protection in place.')
            self.direct=subprocess.Popen([sys.executable,'-B',str(Path(__file__).with_name('direct.py')),device])

def plan(q):
    jobs=plans.schedule(q['schedule'],q['birds'],q['end']) if q.get('schedule') else plans.validate_many(q['jobs'])
    require(len(jobs)>0,'No targets supplied.')
    results=[]
    for i,p in enumerate(jobs):
        t=sky.epoch(p['start'])
        end=t+p['runs']*60
        a=sky.evaluate(p,t)
        at=[sky.evaluate(p,x) for x in range(t,end+1,60)]
        holds=sorted({s for row in at for s in row['holds']})
        if p.get('until') and end>sky.epoch(p['until']):holds.append('Exceeds hard stop')
        if any(q!=i and sky.epoch(z['start'])<end and sky.epoch(z['start'])+60*z['runs']>t and set(p['birds'])&set(z['birds']) for q,z in enumerate(jobs)):
            holds.append('Overlapping assignments')
        results.append(dict(job=p,alt=a['alt'],az=a['az'],minAlt=min(x['alt'] for x in at),moon=min(x['moon'] for x in at),
           end=sky.utc(end),size=plans.estimate(p),holds=holds,curve=[[t+n*60,x['alt'],x['moon'],x['sun']] for n,x in enumerate(at)] if len(jobs)==1 else []))
    return results

class App:
    def __init__(self,base,bird=None,logroot=Path('D:/Logs')):
        self.bird=bird
        self.base=base
        base.mkdir(parents=True,exist_ok=True,mode=0o700)
        self.export=base/'Transfer'
        self.journal=Journal(base)
        self.node=Source(bird,base,logroot) if bird else None
        self.stop=threading.Event()
        self.server=None
        self.lock=threading.RLock()
        self.config_lock=threading.Lock()
        self.birds=[bird] if bird else list(BIRDS)
        self.links={}
        self.cfg={}
        self.errors={}
        self.data={}
        self.history={}
        self.last={}
        self.recent={}
        self.local_ips=[]
        self.planfile=base/'targets.json'
        self.jobs=[]
        try:self.jobs=plans.validate_many(load(self.planfile))
        except (ValueError,KeyError,TypeError,OSError):pass
        try:self.local_ips=sorted({ip for ip in socket.gethostbyname_ex(socket.gethostname())[2] if not ip.startswith('127.')})
        except OSError:pass
        for b in self.birds:
            f=self.pairfile(b)
            if f.exists():
                try:self.configure(b,load(f),False)
                except Exception as e:
                    self.errors[b]='Pairing inactive. Check PC address and port. '+type(e).__name__
        self.pollers=[threading.Thread(target=self.poll,args=(b,),daemon=True) for b in self.birds]
        for worker in self.pollers:worker.start()
    def pairfile(self,b):
        return self.base/(b+'.json')
    def configure(self,b,d,store=True):
        require(b in self.birds,'Station mismatch.')
        ctx=tls(d,b,'station' if self.bird else 'console')
        if self.bird:
            if self.server:
                self.server.shutdown()
                self.server.server_close()
                self.server=None
            try:srv=Receiver(d['address'],d['console'],b,ctx,self.node)
            except OSError:
                self.errors[b]='Cannot listen. Check the station IP and port.'
                raise ValueError(self.errors[b])
            try:
                if store:save(self.pairfile(b),d)
            except Exception:srv.server_close();raise
            self.server=srv
            threading.Thread(target=srv.serve_forever,args=(.1,),daemon=True).start()
        else:
            if store:save(self.pairfile(b),d)
            with self.lock:
                self.links[b]=Link(b,d['address'],ctx)
                self.data.pop(b,None);self.history.pop(b,None);self.last.pop(b,None)
        with self.lock:
            self.cfg[b]={k:d[k] for k in ('console','address','code','expires')}
            self.errors.pop(b,None)
        self.journal.track(b,'Pairing','Receiver listening' if self.bird else 'Laptop profile loaded')
    def remove(self,b):
        require(b in self.birds,'Unknown station.')
        if self.server:
            self.server.shutdown();self.server.server_close();self.server=None
        self.pairfile(b).unlink(missing_ok=True)
        (self.export/(b+'.colibri')).unlink(missing_ok=True)
        with self.lock:
            for bank in [self.links,self.cfg,self.errors]:bank.pop(b,None)
            if not self.node:
                for bank in [self.history,self.data,self.last]:bank.pop(b,None)
        self.journal.track(b,'Pairing','Removed locally')
    def poll(self,b):
        while not self.stop.is_set():
            link=self.links.get(b)
            if not (self.node or link):
                self.stop.wait(.75);continue
            start=time.monotonic()
            try:
                v=self.node.refresh() if self.node else link.ask('status')
                if self.stop.is_set():return
                require(v and v.get('bird')==b and -5<=time.time()-v['t']<=10,'Feed expired. Check both PC clocks.')
                with self.lock:
                    if self.links.get(b) is not link:continue
                    self.data[b]=(start,v,None)
                    self.last[b]=time.time()
                    self.journal.track(b,'Link','Reading local files' if self.node else 'Connected')
                    self.journal.observe(b,v)
                if self.node:self.history[b]=self.node.history
                elif start-self.recent.get(b,-1000)>25 or b not in self.history:
                    try:
                        series=link.ask('history')
                        if self.links.get(b) is link:
                            self.history[b]=series
                            self.recent[b]=start
                    except Exception:self.history.pop(b,None)
            except Exception as error:
                if self.stop.is_set():return
                msg='Check station, addresses, network and clocks.'
                if isinstance(error,ssl.SSLError):msg='Check both pairing files, expiry and PC clocks.'
                elif isinstance(error,ValueError):msg=str(error)[:96]
                with self.lock:
                    if self.links.get(b) is not link:continue
                    msg=type(error).__name__+' · '+msg
                    self.data[b]=(start,None,msg)
                    self.journal.track(b,'Link',msg)
            self.stop.wait(2.5 if self.data.get(b,(0,None))[1] else 4)

    def snapshot(self):
        with self.lock:
            now=time.time()
            peers={}
            for b in self.birds:
                ts,v,msg=self.data.get(b,(None,None,None))
                if v and (time.monotonic()-ts>10 or not -5<=now-v['t']<=12):v,msg=None,'Station update expired.'
                if v and v['eq'].get('source') and not (-2 if not self.bird else 0)<=now-v['eq']['t']<=(8 if v['eq'].get('observer') else 10):
                    v=dict(v,eq={'source':None},issues=list(v['wx']['flags'])+['Equipment sample expired'],holds=['Equipment sample expired'])
                if v and v.get('observer',{}).get('state') in ('Live','Partial') and not v['eq'].get('observer'):
                    v=dict(v,observer=dict(v['observer'],state='Expired',message='Live values withheld. Check the station.'))
                peers[b]=dict(config=self.cfg.get(b),port=PORT[b],error=msg,setupError=self.errors.get(b),last=self.last.get(b),value=v)
            return dict(version=VERSION,local=self.bird,peers=peers,now=now,ips=self.local_ips,events=self.journal.view(),
                        writeError=self.journal.error,jobs=self.jobs,transfer=str(self.export) if not self.bird else None,
                        listening=bool(self.server),sun=round(sky.horizontal(*sky.sun(now),now)[0],1),lst=round(sky.lst(now)/15,4))
    def action(self,q):
        op=q.get('action')
        if op=='readout':
            require(self.node and q.get('bird')==self.bird,'Local station only.')
            return self.node.local_readout(q)
        if op=='preview':return plan(q)
        if op=='archive':
            import archive
            return archive.analyze(q['text'])
        with self.config_lock:
            if op=='save':
                jobs=plans.validate_many(q['jobs'])
                save(self.planfile,jobs)
                self.jobs=jobs
                return jobs
            if op=='folder' and os.name=='nt':
                path=self.base if self.bird else self.export
                path.mkdir(mode=0o700,exist_ok=True)
                os.startfile(str(path))
                return True
            b=q.get('bird')
            require(b in self.birds,'Select a local station profile.')
            if op=='pair' and not self.bird:
                require(all(k==b or v['address']!=q['address'].strip() for k,v in self.cfg.items()),'Each PC needs a distinct address.')
                client,station=generate(q['console'].strip(),b,q['address'].strip())
                save(self.export/(b+'.colibri'),station)
                self.configure(b,client)
            elif op=='install' and self.bird:
                self.configure(b,q['profile'])
            elif op=='forget':self.remove(b)
            else:raise ValueError('Unknown local action.')
            return True
    def close(self):
        self.stop.set()
        for worker in self.pollers:worker.join(2 if self.node else .3)
        if self.server:self.server.shutdown();self.server.server_close()
        if self.node:
            self.node.recorder.finish('Station closed')
            self.node.monitor.close()
            try:self.node.heartbeat('ended')
            except OSError:pass
