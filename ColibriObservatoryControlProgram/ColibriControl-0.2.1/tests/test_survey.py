"""Synthetic regression samples based on the observed ACP data types."""
import unittest as ut
from unittest.mock import patch
from site_station import blockers
from common import BIRDS,Refusal,park2,closed,safe_weather
from devices import Native
from policy import choose
from sim import Sim

class Survey(ut.TestCase):
    def setUp(self):
        self.s=Sim(BIRDS[2]).read()
        self.s.update(clockOK=True,alt=.018706159,az=90.017181,domeAz=136.8,home=False,domePark=False,known=False,
                      slaved=None,canSlave=None,canRotate=None,available=False,safe=None,sun=13.71)
    def test_park2_does_not_require_dome_park(self):
        self.assertTrue(park2(self.s))
        self.assertTrue(closed(self.s))
        self.assertFalse(self.s["known"])
    def test_unknown_following(self):
        warnings=" ".join(blockers(self.s))
        self.assertIn("Slaving state unknown",warnings)
        self.assertIn("Following capability unverified",warnings)
        self.assertIn("Manual azimuth control unverified",warnings)
        self.assertNotIn("UNSAFE",warnings)
        self.assertNotIn("Slaving disabled for opening",warnings)
    def test_no_motion_if_unknown_even_at_night(self):
        self.s.update(sun=-23,available=True,safe=True,known=True)
        with self.assertRaises(Refusal):choose("open",self.s)
    def test_weather_is_three_separate_questions(self):
        self.s.update(weatherConnected=False,weatherAvailable=True,safe=True,available=False)
        self.assertFalse(safe_weather(self.s))
        self.assertIn("connection off"," ".join(blockers(self.s)))
        self.s.update(weatherConnected=True,weatherAvailable=False)
        self.assertIn("availability unconfirmed"," ".join(blockers(self.s)))
        self.s.update(weatherAvailable=True,available=True,safe=False)
        self.assertIn("UNSAFE"," ".join(blockers(self.s)))
        self.s["safe"]=None
        self.assertNotIn("UNSAFE"," ".join(blockers(self.s)))
    def test_sun_above_horizon(self):
        self.s.update(available=True,safe=True,slaved=False,canSlave=True,known=True)
        with self.assertRaisesRegex(Refusal,"Sun"):choose("open",self.s)
    def test_simulated_monitor_rejected_before_any_driver_start(self):
        drivers=dict(safety="ASCOM.Simulator.SafetyMonitor",mount="AstroPhysicsV2.Telescope",dome="MaxDome.Dome")
        with patch("devices.STA") as make:
            with self.assertRaisesRegex(Refusal,"Simulator"):Native(BIRDS[2],True,dict(drivers=drivers))
            make.assert_not_called()

