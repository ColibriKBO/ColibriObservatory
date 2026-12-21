"""Private, bounded station transport. One framed message per connection.
Site endpoints always use per-bird mutual TLS. The trial route is loopback only.
"""
import concurrent.futures as cf
import ipaddress, json, os, socket, socketserver, ssl, struct, threading, time, sys
from pathlib import Path
from common import BIRDS,PORT,POWER,ROOT,VERSION,need,secret,Refusal,value_error,fmt

def ipv4(s):
    a=ipaddress.IPv4Address(s)
    need(a.is_loopback or any(a in ipaddress.ip_network(n) for n in ("10.0.0.0/8","172.16.0.0/12","192.168.0.0/16")),
         "Use a fixed private IPv4 address or local loopback.")
    need(str(a) not in (*POWER.values(),"10.0.20.22","10.0.20.42","10.0.20.62"),
         "This appears to be a controller. Use PC addresses only.")
    return str(a)

def provision(dest,pc,stations):
    """Run once on the console machine. No CA signing key is retained."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import ExtendedKeyUsageOID as EKU,NameOID
    from datetime import datetime,timedelta,timezone
    pc=ipv4(pc)
    need(stations and all(b in BIRDS for b in stations),"Select at least one known telescope.")
    peers={b:ipv4(v) for b,v in stations.items()}
    if pc!="127.0.0.1":need(len(set(peers.values()))==len(peers),"Each telescope needs a distinct PC.")
    dest.mkdir(parents=True,exist_ok=False,mode=0o700)
    console=dest/"Console"
    console.mkdir(mode=0o700)
    now=datetime.now(timezone.utc)
    def key():return ec.generate_private_key(ec.SECP256R1())
    def name(s):return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,s)])
    def build(sub,issuer,k,ca=False):
        return (x509.CertificateBuilder().subject_name(name(sub)).issuer_name(name(issuer))
            .public_key(k.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=365))
            .add_extension(x509.BasicConstraints(ca=ca,path_length=0 if ca else None),True)
            .add_extension(x509.KeyUsage(True,False,False,False,False,ca,ca,False,False),True)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(k.public_key()),False))
    pem=serialization.Encoding.PEM
    for b,addr in peers.items():
        client=console/b
        station=dest/b
        client.mkdir(mode=0o700)
        station.mkdir(mode=0o700)
        ca=key()
        issuer="Colibri "+b+" "+secret()[:10]
        root=build(issuer,issuer,ca,True).sign(ca,hashes.SHA256())
        for folder,role,usage in [(client,"console",EKU.CLIENT_AUTH),(station,"station",EKU.SERVER_AUTH)]:
            who=role+"."+b.lower()+".invalid"
            k=key()
            leaf=(build(who,issuer,k).add_extension(x509.SubjectAlternativeName([x509.DNSName(who)]),False)
                 .add_extension(x509.ExtendedKeyUsage([usage]),False)
                 .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca.public_key()),False)
                 .sign(ca,hashes.SHA256()))
            with os.fdopen(os.open(folder/"identity.pem",os.O_WRONLY|os.O_EXCL|os.O_CREAT,0o600),"wb") as f:
                f.write(k.private_bytes(pem,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
                f.write(leaf.public_bytes(pem))
            (folder/"root.pem").write_bytes(root.public_bytes(pem))
        (station/"endpoint.json").write_text(json.dumps(dict(bird=b,address=addr,console=pc),indent=2))
    (console/"peers.json").write_text(json.dumps(peers,indent=2))
    return peers

def context(folder,server):
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER if server else ssl.PROTOCOL_TLS_CLIENT)
    ctx.minimum_version=ssl.TLSVersion.TLSv1_2
    ctx.verify_mode=ssl.CERT_REQUIRED
    ctx.load_verify_locations(cafile=str(folder/"root.pem"))
    ctx.load_cert_chain(str(folder/"identity.pem"))
    return ctx

def send(sock,data):
    buf=json.dumps(data,allow_nan=False,separators=(",",":")).encode()
    need(len(buf)<65536,"Frame too large.")
    sock.sendall(struct.pack("!I",len(buf))+buf)

def read(sock):
    until=time.monotonic()+8
    def exact(size):
        data=bytearray()
        while len(data)<size:
            need(time.monotonic()<until,"Receive deadline.")
            part=sock.recv(size-len(data))
            if not part: raise ConnectionError("Connection closed before reply.")
            data+=part
        return bytes(data)
    n=struct.unpack("!I",exact(4))[0]
    need(1<=n<=65535,"Frame length out of bounds.")
    doc=json.loads(exact(n))
    need(isinstance(doc,dict),"Malformed frame.")
    return doc

class Packet(socketserver.BaseRequestHandler):
    def handle(self):
        srv=self.server
        self.request.settimeout(7)
        try:
            with (srv.ctx.wrap_socket(self.request,server_side=True) if srv.ctx else self.request) as conn:
                q=read(conn)
                v=q.get("nonce")
                need(isinstance(v,str) and len(v)==48,"Invalid request identifier.")
                need(q["bird"]==srv.node.bird and q["version"]==VERSION,"Wrong endpoint or protocol.")
                if not srv.ctx:need(q.get("key")==srv.key,"Local session mismatch.")
                if srv.ctx:
                    need(abs(time.time()-float(q["issued"]))<=5,"Console clock differs.")
                answer=dict(version=VERSION,nonce=v,bird=srv.node.bird,mode=srv.node.kind)
                try: answer["value"]=srv.node.handle(q["request"])
                except Exception as e: answer["error"]=value_error(e)
                send(conn,answer)
        except (OSError,KeyError,TypeError,ValueError,OverflowError,RecursionError):return

class Receiver(socketserver.ThreadingTCPServer):
    daemon_threads=True
    allow_reuse_address=False
    def __init__(self,node,bind,peer,ctx=None,key=None):
        if ctx is None:need(node.kind=="demo" and bind[0]==peer=="127.0.0.1" and key,"Non-trial receivers require TLS.")
        self.node,self.ctx,self.key,self.peer=node,ctx,key,ipv4(peer)
        self.slots=threading.BoundedSemaphore(10)
        super().__init__(bind,Packet)
    def verify_request(self,request,client_address):
        return client_address[0]==self.peer and self.slots.acquire(False)
    def process_request_thread(self,*args):
        try:super().process_request_thread(*args)
        finally:self.slots.release()

class Link:
    def __init__(self,bird,address,port,ctx=None,key=None,trial=False):
        self.bird=bird
        self.address=ipv4(address)
        self.port=port
        self.ctx,self.key,self.trial=ctx,key,trial
        need(ctx is not None or (trial and key and self.address=="127.0.0.1"),"Unsecured site endpoint.")
    def ask(self,req):
        n=secret()
        payload=dict(version=VERSION,nonce=n,bird=self.bird,issued=time.time(),request=req,key=self.key)
        try:
            with socket.create_connection((self.address,self.port),timeout=2.5) as sock:
                sock.settimeout(7)
                with (self.ctx.wrap_socket(sock,server_hostname="station."+self.bird.lower()+".invalid") if self.ctx else sock) as session:
                    send(session,payload)
                    reply=read(session)
            need(reply["version"]==VERSION and reply["bird"]==self.bird and reply["nonce"]==n,"Station identity mismatch.")
            need(reply["mode"] in (("demo",) if self.trial else ("observe","native","bridge","acp")),"Wrong station mode.")
            if reply.get("error"):raise Refusal(reply["error"])
            return dict(ok=True,value=reply["value"],mode=reply["mode"])
        except Refusal as e:return dict(ok=False,error=str(e))
        except ssl.SSLError:return dict(ok=False,error="TLS identity rejected. Verify the pairing and PC clocks.")
        except Exception as e:
            msg="No verified reply. Inspect the station before retrying." if req["verb"] in ("commit","abort") else "Offline or no valid reply. Check station, network and clocks."
            return dict(ok=False,error=msg+" ("+type(e).__name__+")")

class Fleet:
    def __init__(self,links,trial=False):
        self.links=links
        self.trial=trial
        self.data={}
        self.lock=threading.RLock()
        self.pool=cf.ThreadPoolExecutor(max_workers=16)
        self.stopped=threading.Event()
        self.last_view=-100
        self.tickets={}
        self.threads=[]
        for b in links:
            th=threading.Thread(target=self.monitor,args=(b,),daemon=True)
            self.threads.append(th)
            th.start()
    def monitor(self,b):
        while not self.stopped.is_set():
            t=time.monotonic()
            result=self.links[b].ask(dict(verb="status",watch=t-self.last_view<3))
            with self.lock:self.data[b]=(t,result)
            self.stopped.wait(.55 if result["ok"] else 1.3)
    def snapshot(self):
        self.last_view=time.monotonic()
        with self.lock:
            birds={}
            for b in BIRDS:
                t,r=self.data.get(b,(0,dict(ok=False,error="Connecting…" if b in self.links else "Not paired.")))
                age=time.monotonic()-t
                if r["ok"]:
                    age+=r["value"]["age"]
                    if age>5: r=dict(ok=False,error="Stale response. All readings withheld.")
                birds[b]={**r,"age":round(age,1) if t else None,"paired":b in self.links}
            return dict(version=VERSION,trial=self.trial,utc=fmt(),birds=birds)
    def batch(self,requests):
        fs={b:self.pool.submit(self.links[b].ask,q) for b,q in requests.items()}
        return {b:f.result() for b,f in fs.items()}
    def api(self,q):
        action=q["action"]
        if action=="commit":
            with self.lock:record=self.tickets.pop(q["id"],None)
            need(record and time.monotonic()<record[0],"Review expired or already used.")
            _,codes,phrase=record
            need(q.get("confirm")==phrase,"Confirmation did not match the reviewed selection.")
            return self.batch({b:dict(verb="commit",code=c) for b,c in codes.items()})
        birds=q["birds"]
        need(type(birds) is list and 1<=len(birds)<=3 and all(isinstance(b,str) and b in self.links for b in birds)
             and len(set(birds))==len(birds),"Select paired stations.")
        if action=="abort":return self.batch({b:dict(verb="abort",job=q["jobs"].get(b)) for b in birds})
        if action=="project":return self.batch({b:dict(verb="project",target=q["target"]) for b in birds})
        if action=="review":
            t=time.monotonic()
            result=self.batch({b:dict(verb="review",action=q["command"]) for b in birds})
            codes={b:o["value"].pop("code") for b,o in result.items() if o["ok"]}
            response=dict(results=result)
            if len(codes)==len(birds):
                ident=secret()
                phrase="TRIAL" if self.trial else q["command"]["op"].upper()+" "+" ".join(birds)
                with self.lock:
                    self.tickets={k:v for k,v in self.tickets.items() if time.monotonic()<v[0]}
                    self.tickets[ident]=(t+22,codes,phrase)
                response.update(id=ident,phrase=phrase,ttl=max(0,int(t+22-time.monotonic())))
            return response
        if self.trial and action in ("fault","reset"):
            return self.batch({b:dict(verb=action,fault=q.get("fault")) for b in birds})
        raise Refusal("Unsupported operation.")
    def close(self):
        self.stopped.set()
        self.pool.shutdown(wait=False,cancel_futures=True)

