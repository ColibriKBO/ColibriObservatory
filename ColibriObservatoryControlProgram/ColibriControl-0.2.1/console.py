"""Colibri Control 0.2 | desktop console, isolated trial stations and local pairing."""
import sys, os, zipfile, secrets, json, argparse, socket, time, threading, subprocess, webbrowser
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit
from contextlib import ExitStack
from common import BIRDS,VERSION,PORT,ROOT,PRESETS,secret,need,value_error
from wire import Fleet,Receiver,Link,context,provision,ipv4
from station import Node
from sim import Sim

def asset(name):
    archive=getattr(__loader__,"archive",None)
    if archive:
        with zipfile.ZipFile(archive) as z: return z.read("web/"+name).decode()
    return (Path(__file__).parent/"web"/name).read_text(encoding="utf-8")

def protect(folder):
    folder.mkdir(parents=True,exist_ok=True)
    f=(folder/"instance.lock").open("a+b")
    try:
        f.seek(0)
        if os.name=="nt":
            import msvcrt
            msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except OSError:
        f.close()
        raise SystemExit("Already running or folder is locked.")
    return f

def trial_worker(b):
    need(b in BIRDS,"Unknown station")
    opts=json.loads(sys.stdin.readline())
    d=Sim(b,scale=opts["scale"])
    node=Node(b,d,opts["folder"],arm_minutes=1440)
    with Receiver(node,("127.0.0.1",0),"127.0.0.1",key=opts["key"]) as srv:
        threading.Thread(target=node.run,daemon=True).start()
        threading.Thread(target=srv.serve_forever,daemon=True).start()
        print(srv.server_address[1],flush=True)
        try: sys.stdin.read(1)
        except KeyboardInterrupt:pass
        node.stopping.set()

def stop_trial(p):
    try:p.stdin.close()
    except OSError:pass
    try:p.wait(timeout=3)
    except subprocess.TimeoutExpired:
        p.terminate()
        p.wait()
    p.stdout.close()

def trial_links(stack,base,scale=1):
    app=str(Path(getattr(__loader__,"archive",None) or __file__).resolve())
    links={}
    for b in BIRDS:
        key=secret()
        p=subprocess.Popen([sys.executable,"-u",app,"_trial",b],stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,text=True,encoding="utf-8",creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        stack.callback(stop_trial,p)
        p.stdin.write(json.dumps(dict(key=key,folder=str((base/b).resolve()),scale=scale))+"\n")
        p.stdin.flush()
        port=int(p.stdout.readline())
        links[b]=Link(b,"127.0.0.1",port,key=key,trial=True)
    return links

def paired(folder):
    peers=json.loads((folder/"peers.json").read_text())
    need(peers and all(b in BIRDS for b in peers),"Invalid station list.")
    return {b: Link(b,addr,PORT[b],ctx=context(folder/b,False)) for b,addr in peers.items()}

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def setup(self):
        super().setup()
        self.connection.settimeout(9)
    def answer(self,obj,mime="application/json",code=200):
        if mime=="application/json":obj=json.dumps(obj,allow_nan=False)
        data=obj.encode()
        self.send_response(code)
        for k,v in {"Content-Type":mime+"; charset=utf-8","Content-Length":str(len(data)),
            "Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff",
            "Cross-Origin-Resource-Policy":"same-origin","Content-Security-Policy":
            "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'none'"}.items():
            self.send_header(k,v)
        self.end_headers()
        try:self.wfile.write(data)
        except (OSError,TimeoutError):pass
    def origin_ok(self):
        return self.headers.get("Host")==self.server.host and self.headers.get("Sec-Fetch-Site","none") in ("same-origin","none")
    def token_ok(self):
        return secrets.compare_digest(self.headers.get("X-Colibri","").encode(),self.server.token.encode())
    def do_GET(self):
        if not self.origin_ok():return self.answer({"error":"Local use only."},code=403)
        path=urlsplit(self.path).path
        files={"/":("index.html","text/html"),"/style.css":("style.css","text/css"),"/app.js":("app.js","text/javascript")}
        if path in files:
            name,mime=files[path]
            return self.answer(asset(name).replace("{{TOKEN}}",self.server.token),mime)
        if path=="/state" and self.token_ok():
            return self.answer({**self.server.fleet.snapshot(),"presets":PRESETS})
        return self.answer({},code=404)
    def do_POST(self):
        if not (self.origin_ok() and self.token_ok() and self.path=="/api" and
            self.headers.get("Origin")=="http://"+self.server.host and self.headers.get_content_type()=="application/json"):
            return self.answer({"error":"Local session required."},code=403)
        try:
            n=int(self.headers.get("Content-Length","-1"))
            need(0<n<=16000,"Incorrect message size.")
            data=json.loads(self.rfile.read(n))
            need(isinstance(data,dict),"Invalid request.")
            result=self.server.fleet.api(data)
        except Exception as e: return self.answer({"error":value_error(e)},code=400)
        return self.answer(result)

def serve(fleet):
    srv=ThreadingHTTPServer(("127.0.0.1",0),Handler)
    srv.host="127.0.0.1:"+str(srv.server_port)
    srv.fleet=fleet
    srv.token=secret()
    return srv

def main():
    if sys.argv[1:2]==["_trial"]:return trial_worker(sys.argv[2])
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("mode",choices=["demo","pair","site"],default="demo",nargs="?")
    p.add_argument("--folder",type=Path,help="Pairing destination or Console identity folder")
    p.add_argument("--no-browser",action="store_true")
    a=p.parse_args()
    if a.mode=="pair":
        dest=a.folder or ROOT/"Pairing"
        print("Use fixed private PC addresses. Never use controller addresses. Blank skips an unpaired bird.")
        pc=ipv4(input("Operator PC LAN IPv4 > ").strip())
        addr={b:input(b+" PC LAN IPv4 > ").strip() for b in BIRDS}
        try:peers=provision(dest,pc,{b:v for b,v in addr.items() if v})
        except ImportError:raise SystemExit("Install cryptography in this console Python environment first.")
        print("Keep Console here. Transfer each named folder privately to its own telescope PC.")
        print("Private identities in",dest)
        for b in peers:print(b,peers[b],"TCP",PORT[b],"allow only",pc)
        return
    trial=a.mode=="demo"
    with ExitStack() as stack:
        if trial:
            folder=ROOT/"Trials"/(time.strftime("%Y%m%d-%H%M%S")+"-"+secret()[:6])
            links=trial_links(stack,folder)
        else:
            folder=a.folder or ROOT/"Pairing"/"Console"
            need((folder/"peers.json").is_file(),"Console identities missing. Run Pair-PCs first.")
            stack.enter_context(protect(folder))
            links=paired(folder)
        fleet=Fleet(links,trial)
        stack.callback(fleet.close)
        srv=stack.enter_context(serve(fleet))
        url="http://"+srv.host
        print("Colibri Control",VERSION,"|","DESKTOP TRIAL ONLY" if trial else "SITE | PAIRED STATIONS",
              "\nOpen",url,"\nFolder",folder,"\nLeave this window open. Ctrl+C stops the console only.",flush=True)
        if not a.no_browser:webbrowser.open(url)
        try:srv.serve_forever(.2)
        except KeyboardInterrupt:pass

if __name__=="__main__":main()
