"""Optional Node >=20 mock DOM with a real HTTP console and three real simulation processes."""
import tempfile, threading, sys, subprocess
from pathlib import Path
from contextlib import ExitStack
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here.parent))
from console import trial_links,Fleet,serve
with ExitStack() as stack:
    base=Path(stack.enter_context(tempfile.TemporaryDirectory()))
    fleet=Fleet(trial_links(stack,base,.08),True)
    stack.callback(fleet.close)
    srv=stack.enter_context(serve(fleet))
    threading.Thread(target=srv.serve_forever,daemon=True).start()
    stack.callback(srv.shutdown)
    subprocess.run(["node",str(here/"interface.cjs"),"http://"+srv.host],timeout=55,check=True)
