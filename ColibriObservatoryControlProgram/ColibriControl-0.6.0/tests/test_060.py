"""Acceptance checks for 0.6 observer, recording and all three isolated links."""
import json,io,unittest,time,threading,queue,sys
from unittest.mock import patch,Mock
from test_app import TestBase,B,net,f,core,seed
from test_mount import sample
import direct,observer,live,commission,archive,aptrace
from pathlib import Path

class Object:
    def __init__(self,**kw):self.kw=kw;self.calls=[]
    def GetIDsOfNames(self,key):return key
    def Invoke(self,name,lcid,mask,result):
        self.calls.append((name,mask))
        if mask!=2:raise AssertionError('Not a property read')
        return self.kw[name]
    def QueryInterface(self,iid):return self

def devices():
    return {'Telescope':Object(Connected=True,AtPark=True,Tracking=False,Slewing=False,Altitude=.34,Azimuth=90.32,RightAscension=3.55),
            'Dome':Object(Slewing=False,ShutterStatus=1,Slaved=True,CanSetShutter=True,CanSlew=True,Azimuth=204.),
            'Weather':Object(Available=True,Safe=False),'Util':Object(WeatherConnected=True,CameraConnected=False)}

class Live(TestBase):
    def test_read_order(self):
        d=devices()
        o=observer.sample(d,'both')
        self.assertTrue(o['inferred'] and o['canRotate'] and o['slaved'] and o['mount'])
        self.assertEqual(o['domeAz'],204.)
        self.assertIs(o['safe'],False)
        self.assertTrue(all(mask==2 for v in d.values() for k,mask in v.calls))
        self.assertNotIn('Unpark',[k for k,mask in d['Telescope'].calls])
    def test_channels(self):
        for key,other in [('mount','Dome'),('dome','Telescope')]:
            d=devices()
            o=observer.sample(d,key)
            self.assertTrue(o[key])
            self.assertEqual(d[other].calls,[])
    def test_unknowns(self):
        d=devices()
        d['Dome'].kw['ShutterStatus']=4
        d['Telescope'].kw['Connected']=False
        d['Weather'].kw['Available']=False
        e=observer.sample(d,'both')
        self.assertNotIn('atPark',e)
        self.assertNotIn('shutter',e)
        self.assertNotIn('safe',e)
        self.assertFalse(e['mount'])
        d['Dome'].kw.update(Connected=True,CanSetAzimuth=False)
        e=observer.sample(d,'both')
        self.assertEqual(e['shutter'],4)
        self.assertIsNone(e['canRotate'])
    def test_assist(self):
        inbox=observer.Inbox(B,'token',Mock())
        d=devices()
        self.assertFalse(inbox.Offer('wrong','token',*d.values()))
        self.assertFalse(inbox.Offer(B,'wrong',*d.values()))
        self.assertTrue(inbox.Offer(B,'token',*d.values()))
        self.assertFalse(inbox.Offer(B,'token',*d.values()))
        self.assertTrue(observer.sample(inbox.data,'mount')['atPark'])
    def test_sanitize(self):
        d=sample(mount=False,weatherConnected=False,extra='x',secret='ignore')
        data=live.normalize(d,'mount',time.time())
        self.assertNotIn('extra',data)
        self.assertNotIn('atPark',data)
        self.assertNotIn('dome',data)
        self.assertIsNone(data['safe'])
    def test_feed_expiry(self):
        m=live.Monitor(B,self.base)
        now=time.time()
        m.data=(time.monotonic(),live.normalize(sample(),'both',now))
        self.assertTrue(m.current(now))
        self.assertIsNone(m.current(now+9))
        self.assertIsNone(m.current(now-1))
        m.data=(time.monotonic()-10,m.data[1])
        self.assertIsNone(m.current(now))
    def test_pump(self):
        m=live.Monitor(B,self.base)
        rows=[dict(kind='ready'),dict(kind='sample',data=sample())]
        p=Mock(stdout=[json.dumps(r).encode() for r in rows],stdin=io.BytesIO())
        with patch.object(m.stop,'wait',return_value=False),self.assertRaisesRegex(RuntimeError,'closed'):m.pump(p)
        self.assertEqual(m.info['count'],1)
        self.assertTrue(m.current(time.time())['observer'])
        m.end()
        self.assertIsNone(m.current(time.time()))
    def test_drop(self):
        m=live.Monitor(B,self.base)
        p=Mock(stdout=[b'{"kind":"ready"}']+[b'{"kind":"sample","data":{}}']*3,stdin=io.BytesIO())
        with patch.object(m.stop,'wait',return_value=False),self.assertRaisesRegex(RuntimeError,'No readable'):m.pump(p)
    def test_station_only(self):
        a=core.App(self.base/'desk')
        self.addCleanup(a.close)
        self.assertRaises(ValueError,a.action,dict(action='readout',bird=B,task='end'))
        s=core.App(self.base/'station',B,self.base)
        self.addCleanup(s.close)
        for q in (dict(bird=B,task='open'),dict(bird='X',task='active'),dict(bird=B,task='record')):
            self.assertRaises(ValueError,s.action,dict(action='readout',**q))
    def test_greenbird_interlock(self):
        s=core.Source('GREENBIRD',self.base,self.base)
        with patch('subprocess.Popen') as proc:
            s.local_driver('mount')
            proc.assert_not_called()
            with patch.object(s.monitor,'busy',return_value=True):s.local_driver('dome')
            proc.assert_not_called()
    def test_dome(self):
        with patch.object(direct,'DEVICE','dome'):
            row=dict(Connected=True,ShutterStatus=1,Slewing=False,Slaved=False,Azimuth=204)
            direct.verify_sample(row)
            for change in [dict(Slaved=True),dict(ShutterStatus=0),dict(Slewing=True),dict(Azimuth='?'),dict(ShutterStatus=True)]:
                self.assertRaises(RuntimeError,direct.verify_sample,dict(row,**change))
    def test_log_order(self):
        e=aptrace.transitions(['12:10:30.500 AtPark=true','AtPark=true Tracking=false','12:10:45 AtPark=false Tracking=true','AtPark=true'])
        self.assertEqual([x['value'] for x in e],[True,False,False,True,True])
        self.assertEqual([x['row'] for x in e],[1,2,3,3,4])
        self.assertEqual(e[0]['clock'],'12:10:30.500')
    def test_three_simultaneous(self):
        apps=[];dest={};pcdir=self.base/'console'
        realR,realL=net.Receiver,net.Link
        def channel(address,peer,b,ctx,src):
            r=realR('127.0.0.1','127.0.0.1',b,ctx,src,0)
            dest[b]=r.server_address[1]
            return r
        def link(b,address,ctx):return realL(b,'127.0.0.1',ctx,dest[b])
        with patch.object(core,'Receiver',channel),patch.object(core,'Link',link):
            for i,b in enumerate(net.BIRDS):
                base=self.base/b
                seed(base,int(time.time()))
                src=base/'run';src.mkdir()
                net.save(src/'acp.json',sample(time.time()-.05,bird=b,domeAz=30+i))
                cs,ss=net.generate('10.0.10.5',b,'10.0.10.'+str(20+i))
                net.save(pcdir/(b+'.json'),cs)
                net.save(src/(b+'.json'),ss)
                a=core.App(src,b,base)
                self.addCleanup(a.close);apps.append(a)
            desk=core.App(pcdir);self.addCleanup(desk.close)
            def wait_for(fn):
                until=time.monotonic()+10
                while time.monotonic()<until:
                    view=desk.snapshot()['peers']
                    if fn(view):return view
                    time.sleep(.08)
                self.fail(str([(b,p['error']) for b,p in view.items()]))
            p=wait_for(lambda v:all(x['value'] and x['value']['eq'].get('dome') for x in v.values()))
            self.assertEqual([p[b]['value']['eq']['domeAz'] for b in net.BIRDS],[30,31,32])
            self.assertRaises(OSError,desk.links[B].ask,'readout')
            apps[0].close()
            p=wait_for(lambda v:v[net.BIRDS[0]]['error'])
            self.assertIsNone(p[net.BIRDS[0]]['value'])
            self.assertTrue(all(p[b]['value'] for b in net.BIRDS[1:]))

