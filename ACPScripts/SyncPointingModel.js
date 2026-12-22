// Load THIS file into ACP; ACP calls main() automatically.
// Routine startup ONLY after training with the Park 2 launcher has completed.
// Start physically parked at Park 2, without moving the mount by hand.
// AP driver: Park To = Park 2; Unpark From = Last Parked.
// Reconnects ACP to establish a fresh first sync, then unparks and syncs in place.
// Preserves the saved model. No training, GoTo, or elevation-setting changes.
// Returns parked. TEST still operates hardware. Read README before use.
var PARK2_TEST_ONLY = false;
var syncLogFile = "";
var syncLogPrefix = "COLIBRI_STARTUP_LOG|";
var syncLogArgument = Util.ChainParameter;

if (syncLogArgument != null &&
    String(syncLogArgument).indexOf(syncLogPrefix) === 0)
{
    syncLogFile = String(syncLogArgument).substring(syncLogPrefix.length);
    Util.ChainParameter = "";
}

function syncPrint(message)
{
    var d = new Date();
    function p(n) { return ("0" + n).slice(-2); }

    var line = d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" +
        p(d.getUTCDate()) + "T" + p(d.getUTCHours()) + ":" +
        p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds()) + "Z  " + message;

    Console.PrintLine(line);
    if (!syncLogFile) return; // Standalone run: console only.

    var fso = new ActiveXObject("Scripting.FileSystemObject");
    if (!/\.log$/i.test(syncLogFile) || !fso.FileExists(syncLogFile))
    {
        syncLogFile = "";
        throw new Error("The startup log is missing or invalid.");
    }

    var file = null;
    try
    {
        file = fso.OpenTextFile(syncLogFile, 8, false, 0);
        file.WriteLine(line);
    }
    catch (loggingError)
    {
        syncLogFile = "";
        throw loggingError;
    }
    finally
    {
        if (file !== null) file.Close();
    }
}

