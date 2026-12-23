"""Colibri Control. The dashboard listens on loopback only."""
import sys,os,json,secrets,threading,time,webbrowser,importlib.util
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from core import App
from inventory import station
from transport import BUILD as VERSION

STATIC=Path(__file__).parent/'web'
BASE=Path(os.environ.get('LOCALAPPDATA',Path.home()))/'ColibriControl05'

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def setup(self):
        super().setup()
        self.connection.settimeout(8)
    def answer(self,obj,mime="application/json",code=200):
        if mime=="application/json":obj=json.dumps(obj,allow_nan=False,separators=(',',':'))
        data=obj.encode()
        self.send_response(code)
        for k,v in {"Content-Type":mime+"; charset=utf-8","Content-Length":str(len(data)),
            "Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff",
            "Cross-Origin-Resource-Policy":"same-origin","Content-Security-Policy":
            "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'none'"}.items():
            self.send_header(k,v)
        self.end_headers()
        try:self.wfile.write(data)
        except OSError:pass
    def allowed(self):
        return (self.headers.get('Host')==self.server.host and
           self.headers.get('Sec-Fetch-Site','none') in ('same-origin','none') and
           secrets.compare_digest(self.headers.get('X-Colibri','').encode(),self.server.token.encode()))
    def do_GET(self):
        files={'/':('index.html','text/html'),'/style.css':('style.css','text/css'),'/app.js':('app.js','text/javascript')}
        if self.path in files and self.headers.get('Host')==self.server.host:
            name,mime=files[self.path]
            return self.answer((STATIC/name).read_text(encoding='utf8'),mime)
        if not self.allowed():return self.answer({},code=403)
        app=self.server.app
        if self.path=='/state':return self.answer(dict(app.snapshot(),winCOM=bool(os.name=='nt' and importlib.util.find_spec('pythoncom') and importlib.util.find_spec('win32com')),crypto=bool(importlib.util.find_spec("cryptography")),python=sys.executable))
        if self.path=='/history':return self.answer(dict(app.history))
        if self.path=='/report':
            s=app.snapshot()
            # Omit local files, LAN addresses and pairing identifiers.
            s.pop('ips');s.pop('transfer')
            for p in s['peers'].values():p.pop('config')
            return self.answer(dict(format='colibri.monitor.5',state=s,history=dict(app.history)))
        return self.answer({},code=404)
    def do_POST(self):
        if not (self.allowed() and self.path=='/local' and self.headers.get('Origin')=='http://'+self.server.host
                and self.headers.get_content_type()=='application/json'):
            return self.answer({},code=403)
        try:
            size=int(self.headers.get('Content-Length','-1'))
            if not 1<=size<=10000000:raise ValueError("Invalid request length.")
            obj=json.loads(self.rfile.read(size))
            self.answer(dict(value=self.server.app.action(obj)))
        except (KeyError,TypeError,AttributeError,RecursionError):self.answer(dict(error="Invalid fields or pairing file."),code=400)
        except ValueError as e:self.answer(dict(error=str(e)[:180]),code=400)
        except Exception as e:self.answer(dict(error=type(e).__name__+' while handling the local request. Check files and permissions.'),code=400)

def serve(app):
    srv=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    srv.app=app
    srv.host='127.0.0.1:'+str(srv.server_address[1])
    srv.token=secrets.token_urlsafe(32)
    threading.Thread(target=srv.serve_forever,daemon=True).start()
    return srv

def protect(folder):
    folder.mkdir(parents=True,mode=0o700,exist_ok=True)
    f=(folder/'instance.lock').open('a+b')
    try:
        f.seek(0)
        if os.name=='nt':
            import msvcrt
            msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except OSError:
        f.close()
        raise SystemExit("This dashboard is already running or the user folder is locked.")
    return f

def main():
    mode=sys.argv[1] if len(sys.argv)>1 else 'control'
    if mode not in ('control','station'):raise SystemExit("Use the Control or Station launcher.")
    bird=station() if mode=='station' else None
    folder=BASE/('Station' if bird else 'Control')
    with protect(folder):
        app=App(folder,bird)
        srv=serve(app)
        url='http://'+srv.host+'/#'+srv.token
        print('Colibri Control',VERSION,' | ',bird or 'Laptop',' | Monitoring only')
        print('Keep this window open. Link for this PC only. Do not share.\n',url)
        print('B opens the browser again. Q exits. No equipment or shutter protection.')
        if bird:
            print('M reviews mount files only. S requests an early end to ColibriReadOnly 0.6.0.')
            print('Use Equipment for live readout. X stops that readout. No driver handover is needed.')
            print('D (mount) and E (dome) are reserved for separate local maintenance diagnostics.')
        try:
            webbrowser.open(url)
            while True:
                key=input('> ').strip().upper()
                if key=='Q':break
                if key=='B':webbrowser.open(url)
                if key=='M' and bird:
                    import mount_check
                    try:mount_check.run()
                    except Exception as e:print('Mount review incomplete. No driver connection attempted.',e)
                if key=='S' and bird:
                    import readback
                    print(readback.request_stop(folder,bird))
                if key=='X' and bird:app.node.local_readout(dict(task='end'))
                if key in ('D','E') and bird:app.node.local_driver('mount' if key=='D' else 'dome')
        except (KeyboardInterrupt,EOFError):pass
        finally:
            srv.shutdown();srv.server_close();app.close()
            if bird and app.node.direct and app.node.direct.poll() is None:
                print('The local driver window is still running. Stop it there and verify the release.')
                app.node.direct.wait()
if __name__=='__main__':main()
