import csv, datetime, json, os, queue, socket, subprocess, threading, time
from pathlib import Path
from urllib.parse import unquote
import tkinter as tk
from tkinter import ttk, messagebox

IDS={'mount':'AstroPhysicsV2.Telescope','dome':'MaxDome.Dome'}
events=queue.Queue()
stop=threading.Event()
from inventory import scan,station
BIRD=station()
def check():
    if station()!=BIRD:raise RuntimeError('Station changed')
    r=subprocess.run([str(Path(os.environ['SystemRoot'])/'System32/tasklist.exe'),'/FO','CSV','/NH'],
        capture_output=True,encoding='mbcs',errors='replace',timeout=5,check=True,creationflags=0x08000000)
    names=[row[0].lower() for row in csv.reader(r.stdout.splitlines()) if row and row[0].lower().endswith('.exe')]
    hits=[n for n in names if n.startswith(('acp','scheduler','apcc','colibrigrab','maxim_dl','maxim dl','phd2','devicehub','poth','ascom.devicehub','flipilot'))]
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
        if stop.is_set():return
        p=subprocess.Popen([host,'//B','//Nologo','//E:JScript',str(Path(__file__).with_name('driver.js'))],
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='ascii',creationflags=0x08000000)
        if stop.is_set():return
        p.stdin.write(BIRD+' '+k+'\n')
        while not stop.is_set():
            start=time.monotonic()
            p.stdin.write('POLL\n')
            p.stdin.flush()
            line=p.stdout.readline().strip()
            if not line:raise RuntimeError('Script ended. Check Windows Script Host and driver.')
            if line.startswith('!'):emit(line);break
            data=parse(line)
            if time.monotonic()-start>6:raise RuntimeError('Slow response discarded')
            if not stop.is_set():events.put((k,start,data))
            if stop.wait(2):break
    except Exception as e:emit('!'+str(e))
    finally:
        if p:
            try:
                p.stdin.write('STOP\n')
                p.stdin.close()
            except OSError:pass
            for line in p.stdout:emit(line.strip())
            p.wait()
        emit('Ended')
def display(d):
    lines=[]
    if 'ShutterStatus' in d:
        v=d['ShutterStatus']
        lines.append('Shutter   '+(['OPEN','CLOSED','OPENING','CLOSING','ERROR'][v] if type(v)==int and 0<=v<=4 else 'UNKNOWN'))
    else:
        a,z=d.get('Altitude'),d.get('Azimuth')
        match=all(type(x) in (int,float) for x in [a,z]) and abs(a)<=2 and abs(z-90)<=2 and d.get('AtPark') is True and d.get('Tracking') is False and d.get('Slewing') is False
        lines.append('Park 2 estimate   '+('consistent' if match else 'unconfirmed'))
    for k,v in d.items():
        if type(v)==float:v=f'{v:.6f}'
        lines.append(f'{k:20} {v}')
    return '\n'.join(lines)
