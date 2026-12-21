"""No hardware. Local two-process test of dropout and alarm retention."""
from pathlib import Path
import sys
import subprocess
import json
import tempfile
import time

def main():
    cmd=[sys.executable,str(Path(__file__).resolve().with_name("guardian.py"))]
    with tempfile.TemporaryDirectory() as scratch:
        root=Path(scratch)
        status=root/"watch"/"BLUEBIRD-watch.json"
        subprocess.run(cmd+["keygen","drill.key"],cwd=root,check=True,capture_output=True)
        spec=["BLUEBIRD","host","drill.key","127.0.0.1"]
        receiver=subprocess.Popen(cmd+["watch",*spec,"--peer","127.0.0.1"],cwd=root,stdout=subprocess.DEVNULL)
        tx=None
        def waitfor(expected,seconds):
            deadline=time.monotonic()+seconds
            while time.monotonic()<deadline:
                if receiver.poll() is not None: raise RuntimeError("Receiver exited. Check if this port is already in use.")
                if status.exists():
                    state=json.loads(status.read_text(encoding="utf-8"))
                    if state["status"]==expected:
                        print(expected,state["incident"],"  Park:",state["park"],flush=True)
                        return state
                time.sleep(.15)
            raise RuntimeError("Timed out waiting for "+expected)
        def sender():
            return subprocess.Popen(cmd+["send",*spec],cwd=root,stdout=subprocess.DEVNULL)
        try:
            print("Loopback only. No telescope or dome commands.",flush=True)
            waitfor("WAITING",5)
            tx=sender()
            waitfor("RECEIVING",8)
            tx.terminate()
            tx.wait(timeout=4)
            print("Sender stopped. Waiting for 15 seconds of silence...",flush=True)
            report=waitfor("ALARM",20)
            if report["incident"]!="Heartbeat lost": raise RuntimeError("Unexpected alarm.")
            tx=sender()
            time.sleep(3)
            if tx.poll() is not None: raise RuntimeError("Replacement sender failed.")
            waitfor("ALARM",3)
            print("PASS | Sender restart did not clear the incident. Physical safety remains unknown.")
        finally:
            for process in [tx,receiver]:
                if process is not None and process.poll() is None:
                    process.terminate()
                    process.wait(timeout=5)

if __name__=="__main__": main()