var logRoot = "C:\\ProgramData\\Astro-Physics\\ASCOM\\Logs";
function latestAP(fs) {
    var it = new Enumerator(fs.GetFolder(logRoot).Files), best = "", name;
    for (; !it.atEnd(); it.moveNext()) {
        name = String(it.item().Name);
        if (/^AP_ASCOM_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.log$/.test(name) && name > best)
            best = name;
    }
    if (!best) throw new Error("No AP ASCOM debug log found.");
    return logRoot + "\\" + best;
}
function gap(a,b) {
    var h = Math.abs(a.ra-b.ra);
    return Math.max(Math.min(h,24-h)*54000, Math.abs(a.dec-b.dec)*3600);
}
function parseAP(r,d) {
    var a = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d(?:\.\d+)?)#$/.exec(r);
    var b = /^([+-])(0[0-2])\*([0-5]\d):([0-5]\d(?:\.\d+)?)#$/.exec(d);
    if (!a || !b) throw new Error("Invalid AP reply near Park 2: "+r+" / "+d);
    return {ra:Number(a[1])+Number(a[2])/60+Number(a[3])/3600,
        dec:(b[1]==="-"?-1:1)*(Number(b[2])+Number(b[3])/60+Number(b[4])/3600)};
}
// Observe normal driver polling. Never open another mount connection.
// Require a new Tracking transition in the same UTC log and recent paired replies.
function readPark2AP(fs,path,start) {
    if (fs.GetFile(path).Size > 8388608) throw new Error("AP session log too large for in-loop check.");
    var file = fs.OpenTextFile(path,1,false,0), lines, i, m, time, r=null, rt, q=null, on=false, requested=false;
    try { if (file.AtEndOfStream) return null; lines=file.ReadAll().split("\n"); }
    finally { file.Close(); }
    for (i=0;i<lines.length;i++) {
        m=/^\d+\s+(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3}):/.exec(lines[i]);
        if (!m) continue;
        time=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6],+m[7]);
        if (time<start) continue;
        if (/SET Tracking = True/.test(lines[i])) { requested=true; on=false; r=null; q=null; }
        if (requested && /CommandBlind TX=':RT2#'/.test(lines[i])) { on=true; r=null; q=null; }
        if (!on) continue;
        if (/SET Tracking = False|TX=':(CMR?|MS|Q|KA|RT[013-9])#'/.test(lines[i]))
            throw new Error("Unexpected mount command during measurement.");
        m=/Reply Received \(TX=':G([RD])#'\), RX='([^']+)'/.exec(lines[i]);
        if (!m) continue;
        if (m[1]==="R") { r=m[2]; rt=time; }
        else if (r!==null && time>=rt && time-rt<800) {
            q=parseAP(r,m[2]); q.time=rt; r=null;
        }
    }
    return q;
}
function guard(s) {
    if (s.Connected!==true || s.Slewing!==false || Dome.Available!==true ||
        Dome.ShutterStatus!==1 || Dome.Slewing!==false || s.CanPark!==true)
        throw new Error("Need connected idle mount and stationary closed dome.");
    var alt=s.Altitude, az=s.Azimuth;
    if (typeof alt!=="number" || typeof az!=="number" ||
        !isFinite(alt) || !isFinite(az) || Math.abs(alt)>2 || Math.abs(az-90)>2)
        throw new Error("Outside Park 2 guard: Alt="+alt+" Az="+az);
}
function acpRead(s) {
    var a={ra:s.RightAscension,dec:s.Declination};
    if (typeof a.ra!=="number" || typeof a.dec!=="number" ||
        !isFinite(a.ra) || !isFinite(a.dec) || a.ra<0 || a.ra>=24 || Math.abs(a.dec)>=3)
        throw new Error("Invalid ACP coordinates.");
    return a;
}
function checkTracking(s) {
    guard(s);
    if (s.AtPark!==false || s.Tracking!==true || !Util.PointingCorrectionEnabled)
        throw new Error("Lost unparked tracking or pointing correction.");
}
function measure(s,fs,path,start) {
    var prev=null, b, a, age, i, n;
    for (i=0;i<20 && new Date().getTime()-start<20000;i++) {
        Util.WaitForMilliseconds(1000);
        checkTracking(s);
        a=acpRead(s);
        b=readPark2AP(fs,path,start);
        if (!b || b.time<start+1000) continue;
        age=new Date().getTime()-b.time;
        if (age<0 || age>3000) continue;
        n=gap(a,b);
        syncPrint("ACP RA="+a.ra+" Dec="+a.dec+" AP RA="+b.ra+" Dec="+b.dec+
            " sample UTC ms="+b.time+" gap="+n.toFixed(2)+" arcsec");
        if (n>3) { prev=null; continue; }
        if (prev && b.time-prev.time>=1000 && b.time-prev.time<=4000 &&
            gap(prev,b)<=3 && new Date().getTime()-start>=6000) {
            checkTracking(s);
            a=acpRead(s);
            age=new Date().getTime()-b.time;
            if (age>=0 && age<=3000 && gap(a,b)<=3 && new Date().getTime()-start<=20000) {
                if (PARK2_TEST_ONLY===false) s.SyncToCoordinates(a.ra,a.dec);
                return a;
            }
        }
        if (!prev || b.time-prev.time>=1000) prev=b;
    }
    throw new Error("No fresh stable AP/ACP agreement. Check UTC, driver debug logging and live reads: "+path);
}
function restore(s) {
    if (s.Connected!==true) throw new Error("Connection lost.");
    if (s.Tracking===true) s.Tracking=false;
    var i;
    for (i=0;i<10 && s.Tracking===true;i++) Util.WaitForMilliseconds(250);
    guard(s);
    if (s.Tracking!==false) throw new Error("Tracking OFF unconfirmed.");
    if (s.AtPark===false) s.Park();
    for (i=0;i<120 && s.Connected===true && (s.AtPark!==true || s.Slewing!==false);i++)
        Util.WaitForMilliseconds(500);
    Util.WaitForMilliseconds(1000);
    guard(s);
    if (s.AtPark!==true || s.Tracking!==false) throw new Error("Standby unconfirmed.");
}
function desc(e) { return e.description || e.message || String(e); }
function main() {
    var fs=new ActiveXObject("Scripting.FileSystemObject"),s=Util.ScriptTelescope;
    var model="C:\\Users\\Public\\Documents\\ACP Config\\Active.clb";
    var owns=false, failure="", a, start, path;
    try {
        if (!Util.PointingCorrectionEnabled || !fs.FileExists(model))
            throw new Error("Need ACP correction enabled and Active.clb present.");
        if (s.Connected!==true) throw new Error("Connect and verify Park 2 first.");
        syncPrint("Park 2 "+(PARK2_TEST_ONLY?"TEST (no sync)":"LIVE")+" model bytes="+fs.GetFile(model).Size);
        Util.WaitForMilliseconds(5000);
        guard(s);
        if (s.AtPark!==true || s.Tracking!==false)
            throw new Error("Use standby preparation first. Need verified Park 2.");
        s.Connected=false;
        if (s.Connected!==false) throw new Error("ACP disconnect unconfirmed.");
        s.Connected=true;
        s=Util.ScriptTelescope;
        owns=true;
        Util.WaitForMilliseconds(5000);
        guard(s);
        if (s.Tracking!==false || s.CanSetTracking!==true || s.CanSync!==true || s.CanUnpark!==true)
            throw new Error("Check driver capabilities and disable automatic tracking on unpark.");
        path=latestAP(fs);
        syncPrint("AP session "+path);
        guard(s);
        if (s.AtPark===true) s.Unpark();
        Util.WaitForMilliseconds(1000);
        guard(s);
        if (s.AtPark!==false || s.Tracking!==false)
            throw new Error("Expected unparked with tracking OFF.");
        start=new Date().getTime();
        s.Tracking=true;
        a=measure(s,fs,path,start);
    } catch(e) { failure=desc(e); }
    if (owns) {
        try { restore(s); }
        catch(cleanup) { failure+=" CHECK MOUNT AND SHUTTER NOW. Standby unconfirmed: "+desc(cleanup); }
    }
    if (failure) {
        syncPrint("Park 2 stopped: "+failure);
        throw new Error(failure);
    }
    syncPrint((PARK2_TEST_ONLY?"TEST PASSED. No sync issued.":"Initial ACP sync returned.")+
        " RA="+a.ra+" Dec="+a.dec+" Park 2 verified, tracking OFF, shutter CLOSED.");
    if (PARK2_TEST_ONLY!==false)
        throw new Error("Test only. Startup intentionally stopped before handoff.");
}