def main():
    import msvcrt
    base=Path(os.environ['LOCALAPPDATA'])
    folder=base/'ColibriControl05'/'Station'
    folder.mkdir(parents=True,exist_ok=True)
    lock=base/'ColibriControl02/Station/instance.lock'
    lock.parent.mkdir(parents=True,exist_ok=True)
    handle=lock.open('a+b')
    handle.seek(0)
    msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
    hosts,weather=scan()
    report=folder/time.strftime(BIRD+'-%Y%m%d-%H%M%S.jsonl',time.gmtime())
    feed=folder/'direct.json'
    shared={}
    released=set()
    def publish(running):
        tmp=feed.with_suffix('.tmp')
        try:
            tmp.write_text(json.dumps(dict(bird=BIRD,active=running,t=time.time(),**shared)),encoding='ascii')
            os.replace(tmp,feed)
        except OSError:pass
    def log(k,x):
        with report.open('a',encoding='utf8') as f:
            f.write(json.dumps(dict(utc=datetime.datetime.now(datetime.timezone.utc).isoformat(),device=k,result=x))+'\n')
    log('inventory',dict(machine=socket.gethostname(),hosts=hosts,weather=weather,drivers=IDS))
    root=tk.Tk()
    root.title('Colibri Control 0.5.0   |   '+BIRD+'   •   Direct ASCOM')
    ttk.Label(root,text='LOCAL DRIVER TEST    •    Monitoring only    •    No opening or motion controls',foreground='#a33914',font=('Segoe UI',12,'bold')).pack(pady=6)
    ttk.Label(root,text='Confirm sole access, parked mount, closed shutter, attended protection and correct driver profiles.').pack()
    bar=ttk.Frame(root);bar.pack(pady=5)
    panel=ttk.Frame(root);panel.pack(fill='both',expand=True)
    selected={};views={};active={};last={};fault=set()
    for k,p in IDS.items():
        frame=ttk.Frame(panel,padding=6);frame.pack(side='left',fill='both',expand=True)
        selected[k]=tk.BooleanVar()
        ttk.Checkbutton(frame,text=p,variable=selected[k],state='normal' if k in hosts else 'disabled').pack()
        views[k]=tk.Text(frame,width=43,height=21,font=('Consolas',10),bg='#102437',fg='#e1efff',wrap='word')
        views[k].pack(fill='both',expand=True)
        views[k].insert('end',hosts.get(k,'Registration or script host unavailable'))
        views[k].config(state='disabled')
    def show(k,s):
        v=views[k];v.config(state='normal');v.delete('1.0','end');v.insert('end',s);v.config(state='disabled')
    status=tk.StringVar(value='Select drivers above their panels. No device connected.')
    ttk.Label(root,textvariable=status).pack()
    confirm=ttk.Entry(bar,width=21);confirm.pack(side='left')
    def start():
        keys=[k for k in hosts if selected[k].get()]
        if not keys or confirm.get()!='CONNECT '+BIRD:return status.set('Select a driver and type CONNECT '+BIRD)
        try:check()
        except Exception as e:return messagebox.showerror('Blocked',str(e))
        button.config(state='disabled')
        publish(True)
        for box in panel.winfo_children():box.winfo_children()[0].config(state='disabled')
        for k in keys:
            active[k]=time.monotonic()
            show(k,'Connecting…')
            threading.Thread(target=worker,args=(k,hosts[k]),daemon=True).start()
        status.set('Polling every 2 seconds. Angles in degrees, RA and sidereal time in hours.')
    button=ttk.Button(bar,text='Connect selected',command=start);button.pack(side='left')
    def halt():
        shared.clear();publish(False)
        stop.set();button.config(state='disabled')
        for k in active:
            if k not in fault:show(k,'Stopping. Awaiting driver release…')
        status.set('Waiting for drivers. Check any errors locally.')
    ttk.Button(bar,text='Stop',command=halt).pack(side='left')
    ttk.Button(bar,text='Open reports',command=lambda:os.startfile(folder)).pack(side='left')
    ttk.Label(root,text='Type CONNECT '+BIRD+' to authorize driver connections.  •  '+report.name).pack(pady=5)
    def tick():
        while not events.empty():
            k,t,x=events.get()
            try:log(k,x)
            except OSError:
                halt();status.set('Report write failed. Stopping.')
            if isinstance(x,dict):
                if not stop.is_set():
                    last[k]=t
                    shared[k]=dict(t=time.time()-(time.monotonic()-t),data=x)
                    publish(True)
                    show(k,time.strftime('%H:%M:%S UTC  |  ',time.gmtime())+display(x))
            elif x=='Ended':
                active.pop(k,None)
                if k not in released and k not in fault:
                    fault.add(k);show(k,'Driver ended without release confirmation. Check locally.');halt()
            elif x=='Released':
                released.add(k)
                if k not in fault:show(k,x)
            elif x.startswith('!'):
                fault.add(k);show(k,x);halt()
            elif k not in fault:show(k,x)
        for k,t in active.items():
            if time.monotonic()-last.get(k,t)>8 and not stop.is_set():
                fault.add(k);show(k,'STALE • Verify connection locally');halt()
        if stop.is_set() and not active:status.set('Session ended. Check panels and report. Relaunch for another session.')
        root.after(250,tick)
    def close():
        if active:halt()
        else:publish(False);root.destroy()
    root.protocol('WM_DELETE_WINDOW',close)
    tick();root.mainloop()
if __name__=='__main__':main()
