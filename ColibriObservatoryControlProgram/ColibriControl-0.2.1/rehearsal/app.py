"""Local Colibri console. Only simulated state can be changed over HTTP."""
import argparse
import csv
import zipfile
import json
import os
from pathlib import Path
import secrets
import sqlite3
import sys
import threading
import time
import webbrowser
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from urllib.parse import urlsplit

from guardian import atomic
import integrations
import controller
import plans
import sky

HOME=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"ColibriControl"
UI=Path(__file__).resolve().parent/"ui"

def resource(name):
    if getattr(sys.modules[__name__].__loader__,"archive",None):
        with zipfile.ZipFile(sys.modules[__name__].__loader__.archive) as z:
            return z.read("ui/"+name).decode("utf-8")
    return (UI/name).read_text(encoding="utf-8")

def protect(folder):
    lock=(folder/"instance.lock").open("a+b")
    try:
        if os.name=="nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except OSError as e:
        lock.close()
        raise SystemExit("A console is already running or the data folder is locked.") from e
    return lock

class Runtime:
    def __init__(self,folder):
        self.folder=folder
        self.lock=threading.RLock()
        self.exit=threading.Event()
        self.error=""
        self.db=sqlite3.connect(folder/"history.db",check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.executescript("""
        CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, payload TEXT);
        CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY,session INTEGER,wall TEXT,utc TEXT,unit TEXT,level TEXT,detail TEXT);
        """)
        row=self.db.execute("SELECT payload FROM state WHERE id=1").fetchone()
        self.c=controller.Controller(json.loads(row[0]) if row else None)
        self.c.recover()
        self.c.log("ARRAY","Controller online · simulation only. Physical status unknown.")
        self.commit()
        self.pulse()

    def commit(self):
        c=self.c
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO state VALUES (1,?)",(json.dumps(c.s,allow_nan=False),))
            self.db.executemany("INSERT INTO events(session,wall,utc,unit,level,detail) VALUES(?,?,?,?,?,?)",
                [(c.s["session"],sky.utc(time.time()),sky.utc(t),b,level,text) for t,b,level,text in c.events])
        c.events.clear()

    def pulse(self,ok=True):
        atomic(self.folder/"pulse.json",dict(unix=time.time(),ok=bool(ok and not self.error),mode="simulator"))

    def freeze(self,e):
        self.error="Controller halted · "+type(e).__name__+". Restart and inspect the local data folder."
        self.c.recover()
        print(self.error,repr(e),file=sys.stderr,flush=True)

    def run(self):
        last=time.monotonic()
        pulse=last
        frac=0.0
        while not self.exit.wait(.1):
            with self.lock:
                now=time.monotonic()
                try:
                    if self.error: continue
                    if self.c.s["running"]:
                        frac+=min(.5,now-last)*self.c.s["speed"]
                        self.c.tick(int(frac))
                        frac%=1
                        if self.c.events or now-pulse>=1: self.commit()
                    else: frac=0
                    if now-pulse>=1:
                        self.pulse()
                        pulse=now
                except Exception as e: self.freeze(e)
                finally: last=now

    def log(self,limit=150):
        rows=self.db.execute("SELECT id,session,wall,utc,unit,level,detail FROM events ORDER BY id DESC LIMIT ?",(limit,))
        return [dict(zip(("id","session","wall","utc","unit","level","detail"),r)) for r in rows]

    def snapshot(self):
        result=self.c.view()
        result.update(error=self.error,events=self.log(),mode="simulation")
        return result

    def handle(self,q):
        if not isinstance(q,dict): raise ValueError("Expected an object.")
        action=q.get("action")
        if action=="report": return integrations.analyze(q.get("text"))
        if action=="preview":
            p=plans.normalize(q["job"])
            return {**sky.evaluate(p,sky.epoch(p["start"])),"bytes":plans.estimate(p),"plan":p}
        if action=="curve":
            p=plans.normalize(q["job"])
            return sky.plot(p["ra"],p["dec"],sky.epoch(p["start"]))
        with self.lock:
            c=self.c
            if self.error: raise ValueError(self.error)
            if action=="start":
                if c.s["running"]: raise ValueError("Rehearsal already started.")
                c.s["assumeClearance"]=q.get("assumeClearance") is True
                c.start()
            elif action=="reset": c.reset(c.s["jobs"])
            elif action=="example": c.reset([plans.EXAMPLE])
            elif action=="stop": c.stop()
            elif action=="fault": c.fault(q["bird"],q["fault"])
            elif action=="speed":
                speed=q["speed"]
                if type(speed) is not int or speed not in (1,10,30,120,600): raise ValueError("Invalid speed.")
                c.s["speed"]=speed
            elif action in ("jobs","add","schedule","remove"):
                if q.get("session")!=c.s["session"]: raise ValueError("The plan changed. Refresh before editing.")
                if action=="jobs":
                    jobs=q["jobs"]
                    if not isinstance(jobs,list): raise ValueError("Plans must be a JSON array.")
                elif action=="add": jobs=c.s["jobs"]+[q["job"]]
                elif action=="remove":
                    i=q["index"]
                    if type(i) is not int or not 0<=i<len(c.s["jobs"]): raise ValueError("Unknown plan index.")
                    jobs=c.s["jobs"][:i]+c.s["jobs"][i+1:]
                else: jobs=plans.schedule(q["text"],q["birds"],q["nightEnd"])
                c.reset(jobs)
            else: raise ValueError("Unknown action.")
            try: self.commit()
            except Exception as e:
                self.freeze(e)
                raise ValueError(self.error) from e
            return self.snapshot()

    def close(self):
        with self.lock:
            try:
                if not self.error:
                    self.c.recover()
                    self.commit()
            finally:
                self.pulse(False)
                self.db.close()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def setup(self):
        super().setup()
        self.connection.settimeout(8)

    def answer(self,data,mime="application/json",code=200):
        if mime=="application/json": data=json.dumps(data,allow_nan=False)
        if isinstance(data,str): data=data.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type",mime+"; charset=utf-8")
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Cross-Origin-Resource-Policy","same-origin")
        self.send_header("Content-Security-Policy","default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'none'")
        self.end_headers()
        try: self.wfile.write(data)
        except (ConnectionError,TimeoutError): pass

    def allowed(self):
        return self.headers.get("Host")==self.server.host and self.headers.get("Sec-Fetch-Site","none") in ("same-origin","none")

    def do_GET(self):
        if not self.allowed(): return self.answer({"error":"Local use only."},code=403)
        route=urlsplit(self.path).path
        rt=self.server.rt
        if route in ("/","/style.css","/app.js"):
            name,mime={"/":("index.html","text/html"),"/style.css":("style.css","text/css"),"/app.js":("app.js","text/javascript")}[route]
            return self.answer(resource(name).replace("{{TOKEN}}",self.server.token),mime)
        with rt.lock:
            if route=="/state": return self.answer(rt.snapshot())
            if route=="/plan": return self.answer(rt.c.s["jobs"])
            if route=="/events": return self.answer(rt.log(5000))
            if route=="/journal": return self.answer({"mode":"simulation","events":rt.log(-1)})
        self.answer({},code=404)

    def do_POST(self):
        if (not self.allowed() or self.headers.get("Origin")!="http://"+self.server.host or
            not secrets.compare_digest(self.headers.get("X-Colibri",""),self.server.token) or
            self.headers.get_content_type()!="application/json" or self.path!="/api"):
            return self.answer({"error":"Local session required."},code=403)
        try:
            size=int(self.headers.get("Content-Length","-1"))
            if not 0<size<=20000000: raise ValueError("Keep files under 16 MB.")
            q=json.loads(self.rfile.read(size))
            result=self.server.rt.handle(q)
        except (KeyError,TypeError,AttributeError,IndexError,OverflowError,RecursionError,csv.Error):
            return self.answer({"error":"Check the format and required fields."},code=400)
        except ValueError as e: return self.answer({"error":str(e)[:220]},code=400)
        self.answer(result)

def serve(rt,port=0):
    server=ThreadingHTTPServer(("127.0.0.1",port),Handler)
    server.host="127.0.0.1:"+str(server.server_port)
    server.rt=rt
    server.token=secrets.token_hex(32)
    return server

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--data",type=Path,default=HOME)
    p.add_argument("--no-browser",action="store_true")
    p.add_argument("--port",type=int,default=0)
    opt=p.parse_args()
    opt.data.mkdir(exist_ok=True,parents=True)
    with protect(opt.data):
        rt=Runtime(opt.data)
        server=serve(rt,opt.port)
        worker=threading.Thread(target=rt.run,daemon=True)
        worker.start()
        url="http://"+server.host
        print("Colibri Control 0.1 | REHEARSAL ONLY | no hardware commands\nOpen",url,"\nData:",opt.data,"\nPress Ctrl+C here to quit.",flush=True)
        if not opt.no_browser: webbrowser.open(url)
        try: server.serve_forever(poll_interval=.25)
        except KeyboardInterrupt: pass
        finally:
            rt.exit.set()
            server.server_close()
            worker.join()
            rt.close()

if __name__=="__main__": main()
