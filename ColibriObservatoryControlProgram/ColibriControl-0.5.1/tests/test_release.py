import unittest, json, time
from unittest.mock import patch
from test_app import TestBase, B, net, core, seed
import archive

class Release(TestBase):
    def test_review(self):
        v=archive.analyze(json.dumps(dict(machine=B,version='0.4.1',drivers={'mount':'test'},hosts={'mount':'found'},weather={})))
        self.assertIn("registered",v['items']['mount'])
        survey=dict(machine=B,format='colibri.survey.2',samples=[dict(utc='2026-12-21',bird=B,slaved=False,safe=False)])
        self.assertEqual(archive.analyze(json.dumps(survey))['items']['safe'],'False')
        events=[dict(device='inventory',result={'machine':B}),dict(device='mount',utc='2026-12-21',result={'Connected':True,'AtPark':True}),dict(device='mount',result='Ended')]
        self.assertEqual(archive.analyze('\n'.join(map(json.dumps,events)))['items']['mount release'],'Unconfirmed')
    def test_pairedutc(self):
        t='frame,camera_counter,camera_utc,host_receipt_utc,camera_minus_host_ms,gps_locked,gps_error\n'
        t+='1,123,2026-12-21T02:10:00.000Z,2026-12-21T02:10:00.300Z,-300,1,0\n'
        t+='2,124,2026-12-21T02:10:00.025Z,2026-12-21T02:10:00.325Z,-300,1,0\n'
        self.assertEqual(archive.analyze(t)['items']['Median cadence (ms)'],25)
    def test_scheduler(self):
        t='=== SCHEDULE BEGIN ===\nname,RA,Dec,JD,b,c,d,e,f,g\nfield5,13.9,45,2461396.5,1,2,3,4,5,6\n=== SCHEDULE END ==='
        end=core.sky.utc(int((2461396.5-2440587.5)*86400)+3600)
        r=core.plan(dict(schedule=t,birds=[B],end=end))
        self.assertEqual(r[0]['job']['runs'],60)
    def test_persistent_pair(self):
        # Only route test traffic over loopback. Use the real profile creator and TLS contexts.
        orig_receiver=net.Receiver
        orig_link=net.Link
        dest=[]
        def receiver(address,peer,b,ctx,src):
            obj=orig_receiver('127.0.0.1','127.0.0.1',b,ctx,src,0)
            dest.append(obj.server_address[1])
            return obj
        def link(b,a,ctx):return orig_link(b,'127.0.0.1',ctx,dest[-1])
        with patch.object(core,'Link',link),patch.object(core,'Receiver',receiver):
            seed(self.base,int(time.time()))
            c,s=net.generate('192.168.1.2',B,'192.168.1.3')
            station=core.App(self.base/'station',B,self.base)
            station.action(dict(action='install',bird=B,profile=s))
            station.close()
            station=core.App(self.base/'station',B,self.base)
            self.addCleanup(station.close)
            self.assertTrue(station.server)
            net.save(self.base/'control'/(B+'.json'),c)
            desk=core.App(self.base/'control')
            self.addCleanup(desk.close)
            limit=time.monotonic()+7
            while not desk.history.get(B) and time.monotonic()<limit:time.sleep(.05)
            self.assertEqual(desk.history[B]['rows'][0][3],-11.95)
            v=desk.snapshot()['peers'][B]['value']
            self.assertEqual(v['wx']['current']['alert'],1)
            self.assertEqual(v['run']['fields'][0]['name'],'field5')
            desk.action(dict(action='forget',bird=B))
            self.assertIsNone(desk.snapshot()['peers'][B]['value'])
