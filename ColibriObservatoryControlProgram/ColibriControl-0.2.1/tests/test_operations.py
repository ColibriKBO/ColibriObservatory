"""Deterministic station tests. Never touch an ASCOM driver."""
import unittest as ut
import tempfile, math, json
from pathlib import Path
import policy,sky
from station import Node
from common import BIRDS,PRESETS,DEMO_TIME,park2,closed,Refusal,target,parse_action,altaz_to_topo,topo_to_altaz
from sim import Sim

M42={**PRESETS[0],"frame":"j2000"}
def action(op):
    return {"op":op,"target":M42,"az":180.5}
class Operations(ut.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.now=0
        self.clock=lambda:self.now
        self.driver=Sim(BIRDS[0],self.clock)
        self.n=Node(BIRDS[0],self.driver,Path(self.tmp.name),self.clock,60)
        self.heartbeat()
    def heartbeat(self):self.n.handle({"verb":"status","watch":True})
    def advance(self,t=.5):
        self.now+=t
        self.heartbeat()
        self.n.poll()
    def review(self,op):return self.n.review(action(op))
    def commit(self,op):return self.n.commit(self.review(op)["code"])
    def finish(self):
        for i in range(120):
            self.advance()
            if not self.n.job:return
        self.fail("did not finish")
    def runop(self,op):
        self.commit(op)
        self.finish()
        self.assertFalse(self.n.last_error,self.n.last_error)
        self.assertTrue(self.n.last_result)
    def commands(self):return [x[0] for x in self.driver.requests]
    def waitstep(self,step):
        for _ in range(100):
            self.advance()
            if self.n.job and self.n.job["step"]==step:return
        self.fail("step absent "+step+" "+self.n.last_error)
    def test_park2(self):
        self.assertTrue(park2(self.n.sample))
        for change in (dict(atPark=False),dict(tracking=True),dict(az=125),dict(alt=None),dict(slewing=True),dict(mount=None)):
            self.assertFalse(park2({**self.n.sample,**change}))
    def test_open_does_not_unpark(self):
        self.runop("open")
        self.assertEqual(self.commands(),["open"])
        self.assertTrue(self.n.dirty.exists())
        self.assertTrue(park2(self.n.sample))
        self.runop("close")
        self.assertFalse(self.n.dirty.exists())
    def test_no_tracking_closed(self):
        for op in ("unpark","track","slew","center","follow","recenter","close","park"):
            with self.assertRaises(Refusal):self.review(op)
        self.assertFalse(self.commands())
    def test_manual(self):
        for op in ("home","rotate","domepark","open","follow","unpark","track","slew","off","park","release","close"):
            self.runop(op)
        self.assertTrue(park2(self.n.sample) and closed(self.n.sample))
    def test_slew_step_order(self):
        self.runop("open")
        self.assertEqual(self.review("slew")["steps"],["follow","unpark","track","slew"])
        self.runop("slew")
        self.assertEqual(self.commands(),["open","follow","unpark","track","slew"])
        self.assertTrue(self.n.sample["tracking"])
        with self.assertRaises(Refusal):self.review("close")
        self.runop("secure")
        self.assertEqual(self.commands()[-3:],["park","release","close"])
    def test_auto_tracking_on_unpark(self):
        self.runop("open");self.commit("slew");self.waitstep("unpark")
        self.driver.s["tracking"]=True
        self.finish()
        self.assertNotIn("track",self.commands())
        self.assertIn("slew",self.commands())
    def test_solve_and_recenter(self):
        self.runop("open");self.runop("center")
        self.assertLess(self.n.last_solve,10)
        self.assertEqual(self.commands().count("slew"),2)
        self.driver.requests.clear()
        self.runop("recenter")
        self.assertEqual(self.commands(),[])
    def test_solver_fails_no_correction(self):
        self.runop("open");self.driver.fault("solve")
        self.commit("center");self.finish()
        self.assertTrue(self.n.alarm)
        self.assertEqual(self.commands().count("slew"),1)
    def test_large_correction_rejected(self):
        self.driver.err=(2,0)
        self.runop("open");self.commit("center");self.finish()
        self.assertEqual(self.commands().count("slew"),1)
        self.assertIn("Implausible",self.n.alarm)
    def test_solver_worsening(self):
        self.runop("open")
        self.driver.solve_result=lambda:(.02,.01)
        self.commit("center");self.finish()
        self.assertEqual(self.commands().count("slew"),2)
        self.assertIn("improve",self.n.alarm)
    def test_duplicate_commit(self):
        code=self.review("open")["code"];self.n.commit(code)
        with self.assertRaises(Refusal):self.n.commit(code)
        with self.assertRaises(Refusal):self.review("open")
        self.finish()
        self.assertEqual(self.commands(),["open"])
    def test_expired(self):
        code=self.review("open")["code"]
        self.now+=26
        with self.assertRaises(Refusal):self.n.commit(code)
    def test_stale_or_missing(self):
        for name in ("stale","weather","camera","link"):
            self.driver.fault(name)
            with self.assertRaises(Refusal):self.review("open")
    def test_not_safe_at_commit(self):
        code=self.review("open")["code"]
        self.driver.fault("weather")
        with self.assertRaises(Refusal):self.n.commit(code)
        self.assertEqual(self.commands(),[])
    def test_state_change_at_commit(self):
        code=self.review("open")["code"];self.driver.s.update(pier=0)
        with self.assertRaises(Refusal):self.n.commit(code)
    def test_new_review_overrides(self):
        first=self.review("open")
        self.review("rotate")
        with self.assertRaises(Refusal):self.n.commit(first["code"])
    def test_dispatch_after_changed_weather(self):
        self.commit("open");self.driver.fault("weather");self.advance()
        self.assertEqual(self.commands(),[])
        self.assertTrue(self.n.alarm)
    def test_unsafe_during_slew(self):
        self.runop("open");self.commit("slew");self.waitstep("slew")
        self.driver.fault("weather");self.advance()
        self.assertEqual(self.commands()[-1],"abort_mount")
        self.assertTrue(self.n.alarm)
        self.advance(5)
        self.runop("secure")
        self.assertTrue(closed(self.n.sample))
        self.assertTrue(self.n.alarm)
    def test_alarm_reconnect(self):
        self.runop("open")
        self.driver.fault("link");self.advance()
        self.driver.fault("clear");self.advance()
        self.assertTrue(self.n.alarm)
        with self.assertRaises(Refusal):self.review("slew")
    def test_session_lost(self):
        self.runop("open")
        self.now+=13;self.n.poll()
        self.assertIn("heartbeat",self.n.alarm)
        self.assertEqual(self.commands(),["open"])
    def test_abort_matched_only(self):
        self.runop("open");self.commit("slew");self.waitstep("slew")
        with self.assertRaises(Refusal):self.n.handle(dict(verb="abort",job="incorrect"))
        self.n.handle(dict(verb="abort",job=self.n.job["id"]))
        self.advance()
        self.assertEqual(self.commands()[-1],"abort_mount")
        self.assertTrue(self.n.alarm)
    def test_shutter_abort_blocked(self):
        self.commit("open");self.waitstep("open")
        with self.assertRaises(Refusal):self.n.handle(dict(verb="abort",job=self.n.job["id"]))
        self.finish()
        self.assertEqual(self.commands(),["open"])
    def test_park_unconfirmed_does_not_close(self):
        self.runop("open");self.runop("slew")
        self.driver.fault("park")
        self.commit("secure");self.waitstep("park")
        with self.assertRaises(Refusal):self.n.handle(dict(verb="abort",job=self.n.job["id"]))
        self.advance(190)
        self.assertTrue(self.n.alarm)
        self.assertEqual(self.commands()[-1],"park")
        self.assertFalse(self.n.sample["closed"])
    def test_failed_shutter(self):
        self.driver.fault("shutter");self.commit("open");self.finish()
        self.assertTrue(self.n.alarm)
        self.assertEqual(self.n.sample["shutter"],4)
    def test_dirty_restart(self):
        self.runop("open")
        restart=Node(BIRDS[0],self.driver,self.n.folder,self.clock,60)
        self.assertFalse(restart.active)
        with self.assertRaises(Refusal):restart.review(action("close"))
    def test_expired_arm(self):
        self.runop("open")
        self.advance(3601)
        with self.assertRaises(Refusal):self.review("slew")
        self.runop("close")
    def test_missing_capabilities(self):
        self.runop("open")
        for key in ("canSlave","canPark","canSlew","canTrack","canUnpark","known"):
            self.driver.s[key]=False
            with self.assertRaises(Refusal):self.review("slew")
            self.driver.s[key]=True
    def test_fail_unknown_weather_and_geometry(self):
        for k,v in [("safe",None),("safe",1),("available",False),("clockOK",None),("sun",-10),
                    ("lat",40),("lon",81),("known",None),("shutter",True),("canShutter",0),("rotating",None)]:
            with self.subTest(key=k):
                with self.assertRaises(Refusal):policy.choose("open",{**self.n.sample,k:v})
    def test_guard_limits(self):
        p=self.driver.project(target(M42),self.n.sample)
        for k,v in [("pier",-1),("ha",1.3),("moon",15.1),("sun",-15),("alt",86),("alt",9.999),("dec",89.99)]:
            with self.assertRaises(Refusal):policy.check_projection({**p,k:v},self.n.sample)
    def test_altaz_projection(self):
        for alt,az in ((35,90),(48,187),(22,0),(27,321)):
            ra,dec=altaz_to_topo(alt,az,31,43.2)
            a,z,h=topo_to_altaz(ra,dec,31,43.2)
            self.assertAlmostEqual(a,alt);self.assertAlmostEqual(sky.wrap(z-az),0)
    def test_input(self):
        self.assertAlmostEqual(target(M42)["ra"],83.8220833333)
        self.assertLess(target({**M42,"dec":"-00:40:00"})["dec"],0)
        for ra in ("24:00:00",True,360,math.nan,"09:73:00",""):
            with self.assertRaises(ValueError):target({**M42,"ra":ra})
        for x in (-1,360,math.inf):
            with self.assertRaises(ValueError):parse_action({"op":"rotate","az":x})
    def test_timeout_no_ambiguous_retry(self):
        self.commit("open");self.advance()
        self.driver.tasks.clear();self.advance(200)
        self.assertTrue(self.n.alarm);self.assertEqual(self.commands(),["open"])
    def test_no_review_after_lost_sample(self):
        self.driver.s["atPark"]=False
        with self.assertRaises(Refusal):self.review("open")
    def test_utc_invalid(self):
        self.n.start_wall-=30
        with self.assertRaises(Refusal):self.review("open")
    def test_malformed_action(self):
        for op in ("sync","shell","eval","power","upload","disconnect"):
            with self.assertRaises(ValueError):self.review(op)
if __name__=="__main__":ut.main()
