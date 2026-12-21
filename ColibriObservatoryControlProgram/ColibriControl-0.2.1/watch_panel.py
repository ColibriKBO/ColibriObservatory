"""Optional read-only receiver display. Reads real watchdog status files in one folder."""
import argparse
import json
from pathlib import Path
import time
import datetime
from guardian import BIRDS,SOURCES

def inspect(folder,bird,now):
    try:
        path=folder/(bird+"-watch.json")
        if not path.is_file() or path.is_symlink() or path.stat().st_size>8192:
            raise ValueError()
        d=json.loads(path.read_text(encoding="utf-8"))
        if d["machine"]!=bird or d["format"]!="colibri.guard.1" or d["source"] not in SOURCES:
            raise ValueError()
        t=datetime.datetime.strptime(d["utc"],"%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp()
        if not -2<=now-t<=7 or not -2<=now-path.stat().st_mtime<=7:
            return "STALE","No fresh receiver report. Inspect the monitor."
        if d["status"]=="ALARM" or d["incident"]:
            return "ALARM",str(d["incident"] or "Inspect the receiver.")[:120]
        if d["status"]=="WAITING": return "WAITING","Awaiting first heartbeat."
        if d["status"]!="RECEIVING" or type(d["age_seconds"]) not in (int,float): raise ValueError()
        if not 0<=d["age_seconds"]<15 or d["age_seconds"]+max(0,now-t)>=15:
            return "STALE","Heartbeat due. Check the receiver."
        return "RECEIVING",d["source"]+" heartbeat | last packet "+str(d["last_packet_utc"])
    except (ValueError,TypeError,KeyError,AttributeError,OSError,OverflowError):
        return "UNKNOWN","No usable receiver report."

def main():
    import tkinter as tk
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder",type=Path,default=Path("watch"))
    parser.add_argument("--birds",nargs="+",choices=BIRDS,default=BIRDS)
    a=parser.parse_args()
    root=tk.Tk()
    root.title("Colibri | Independent watchdog")
    root.geometry("750x"+str(200+98*len(a.birds)))
    root.configure(background="#0b111a")
    def text(msg,size,fg):
        w=tk.Label(root,text=msg,font=("Segoe UI",size),anchor="w",bg="#0b111a",fg=fg,justify="left",wraplength=680)
        w.pack(fill="x",padx=22,pady=5)
        return w
    text("Colibri   /   Receiver health",20,"#ebf4fc")
    text("Real monitor files. No device control. Mount, shutter and camera states are unknown.",11,"#f7c678")
    rows={b:(text(b,15,"white"),text("",11,"#bdcfe0")) for b in a.birds}
    status=text("",10,"#97adbe")
    text("An alarm stays active when the sender returns. Check the journal before rearming.",10,"#a8c5db")
    next_bell=0
    def update():
        nonlocal next_bell
        issue=False
        for b,(heading,desc) in rows.items():
            state,detail=inspect(a.folder,b,time.time())
            issue|=state in ("ALARM","STALE","UNKNOWN")
            heading.config(text=b.title()+"   /   "+state,fg={"RECEIVING":"#59dec6","WAITING":"#f7c678"}.get(state,"#ff8c91"))
            desc.config(text=detail)
        if issue and time.monotonic()>=next_bell:
            root.bell()
            next_bell=time.monotonic()+10
        status.config(text=time.strftime("%Y-%m-%d %H:%M:%S UTC",time.gmtime())+"   |   "+str(a.folder.resolve()))
        root.after(1000,update)
    update()
    root.mainloop()

if __name__=="__main__": main()
