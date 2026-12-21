import json, sys, tempfile, threading, time, unittest as ut
from pathlib import Path
from types import SimpleNamespace as Device
from unittest.mock import patch
from devices import Native,fields,MOUNT,transform,telescope_command,dome_command,LocalSolve
from bridge import Bridge
from common import DEMO_TIME,BIRDS,Refusal,PRESETS,target
import sky
from site_station import blockers
from sim import Sim

class Direct:
    def __init__(self,obj):self.obj=obj
    def call(self,fn,limit=0):return fn(self.obj)

class Adapters(ut.TestCase):
    def test_telescope_units(self):
        d=Device(Connected=True,RightAscension=6.,SiderealTime=23.5,SiteLatitude=43.19,AtPark=False,Slewing=False,Tracking=True)
        s=fields(d,MOUNT)
        self.assertIsNone(s["canPark"])
        self.assertEqual((s["ra"],s["lst"]),(90.,352.5))
        got=[]
        d.DestinationSideOfPier=lambda a,b:1
        d.SlewToCoordinatesAsync=lambda a,b:got.append((a,b))
        a={"driverRA":87,"driverDec":-12,"pier":1}
        telescope_command(d,"slew",a)
        self.assertEqual(got,[(5.8,-12)])
        with self.assertRaises(Refusal):telescope_command(d,"slew",{**a,"pier":0})
        self.assertEqual(len(got),1)
    def test_transform(self):
        got=[]
        d=Device(SetJ2000=lambda a,b:got.append((a,b)),RATopocentric=5,DECTopocentric=6,
            SetTopocentric=lambda a,b:got.append((a,b)),RAJ2000=2,DecJ2000=4)
        self.assertEqual(transform(d,30,4,DEMO_TIME,False),(75,6))
        self.assertEqual(transform(d,75,6,DEMO_TIME,True),(30,4))
        self.assertEqual(got,[(2,4),(5,6)])
        self.assertEqual(d.JulianDateUTC,sky.jd(DEMO_TIME))
        self.assertFalse(d.Refraction)
    def test_controls(self):
        got=[]
        d=Device(Connected=True,ShutterStatus=1,OpenShutter=lambda:got.append("open"),CloseShutter=lambda:got.append("close"),
             FindHome=lambda:got.append("home"),SlewToAzimuth=lambda az:got.append(az),Park=lambda:got.append("park"))
        for op in ["open","home","rotate","domepark","follow"]:dome_command(d,op,190)
        self.assertTrue(d.Slaved)
        with self.assertRaises(Refusal):dome_command(d,"close",None)
        d.ShutterStatus=0
        dome_command(d,"close",None)
        self.assertEqual(got,["open","home",190.0,"park","close"])
    def test_direct_path_safety(self):
        dev=Native.__new__(Native)
        got=[]
        dev.can_write=False
        dev.devices={"safety":Direct(Device(Connected=True,IsSafe=False)),
            "dome":Direct(Device(Connected=True,ShutterStatus=1,OpenShutter=lambda:got.append("open")))}
        with self.assertRaises(Refusal):dev.act("open")
        dev.can_write=True
        with self.assertRaises(Refusal):dev.act("open")
        self.assertFalse(got)
        dev.devices["safety"].obj.IsSafe=True
        dev.act("open")
        self.assertEqual(got,["open"])
    def test_bridge(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=Bridge(BIRDS[1],False,{},root=Path(tmp))
            self.assertEqual(d.path.name,"acp.txt")
            (d.folder/"ready").touch()
            d.wait_for_acp()
            def worker():
                req=d.folder/"request.txt"
                for _ in range(50):
                    if req.exists():break
                    time.sleep(.015)
                key,_,op,_,_,_=req.read_text().split("|")
                req.unlink()
                path=d.folder/"doc"
                path.write_text(json.dumps({"id":key,"bird":BIRDS[1],"ok":op=="read","cameraConnected":False,"mount":True,"dome":True}))
                path.rename(d.folder/(key+".json"))
            t=threading.Thread(target=worker);t.start()
            with patch("devices.owners",return_value=(False,"Idle")):s=d.read()
            t.join()
            self.assertTrue(s["mount"]);self.assertTrue(blockers(s))
            with self.assertRaises(Refusal):d.act("open")
            with self.assertRaises(Refusal):d.request("open")
            d.finish()
            self.assertTrue((d.folder/"stop").exists())
    def test_local_solver_fresh_image_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp)
            script=base/"astrometry_correction.py"
            cfg=dict(script=str(script),images=str(base),cwd=str(base),python=sys.executable)
            for emit,ok in [(False,False),(True,True)]:
                script.write_text("import sys\n"+
                    "assert 83<float(sys.argv[1])<84 and -6<float(sys.argv[2])<-5\n"+
                    ("open('new.fit','wb').write(b'x'*2880)\n" if emit else "")+"print('0.001 -0.004')\n")
                solver=LocalSolve(cfg,base)
                solver.start(target({**PRESETS[0],"frame":"j2000"}))
                solver.proc.wait(timeout=5)
                if ok:self.assertEqual(solver.result(),(.001,-.004))
                else:
                    with self.assertRaises(Refusal):solver.result()
    def test_frozen_driver_quarantine(self):
        from devices import STA
        import queue
        d=STA.__new__(STA)
        d.q=queue.Queue();d.broken=False;d.thread=threading.current_thread();d.progid="Mock"
        with self.assertRaises(Refusal):d.call(lambda x:x,.01)
        self.assertTrue(d.broken)
        with self.assertRaises(Refusal):d.call(lambda x:x,.01)
        self.assertEqual(d.q.qsize(),1)
