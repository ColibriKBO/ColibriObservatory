"""Loopback only. All hardware is replaced with in-memory objects."""
import json, tempfile, time, threading, unittest as ut, urllib.request as http, urllib.error, re
from contextlib import ExitStack
from pathlib import Path
from console import serve,trial_links
from station import Node
from common import BIRDS,PRESETS,Refusal
from sim import Sim
from wire import Link,Receiver,Fleet,context,provision,ipv4

LOCAL="127.0.0.1"
def thread(fn):threading.Thread(target=fn,daemon=True).start()
def wait(fn,t=10):
    end=time.monotonic()+t
    while time.monotonic()<end:
        if fn():return
        time.sleep(.1)
    raise AssertionError("Condition did not become true.")

class Network(ut.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.stack=ExitStack()
        cls.addClassCleanup(cls.stack.close)
        cls.root=Path(cls.stack.enter_context(tempfile.TemporaryDirectory()))
        cls.links=trial_links(cls.stack,cls.root,.04)
        cls.fleet=Fleet(cls.links,True)
        cls.stack.callback(cls.fleet.close)
        cls.srv=cls.stack.enter_context(serve(cls.fleet))
        thread(cls.srv.serve_forever)
        cls.stack.callback(cls.srv.shutdown)
        cls.url="http://"+cls.srv.host
        wait(lambda:all(x["ok"] for x in cls.fleet.snapshot()["birds"].values()))
    def setUp(self):
        self.fleet.api(dict(action="reset",birds=list(BIRDS)))
        self.fleet.snapshot()
    def query(self,b):
        return self.links[b].ask({"verb":"status","watch":True})["value"]
    def review(self,birds,op="open"):
        return self.fleet.api({"action":"review","birds":birds,"command":{"op":op,"target":{**PRESETS[0],"frame":"j2000"}}})
    def issue(self,birds,op="open"):
        r=self.review(birds,op)
        self.assertIn("id",r)
        result=self.fleet.api({"action":"commit","id":r["id"],"confirm":r["phrase"]})
        self.assertTrue(all(v["ok"] for v in result.values()),result)
        wait(lambda:all(not self.query(b)["active"] for b in birds))
        self.assertTrue(all(self.query(b)["result"] for b in birds))
        return r
    def test_independent(self):
        b=list(BIRDS[::2])
        self.issue(b)
        self.assertEqual([self.query(x)["sample"]["shutter"] for x in BIRDS],[0,1,0])
        self.issue(b[1:],"center")
        self.assertEqual([self.query(x)["sample"]["tracking"] for x in BIRDS],[False,False,True])
        self.assertLess(self.query(b[1])["residual"],10)
        self.issue(b,"secure")
        self.assertTrue(all(self.query(x)["sample"]["closed"] for x in BIRDS))
    def test_one_refusal_blocks_group_review(self):
        self.fleet.api(dict(action="fault",birds=[BIRDS[1]],fault="weather"))
        r=self.review(list(BIRDS))
        self.assertNotIn("id",r)
        self.assertFalse(r["results"][BIRDS[1]]["ok"])
        self.assertTrue(all(self.query(x)["sample"]["closed"] for x in BIRDS))
    def test_all_shutter_commands(self):
        self.issue(list(BIRDS))
        self.assertTrue(all(self.query(x)["sample"]["shutter"]==0 for x in BIRDS))
        self.issue(list(BIRDS),"close")
    def test_replay(self):
        r=self.issue([BIRDS[0]])
        with self.assertRaises(Refusal):self.fleet.api(dict(action="commit",id=r["id"],confirm=r["phrase"]))
    def test_mismatch(self):
        r=self.review(list(BIRDS))
        with self.assertRaises(Refusal):self.fleet.api(dict(action="commit",id=r["id"],confirm="different"))
        self.assertTrue(all(self.query(x)["sample"]["closed"] for x in BIRDS))
    def test_no_overwrite(self):
        for group in ([],[BIRDS[1]]*2,["UNKNOWN"]):
            with self.assertRaises(Refusal):self.review(group)
    def test_outcome_race_is_per_station(self):
        r=self.review(list(BIRDS))
        self.fleet.api(dict(action="fault",birds=[BIRDS[1]],fault="weather"))
        v=self.fleet.api(dict(action="commit",id=r["id"],confirm=r["phrase"]))
        self.assertEqual([v[b]["ok"] for b in BIRDS],[True,False,True])
        wait(lambda:all(not self.query(b)["active"] for b in BIRDS))
        self.assertEqual([self.query(x)["sample"]["shutter"] for x in BIRDS],[0,1,0])
    def test_http_post_protection(self):
        doc=http.urlopen(self.url).read().decode()
        token=re.search('name="token" content="(.*?)"',doc)[1]
        body=json.dumps(dict(action="review",birds=[BIRDS[0]],command={"op":"open"})).encode()
        hdr={"Content-Type":"application/json","Origin":self.url,"X-Colibri":token}
        for bad in ({"Origin":"https://example.invalid"},{"Host":"other.invalid"},{"X-Colibri":"0"},{"Sec-Fetch-Site":"cross-site"},{"Content-Type":"text/plain"}):
            with self.assertRaises(urllib.error.HTTPError) as err:
                http.urlopen(http.Request(self.url+"/api",data=body,headers={**hdr,**bad}))
            self.assertEqual(err.exception.code,403)
        with self.assertRaises(urllib.error.HTTPError):http.urlopen(self.url+"/state")
        self.assertIn("id",json.load(http.urlopen(http.Request(self.url+"/api",data=body,headers=hdr))))
        self.assertTrue(json.load(http.urlopen(http.Request(self.url+"/state",headers=hdr)))["trial"])
    def test_offline_others_still_available(self):
        from wire import Link
        saved=self.links[BIRDS[0]]
        try:
            self.links[BIRDS[0]]=Link(BIRDS[0],LOCAL,saved.port,key="incorrect",trial=True)
            self.assertNotIn("id",self.review(list(BIRDS)))
            self.assertIn("id",self.review(list(BIRDS[1:])))
        finally:self.links[BIRDS[0]]=saved

class Pairing(ut.TestCase):
    def test_addresses(self):
        for p in ("10.0.20.42","10.0.20.29","0.0.0.0","8.8.8.8"):
            with self.assertRaises(Refusal):ipv4(p)
        self.assertEqual(ipv4("10.20.1.61"),"10.20.1.61")
    def test_plaintext_rejected(self):
        with self.assertRaises(Refusal):Link(BIRDS[0],LOCAL,1)
    def test_mutual_tls(self):
        try:import cryptography
        except ImportError:self.skipTest("cryptography optional")
        with ExitStack() as stack:
            root=Path(stack.enter_context(tempfile.TemporaryDirectory()))
            dest=root/"auth"
            provision(dest,LOCAL,{b:LOCAL for b in BIRDS})
            with self.assertRaises(FileExistsError):provision(dest,LOCAL,{BIRDS[0]:LOCAL})
            links={}
            for b in BIRDS:
                sim=Sim(b)
                sim.kind="observe"
                node=Node(b,sim,root/b)
                srv=stack.enter_context(Receiver(node,(LOCAL,0),LOCAL,context(dest/b,True)))
                thread(srv.serve_forever)
                stack.callback(srv.shutdown)
                links[b]=Link(b,LOCAL,srv.server_address[1],context(dest/"Console"/b,False))
            fleet=Fleet(links)
            stack.callback(fleet.close)
            wait(lambda:all(v["ok"] for v in fleet.snapshot()["birds"].values()))
            r=fleet.api(dict(action="review",birds=list(BIRDS),command={"op":"open"}))
            self.assertNotIn("id",r)
            self.assertTrue(all("read-only" in v["error"] for v in r["results"].values()))
            wrong=Link(BIRDS[0],LOCAL,links[BIRDS[0]].port,links[BIRDS[1]].ctx)
            self.assertFalse(wrong.ask(dict(verb="status"))["ok"])
            with self.assertRaises(Refusal):fleet.api(dict(action="fault",birds=[BIRDS[0]],fault="clear"))
            self.assertFalse(links[BIRDS[0]].ask(dict(verb="reset"))["ok"])
