"""Local WeatherPlot file viewer. No COM, network, or hardware access."""
from pathlib import Path
from datetime import datetime, timezone
import math, socket, time

ROOT=Path(r'D:\Logs\Weather')
FILES={'WeatherPlot':'weather-current.log','History':'Weather/weather.log','Cloud monitor':'CloudMonitor/current-cloud.log'}

def utc(t):
    return datetime.fromtimestamp(t,timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')

def nums(a):
    n=list(map(float,a))
    if not all(map(math.isfinite,n)):raise ValueError('Non-finite reading')
    return n

def read(name,path):
    with path.open('rb') as f:
        size=f.seek(0,2)
        f.seek(max(0,size-8192))
        rows=f.read(8192).decode('ascii').strip().splitlines()
    if not rows or len(rows[-1])>512:raise ValueError('Empty or oversized record')
    line=rows[-1]
    if name=='WeatherPlot':
        a=line.split()
        if len(a)!=21 or a[2:4]!=['C','K']:raise ValueError('Unexpected WeatherPlot format')
        t=datetime.strptime(' '.join(a[:2]),'%Y-%m-%d %H:%M:%S.%f').timestamp()
        nums(a[4:])
        cloud,rain,alert=map(int,(a[15],a[17],a[20]))
        if alert not in (0,1) or rain not in (0,3) or cloud not in (1,2,3):raise ValueError('Unknown flag')
        desc=f'Cloud flag {cloud}    •    Rain flag {rain}    •    Alert {alert}\nReported sky / ground   {a[4]} / {a[5]} °C    •    Observatory reading {a[6]}'
        return t,desc,alert, bool(rain or cloud>1)
    a=nums(line.split(','))
    if name=='History':
        t,out,h,w,d,r,sky,g,alert,mag=a
        if not 0<=h<=100 or alert not in (0,1):raise ValueError('Check history fields')
        m='unavailable' if mag==-999 else f'{mag:.2f}'
        return t,f'Outside {out:g} °C    •    RH {h:g}%    •    Mean wind {w:g} (raw)    •    Rain {r:g}\nPolaris magnitude {m}    •    Logged alert {int(alert)}',int(alert),r!=0
    t,sky,g=a
    return t,f'Last sensor record only    •    Sky {sky:g} °C    •    Ground {g:g} °C\nSky minus ground {sky-g:+.2f} °C',None,False

def snapshot(root=ROOT,now=None):
    if now is None:now=time.time()
    lines=[];issues=[];alerts=[];flag=None
    for name,rel in FILES.items():
        try:
            t,desc,alert,hazard=read(name,root/rel)
            age=now-t
            stamp=utc(t)
            state='FUTURE' if age < -5 else 'STALE' if age>120 else 'Recent'
            if state!='Recent':issues.append(name+' '+state)
            if alert is not None:alerts.append(alert)
            if name=='WeatherPlot':flag=alert
            if hazard and not alert:issues.append(name+' flag conflict')
            elapsed=f'{age/86400:.1f} days' if abs(age)>=86400 else f'{age:.0f} sec'
            lines.append((name+'   /   '+state,stamp+'    •    Age '+elapsed+'\n'+desc,state!='Recent'))
        except (OSError,ValueError,OverflowError) as e:
            issues.append(name+' unavailable')
            lines.append((name+'   /   UNAVAILABLE',str(e)[:125],True))
    if len(set(alerts))>1:issues.append('Alert mismatch')
    label={1:'ALERT 1',0:'Alert 0',None:'Alert unknown'}[flag]
    return label,issues,lines

def main():
    import tkinter as tk
    app=tk.Tk();app.title('Colibri Weather 0.4.2   |   '+socket.gethostname())
    app.configure(bg='#0c1824')
    def row(size,color,bg='#0c1824'):
        item=tk.Label(app,font=('Segoe UI',size),fg=color,bg=bg,anchor='w',justify='left',wraplength=650,padx=18,pady=6)
        item.pack(fill='x');return item
    row(11,'#86daca').config(text='COLIBRI    /    '+socket.gethostname().upper()+'    /    FILE MONITOR ONLY')
    title=row(18,'#ffc575')
    note=row(11,'#ffcc93')
    cards=[(row(12,'#a1d6fc'),row(11,'#f0f5fc','#162b3e')) for _ in FILES]
    footer=row(10,'#b3c5d5')
    summary=tk.StringVar()
    def copy():
        app.clipboard_clear();app.clipboard_append(summary.get())
    tk.Button(app,text='Copy latest report',command=copy).pack(pady=10)
    def update():
        now=time.time()
        label,issues,lines=snapshot(now=now)
        msg='  |  '.join(issues) or 'Timestamps recent. Sensor validity unverified.'
        title.config(text='WeatherPlot   •   '+label)
        note.config(text=msg)
        for (head,body),(name,desc,bad) in zip(cards,lines):
            head.config(text=name,fg='#ffb086' if bad else '#a1d6fc')
            body.config(text=desc)
        stamp=utc(now)
        footer.config(text=stamp+'    •    Refresh every 5 s    •    No ACP safety decision or shutter protection')
        summary.set('\n'.join([socket.gethostname(),stamp,label,msg]+[n+'\n'+d for n,d,_ in lines]))
        app.after(5000,update)
    update();app.mainloop()

if __name__=='__main__':main()
