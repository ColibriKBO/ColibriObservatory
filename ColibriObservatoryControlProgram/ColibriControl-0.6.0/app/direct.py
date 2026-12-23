import sys, csv, datetime, json, os, queue, subprocess, threading, time
from pathlib import Path
from urllib.parse import unquote
import tkinter as tk
from tkinter import ttk, messagebox

from feeds import equipment, weather
from mount_check import matches
IDS={'mount':'AstroPhysicsV2.Telescope','dome':'MaxDome.Dome'}
DEVICE='mount'
events=queue.Queue()
stop=threading.Event()
from inventory import scan,station
BIRD=None
def verify_sample(data):
    if DEVICE=='dome':
        a=data.get('Azimuth')
        if not (data.get('Connected') is True and type(data.get('ShutterStatus'))==int and data['ShutterStatus']==1
                and data.get('Slewing') is False and data.get('Slaved') is False
                and type(a) in (float,int) and 0<=a<=360):
            raise RuntimeError('Closed shutter, idle, unslaved or azimuth check failed. Check dome locally now.')
        return
    if not matches(dict(mount=data.get('Connected'),atPark=data.get('AtPark'),
                   tracking=data.get('Tracking'),slewing=data.get('Slewing'),
                   alt=data.get('Altitude'),az=data.get('Azimuth'))):
        raise RuntimeError('Park 2 / tracking off / stationary state lost or unknown. Check mount locally now.')

def file_check(folder,weather_dir):
    if equipment(folder,BIRD,time.time()).get('source'):
        raise RuntimeError('Equipment feed still active. Keep ACP protection in place.')
    w=weather(weather_dir,time.time())
    for k in ('current','history'):
        row=w[k]
        if row['state']!='recent' or row.get('alert')!=0 or row.get('rain')!=0:
            raise RuntimeError('Weather files missing, stale, reporting an alert or rain. Leave ACP in control.')
    if w.get('flags') or w['current'].get('cloud')!=1 or abs(w['current']['t']-w['history']['t'])>45:
        raise RuntimeError('Weather flags or timestamps need local review. Leave ACP in control.')

def check():
    if station()!=BIRD:raise RuntimeError('Station changed')
    file_check(Path(os.environ['LOCALAPPDATA'])/'ColibriControl05'/'Station',Path('D:/Logs/Weather'))
    r=subprocess.run([str(Path(os.environ['SystemRoot'])/'System32/tasklist.exe'),'/FO','CSV','/NH'],
        capture_output=True,encoding='mbcs',errors='replace',timeout=5,check=True,creationflags=0x08000000)
    names=[row[0].lower() for row in csv.reader(r.stdout.splitlines()) if row and row[0].lower().endswith('.exe')]
    hits=[n for n in names if n.startswith(('acp','scheduler','apcc','astrophysics','astro-physics','apv2','ap_ascom','skyx','thesky','nina.exe','colibrigrab','maxim_dl','maxim dl','phd2','devicehub','poth','ascom.devicehub','flipilot'))]
    if not names or hits:raise RuntimeError('Cannot verify exclusive access. '+', '.join(hits))
def parse(s):
    def value(v):
        if v.startswith('s'):return unquote(v[1:])
        if v.startswith('?'):return v
        return json.loads(v)
    d={k:value(v) for k,v in (item.split('=',1) for item in s.split('&'))}
    if d.get('Connected') is not True:raise ValueError('Connection unverified')
    return d
def worker(k,host):
    p=None
    def emit(x):events.put((k,time.monotonic(),x))
    try:
        if k!=DEVICE or k not in IDS or (BIRD=='GREENBIRD' and k=='mount'):
            raise RuntimeError('Diagnostic unavailable for this device.')
        if stop.is_set():return
        check()
        if stop.is_set():return
        p=subprocess.Popen([host,'//B','//Nologo','//E:JScript',str(Path(__file__).with_name('driver.js' if k=='mount' else 'dome_reader.js'))],
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='ascii',creationflags=0x08000000)
        if stop.is_set():return
        p.stdin.write(BIRD+' '+k+'\n')
        for count in range(5):
            if stop.is_set():break
            start=time.monotonic()
            p.stdin.write('POLL\n')
            p.stdin.flush()
            line=p.stdout.readline().strip()
            if not line:raise RuntimeError('Script ended. Check Windows Script Host and driver.')
            if line.startswith('!'):emit(line);break
            data=parse(line)
            if time.monotonic()-start>6:raise RuntimeError('Slow response discarded')
            if not stop.is_set():events.put((k,start,data))
            verify_sample(data)
            if count==4 or stop.wait(2):break
    except Exception as e:emit('!'+str(e))
    finally:
        if p:
            try:
                p.stdin.write('STOP\n')
                p.stdin.close()
            except OSError:pass
            for line in p.stdout:emit(line.strip())
            if p.wait()!=0:emit('!Driver process returned an error. Check locally.')
        emit('Ended')
