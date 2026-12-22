import os, socket, json, datetime
from pathlib import Path
IDS={'mount':'AstroPhysicsV2.Telescope','dome':'MaxDome.Dome'}

def station():
    name=socket.gethostname().split('.')[0].upper()
    if name not in ('GREENBIRD','REDBIRD','BLUEBIRD') or os.environ.get('COMPUTERNAME','').upper()!=name:
        raise RuntimeError('Run locally on GREENBIRD, REDBIRD or BLUEBIRD. Check computer name.')
    return name
def scan():
    import winreg as w
    hosts={}
    weather={}
    win=Path(os.environ['SystemRoot'])
    wide=bool(os.environ.get('PROCESSOR_ARCHITEW6432')) or '64' in os.environ['PROCESSOR_ARCHITECTURE']
    for bits,flag,folder in [(32,w.KEY_WOW64_32KEY,'SysWOW64' if wide else 'System32'),
                             (64,w.KEY_WOW64_64KEY,'Sysnative' if os.environ.get('PROCESSOR_ARCHITEW6432') else 'System32')]:
        if bits==64 and not wide:continue
        for k,p in IDS.items():
            try:
                with w.OpenKey(w.HKEY_CLASSES_ROOT,p+r'\CLSID',0,w.KEY_READ|flag) as key:
                    if w.QueryValueEx(key,'')[0] and (win/folder/'cscript.exe').exists():
                        hosts.setdefault(k,str(win/folder/'cscript.exe'))
            except OSError:pass
        for kind in ['SafetyMonitor','ObservingConditions']:
            label=f'{kind} {bits}'
            try:
                with w.OpenKey(w.HKEY_LOCAL_MACHINE,'SOFTWARE\\ASCOM\\'+kind+' Drivers',0,w.KEY_READ|flag) as key:
                    weather[label]=[w.EnumKey(key,i) for i in range(w.QueryInfoKey(key)[0])]
            except OSError:weather[label]=None
    weather['desktop']=[p.name for p in (Path.home()/'Desktop').glob('*weather*')]
    return hosts,weather


if __name__=='__main__':
    name=station()
    hosts,weather=scan()
    folder=Path(os.environ['LOCALAPPDATA'])/'ColibriControl04'
    folder.mkdir(exist_ok=True)
    now=datetime.datetime.now(datetime.timezone.utc)
    path=folder/f'{name}-inventory-{now:%Y%m%d-%H%M%S-%f}.json'
    data=dict(machine=name,version='0.4.1',utc=now.isoformat(),drivers=IDS,hosts=hosts,weather=weather)
    path.write_text(json.dumps(data,indent=2),encoding='utf8')
    for k,p in IDS.items():print(p,hosts.get(k,'Registration or script host unavailable'))
    print(name,'INVENTORY COMPLETE - No equipment connections requested.',path,sep='\n')
    os.startfile(str(folder))
