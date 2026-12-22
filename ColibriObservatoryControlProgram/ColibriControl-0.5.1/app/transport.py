"""Per-bird mutual TLS and one allow-listed, read-only transport."""
import ipaddress,json,os,socket,socketserver,ssl,struct,threading,time,secrets,tempfile
from pathlib import Path
from plans import BIRDS
from feeds import require as need

VERSION='0.5.0'  # Existing wire and pairing profile format
BUILD='0.5.1'
PORT=dict(zip(BIRDS,(49751,49752,49753)))
POWER=dict(zip(BIRDS,('10.0.20.49','10.0.20.29','10.0.20.69')))

def secret():return secrets.token_hex(24)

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
    need(len(buf)<524288,"Frame too large.")
    sock.sendall(struct.pack("!I",len(buf))+buf)

def read(sock):
    until=time.monotonic()+5
    def exact(size):
        data=bytearray()
        while len(data)<size:
            need(time.monotonic()<until,"Receive deadline.")
            part=sock.recv(size-len(data))
            if not part: raise ConnectionError("Connection closed before reply.")
            data+=part
        return bytes(data)
    n=struct.unpack("!I",exact(4))[0]
    need(1<=n<=524287,"Frame length out of bounds.")
    doc=json.loads(exact(n))
    need(isinstance(doc,dict),"Malformed frame.")
    return doc


class Packet(socketserver.BaseRequestHandler):
    def handle(self):
        server=self.server
        self.request.settimeout(4)
        try:
            with server.ctx.wrap_socket(self.request,server_side=True) as s:
                msg=read(s)
                need(msg.get("bird")==server.bird and msg.get("version")==VERSION,"Wrong endpoint.")
                need(msg.get("read") in ("status","history") and set(msg)=={"bird","version","read","nonce"},"Unknown request.")
                need(isinstance(msg["nonce"],str) and len(msg["nonce"])==48,"Invalid request ID.")
                value=server.source.public(msg["read"])
                send(s,dict(**msg,at=time.time(),data=value))
        except (OSError,ValueError,LookupError,TypeError,OverflowError,RecursionError):pass

class Receiver(socketserver.ThreadingTCPServer):
    daemon_threads=True
    def __init__(self,address,peer,bird,ctx,source,port=None):
        self.bird,self.ctx,self.source=bird,ctx,source
        self.peer=ipv4(peer)
        self.slots=threading.BoundedSemaphore(5)
        super().__init__((ipv4(address),PORT[bird] if port is None else port),Packet)
    def verify_request(self,request,client_address):
        return client_address[0]==self.peer and self.slots.acquire(False)
    def process_request_thread(self,*args):
        try:super().process_request_thread(*args)
        finally:self.slots.release()

class Link:
    def __init__(self,bird,address,ctx,port=None):
        self.bird=bird
        self.addr=(ipv4(address),PORT[bird] if port is None else port)
        self.ctx=ctx
    def ask(self,kind):
        payload=dict(bird=self.bird,version=VERSION,read=kind,nonce=secret())
        started=time.monotonic()
        with socket.create_connection(self.addr,timeout=3) as raw:
            raw.settimeout(5)
            with self.ctx.wrap_socket(raw,server_hostname="station."+self.bird.lower()+".invalid") as s:
                send(s,payload)
                msg=read(s)
        need(all(msg[k]==v for k,v in payload.items()),"Invalid station response.")
        need(abs(time.time()-msg['at'])<=10,"Check the station and laptop clocks.")
        need(time.monotonic()-started<7,"Reply expired.")
        return msg["data"]

def save(path,data):
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    tmp=path.with_name(path.name+'.'+secret()[:10])
    with os.fdopen(os.open(tmp,os.O_WRONLY|os.O_EXCL|os.O_CREAT,0o600),'w',encoding='utf8') as f:
        json.dump(data,f,allow_nan=False,indent=2)
    os.replace(tmp,path)

def load(path):
    return json.loads(path.read_text(encoding='utf8'))

def validate(d,bird,role):
    need(d['version']==VERSION and d['bird']==bird and bird in BIRDS and d['role']==role,'Wrong PC, version or file type.')
    for k in ('address','console'):
        need(type(d[k])==str and not ipaddress.IPv4Address(ipv4(d[k])).is_loopback,'Use the LAN or VPN IPv4 address.')
    need(d['address']!=d['console'],'PC addresses must differ.')
    need(type(d['issued'])==int and type(d['expires'])==int,'Pairing dates missing.')
    need(type(d['code'])==str and len(d['code'])==10,'Invalid pairing reference.')
    for k in ('identity.pem','root.pem'):
        need(type(d[k])==str and len(d[k])<6500 and 'CERTIFICATE' in d[k],'Invalid certificate data.')

def tls(d,bird,role):
    validate(d,bird,role)
    with tempfile.TemporaryDirectory() as tmp:
        path=Path(tmp)
        for k in ('identity.pem','root.pem'):(path/k).write_text(d[k],encoding='ascii')
        return context(path,role=='station')

def generate(pc,bird,address):
    need(bird in BIRDS,'Unknown station.')
    with tempfile.TemporaryDirectory() as tmp:
        dest=Path(tmp)/'pair'
        try:provision(dest,pc,{bird:address})
        except ImportError as e:raise ValueError("Install cryptography in the laptop Python environment. See START-HERE.") from e
        issued=int(time.time())
        pair=dict(issued=issued,expires=issued+365*86400,code=secret()[:10].upper(),version=VERSION,bird=bird,console=pc,address=address)
        def make(path,role):
            d=dict(pair,role=role)
            for k in ('identity.pem','root.pem'):d[k]=(path/k).read_text('ascii')
            tls(d,bird,role)
            return d
        return make(dest/'Console'/bird,'console'),make(dest/bird,'station')
