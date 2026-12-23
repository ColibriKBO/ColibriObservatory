"""Run with python -m unittest discover -s tests. Test fixtures never access real devices."""
import sys, os, time, json, ssl, socket, datetime, tempfile, unittest, shutil, http.client
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'app'))
import feeds as f, core, start, transport as net

NOW=1797922494
B=net.BIRDS[-1]
ROW='2026-12-22 06:54:54.00 C K   19.0   19.7     16      0  82      0 000 0 0  0001            1 3 1 0 0 0 1'
H='1797922494.2023606,-1.3,82,0,333,0,19.02,20,1,-11.95'
def seed(root,ts=NOW):
    w=root/'Weather'
    for sub in ['CloudMonitor','Weather']:(w/sub).mkdir(parents=True,exist_ok=True)
    stamp=datetime.datetime.fromtimestamp(ts).strftime('%Y-%m-%d %H:%M:%S')
    (w/'weather-current.log').write_text(stamp+ROW[19:])
    (w/'Weather/weather.log').write_text(str(ts)+H[10:])
    (w/'CloudMonitor/current-cloud.log').write_text('1725068836,19.35,19.77\n')
    (root/'ACP').mkdir(exist_ok=True)
    (root/'ACP/20261221-ACP.log').write_text(
    'Mon Dec 21 23:48:43 UTC 2026 INFO: Field Name: field5\n'
    'Mon Dec 21 23:50:02 UTC 2026 INFO: Target Alt/Az is: Alt. =19.13   Az.= 74.82\n'
    'Mon Dec 21 23:53:43 UTC 2026 INFO: Pointing error 580.6 arcsec  RA_sky=-562.6\n'
    'Mon Dec 21 23:54:04 UTC 2026 INFO: Pointing error 9.7 arcsec  RA_sky=1.2\n')
    return w

class TestBase(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup)
        self.base=Path(tmp.name)
        self.w=seed(self.base)
