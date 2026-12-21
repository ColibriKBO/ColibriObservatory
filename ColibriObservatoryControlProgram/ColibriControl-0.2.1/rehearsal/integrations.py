"""Read-only imports of files produced on a telescope PC."""
import csv
import datetime as dt
import io
import json
import math
import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import sys

from plans import BIRDS,RCD
from safety import ap_log,interpret

def isotime(t):
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z",t): raise ValueError("Bad UTC")
    return dt.datetime.fromisoformat(t[:-1]+"+00:00")

def paired(text):
    rows=csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    required={"frame","camera_counter","camera_utc","host_receipt_utc","camera_minus_host_ms","gps_locked","gps_error"}
    if not required.issubset(rows.fieldnames or []): raise ValueError("Not a PairedUTC CSV.")
    last=None
    prev=None
    n=unlocked=gps_error=bad=counter=frame=bad_date=0
    flag_mismatch=0
    offsets=[]
    intervals=[]
    for n,row in enumerate(rows,1):
        if n>100000: raise ValueError("Read one run at a time, up to 100,000 rows.")
        try:
            c=int(row["camera_counter"])
            locked=int(row["gps_locked"])
            err=int(row["gps_error"])
            if not 0<=c<=65535 or locked not in (0,1) or err not in (0,1): raise ValueError()
            frame+=int(int(row["frame"])!=n)
            if row.get("gps_control"):
                status=int(row["gps_control"],0)
                flag_mismatch+=int((int(bool(status&64)),status&1)!=(locked,err))
        except (TypeError,ValueError,KeyError) as e: raise ValueError(f"Invalid frame or flags in row {n}.") from e
        unlocked+=1-locked
        gps_error+=err
        if prev is not None and c!=(prev+1)%65536: counter+=1
        prev=c
        try:
            cam=isotime(row["camera_utc"])
            host=isotime(row["host_receipt_utc"])
            off=float(row["camera_minus_host_ms"])
            if not math.isfinite(off): raise ValueError()
            if abs((cam-host).total_seconds())>86400: bad_date+=1
            if last is not None: intervals.append(round((cam-last).total_seconds()*1000,4))
            offsets.append(off)
            last=cam
        except (ValueError,TypeError,OverflowError):
            bad+=1
            last=None
    if not n: raise ValueError("No frame rows.")
    def median(a): return round(statistics.median(a),4) if a else "—"
    return dict(title="Paired UTC · timing audit",summary="Host receipt is later than exposure. Flag counts and offsets do not establish absolute exposure time or synchronization.",
        items={"Rows":n,"Frame index mismatches":frame,"Counter discontinuities":counter,
               "Invalid UTC or offset":bad,"Over one day apart":bad_date,"GPS lock bit clear":unlocked,
               "GPS error bit set":gps_error,"Flag decode mismatch":flag_mismatch,
               "Median cadence (ms)":median(intervals),"Longest interval (ms)":max(intervals,default="—"),
               "Non-increasing UTC":sum(v<=0 for v in intervals),"Median camera − host (ms)":median(offsets)})

def analyze(text):
    if not isinstance(text,str): raise ValueError("Supply a text report.")
    t=text.lstrip("\ufeff \n\r\t")
    if t.startswith("{"): return interpret(json.loads(t))
    if t.startswith("# AP ASCOM Driver"): return ap_log(t)
    return paired(t)

def audit(folder,expected,machine):
    """One finished run. Check metadata without mapping a 30 GB image cube."""
    if not 1<=expected<=1000000 or machine not in BIRDS: raise ValueError("Verify PC and frame count.")
    files=sorted(f for f in Path(folder).iterdir() if f.is_file() and f.suffix.lower()==".rcd")
    if not files: raise ValueError("Select the run directory directly containing the RCD files.")
    prev=None
    size=header=counter=dates=order=skipped=0
    for i,f in enumerate(files,1):
        if f.is_symlink() or f.stat().st_size!=RCD:
            size+=1
            prev=None
            continue
        if not f.stem.endswith("_"+str(i).zfill(7)): order+=1
        with f.open("rb") as stream: h=stream.read(182)
        if len(h)!=182 or h[:8]!=b"Meta\x01\x80\x00\x03":
            header+=1
            prev=None
            continue
        current=int.from_bytes(h[132:134],"big")
        if prev is not None and current!=(prev+1)%65536: counter+=1
        prev=current
        try: isotime(h[152:182].decode("ascii"))
        except (UnicodeError,ValueError): dates+=1
    items={"Found":len(files),"Expected":expected,"Wrong size":size,"Malformed header":header,
           "Unexpected file numbering":order,"Invalid UTC":dates,"Counter discontinuities":counter,
           "Structure":"Matched" if len(files)==expected and not (size or header or order or dates or counter) else "Review"}
    csv_file=Path(folder)/"paired_camera_host_utc.csv"
    if csv_file.is_file() and csv_file.stat().st_size<=16*1024**2:
        data=paired(csv_file.read_text(encoding="utf-8-sig"))
        items.update(data["items"])
        if items["Rows"]!=len(files) or items["Frame index mismatches"]: items["Structure"]="Review"
    return {"format":"colibri.audit.1","machine":machine,"items":items}

