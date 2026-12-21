"""Standalone Colibri watchdog. No observatory command interface or mount credentials."""
import argparse
import csv
import hashlib
import hmac
import ipaddress
import json
import math
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
from datetime import datetime, timezone

BIRDS=("GREENBIRD","REDBIRD","BLUEBIRD")
SOURCES=("host","acp","console","station")
PORTS=dict(zip(BIRDS,(48641,48642,48643)))

def stamp(t):
    return datetime.fromtimestamp(t,timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def atomic(path,obj):
    tmp=path.with_suffix(".tmp."+secrets.token_hex(4))
    with tmp.open("x",encoding="utf-8") as out:
        json.dump(obj,out,ensure_ascii=False,indent=2,allow_nan=False)
        out.flush()
        os.fsync(out.fileno())
    os.replace(tmp,path)

def packet(key,bird,source,session,seq,t,ok):
    msg=json.dumps(["cc1",bird,source,session,seq,int(t*1000),ok],separators=(",",":")).encode()
    return hmac.digest(key,msg,hashlib.sha256)+msg

class Watch:
    def __init__(self,bird,source,key,now,timeout=15,prior=None):
        self.bird,self.source,self.key,self.timeout=bird,source,key,timeout
        self.boot=self.received=now
        self.lastwall=self.session=None
        self.seq=-1
        self.latch=""
        if prior: self.latch=prior.get("incident") or "Watchdog restarted. Verify the gap independently."
        self.good=False

    def trip(self,why):
        if not self.latch: self.latch=why

    def check(self,now):
        if now-self.received>=self.timeout:
            self.trip("Heartbeat lost" if self.session else "No first heartbeat")
        if self.latch: return "ALARM"
        return "RECEIVING" if self.good else "WAITING"

    def accept(self,data,now,wall):
        # Check timeout before a late packet has a chance to hide the gap.
        self.check(now)
        if not 32<len(data)<=512 or not hmac.compare_digest(data[:32],hmac.digest(self.key,data[32:],hashlib.sha256)):
            return False
        try:
            v,b,source,session,seq,ms,ok=json.loads(data[32:])
            if (v!="cc1" or b!=self.bird or source!=self.source or type(seq) is not int or seq<0
                or type(ms) is not int or abs(wall*1000-ms)>5000 or type(ok) is not bool
                or not isinstance(session,str) or len(session)!=32):
                return False
        except (ValueError,TypeError,OverflowError): return False
        if self.session is not None and session!=self.session:
            self.trip("Sender session changed. Possible PC restart.")
            return False
        if seq<=self.seq: return False
        self.seq,self.session,self.received,self.lastwall,self.good=seq,session,now,wall,ok
        if not ok: self.trip("Source health check failed")
        return True

    def report(self,now,wall):
        return dict(format="colibri.guard.1",machine=self.bird,utc=stamp(wall),source=self.source,status=self.check(now),
            last_packet_utc=stamp(self.lastwall) if self.lastwall is not None else None,
            age_seconds=round(now-self.received,2) if self.session else None,incident=self.latch,park="UNKNOWN · no motion authority")

def valid_ip(s):
    a=ipaddress.IPv4Address(s)
    if a.is_loopback or any(a in ipaddress.ip_network(n) for n in ("10.0.0.0/8","172.16.0.0/12","192.168.0.0/16")): return str(a)
    raise argparse.ArgumentTypeError("Use loopback or a private LAN IPv4 address.")

def health(source,state):
    if source=="host": return True
    if source in ("console","station"):
        try:
            s=json.loads(state.read_text(encoding="utf-8"))
            return s["ok"] is True and abs(time.time()-float(s["unix"]))<5
        except (OSError,KeyError,ValueError,TypeError): return False
    if os.name!="nt": return False
    try:
        result=subprocess.run(["tasklist.exe","/FI","IMAGENAME eq ACP.exe","/FO","CSV","/NH"],capture_output=True,
                        encoding="mbcs",errors="replace",timeout=3,check=True)
        return any(row and row[0].lower()=="acp.exe" for row in csv.reader(result.stdout.splitlines()))
    except (OSError,subprocess.SubprocessError): return False

def send(a,key):
    local=os.environ.get("COMPUTERNAME",socket.gethostname()).upper()
    if local!=a.bird and not (a.address=="127.0.0.1" and a.source=="host"):
        raise SystemExit("Sender hostname must match the telescope. Only a loopback host test may override it.")
    session=secrets.token_hex(16)
    print(f"{a.bird} · {a.source} → {a.address}:{PORTS[a.bird]} | Ctrl+C ends heartbeats and will alarm.",flush=True)
    with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as sock:
        seq=0
        while True:
            ok=health(a.source,a.console_file)
            data=packet(key,a.bird,a.source,session,seq,time.time(),ok)
            try: sock.sendto(data,(a.address,PORTS[a.bird]))
            except OSError as e: print("Send failed",e,flush=True)
            seq+=1
            time.sleep(2)

def watch(a,key):
    a.folder.mkdir(parents=True,exist_ok=True)
    status=a.folder/(a.bird+"-watch.json")
    history=a.folder/(a.bird+"-incidents.jsonl")
    prior=None
    if status.exists():
        try:
            prior=json.loads(status.read_text(encoding="utf-8"))
            if not isinstance(prior,dict) or prior.get("machine")!=a.bird: raise ValueError()
        except (OSError,ValueError): prior={"incident":"Unreadable prior state"}
    w=Watch(a.bird,a.source,key,time.monotonic(),prior=prior)
    last=None
    with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as sock:
        if hasattr(socket,"SO_EXCLUSIVEADDRUSE"): sock.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
        sock.bind((a.address,PORTS[a.bird]))
        sock.settimeout(.5)
        write_at=repeat=0
        def record(obj,change):
            atomic(status,obj)
            if change:
                with history.open("a",encoding="utf-8") as out:
                    out.write(json.dumps(obj)+"\n")
                    out.flush()
                    os.fsync(out.fileno())
        try:
            while True:
                now,wall=time.monotonic(),time.time()
                obj=w.report(now,wall)
                change=obj["status"]!=last
                if change or now>=write_at:
                    record(obj,change)
                    write_at=now+2
                if change or (w.latch and now>=repeat):
                    print(("\a" if w.latch else "")+json.dumps(obj,ensure_ascii=True),flush=True)
                    repeat=now+10
                last=obj["status"]
                try: data,peer=sock.recvfrom(1024)
                except socket.timeout: continue
                if peer[0]==a.peer: w.accept(data,time.monotonic(),time.time())
        finally:
            w.trip("Monitor stopped. Coverage interrupted.")
            record(w.report(time.monotonic(),time.time()),True)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    sp=p.add_subparsers(dest="action",required=True)
    g=sp.add_parser("keygen")
    g.add_argument("key",type=Path)
    for cmd in ["watch","send"]:
        q=sp.add_parser(cmd)
        q.add_argument("bird",type=str.upper,choices=BIRDS)
        q.add_argument("source",choices=SOURCES)
        q.add_argument("key",type=Path)
        q.add_argument("address",type=valid_ip,help="Receiver's local address")
        if cmd=="watch":
            q.add_argument("--peer",required=True,type=valid_ip,help="Expected PC IPv4")
            q.add_argument("--folder",type=Path,default=Path("watch"))
        else:
            q.add_argument("--console-file",type=Path,default=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"ColibriControl"/"pulse.json")
    a=p.parse_args()
    if a.action=="send" and a.source=="station":
        a.console_file=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"ColibriControl02"/"Station"/"pulse.json"
    if a.action=="keygen":
        with os.fdopen(os.open(a.key,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),"wb") as out:
            out.write(secrets.token_bytes(32))
        print("Created a private 32-byte key. Keep it out of logs, shared folders and Git.")
        return
    key=a.key.read_bytes()
    if len(key)!=32: p.error("Expected a 32-byte binary key.")
    try: (send if a.action=="send" else watch)(a,key)
    except KeyboardInterrupt: pass

if __name__=="__main__": main()
