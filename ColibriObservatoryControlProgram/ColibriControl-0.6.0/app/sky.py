"""Low-precision, offline planning models. Never use these numbers to move equipment."""
import math as m
import datetime as dt
import re
from functools import lru_cache

LAT, LON, ELEV = 43.1933, -81.3160, 224
DEG = m.pi / 180
J2000 = 2451545.0

def utc(t):
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def epoch(s):
    if not isinstance(s,str) or not re.fullmatch(r"20[0-9]{2}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z", s):
        raise ValueError("Use a UTC date and time in 2000–2099, ending in Z.")
    return int(dt.datetime.fromisoformat(s[:-1]+"+00:00").timestamp())

def jd(t):
    return 2440587.5+t/86400

def sin(x): return m.sin(x*DEG)
def cos(x): return m.cos(x*DEG)
def asin(x): return m.asin(min(1,max(-1,x)))/DEG
def atan(y,x): return m.atan2(y,x)/DEG % 360
def wrap(x): return (x+180)%360-180
def lst(t): return (280.46061837 + 360.98564736629*(jd(t)-J2000) + LON)%360

def precess(ra,dec,t,reverse=False):
    # IAU 1976 rotation, J2000 <-> mean of date, degrees
    a=(jd(t)-J2000)/36525
    zeta=(2306.2181+.30188*a+.017998*a*a)*a/3600
    z=(2306.2181+1.09468*a+.018203*a*a)*a/3600
    theta=(2004.3109-.42665*a-.041833*a*a)*a/3600
    if reverse: zeta,z,theta=-z,-zeta,-theta
    x=cos(dec)*cos(ra+zeta)
    return ((atan(cos(dec)*sin(ra+zeta),cos(theta)*x-sin(theta)*sin(dec))+z)%360,
            asin(sin(theta)*x+cos(theta)*sin(dec)))

def horizontal(ra,dec,t):
    h=wrap(lst(t)-ra)
    alt=asin(sin(LAT)*sin(dec)+cos(LAT)*cos(dec)*cos(h))
    az=atan(-cos(dec)*sin(h),sin(dec)*cos(LAT)-cos(dec)*cos(h)*sin(LAT))
    return alt,az,h

def separation(a,b):
    return 2*asin(m.sqrt(sin((a[1]-b[1])/2)**2+cos(a[1])*cos(b[1])*sin((a[0]-b[0])/2)**2))

def eq(lon,lat,d):
    e=23.4393-3.563e-7*d
    return atan(sin(lon)*cos(e)*cos(lat)-sin(lat)*sin(e),cos(lon)*cos(lat)),asin(sin(lat)*cos(e)+cos(lat)*sin(lon)*sin(e))

def sun(t):
    d=jd(t)-J2000
    g=357.529+.98560028*d
    return eq(280.459+.98564736*d+1.915*sin(g)+.020*sin(2*g),0,d)

def opposition(t):
    ra,dec=sun(t)
    return precess((ra+180)%360,-dec,t,True)

def moon(t):
    # Truncated lunar longitude/latitude series and first-order parallax.
    d=jd(t)-J2000
    L=218.316+13.176396*d
    M=134.963+13.064993*d
    S=357.529+.98560028*d
    D=297.850+12.190749*d
    F=93.272+13.229350*d
    lon=(L+6.289*sin(M)+1.274*sin(2*D-M)+.658*sin(2*D)+.214*sin(2*M)
         -.186*sin(S)-.114*sin(2*F)+.059*sin(2*D-2*M)+.057*sin(2*D-S-M)+.053*sin(2*D+M))
    lat=5.128*sin(F)+.280*sin(M+F)+.277*sin(M-F)+.173*sin(2*D-F)
    ra,dec=eq(lon,lat,d)
    p=6378/(385001-20905*cos(M)-3699*cos(2*D-M)-2956*cos(2*D))
    x=cos(ra)*cos(dec)-p*cos(LAT)*cos(lst(t))
    y=sin(ra)*cos(dec)-p*cos(LAT)*sin(lst(t))
    z=sin(dec)-p*sin(LAT)
    return atan(y,x),atan(z,m.hypot(x,y)) if z>=0 else atan(z,m.hypot(x,y))-360

@lru_cache(maxsize=8192)
def sky(ra,dec,t):
    target=precess(ra,dec,t)
    alt,az,ha=horizontal(*target,t)
    return dict(alt=alt,az=az,ha=ha,moon=separation(target,moon(t)),sun=horizontal(*sun(t),t)[0])

def reasons(kind,s):
    low=20 if kind=="opposition" else 10
    return [msg for bad,msg in (
        (s["sun"] > -18, "Sun above −18°"),
        (s["alt"] < low, f"Below {low}° altitude"),
        (s["alt"] > 85 and kind=="opposition","Above 85° altitude"),
        (s["moon"] < 15,"Moon within 15°")) if bad]

def evaluate(plan,t):
    pos=sky(plan["ra"],plan["dec"],t)
    return {**{k:round(v,3) for k,v in pos.items()},"holds":reasons(plan["kind"],pos)}

def night(t):
    # Return a dark interval containing t or the next one. Restricted to Elginfield.
    def dark(s): return horizontal(*sun(s),s)[0]<=-18
    s=int(t//60)*60
    while dark(s): s-=60
    while not dark(s): s+=60
    e=s
    while dark(e): e+=60
    return s,e

@lru_cache(maxsize=64)
def plot(ra,dec,t):
    return [[u,*[round(sky(ra,dec,u)[k],2) for k in ("alt","moon","sun")]]
             for u in range(t-3600,t+7*3600+1,300)]