class Recording(TestBase):
    def setUp(self):
        super().setUp()
        self.r=commission.Recorder(self.base,B)
        self.r.begin()
        self.n=self.r.record['start']+.1
        self.wx=dict(current=dict(state='recent',alert=0,rain=0,cloud=1),history=dict(state='recent',alert=0,rain=0),flags=[])
    def step(self,a=359,rotating=False,**kw):
        x=sample(self.n,observer=True,slaved=False,canRotate=True,safe=True,domeAz=a,rotating=rotating)
        x.update(kw);self.r.observe(x,self.wx,self.n);self.n+=2
    def test_wrap(self):
        for _ in range(5):self.step()
        self.step(0,True);self.step(2,True)
        for _ in range(3):self.step(2)
        r=self.r.brief()
        self.assertTrue(r['complete']);self.assertFalse(r['active'])
        self.assertEqual((r['travel'],r['offset']),(3,3))
        self.assertIn('Dome recording',archive.analyze(self.r.path.read_text())['title'])
        self.assertEqual(commission.delta(1,359),-2)
    def test_gap(self):
        self.step()
        self.n+=6
        self.step()
        self.assertFalse(self.r.brief()['active'])
        self.assertIn('Sampling gap',self.r.brief()['notes'])
    def test_holds(self):
        self.step(slaved=True,safe=False)
        self.step(10,True,safe=False)
        self.step(shutter=2)
        self.assertFalse(self.r.brief()['active'])
        self.assertFalse(self.r.brief()['complete'])
        self.assertGreaterEqual(len(self.r.brief()['notes']),3)
    def test_no_stale(self):
        self.step()
        self.r.observe({},self.wx,self.n)
        self.assertFalse(self.r.brief()['active'])
        self.assertIn('Telemetry lost',self.r.brief()['notes'])
    def test_repeated(self):
        self.step()
        self.n-=2
        self.step()
        self.assertEqual(self.r.brief()['count'],1)
