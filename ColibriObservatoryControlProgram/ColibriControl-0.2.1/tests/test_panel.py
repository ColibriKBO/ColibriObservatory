import json
import time
import unittest as ut
from tempfile import TemporaryDirectory
from pathlib import Path
import guardian,watch_panel

class Panel(ut.TestCase):
    def test_panel(self):
        with TemporaryDirectory() as tmp:
            t=time.time()
            root=Path(tmp)
            b="BLUEBIRD"
            file=root/(b+"-watch.json")
            key=b"2"*32
            w=guardian.Watch(b,"host",key,0)
            self.assertEqual(watch_panel.inspect(root,b,t)[0],"UNKNOWN")
            guardian.atomic(file,w.report(0,t))
            self.assertEqual(watch_panel.inspect(root,b,t)[0],"WAITING")
            w.accept(guardian.packet(key,b,"host","a"*32,0,t,True),0,t)
            guardian.atomic(file,w.report(1,t))
            self.assertEqual(watch_panel.inspect(root,b,t)[0],"RECEIVING")
            self.assertEqual(watch_panel.inspect(root,b,t+9)[0],"STALE")
            guardian.atomic(file,w.report(16,t))
            self.assertEqual(watch_panel.inspect(root,b,t)[0],"ALARM")
            file.write_text("bad json")
            self.assertEqual(watch_panel.inspect(root,b,t)[0],"UNKNOWN")

if __name__=="__main__": ut.main()
