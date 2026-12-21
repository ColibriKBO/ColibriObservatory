"""Build a dependency-free console. Physical station adapters are excluded."""
from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
import sys

FILES=("common.py","sim.py","sky.py","plans.py","policy.py","station.py",
       "guardian.py","wire.py","console.py","web/index.html","web/style.css","web/app.js")

if __name__=="__main__":
    base=Path(__file__).resolve().parent
    target=Path(sys.argv[1] if len(sys.argv)==2 else "ColibriControl-0.2.1.pyz")
    with ZipFile(target,"x",compression=ZIP_DEFLATED) as z:
        z.writestr("__main__.py","from console import main\nmain()\n")
        for f in FILES:z.write(base/f,f)
    print("Built",target)
