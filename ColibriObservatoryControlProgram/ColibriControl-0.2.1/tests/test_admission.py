"""Commissioning tests with no Windows activation or network connection."""
import io, json, tempfile, unittest as ut
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch
from sim import Sim
from station import Node
from site_station import survey,attest
from common import BIRDS,Refusal

class Commission(ut.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.b=BIRDS[2]
        self.driver=Sim(self.b)
        self.driver.kind="bridge"
        self.out=redirect_stdout(io.StringIO())
        self.out.__enter__()
        self.addCleanup(self.out.__exit__,None,None,None)
        self.node=Node(self.b,self.driver,self.root)
    def test_local_survey(self):
        self.driver.kind="acp"
        self.driver.can_write=False
        self.node=Node(self.b,self.driver,self.root)
        with patch("site_station.inventory",return_value={"items":{"driver":"test"}}),patch("site_station.time.sleep"):
            report=json.loads(survey(self.b,self.node,self.root).read_text())
        self.assertEqual(len(report["samples"]),3)
        self.assertEqual(report["machine"],"BLUEBIRD")
        self.assertLess(report["projection"]["roundTripArcsec"],1)
        self.assertFalse(self.node.active)
        self.assertFalse(self.driver.requests)
    def test_confirm_wrong_name(self):
        with patch("builtins.input",return_value="ARM GREENBIRD 20"):
            with self.assertRaises(Refusal):attest(self.b,self.node,20)
        self.assertFalse(self.node.active)
    def test_read_only_mode(self):
        self.node.kind="acp"
        with self.assertRaises(Refusal):attest(self.b,self.node,20)
        self.assertFalse(self.node.active)
    def test_readback_changes_during_authorization(self):
        def trigger(*args):
            self.driver.fault("weather")
            return "ARM BLUEBIRD 20"
        with patch("builtins.input",side_effect=trigger):
            with self.assertRaises(Refusal):attest(self.b,self.node,20)
        self.assertFalse(self.node.active)
    def test_correct_local_arm_makes_no_movements(self):
        with patch("builtins.input",return_value="ARM BLUEBIRD 20"):
            attest(self.b,self.node,20)
        snap=self.node.snapshot()
        self.assertTrue(snap["armed"])
        self.assertGreater(snap["armSeconds"],1190)
        self.assertFalse(self.driver.requests)
    def test_closed_shutter_unparked(self):
        self.driver.s.update(atPark=False)
        with self.assertRaises(Refusal):attest(self.b,self.node,20)
        self.assertFalse(self.node.active)
    def test_prior_session_ack(self):
        self.node.mark("Interrupted")
        node=Node(self.b,self.driver,self.root)
        with patch("builtins.input",return_value="ARM BLUEBIRD 20"):
            with self.assertRaises(Refusal):attest(self.b,node,20)
        self.assertTrue(node.dirty.exists())
        self.assertFalse(node.active)
        with patch("builtins.input",side_effect=["RECONCILED BLUEBIRD","ARM BLUEBIRD 20"]):
            attest(self.b,node,20)
        self.assertTrue(node.active)
        self.assertFalse(node.dirty.exists())
        self.assertEqual(len(list(self.root.glob("reviewed-*.json"))),1)