def inventory():
    """Presence only. No driver activation, startup script execution or credential collection."""
    if os.name!="nt": raise ValueError("Run inventory on one of the Windows telescope PCs.")
    import winreg
    b=os.environ["COMPUTERNAME"].upper()
    if b not in BIRDS: raise ValueError("Unknown host. Expected a Colibri PC.")
    docs=Path.home()/"Documents"
    desktop=Path.home()/"Desktop"
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as k:
            docs=Path(os.path.expandvars(winreg.QueryValueEx(k,"Personal")[0]))
            desktop=Path(os.path.expandvars(winreg.QueryValueEx(k,"Desktop")[0]))
    except OSError: pass
    gh=docs/"GitHub"
    repo=gh/"ColibriObservatory"
    acp=repo/"ACPScripts"
    grab=gh/"ColibriGrab"/"ColibriGrab"
    checks={"Native camera":grab/"ColibriGrab.exe",
        "PairedUTC build":grab/"_build_BufferedUTC_Overlap"/"ColibriGrab_BufferedUTC_Overlap_PairedUTC.exe",
        "Night scheduler":repo/"scheduler"/"run_scheduler.py","Plate solver":acp/"ExtraScripts"/"astrometry_correction.py",
        "Focus":repo/"PyFocus"/"ColibriGrab_Method"/"ColibriFocus.py",
        "Pointing model file":Path(r"C:\Users\Public\Documents\ACP Config\Active.clb"),
        "Seletek":Path(r"C:\Program Files (x86)\Seletek\Focuser.exe"),
        "FLI Pilot":Path(r"C:\Program Files\Finger Lakes Instrumentation\FliPilot\FLIPilot.exe"),
        "Power client on Desktop":desktop/"curl.exe",
        "Science root":Path(r"D:\ColibriData"),"Test root":Path(r"D:\colibrigrab_tests")}
    for f in ["Colibri-Startup.js","ColibriStartup.js","SyncPointingModel.js","RunColibri.js","RunOccultation.js","ColibriAsteroidSurvey.js"]:
        checks[f]=acp/f
    out={k:"Found" if p.exists() else "Check path" for k,p in checks.items()}
    out["Weather launcher matches"]=len(list(desktop.glob("weatherPlot*")))
    out["Startup checklists"]=len(list(Path("D:/Logs/ColibriStartup").glob("ACP-Startup_*.checklist.json")))
    out["Python"]=sys.version.split()[0]
    try: out["D drive free"]=str(round(shutil.disk_usage("D:/").free/1024**4,3))+" TiB"
    except OSError: out["D drive free"]="Unknown"
    # Probe both registry views. Never instantiate a COM server.
    for dev in ("Telescope","Dome","Focuser","SafetyMonitor","ObservingConditions","Camera"):
        names=set()
        for view in (winreg.KEY_WOW64_32KEY,winreg.KEY_WOW64_64KEY):
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,"SOFTWARE\\ASCOM\\"+dev+" Drivers",0,winreg.KEY_READ|view) as key:
                    for i in range(min(winreg.QueryInfoKey(key)[0],100)): names.add(winreg.EnumKey(key,i))
            except OSError: pass
        out[dev+" registrations"]=", ".join(sorted(names)) or "None detected in ASCOM registry"
    return dict(format="colibri.inventory.1",machine=b,items=out)

if __name__=="__main__":
    import argparse
    p=argparse.ArgumentParser()
    p.add_argument("action",choices=["inventory","audit"])
    p.add_argument("folder",nargs="?",type=Path)
    p.add_argument("--expected",type=int,default=2400)
    p.add_argument("--bird",choices=BIRDS,default=os.environ.get("COMPUTERNAME","").upper())
    a=p.parse_args()
    try:
        if a.action=="inventory": report=inventory()
        else:
            if not a.folder:
                from tkinter import Tk,filedialog
                root=Tk()
                root.withdraw()
                chosen=filedialog.askdirectory(title="Select one finished RCD run")
                root.destroy()
                if not chosen: raise SystemExit("Cancelled.")
                a.folder=Path(chosen)
            report=audit(a.folder,a.expected,a.bird)
        out=Path.cwd()/(report["machine"]+"-"+a.action+"-"+dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")+".json")
        with out.open("x",encoding="utf-8") as f: json.dump(report,f,indent=2)
        print("Saved",out)
    except (ValueError,OSError,ImportError) as e: raise SystemExit(str(e))