def display(d):
    lines=[]
    try:verify_sample(d);match=True
    except RuntimeError:match=False
    lines.append(('Park 2 estimate   ' if DEVICE=='mount' else 'Closed and idle   ')+('consistent' if match else 'unconfirmed'))
    for k,v in d.items():
        if type(v)==float:v=f'{v:.6f}'
        lines.append(f'{k:20} {v}')
    return '\n'.join(lines)
def main():
    global BIRD,DEVICE
    BIRD=station()
    if len(sys.argv)!=2 or sys.argv[1] not in IDS:raise SystemExit('Start from the station.')
    DEVICE=sys.argv[1]
    if BIRD=='GREENBIRD' and DEVICE=='mount':raise SystemExit('Greenbird auto-tracking profile held.')
    label=DEVICE.upper()
    import msvcrt
    base=Path(os.environ['LOCALAPPDATA'])
    folder=base/'ColibriControl05'/'Station'
    folder.mkdir(parents=True,exist_ok=True)
    lock=base/'ColibriControl02/Station/instance.lock'
    lock.parent.mkdir(parents=True,exist_ok=True)
    handle=lock.open('a+b')
    handle.seek(0)
    msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
    hosts,registered_weather=scan()
    hosts={k:v for k,v in hosts.items() if k==DEVICE}
    report=folder/time.strftime(BIRD+'-%Y%m%d-%H%M%S.jsonl',time.gmtime())
    feed=folder/'direct.json'
    shared={}
    released=set()
    samples=[]
    issues=[]
    def publish(running):
        tmp=feed.with_suffix('.tmp')
        try:
            tmp.write_text(json.dumps(dict(bird=BIRD,active=running,t=time.time(),**shared)),encoding='ascii')
            os.replace(tmp,feed)
        except OSError:pass
    def log(k,x):
        with report.open('a',encoding='utf8') as f:
            f.write(json.dumps(dict(utc=datetime.datetime.now(datetime.timezone.utc).isoformat(),device=k,result=x))+'\n')
    log('inventory',dict(machine=BIRD,hosts=hosts,weather=registered_weather,drivers={DEVICE:IDS[DEVICE]}))
    root=tk.Tk()
    root.title('Colibri Control 0.6.0   |   '+BIRD+'   •   '+label+' only')
    ttk.Label(root,text=label+' ONLY    •    Connection can initialize hardware',foreground='#a33914',font=('Segoe UI',12,'bold')).pack(pady=6)
    ttk.Label(root,text='No motion controls or emergency stop. Do not change the observing profile for this test.').pack()
    gates=[]
    for label in ('I am on site. The shutter is fully closed, the mount physically at Park 2 and the area clear.',
                  'Protection is in place. No other client owns this device. I have a local recovery procedure.',
                  ('I verified that this maintenance profile cannot auto-unpark or start tracking on connection.' if DEVICE=='mount' else
                   'I verified dome startup, shutter interlocks and timeout behavior. Slaving is off.')):
        gate=tk.BooleanVar()
        gates.append(gate)
        ttk.Checkbutton(root,text=label,variable=gate).pack(anchor='w',padx=12)

    bar=ttk.Frame(root);bar.pack(pady=5)
    panel=ttk.Frame(root);panel.pack(fill='both',expand=True)
    selected={};views={};active={};last={};fault=set()
    for k,p in [(DEVICE,IDS[DEVICE])]:
        frame=ttk.Frame(panel,padding=6);frame.pack(side='left',fill='both',expand=True)
        selected[k]=tk.BooleanVar()
        ttk.Checkbutton(frame,text=p,variable=selected[k],state='normal' if k in hosts else 'disabled').pack()
        views[k]=tk.Text(frame,width=65,height=19,font=('Consolas',10),bg='#102437',fg='#e1efff',wrap='word')
        views[k].pack(fill='both',expand=True)
        views[k].insert('end',hosts.get(k,'Registration or script host unavailable'))
        views[k].config(state='disabled')
    def show(k,s):
        v=views[k];v.config(state='normal');v.delete('1.0','end');v.insert('end',s);v.config(state='disabled')
    status=tk.StringVar(value='No connection. Leave unchecked if initialization behavior is uncertain.')
    ttk.Label(root,textvariable=status).pack()
    confirm=ttk.Entry(bar,width=21);confirm.pack(side='left')
    def start():
        keys=[k for k in hosts if selected[k].get()]
        if keys!=[DEVICE] or not all(g.get() for g in gates) or confirm.get()!=label+' '+BIRD:
            return status.set('Check the prerequisites, driver and typed station name. No connection attempted.')
        try:
            check()
            log(DEVICE,'Local operator confirmed maintenance prerequisites')
        except Exception as e:return messagebox.showerror('Blocked',str(e))
        button.config(state='disabled')
        for box in panel.winfo_children():box.winfo_children()[0].config(state='disabled')
        for k in keys:
            active[k]=time.monotonic()
            show(k,'Connecting…')
            threading.Thread(target=worker,args=(k,hosts[k]),daemon=True).start()
        status.set('Polling every 2 seconds. Angles in degrees, RA and sidereal time in hours.')
    button=ttk.Button(bar,text='Read up to 5 samples',command=start);button.pack(side='left')
    def halt():
        shared.clear();publish(False)
        stop.set();button.config(state='disabled')
        for k in active:
            if k not in fault:show(k,'Stopping. Awaiting driver release…')
        status.set('Waiting for drivers. Check any errors locally.')
    ttk.Button(bar,text='End polling',command=halt).pack(side='left')
    ttk.Button(bar,text='Open reports',command=lambda:os.startfile(folder)).pack(side='left')
    ttk.Label(root,text='Type '+label+' '+BIRD+' for local maintenance only.  •  '+report.name).pack(pady=5)
    def tick():
        while not events.empty():
            k,t,x=events.get()
            try:log(k,x)
            except OSError:
                issues.append('Report write failed.');halt()
            if isinstance(x,dict):
                if not stop.is_set():
                    samples.append(x)
                    last[k]=t
                    shared[k]=dict(t=time.time()-(time.monotonic()-t),data=x)
                    publish(True)
                    show(k,time.strftime('%H:%M:%S UTC  |  ',time.gmtime())+display(x))
            elif x=='Ended':
                active.pop(k,None)
                shared.clear();publish(False);stop.set()
                if k not in released and k not in fault:
                    fault.add(k);show(k,'Driver ended without release confirmation. Check locally.');halt()
            elif x=='Released':
                released.add(k)
                if k not in fault:show(k,x+'  |  Historical readback only\n'+(display(samples[-1]) if samples else 'No sample.'))
            elif x.startswith('!'):
                issues.append(x);fault.add(k);show(k,x);halt()
            elif k not in fault:show(k,x)
        for k,t in active.items():
            if time.monotonic()-last.get(k,t)>8 and not stop.is_set():
                fault.add(k);show(k,'STALE • Verify connection locally');halt()
        if stop.is_set() and not active:
            release='Released' if DEVICE in released else 'Release unconfirmed. Check locally.'
            prefix='Review required' if issues or fault else ('Readback complete' if len(samples)==5 else 'Incomplete')
            status.set(f'{prefix}  |  {len(samples)} / 5 samples  |  {release}')
        if issues and issues[0]=='Report write failed.':status.set('Report write failed. Check driver release locally.')
        root.after(250,tick)
    def close():
        if active:halt()
        else:publish(False);root.destroy()
    root.protocol('WM_DELETE_WINDOW',close)
    tick();root.mainloop()
if __name__=='__main__':main()