class Files(TestBase):
    def setfeed(self,n):
        return f.weather(self.w,n)
    def test_blue(self):
        w=self.setfeed(NOW)
        self.assertEqual(w['current']['alert'],1)
        self.assertEqual(w['current']['cloud'],3)
        self.assertEqual(w['cloud']['state'],'stale')
        self.assertEqual(w['history']['temp'],-1.3)
        self.assertEqual(w['history']['mag'],-11.95)
        self.assertEqual(w['current']['state'],'recent')
    def test_fallback(self):
        (self.w/'Weather/weather.log').write_text(H.replace('-11.95','-999'))
        self.assertIn('Fallback source unavailable or stale',self.setfeed(NOW)['flags'])
    def test_stale(self):
        self.assertEqual(self.setfeed(NOW+121)['current']['state'],'stale')
        self.assertEqual(self.setfeed(NOW-15)['history']['state'],'future')
    def test_conflict(self):
        (self.w/'weather-current.log').write_text((self.w/'weather-current.log').read_text()[:-1]+'0')
        flags=self.setfeed(NOW)['flags']
        self.assertIn('Alert mismatch',flags)
        self.assertIn('Flag conflict',flags)
        self.assertIn('ACP and WeatherPlot disagree',f.health({'source':'ACP','safe':False},self.setfeed(NOW)))
    def test_bad_rows(self):
        path=self.w/'Weather/weather.log'
        for data in ['',H.replace('82,0','nan,0'),H[:25],H.replace('82,0','110,0')]:
            path.write_text(data)
            self.assertEqual(self.setfeed(NOW)['history']['state'],'invalid')
        path.unlink()
        self.assertEqual(self.setfeed(NOW)['history']['state'],'missing')
    def test_rotation(self):
        folder=self.w/'Weather'
        tr=f.Trends(folder)
        (folder/('weather.log.'+datetime.datetime.fromtimestamp(NOW-86400).strftime('%Y-%m-%d'))).write_text(str(NOW-31)+H[10:]+'\nbad\n'+H)
        self.assertEqual(len(tr.read(NOW)['rows']),2)
        self.assertEqual(tr.rejected,1)
        self.assertEqual(tr.read(NOW+90000)['rows'],[])
    def test_fields(self):
        r=f.last_run(self.base/'ACP')['fields'][0]
        self.assertEqual(r['errors'],[580.6,9.7])
        self.assertEqual(r['altaz'],[19.13,74.82])
        self.assertIsNotNone(r['t'])
    def test_acp(self):
        path=self.base/'acp.json'
        for name,t,expect in [(B,NOW,True),('REDBIRD',NOW,False),(B,NOW-15,False),(B,NOW+5,False)]:
            net.save(path,dict(state='sample',bird=name,t=t,mount=True,atPark=True,dome=True,shutter=1,slaved=False,available=False,safe=True))
            v=f.equipment(self.base,B,NOW)
            self.assertEqual(v.get('source')=='ACP',expect)
            self.assertIsNone(v.get('safe'))
            if expect:self.assertIs(v['slaved'],False)
    def test_native(self):
        path=self.base/'direct.json'
        net.save(path,dict(bird=B,t=NOW,active=True,mount=dict(t=NOW,data={'Connected':True,'RightAscension':4.01,'Tracking':'false'}),
                           dome=dict(t=NOW-10,data={'Connected':True,'ShutterStatus':1})))
        v=f.equipment(self.base,B,NOW)
        self.assertNotIn('shutter',v)
        self.assertEqual(v['ra'],4.01)
        self.assertIsNone(v['tracking'])
        self.assertFalse(f.equipment(self.base,B,NOW+12)['source'])
    def test_planning(self):
        job=dict(name='M31',kind='single',start='2026-12-22T02:00Z',runs=30,ra='00:42:44.3',dec='41:16:09',birds=[B])
        p=core.plan(dict(jobs=[job,job]))
        self.assertIn('Overlapping assignments',p[0]['holds'])
        self.assertAlmostEqual(p[0]['job']['ra'],10.68458,places=4)
        with self.assertRaises(ValueError):core.plan(dict(jobs=[dict(job,ra='24:00:00')]))
        with self.assertRaises(ValueError):core.plan(dict(jobs=[dict(job,kind='occultation')]))
    def test_stale_withheld(self):
        a=core.App(self.base)
        try:
            a.data[B]=(time.monotonic()-20,dict(t=time.time()),None)
            self.assertIsNone(a.snapshot()['peers'][B]['value'])
        finally:a.close()
    def test_browser(self):
        a=core.App(self.base);server=start.serve(a)
        try:
            conn=http.client.HTTPConnection(server.host)
            conn.request("GET","/state")
            self.assertEqual(conn.getresponse().status,403)
            conn.close()
            headers={'X-Colibri':server.token,'Content-Type':'application/json'}
            conn.request('GET','/report',headers=headers)
            r=json.loads(conn.getresponse().read())
            self.assertNotIn('ips',r['state'])
            self.assertNotIn('config',r['state']['peers'][B])
            conn.request('POST','/local','{}',headers)
            self.assertEqual(conn.getresponse().status,403)
            conn.close()
            headers['Origin']='http://'+server.host
            conn.request('POST','/local',json.dumps(dict(action='move',bird=B)),headers)
            self.assertEqual(conn.getresponse().status,400)
            conn.close()
        finally:server.shutdown();server.server_close();a.close()

class Network(TestBase):
    def serve(self,b):
        seed(self.base,int(time.time()))
        src=core.Source(b,self.base,self.base)
        src.refresh()
        c,s=net.generate("192.168.10.4",b,"192.168.10.5")
        ctx=net.tls(c,b,'console')
        server=net.Receiver('127.0.0.1','127.0.0.1',b,net.tls(s,b,'station'),src,0)
        import threading
        threading.Thread(target=server.serve_forever,args=(.05,),daemon=True).start()
        self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        return net.Link(b,'127.0.0.1',ctx,server.server_address[1])
    def test_three(self):
        links={b:self.serve(b) for b in net.BIRDS}
        for bird,link in links.items():
            self.assertEqual(link.ask('status')['bird'],bird)
            self.assertEqual(len(link.ask('history')['rows']),1)
            with self.assertRaises(OSError):link.ask('unknown')
        links[B].ctx=links['GREENBIRD'].ctx
        with self.assertRaises(ssl.SSLError):links[B].ask('status')
    def test_install(self):
        c,s=net.generate('10.9.4.2',B,'10.9.4.7')
        with self.assertRaises(ValueError):net.tls(s,'REDBIRD','station')
        with self.assertRaises(ValueError):net.tls(c,B,'station')
        with self.assertRaises(ValueError):net.generate('10.1.1.1',B,'10.0.20.29')
        with self.assertRaises(ValueError):net.generate('10.1.1.1',B,'8.8.8.8')

if __name__=='__main__':unittest.main()
