"""No vendor libraries or hardware. The driver worker tests use only memory streams."""
import io, json, os, sqlite3, time, unittest
from unittest.mock import patch, Mock
from test_app import TestBase,B,NOW,net,f,core
import archive, mount_check as mc, readback, direct

def sample(t=NOW,**overrides):
    row=dict(session=NOW*1000,t=t,state='sample',bird=B,mount=True,atPark=True,tracking=False,
             slewing=False,alt=.348,az=90.325,dome=True,shutter=1,domeAz=204,slaved=True,
             rotating=False,available=True,weatherConnected=True,safe=False)
    row.update(overrides)
    return row

class Review(TestBase):
    def test_dropped(self):
        e=dict(sample(),source='ACP')
        path=self.base/'saved.json'
        state=dict(local=B,now=NOW+1,peers={B:dict(value=dict(bird=B,eq=e))})
        net.save(path,dict(format='colibri.monitor.5',state=state))
        d=mc.create(B,self.base,[],self.w,path)
        self.assertEqual(d['origin'],'saved station report')
        self.assertIs(d['acp']['safe'],False)
        self.assertIs(d['acp']['park2'],True)
        self.assertIs(d['connectionAttempted'],False)
        self.assertEqual(archive.analyze(json.dumps(d))['items']['Shutter at sample'],'Closed')
        self.assertRaises(ValueError,mc.archived,path,'NO')
        state['now']+=15
        net.save(path,dict(format='colibri.monitor.5',state=state))
        self.assertRaises(ValueError,mc.archived,path,B)
    def test_unknown(self):
        for key,v in [('alt',None),('tracking',True),('atPark',1),('slewing',0),('az',181),('mount',False)]:
            b=mc.baseline(dict(sample(**{key:v}),source='ACP'))
            self.assertFalse(b['park2'])
        self.assertIsNone(mc.baseline(dict(sample(),source='ASCOM')))
        self.assertIsNone(mc.baseline(dict(sample(),source='ACP',weatherConnected=None))['safe'])
    def test_no_launch(self):
        with patch.dict(os.environ,LOCALAPPDATA=str(self.base),ProgramData=str(self.base)),patch.object(mc,'station',return_value=B),patch.object(mc,'scan',return_value=({'mount':'test'},{})),patch('subprocess.Popen') as proc,patch('builtins.print'):
            path=mc.run()
            proc.assert_not_called()
            data=json.loads(path.read_text())
            self.assertIsNone(data['acp'])
            self.assertTrue(data['driverRegistered'])
            self.assertFalse(data['profileVerified'])
    def test_ini(self):
        settings=self.base/'AP.ini'
        body=b'[Mount]\r\nTrackOnUnpark=1\r\nUnparkFrom=Last Parked\r\nPassword=secret\r\nOther=ignore'
        settings.write_bytes(body)
        files=mc.inspect_files(self.base)
        self.assertEqual(files[0]['hints']['Tracking on unpark'],['raw 1'])
        self.assertNotIn('secret',json.dumps(files))
        self.assertEqual(settings.read_bytes(),body)
        with patch.object(mc,'shared',side_effect=PermissionError()):
            self.assertIn('unreadable',mc.inspect_files(self.base)[0]['state'])
    @unittest.skipUnless(hasattr(sqlite3.Connection,'deserialize'),'Needs SQLite deserialize')
    def test_database(self):
        path=self.base/'Settings.apdb'
        db=sqlite3.connect(path)
        db.executescript("""CREATE TABLE Settings(Name TEXT,Value TEXT);
          INSERT INTO Settings VALUES('EnableMountTrackingOnUnpark','true'),('TrackOnUnpark','false'),('Other','secret');
          CREATE TABLE Alt (ParkTo TEXT, UnparkFrom TEXT);
          INSERT INTO Alt VALUES('Park 2','Last Parked');""")
        db.close()
        before=path.read_bytes()
        files=mc.inspect_files(self.base)
        self.assertEqual(files[0]['hints']['Tracking on unpark'],['false','true'])
        self.assertEqual(files[0]['hints']['Park to'],['park 2'])
        self.assertNotIn('secret',json.dumps(files))
        self.assertEqual(before,path.read_bytes())
        (self.base/'Settings.apdb-wal').touch()
        self.assertFalse(mc.inspect_files(self.base)[0]['hints'])
    def test_property_mentions(self):
        (self.base/'AP_ASCOM_day.log').write_text("test Tracking = True IP=secret\nTracking: False\nAtPark=true\n")
        v=mc.driver_history(self.base)
        self.assertNotIn('secret',str(v))
        self.assertEqual(v[0]['mentions']['tracking'],[False,True])
    def test_session_counts(self):
        session=readback.Session()
        for idx,t in enumerate([0,0,3,6,9,12,23]):
            net.save(self.base/'acp.json',sample(NOW+t))
            v=session.observe(self.base,B,f.equipment(self.base,B,NOW+t),NOW+t)
        self.assertEqual((v['count'],v['longest'],v['gaps'],v['unsafe']),(6,5,1,6))
        net.save(self.base/'acp.json',sample(NOW+26,shutter=None,tracking=True))
        v=session.observe(self.base,B,f.equipment(self.base,B,NOW+26),NOW+26)
        self.assertEqual((v['streak'],v['closed'],v['park2']),(0,6,6))
        self.assertEqual(session.observe(self.base,B,{},NOW+37)['state'],'Expired')
        net.save(self.base/'acp.json',dict(state='ended',session=NOW*1000,bird=B))
        self.assertEqual(session.observe(self.base,B,{},NOW+37)['state'],'Ended')
    def test_stop(self):
        p=self.base/'readback-stop.txt'
        with patch('readback.time.time',return_value=NOW):
            for row in (sample(NOW-12),sample(NOW+1),sample(session=None),sample(state='ended'),sample(bird='X')):
                net.save(self.base/'acp.json',row)
                self.assertIn('No fresh',readback.request_stop(self.base,B))
                self.assertFalse(p.exists())
            net.save(self.base/'acp.json',sample())
            readback.request_stop(self.base,B)
            self.assertEqual(p.read_text(),B+'|'+str(NOW*1000))
    def test_station_during_acp(self):
        s=core.Source(B,self.base,self.base)
        net.save(self.base/'acp.json',sample(time.time()))
        with patch('subprocess.Popen') as proc:
            s.local_driver();proc.assert_not_called()
    def test_adverse_weather(self):
        with patch('direct.time.time',return_value=NOW):
            self.assertRaises(RuntimeError,direct.file_check,self.base,self.w)
    def test_known_client(self):
        with patch.object(direct,'station',return_value=B),patch.object(direct,'BIRD',B),patch.dict(os.environ,LOCALAPPDATA=str(self.base),SystemRoot=str(self.base)),patch.object(direct,'file_check'),patch('subprocess.run',return_value=Mock(stdout='"ACP.exe","333"')):
            self.assertRaises(RuntimeError,direct.check)
    def exercise(self,k,responses,check_effect=None):
        proc=Mock(stdin=io.StringIO(),stdout=io.StringIO(responses))
        proc.wait.return_value=0
        with patch.object(direct,'BIRD',B),patch.object(direct,'check',side_effect=check_effect),patch.object(direct.stop,'wait',return_value=False),patch('subprocess.Popen',return_value=proc) as started:
            direct.worker(k,'unused')
            rows=[]
            while not direct.events.empty():rows.append(direct.events.get()[2])
            self.assertEqual(rows[-1],'Ended')
            return started.called,rows
    def test_worker(self):
        for kind,error in [('dome',None),('mount',RuntimeError('blocked'))]:
            self.assertFalse(self.exercise(kind,'',error)[0])
        line='Connected=true&AtPark=true&Tracking=false&Slewing=false&Altitude=0.34&Azimuth=90.32\n'
        start,rows=self.exercise('mount',line*5+'Released\n')
        self.assertTrue(start)
        self.assertEqual(sum(isinstance(x,dict) for x in rows),5)
        self.assertEqual(rows[-2],'Released')
        for prop in ['AtPark=?unknown','Tracking=true','Slewing=true','Altitude=5','Azimuth=45']:
            import re
            bad=re.sub(prop.split('=')[0]+r'=[^&\n]+',prop,line)
            _,rows=self.exercise('mount',bad+'Released\n')
            self.assertTrue(rows[1].startswith('!'))
            self.assertEqual(rows[-2],'Released')
