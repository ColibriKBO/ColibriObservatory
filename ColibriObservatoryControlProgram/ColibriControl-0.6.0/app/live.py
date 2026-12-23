"""Station-only observer supervision and strict data expiry. No remote actions."""
import subprocess,sys,time,json,threading,queue,os
from pathlib import Path
from feeds import clean,MOUNT,DOME,require
from observer import CHANNELS,PROGIDS

GLOBAL={'weatherConnected','available','safe','cameraConnected'}
def normalize(d,mode,t):
    require(type(d) is dict and mode in CHANNELS)
    out=dict(source='ACP',t=t,status='Continuous ACP observer',observer=True)
    for group,allowed in [('mount',set(MOUNT.values())),('dome',set(DOME.values())|{'inferred'})]:
        if mode not in (group,'both'):continue
        out[group]=clean(group,d.get(group))
        if out[group] is not True:continue
        for k in allowed:out[k]=clean(k,d.get(k))
        if group=='dome' and out.get('inferred') is True and not (
                out['shutter'] in (0,1,2,3) and out['rotating'] is not None and out['canShutter'] is True):
            for k in allowed:out.pop(k,None)
            out['dome']=None
    for k in GLOBAL:out[k]=clean(k,d.get(k))
    if out['weatherConnected'] is not True or out['available'] is not True:out['safe']=None
    return out

class Monitor:
    def __init__(self,bird,base):
        self.bird,self.base=bird,base
        self.lock=threading.RLock()
        self.thread=None
        self.stop=threading.Event()
        self.mode='both'
        self.entry='active'
        self.data=None
        self.info=dict(state='Off',message='Local file monitoring only.',count=0)
    def busy(self):
        return self.thread is not None and self.thread.is_alive()
    def view(self):
        with self.lock:
            return dict(self.info,mode=self.mode,entry=self.entry,busy=self.busy())
    def current(self,now):
        with self.lock:
            if not self.data or self.stop.is_set():return None
            tick,data=self.data
            if not (0<=time.monotonic()-tick<=8 and 0<=now-data['t']<=8):return None
            return dict(data)
    def start(self,entry,mode):
        with self.lock:
            require(os.name=='nt','The ACP observer requires Windows.')
            require(entry in ('active','assist') and mode in CHANNELS,'Invalid observer settings.')
            require(not self.busy(),'Stop the current readout first.')
            self.entry,self.mode=entry,mode
            self.data=None
            self.info=dict(state='Starting',message='Looking for existing ACP references.',count=0)
            self.stop.clear()
            self.thread=threading.Thread(target=self.run,daemon=True)
            self.thread.start()
    def channels(self,mode):
        with self.lock:
            require(self.busy() and mode in CHANNELS and self.info['state'] in ('Live','Partial','Reading'),'Start a readout first.')
            self.mode=mode
            self.data=None
            self.info.update(state='Reading',message='Waiting for the newly selected feeds.')
    def end(self):
        with self.lock:
            self.stop.set()
            self.data=None
            self.info.update(state='Stopping' if self.busy() else 'Off',message='Ending local property reads.' if self.busy() else 'Readout stopped.')
    def close(self):
        self.end()
        if self.thread:self.thread.join(4)
    def update(self,**kw):
        with self.lock:
            if not self.stop.is_set():self.info.update(kw)
    def run(self):
        child=None;reason='Readout ended.'
        try:
            child=subprocess.Popen([sys.executable,'-B','-u',str(Path(__file__).with_name('observer.py')),self.bird,self.entry],
                stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,creationflags=0x08000000)
            self.pump(child)
        except (ValueError,OSError,RuntimeError,TimeoutError) as exc:
            reason=str(exc)[:160] if isinstance(exc,(RuntimeError,TimeoutError)) else 'Observer unavailable. Check Windows and pywin32.'
        except Exception as exc:reason='Observer failed ('+type(exc).__name__+').'
        finally:
            with self.lock:self.data=None
            if child:
                try:child.stdin.close()
                except OSError:pass
                try:child.wait(timeout=1.5)
                except subprocess.TimeoutExpired:
                    # This is our own read-only worker. Never terminate an equipment server.
                    try:child.terminate();child.wait(timeout=1)
                    except (OSError,subprocess.TimeoutExpired):reason='Reader exit unconfirmed. Check station.'
                try:child.stdout.close()
                except OSError:pass
            with self.lock:
                self.info.update(state='Off' if self.stop.is_set() else 'Unavailable',
                        message='Readout stopped.' if self.stop.is_set() else reason)
    def pump(self,child):
        inbox=queue.Queue()
        def receive():
            try:
                for line in child.stdout:inbox.put(line)
            except (ValueError,OSError):pass
            finally:inbox.put(None)
        threading.Thread(target=receive,daemon=True).start()
        def read():
            deadline=time.monotonic()+7
            while not self.stop.is_set():
                if time.monotonic()>=deadline:raise TimeoutError('ACP read timed out. Values withdrawn. Check the local console.')
                try:line=inbox.get(timeout=.15)
                except queue.Empty:continue
                if not line or len(line)>16384:raise RuntimeError('Observer closed. Inspect the local ACP session.')
                result=json.loads(line)
                if result.get('kind')=='dependency':raise RuntimeError('pywin32 unavailable. See the station setup instructions.')
                if result.get('kind')=='failure':raise RuntimeError('Windows automation unavailable ('+str(result.get('code'))+'). Check ACP and pywin32.')
                return result
            raise RuntimeError('Stopped')
        while True:
            msg=read()
            if msg.get('kind')=='waiting':
                self.update(state='Waiting',message='Run ACP / LinkOnce.js in the idle ACP console on this station within 90 seconds.')
                continue
            self.update(registered=[x for x in msg.get('registered',[]) if x in PROGIDS],
                        running=[x for x in msg.get('running',[]) if 'ACP.'+x in PROGIDS])
            if msg.get('kind')!='ready':
                raise RuntimeError('No active ACP objects found. Try Link once with ACP idle.' if self.entry=='active' else 'Link expired or unavailable. Keep ACP connected. Use a short readback if needed.')
            break
        self.update(state='Reading',message='Waiting for the first readback.')
        lost=0
        while not self.stop.is_set():
            with self.lock:mode=self.mode
            start,t=time.monotonic(),time.time()
            child.stdin.write((mode+'\n').encode('ascii'));child.stdin.flush()
            msg=read()
            if msg.get('kind')!='sample' or time.monotonic()-start>6 or not 0<=time.time()-t<=7:
                raise RuntimeError('Slow or missing sample. Values withdrawn.')
            data=normalize(msg.get('data'),mode,t)
            with self.lock:
                if self.stop.is_set():return
                if mode!=self.mode:continue
                channels=('mount','dome') if mode=='both' else (mode,)
                missing=[k for k in channels if data.get(k) is None]
                lost=lost+1 if len(missing)==len(channels) else 0
                if lost>=3:raise RuntimeError('No readable equipment properties. Check ACP locally or try Link once.')
                self.data=(start,data)
                self.info.update(state='Partial' if missing else 'Live',last=t,count=self.info['count']+1,
                  message=('No readback from '+', '.join(missing)+'.') if missing else 'Reading ACP properties. ACP retains equipment control.')
            if self.stop.wait(max(.25,2.-(time.monotonic()-start))):return
