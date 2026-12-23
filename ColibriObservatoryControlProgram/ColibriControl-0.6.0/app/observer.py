"""Child process for an existing local ACP session. Only IDispatch PROPERTYGET.
No class activation, device writes, config changes, COM registration or network listener.
Optional short-lived file moniker for receiving references from ACP's idle console.
"""
import json,os,queue,secrets,sys,threading,time
from pathlib import Path
from feeds import clean, MOUNT, DOME
from inventory import station

CHANNELS=('mount','dome','both')
PROGIDS=('ACP.Application','ACP.Util','ACP.Telescope','ACP.Dome','ACP.Weather')

def raw(obj,attr):
    if obj is None:return None
    try:
        try:disp=obj.GetIDsOfNames(attr)
        except TypeError:disp=obj.GetIDsOfNames(0,attr)
        return obj.Invoke(disp,0,2,True) # DISPATCH_PROPERTYGET only
    except Exception:return None

def dispatch(obj,com):
    if obj is None:return None
    try:return obj.QueryInterface(com.IID_IDispatch)
    except Exception:
        try:return obj._oleobj_.QueryInterface(com.IID_IDispatch)
        except Exception:return None

def active_objects(com):
    import winreg as w,pywintypes
    found={}
    registered=[]
    for prog in PROGIDS:
        for bits in [w.KEY_WOW64_32KEY,w.KEY_WOW64_64KEY]:
            try:
                with w.OpenKey(w.HKEY_CLASSES_ROOT,prog+r'\CLSID',0,w.KEY_READ|bits) as key:
                    cls=w.QueryValueEx(key,'')[0]
                if prog not in registered:registered.append(prog)
                value=dispatch(com.GetActiveObject(pywintypes.IID(cls)),com)
                if value is not None:
                    found[prog[4:]]=value
                    break
            except Exception:pass
    direct=list(found)
    for key,owner,names in [('Util','Application',('Util',)),('Telescope','Application',('Telescope',)),
                            ('Dome','Util',('Dome',)),('Weather','Util',('Weather',)),
                            ('Dome','Application',('Dome',)),('Weather','Application',('Weather',)),
                            ('Telescope','Util',('Telescope','ScriptTelescope'))]:
        if key in found:continue
        for name in names:
            value=dispatch(raw(found.get(owner),name),com)
            if value is not None:
                found[key]=value
                break
    return found,dict(registered=registered,running=direct)

def sample(objects,mode,get=raw):
    out={}
    def take(o,prop,k):
        out[k]=clean(k,get(o,prop))
        return out[k]
    if mode in ('both','mount'):
        obj=objects.get('Telescope')
        if take(obj,'Connected','mount') is True:
            for prop,key in MOUNT.items():
                if key!='mount':take(obj,prop,key)
            if get(obj,'Connected') is not True:
                out={'mount':None}
    if mode in ('both','dome'):
        obj=objects.get('Dome')
        link=take(obj,'Connected','dome')
        if link is not False and obj is not None:
            sh=clean('shutter',get(obj,'ShutterStatus'))
            moving=clean('rotating',get(obj,'Slewing'))
            motor=clean('canShutter',get(obj,'CanSetShutter'))
            inferred=link is None and sh in (0,1,2,3) and moving is not None and motor is True
            if link is True or inferred:
                out.update(dome=True,inferred=inferred,shutter=sh,rotating=moving,canShutter=motor)
                for prop,key in DOME.items():
                    if key not in out:take(obj,prop,key)
                slew=clean('canRotate',get(obj,'CanSlew'))
                if out['canRotate'] is None:out['canRotate']=slew
                elif slew is not None and out['canRotate']!=slew:out['canRotate']=None
                if (clean('shutter',get(obj,'ShutterStatus'))!=sh or get(obj,'Slewing') is not moving
                       or (link is True and get(obj,'Connected') is not True)):
                    for key in list(DOME.values())+['inferred']:out.pop(key,None)
                    out['dome']=None
    u,w=objects.get('Util'),objects.get('Weather')
    take(u,'WeatherConnected','weatherConnected')
    take(w,'Available','available')
    if out['weatherConnected'] is True and out['available'] is True:take(w,'Safe','safe')
    take(u,'CameraConnected','cameraConnected')
    return out

def emit(**obj):
    print(json.dumps(obj,allow_nan=False,separators=(',',':')),flush=True)

class Inbox:
    _public_methods_=['Offer']
    _public_attrs_=[]
    def __init__(self,bird,token,com):
        self.bird,self.token,self.com=bird,token,com
        self.data=None
    def Offer(self,bird,token,mount,dome,weather,util):
        if self.data is not None or bird!=self.bird or token!=self.token:return False
        refs={k:dispatch(v,self.com) for k,v in zip(('Telescope','Dome','Weather','Util'),(mount,dome,weather,util))}
        if refs['Telescope'] is None and refs['Dome'] is None:return False
        self.data=refs
        return True

def handoff(com,bird,inputs):
    from win32com.server.util import wrap
    folder=Path(os.environ['LOCALAPPDATA'])/'ColibriControl05/Station'
    token=secrets.token_hex(24)
    moniker=folder/('observe-'+token+'.colibri-link')
    notice=folder/'link-request.txt'
    sink=Inbox(bird,token,com)
    rot=com.GetRunningObjectTable()
    wrapped=wrap(sink,com.IID_IDispatch)
    moniker.touch(exist_ok=False)
    cookie=None
    try:
        cookie=rot.Register(1,wrapped,com.CreateFileMoniker(str(moniker)))
        notice.write_text(bird+'|'+token+'|'+str(int(time.time())),encoding='ascii')
        until=time.monotonic()+90
        beat=0
        while time.monotonic()<until and inputs.empty():
            com.PumpWaitingMessages()
            if sink.data is not None:return dict(sink.data)
            if time.monotonic()>beat:
                emit(kind='waiting')
                beat=time.monotonic()+1
            time.sleep(.04)
        return {}
    finally:
        if cookie is not None:rot.Revoke(cookie)
        try:
            if token in notice.read_text(encoding='ascii'):notice.unlink()
        except OSError:pass
        moniker.unlink(missing_ok=True)

def input_loop(inputs):
    try:
        for line in sys.stdin:
            inputs.put(line.strip())
    finally:inputs.put('end')

def main():
    if len(sys.argv)!=3 or sys.argv[1]!=station() or sys.argv[2] not in ('active','assist'):return
    try:import pythoncom as com
    except ImportError:
        emit(kind='dependency')
        return
    inputs=queue.Queue()
    threading.Thread(target=input_loop,args=(inputs,),daemon=True).start()
    meta={}
    if sys.argv[2]=='assist':
        objects=handoff(com,sys.argv[1],inputs)
    else:
        objects,meta=active_objects(com)
    if not any(objects.get(k) is not None for k in ('Telescope','Dome')):
        emit(kind='unavailable',**meta)
        return
    emit(kind='ready',**meta)
    while True:
        try:mode=inputs.get(timeout=8)
        except queue.Empty:return
        if mode not in CHANNELS:return
        com.PumpWaitingMessages()
        emit(kind='sample',data=sample(objects,mode))
if __name__=='__main__':
    try:main()
    except Exception as exc:emit(kind='failure',code=type(exc).__name__)
