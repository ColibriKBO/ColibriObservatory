"""Local session accounting. A stop request only targets our ACP sampling loop."""
import os, time
from feeds import read_json
from mount_check import baseline, numeric

def session(row,bird):
    if not isinstance(row,dict) or row.get('bird')!=bird:return
    s=row.get('session')
    if type(s)==int and 946684800000<=s<=4102444800000:return s

def request_stop(folder,bird):
    try:
        r=read_json(folder/'acp.json')
        s=session(r,bird)
        if s and r.get('state')=='sample' and numeric(r.get('t')) and 0<=time.time()-r['t']<=10:
            tmp=folder/'readback-stop.tmp'
            tmp.write_text(bird+'|'+str(s),encoding='ascii')
            os.replace(tmp,folder/'readback-stop.txt')
            return 'Requested end of this Colibri readback. Wait for the ACP console to confirm.'
    except (OSError,ValueError,TypeError,RecursionError):pass
    return 'No fresh compatible readback found or request failed. Check ACP. No equipment command sent.'

class Session:
    def __init__(self):
        self.id=None
        self.stats=None
    def observe(self,folder,bird,e,now):
        try:
            r=read_json(folder/'acp.json')
            key=session(r,bird)
            if key and r.get('state')=='ended' and key==self.id:
                self.stats['state']='Ended'
                return dict(self.stats)
            b=baseline(e)
            if (key and b and r.get('state')=='sample' and r.get('t')==b['t']
                    and 0<=now-b['t']<=10 and 0<=b['t']-key/1000<=360):
                if key!=self.id:
                    self.id=key
                    self.stats=dict(start=key/1000,last=0,count=0,park2=0,closed=0,unsafe=0,
                                    unknownWeather=0,gaps=0,streak=0,longest=0)
                v=self.stats
                if b['t']>v['last']:
                    if v['last'] and b['t']-v['last']>5:
                        v['gaps']+=1;v['streak']=0
                    v['last']=b['t'];v['count']+=1
                    v['park2']+=int(b['park2'])
                    closed=b['shutter']==1 and b['rotating'] is False
                    v['closed']+=int(closed)
                    v['unsafe']+=int(b['safe'] is False)
                    v['unknownWeather']+=int(b['safe'] is None)
                    v['streak']=v['streak']+1 if closed and b['park2'] else 0
                    v['longest']=max(v['longest'],v['streak'])
                v['state']='Sampling'
        except (OSError,ValueError,LookupError,TypeError,RecursionError,AttributeError):pass
        if self.stats:
            if self.stats['state']!='Ended' and not 0<=now-self.stats['last']<=10:
                self.stats['state']='Expired'
            return dict(self.stats)
