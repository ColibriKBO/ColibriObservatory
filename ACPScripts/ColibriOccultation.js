////////////////////////////////////////////////////////////////////////////////|
//==============================================================================|
//------------------------------------------------------------------------------|
// ColibriOccultation.js                                                       |
// Manual closed-loop pointing script for occultation target star.              |
// Run from ACP console.                                                        |
//------------------------------------------------------------------------------|
//==============================================================================|
////////////////////////////////////////////////////////////////////////////////|

////////////////
/////
//------------------------------------------------------
//
// Global Variables
//
//
var ForReading = 1;
var ForAppending = 8;
var USE_TOPOCENTRIC_SLEWS = true;
var elevationLimit = 10;
var MAX_SLEW_ATTEMPTS = 10;
var SHUTTER_TIMEOUT_MS = 180000;
var MOTION_TIMEOUT_MS = 180000;
var POINTING_TOLERANCE_ARCSEC = 10;
var ALLOW_UNVERIFIED_POINTING = false; // Explicit opt-in only; default is to stop after failed verification.
var phase = "INITIALIZE";
var weatherUnsafe = false;
var logBroken = false;
var childSequence = 0;
var scienceStarted = false;
var scienceVerified = false;
var pointingVerified = false;
var fso, ts;
//------------------------------------------------------

// ===== USER INPUT FROM OCCULT WATCHER =====
//  ** Replace these with the Occult Watcher (OW) target occulting star coordinates, NOT the asteroid/occulter's coordinates. **

var TARGET_NAME = "1999 RM110"; // Conventionally named after the occulting body

// Event timing notes only:
var EVENT_UTC = "2026-12-03 11:37:43 UTC";
var EVENT_UTC_COMPACT = "20261203T113743UT";

var START_UTC = "2026-12-03 11:22:43 UTC";

var LogFile = "D:\\Logs\\ACP\\" + Util.FormatVar(Util.SysUTCDate, "yyyymmdd_HhNnSs") + "-ColibriOccultation.log";

// ** RA in j2000 hours/min/sec from OW: **
var TARGET_RA_H = 11;
var TARGET_RA_M = 27;
var TARGET_RA_S = 53.6;

// ** Dec in j2000 deg/arcmin/arcsec from OW: **
var TARGET_DEC_SIGN = -1;
var TARGET_DEC_D = 0;
var TARGET_DEC_M = 55;
var TARGET_DEC_S = 10.7;

// Higher level camera settings are handled in the ColibriGrab or in via the command func that calls it below. 
var exposureMs = 25;
var durationSeconds = 30 * 60; // Nominal acquisition duration AFTER startup and pointing.

// Number of dark frames to collect
var N_DarkFrames = 10;
//
//
//
//
//------------------------------------------------------
///////
////////////////


// ACP JScript (ES3). No manual main() invocation: ACP calls main().
// Persistent log is opened and closed for every message to reduce lost lines on abort.
function errorText(e) {
    var parts = [];
    try { if (e.number !== undefined) parts.push("number=" + e.number + " (0x" + (e.number >>> 0).toString(16) + ")"); } catch (ignore) {}
    try { if (e.description) parts.push("description=" + e.description); } catch (ignore2) {}
    try { if (e.message) parts.push("message=" + e.message); } catch (ignore3) {}
    try { if (e.source) parts.push("source=" + e.source); } catch (ignore4) {}
    return parts.length ? parts.join("; ") : String(e);
}
function log(level, message) {
    var line = Util.SysUTCDate + " [" + level + "] [" + phase + "] " + message;
    try { Console.PrintLine(line); } catch (e) {}
    try {
        ts = fso.OpenTextFile(LogFile, ForAppending, true);
        try { ts.WriteLine(line); } finally { ts.Close(); ts = null; }
    } catch (e2) {
        logBroken = true;
        try { Console.PrintLine("CRITICAL: Cannot persist log " + LogFile + ": " + errorText(e2)); } catch (ignore) {}
    }
}
function setPhase(name) { phase = name; log("INFO", "BEGIN " + name); }
function requireLogging() { if (logBroken) throw new Error("Persistent log unavailable; refusing to continue observation."); }
function nowMs() { return new Date().getTime(); }
function ensureFolder(path) {
    if (!fso.FolderExists(path)) {
        var parent = fso.GetParentFolderName(path);
        if (parent && !fso.FolderExists(parent)) ensureFolder(parent);
        fso.CreateFolder(path);
    }
}
function value(read) { try { return String(read()); } catch (e) { return "UNAVAILABLE(" + errorText(e) + ")"; } }
function shutterName(n) {
    var names = ["OPEN", "CLOSED", "OPENING", "CLOSING", "ERROR"];
    return n >= 0 && n <= 4 ? names[n] + "(" + n + ")" : "UNKNOWN(" + n + ")";
}
function weatherSnapshot() {
    return "Available=" + value(function(){return Weather.Available;}) +
        " Safe=" + value(function(){return Weather.Safe;}) +
        " Precipitation=" + value(function(){return Weather.Precipitation;}) +
        " Clouds=" + value(function(){return Weather.Clouds;}) +
        " WindVelocity=" + value(function(){return Weather.WindVelocity;});
}
function snapshot(label) {
    log("INFO", label + " WEATHER " + weatherSnapshot());
    log("INFO", label + " TELESCOPE Connected=" + value(function(){return Telescope.Connected;}) +
        " AtPark=" + value(function(){return Telescope.AtPark;}) +
        " Tracking=" + value(function(){return Telescope.Tracking;}) +
        " Slewing=" + value(function(){return Telescope.Slewing;}) +
        " RA(h)=" + value(function(){return Telescope.RightAscension;}) +
        " Dec(deg)=" + value(function(){return Telescope.Declination;}) +
        " Alt=" + value(function(){return Telescope.Altitude;}) +
        " Az=" + value(function(){return Telescope.Azimuth;}) +
        " EquatorialSystem=" + value(function(){return Telescope.EquatorialSystem;}) +
        " SideOfPier=" + value(function(){return Telescope.SideOfPier;}));
    log("INFO", label + " DOME Shutter=" + value(function(){return shutterName(Number(Dome.ShutterStatus));}) +
        " Slave=" + value(function(){return Dome.Slave;}) +
        " Slewing=" + value(function(){return Dome.Slewing;}) +
        " Az=" + value(function(){return Dome.Azimuth;}) +
        " AtPark=" + value(function(){return Dome.AtPark;}) +
        " AtHome=" + value(function(){return Dome.AtHome;}));
}
function requireWeather() {
    try {
        if (!Weather.Available) throw new Error("ACP Weather.Available is false");
        if (!Weather.Safe) throw new Error("ACP Weather.Safe is false");
    } catch (e) {
        weatherUnsafe = true;
        log("ERROR", "WEATHER NOT SAFE OR UNAVAILABLE: " + errorText(e) + " | " + weatherSnapshot());
        throw e;
    }
}
function requireObservingState() {
    requireLogging(); requireWeather();
    if (Number(Dome.ShutterStatus) != 0) throw new Error("Shutter not OPEN: " + shutterName(Number(Dome.ShutterStatus)));
    if (!Dome.Slave) throw new Error("Dome slaving is OFF");
    if (!Telescope.Connected || Telescope.AtPark || !Telescope.Tracking) throw new Error("Mount not connected/unparked/tracking");
    if (Number(Telescope.Altitude) < elevationLimit) throw new Error("Actual telescope altitude below limit: " + Telescope.Altitude);
}
function waitFor(label, predicate, timeoutMs, checkWeather) {
    var start = nowMs(), next = start;
    while (true) {
        if (checkWeather) { requireLogging(); requireWeather(); }
        if (predicate()) { log("INFO", label + " confirmed after " + ((nowMs()-start)/1000).toFixed(1) + " s"); return; }
        if (nowMs() - start >= timeoutMs) throw new Error(label + " timed out after " + timeoutMs/1000 + " s");
        if (nowMs() >= next) { log("INFO", "Waiting: " + label + " (" + Math.floor((nowMs()-start)/1000) + " s)"); next = nowMs()+10000; }
        Util.WaitForMilliseconds(500);
    }
}
function connectScope() {
    log("INFO", "Telescope.Connected before startup=" + Telescope.Connected);
    if (!Telescope.Connected) { log("INFO", "COMMAND Telescope.Connected=true"); Telescope.Connected = true; }
    if (!Telescope.Connected) throw new Error("Telescope connection failed");
    log("INFO", "Telescope connection confirmed");
}
function domeOpen() {
    requireWeather();
    var st = Number(Dome.ShutterStatus);
    log("INFO", "Initial shutter=" + shutterName(st));
    if (st == 3) {
        waitFor("Shutter CLOSED before opening", function(){var x=Number(Dome.ShutterStatus); if(x==4)throw new Error("Shutter ERROR while closing");return x==1;}, SHUTTER_TIMEOUT_MS, true);
        st = Number(Dome.ShutterStatus);
    }
    if (st == 1) { log("INFO", "COMMAND Dome.OpenShutter()"); Dome.OpenShutter(); }
    else if (st != 0 && st != 2) throw new Error("Cannot open shutter in state " + shutterName(st));
    waitFor("Shutter OPEN", function(){var x=Number(Dome.ShutterStatus); if(x==4)throw new Error("Shutter ERROR while opening");return x==0;}, SHUTTER_TIMEOUT_MS, true);
}
function domeClose() {
    var st = Number(Dome.ShutterStatus);
    log("INFO", "Initial shutdown shutter=" + shutterName(st));
    // Same order as original for normal closure; don't wait for opening to finish in unsafe weather.
    if (st != 1 && st != 3) { log("INFO", "COMMAND Dome.CloseShutter()"); Dome.CloseShutter(); }
    waitFor("Shutter CLOSED", function(){var x=Number(Dome.ShutterStatus); if(x==4)throw new Error("Shutter ERROR while closing");return x==1;}, SHUTTER_TIMEOUT_MS, false);
}
function parkScope() {
    if (!Telescope.Connected) throw new Error("Telescope disconnected; park not verified");
    if (Telescope.CanSetTracking && Telescope.Tracking) { log("INFO", "COMMAND Telescope.Tracking=false"); Telescope.Tracking=false; }
    if (!Telescope.AtPark) { log("INFO", "COMMAND Telescope.Park()"); Telescope.Park(); }
    waitFor("Telescope PARKED", function(){return Telescope.AtPark;}, MOTION_TIMEOUT_MS, false);
    if (Telescope.Tracking) throw new Error("Mount reports tracking after parking");
}
function domePark() {
    if (Number(Dome.ShutterStatus)!=1) throw new Error("Refusing dome park/home: shutter closure unconfirmed");
    if (Dome.Slave) { log("INFO", "COMMAND Dome.Slave=false"); Dome.Slave=false; }
    if (Dome.Slave) throw new Error("Could not disable dome slaving");
    if (Dome.CanPark) {
        if (!Dome.AtPark) { log("INFO", "COMMAND Dome.Park()"); Dome.Park(); }
        waitFor("Dome PARKED", function(){return Dome.AtPark;}, MOTION_TIMEOUT_MS, false);
    } else {
        if (!Dome.AtHome) { log("INFO", "COMMAND Dome.FindHome()"); Dome.FindHome(); }
        waitFor("Dome HOMED", function(){return Dome.AtHome;}, MOTION_TIMEOUT_MS, false);
    }
}
function shutDown() {
    setPhase("SHUTDOWN"); snapshot("Before shutdown");
    var ok = true, closed = false, parked = false;
    // The site's weather-safety script closes first; preserve park-first for normal shutdown.
    try { if (!Weather.Available || !Weather.Safe) weatherUnsafe = true; } catch (e) { weatherUnsafe = true; }
    function closeStep() { try { domeClose(); closed=true; } catch(e){ok=false;log("CRITICAL","SHUTTER CLOSE FAILED: "+errorText(e));} }
    function parkStep() { try { parkScope(); parked=true; } catch(e){ok=false;log("CRITICAL","TELESCOPE PARK FAILED: "+errorText(e));} }
    if (weatherUnsafe) { closeStep(); parkStep(); } else { parkStep(); closeStep(); }
    if (closed && parked) { try { domePark(); } catch(e2){ok=false;log("CRITICAL","DOME PARK/HOME FAILED: "+errorText(e2));} }
    else { ok=false; log("CRITICAL", "Skipping dome park/home because shutter or telescope state is unconfirmed"); }
    try { if (!Telescope.AtPark || Telescope.Tracking || Number(Dome.ShutterStatus)!=1) throw new Error("Final park/tracking/shutter states incorrect"); }
    catch(e3){ok=false;log("CRITICAL","Final shutdown verification failed: "+errorText(e3));}
    snapshot("After shutdown");
    log(ok ? "INFO":"CRITICAL", ok ? "SHUTDOWN VERIFIED by driver states" : "SHUTDOWN INCOMPLETE - operator attention required");
    return ok;
}
function waitMotion() {
    waitFor("Telescope/dome motion stopped", function(){return !Telescope.Slewing && !Dome.Slewing;}, MOTION_TIMEOUT_MS, true);
    Util.WaitForMilliseconds(2500); // Allow a delayed slave movement to start.
    waitFor("Telescope/dome settled", function(){return !Telescope.Slewing && !Dome.Slewing;}, MOTION_TIMEOUT_MS, true);
    requireObservingState();
}
function gotoRADec(ra, dec) {
    if (!isValidRaHoursDecDeg(ra, dec)) throw new Error("Invalid requested RA/Dec: " + ra + "," + dec);
    for (var attempt=1; attempt<=MAX_SLEW_ATTEMPTS; attempt++) {
        requireWeather(); requireLogging();
        if (Number(Dome.ShutterStatus)!=0 || !Dome.Slave || !Telescope.Tracking || Telescope.AtPark) throw new Error("Unsafe state before slew");
        var ct=Util.NewCThereAndNow(); ct.RightAscension=ra; ct.Declination=dec;
        if (ct.Elevation < elevationLimit) throw new Error("Target altitude below limit: " + ct.Elevation);
        var mount=getMountCoordinates(ra,dec);
        log("INFO", "SLEW attempt="+attempt+"/"+MAX_SLEW_ATTEMPTS+" J2000 RA="+ra+" Dec="+dec+" Alt="+ct.Elevation+" Az="+ct.Azimuth+" mode="+mount.mode+" command RA="+mount.ra+" Dec="+mount.dec);
        try { Telescope.SlewToCoordinates(mount.ra,mount.dec); }
        catch(e) {
            log("ERROR", "Slew attempt " + attempt + " failed: " + errorText(e)); snapshot("Slew failure");
            if (attempt==MAX_SLEW_ATTEMPTS) throw new Error("Slew attempts exhausted: " + errorText(e));
            Util.WaitForMilliseconds(5000); continue;
        }
        waitMotion(); snapshot("After slew"); log("INFO", "Slew command returned and motion stopped; sky pointing not yet verified"); return true;
    }
    return false;
}
function hmsToHours(h, m, s)
{
    return Number(h) + Number(m) / 60.0 + Number(s) / 3600.0;
}

function dmsToDeg(sign, d, m, s)
{
    var val = Math.abs(Number(d)) + Number(m) / 60.0 + Number(s) / 3600.0;
    return sign < 0 ? -val : val;
}

function isFiniteNum(x)
{
    return (typeof x === "number") && isFinite(x) && !isNaN(x);
}

// RA/Dec in DEGREES (as delivered by the scheduler CSV)
function isValidRaDecDeg(raDeg, decDeg)
{
    if (!isFiniteNum(raDeg) || !isFiniteNum(decDeg)) { return false; }
    if (raDeg < 0 || raDeg >= 360) { return false; }
    if (decDeg < -90 || decDeg > 90) { return false; }
    return true;
}

// RA in HOURS, Dec in DEGREES (as passed into gotoRADec)
function isValidRaHoursDecDeg(raHours, decDeg)
{
    if (!isFiniteNum(raHours) || !isFiniteNum(decDeg)) { return false; }
    if (raHours < 0 || raHours >= 24) { return false; }
    if (decDeg < -90 || decDeg > 90) { return false; }
    return true;
}

function convertJ2000ToTopocentric(raJ2000, decJ2000)
{
    var transform = null;

    try
    {
        transform = new ActiveXObject(
            "ASCOM.Astrometry.Transform.Transform"
        );

        transform.SiteLatitude  = Telescope.SiteLatitude;
        transform.SiteLongitude = Telescope.SiteLongitude;

        try
        {
            transform.SiteElevation = Telescope.SiteElevation;
        }
        catch (e)
        {
            // Elevation is a minor contribution for distant stellar fields.
            transform.SiteElevation = 0;
        }

        // Use the current UTC time.
        transform.JulianDateUTC = Util.SysJulianDate;

        // ASCOM topocentric coordinates normally exclude refraction.
        transform.Refraction = false;

        // Input RA is hours; Dec is degrees.
        transform.SetJ2000(raJ2000, decJ2000);

        var result = {
            ra:  Number(transform.RATopocentric),
            dec: Number(transform.DECTopocentric)
        };

        if (!isValidRaHoursDecDeg(result.ra, result.dec))
        {
            throw new Error(
                "Invalid transformed coordinates: RA=" +
                result.ra + " Dec=" + result.dec
            );
        }

        return result;
    }
    finally
    {
        if (transform != null)
        {
            try
            {
                transform.Dispose();
            }
            catch (e) {}
        }
    }
}

function getMountCoordinates(raJ2000, decJ2000)
{
    // Preserve the current behaviour for the baseline test.
    if (!USE_TOPOCENTRIC_SLEWS)
    {
        return {
            ra: raJ2000,
            dec: decJ2000,
            mode: "DIRECT J2000"
        };
    }

    // The conversion test is only appropriate when the driver reports
    // that it expects topocentric coordinates.
    if (Number(Telescope.EquatorialSystem) != 1)
    {
        throw new Error(
            "Topocentric slew requested, but EquatorialSystem=" +
            Telescope.EquatorialSystem
        );
    }

    var topo = convertJ2000ToTopocentric(raJ2000, decJ2000);

    return {
        ra: topo.ra,
        dec: topo.dec,
        mode: "TOPOCENTRIC"
    };
}

function parseOffsets(text) {
    // Find the last line that contains at least two floats also added functionality in case scientific notation is detected it can now handle this
    var lines = text.replace(/\r/g, "").split("\n");
    var numberPattern =
        "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";

    var offsetPattern = new RegExp(
        "^\\s*(" + numberPattern + ")\\s+(" + numberPattern + ")\\s*$"
    );

    for (var i = lines.length - 1; i >= 0; i--) {
        var match = lines[i].match(offsetPattern);
        if (match)
        {
            var raOff  = parseFloat(match[1]);
            var decOff = parseFloat(match[2]);

            if (isFinite(raOff) && isFinite(decOff))
            {
                return {
                    ra: raOff,
                    dec: decOff
                };
            }
        }
    }

    return null;
}

function getDate()
{
    var d = new Date();
    var s = d.getUTCFullYear();
    var month = (d.getUTCMonth() + 1).toString();
    var day = d.getUTCDate().toString();

    if (month.length == 1)
    {
        s += "0" + month;
    }
    else
    {
        s += month;
    }

    if (day.length == 1)
    {
        s += "0" + day;
    }
    else
    {
        s += day;
    }

    return s;
}


// Do not mix this run's camera diagnostics with previous scheduler acquisitions.
var CAMERA_LOG = "D:\\colibrigrab_tests\\colibrigrab_output.log";
function assertCameraIdle() {
    var locator = new ActiveXObject("WbemScripting.SWbemLocator");
    var svc = locator.ConnectServer(".", "root\\cimv2");
    var processes = new Enumerator(svc.ExecQuery("SELECT Name, ProcessId FROM Win32_Process WHERE Name LIKE 'ColibriGrab%'"));
    if (!processes.atEnd()) {
        var p = processes.item();
        throw new Error("Camera acquisition already running: " + p.Name + " PID=" + p.ProcessId + "; do not run concurrently with scheduler");
    }
}
function moveCameraLog(path) {
    if (fso.FileExists(CAMERA_LOG)) {
        fso.MoveFile(CAMERA_LOG, path);
        log("INFO", "Preserved ColibriGrab raw log: " + path);
    } else log("INFO", "No ColibriGrab shared log present for " + path);
}
function readText(path) {
    var f = fso.OpenTextFile(path, ForReading, false);
    try { return f.ReadAll(); } finally { f.Close(); }
}
function quote(s) { return '"' + String(s) + '"'; }
function stopChild(sh, proc) {
    if (proc.Status != 0) return;
    log("WARNING", "Stopping active child process tree PID=" + proc.ProcessID);
    var rc = sh.Run("taskkill /PID " + proc.ProcessID + " /T /F", 0, true);
    log(rc==0 ? "INFO" : "ERROR", "taskkill exit=" + rc);
    var until = nowMs()+10000;
    while (proc.Status==0 && nowMs()<until) Util.WaitForMilliseconds(250);
    if (proc.Status==0) throw new Error("Child process still running after taskkill");
}
// Redirect to disk instead of reading a live WSH pipe, which can block indefinitely.
// Periodic polling gives ACP opportunities to handle weather/abort events.
function runChild(label, command, timeoutMs) {
    requireObservingState();
    assertCameraIdle();
    childSequence++;
    var stem = LogFile + "." + childSequence + "-" + label;
    var output = stem + ".stdout.log";
    var before = stem + ".previous-camera.log";
    var camera = stem + ".camera.log";
    moveCameraLog(before);
    var sh = new ActiveXObject("WScript.Shell");
    log("INFO", "Working directory=" + sh.CurrentDirectory);
    log("INFO", "COMMAND " + command);
    log("INFO", "Raw stdout/stderr=" + output);
    var start = nowMs(), next = start+30000, proc = null, result = null;
    try {
        // /S /C outer quotes preserve executable and redirection path quotes.
        proc = sh.Exec('cmd.exe /D /S /C "' + command + ' > ' + quote(output) + ' 2>&1"');
        if (label=="science") scienceStarted=true;
        log("INFO", "Child launched: " + label + " PID=" + proc.ProcessID);
        while (proc.Status==0) {
            requireObservingState();
            if (nowMs()-start >= timeoutMs) throw new Error(label+" timed out after "+timeoutMs/1000+" s");
            if (nowMs() >= next) {
                log("INFO", "Child heartbeat: " + label + " elapsed=" + Math.floor((nowMs()-start)/1000) + " s; output bytes=" + value(function(){return fso.GetFile(output).Size;}));
                snapshot("Acquisition heartbeat"); next=nowMs()+30000;
            }
            Util.WaitForMilliseconds(1000);
        }
        result = {code:Number(proc.ExitCode), stdout:"", path:output};
        log(result.code==0 ? "INFO":"ERROR", "Child exit: " + label + " code=" + result.code + " elapsed=" + ((nowMs()-start)/1000).toFixed(1)+" s");
    } finally {
        if (proc != null && proc.Status==0) {
            try { stopChild(sh,proc); } catch(e) {log("CRITICAL","Child stop failed: "+errorText(e));}
        }
        // Leave the live log alone if any camera process is still running.
        try { assertCameraIdle(); moveCameraLog(camera); }
        catch(e2){log("WARNING","Could not archive current camera log (left in place): "+errorText(e2));}
        if (fso.FileExists(output)) {
            try {
                var raw=readText(output);
                if (result != null && label=="astrometry") result.stdout=raw;
                // Full solver diagnostics to both logs; camera progress retained in raw files.
                if (label=="astrometry") {
                    var lines=raw.replace(/\r/g, "").split("\n");
                    for(var i=0;i<lines.length;i++) if(lines[i] !== "") log("INFO","ASTROMETRY | "+lines[i]);
                } else {
                    var tail=raw.slice(-2500).replace(/\r/g, "").split("\n");
                    for(var j=0;j<tail.length;j++) if(tail[j] !== "") log("INFO","CAMERA OUTPUT TAIL | "+tail[j]);
                }
            } catch(e3){log("ERROR","Unable to read child output: "+errorText(e3));}
        } else log("WARNING","No redirected child output file: "+output);
        if (fso.FileExists(camera)) log("INFO","Full native camera log (original timestamps/content): "+camera);
    }
    return result;
}
function execAstrometry(bestRaDeg,bestDecDeg,timeoutMs) {
    var sh=new ActiveXObject("WScript.Shell");
    var root=sh.ExpandEnvironmentStrings("%USERPROFILE%")+"\\Documents\\GitHub\\ColibriObservatory\\ACPScripts";
    var script=root+"\\ExtraScripts\\astrometry_correction.py";
    if(!fso.FileExists(script)) throw new Error("Missing astrometry script: "+script);
    // Preserve the original ACP working directory (solver may use relative paths).
    return runChild("astrometry", "python -u "+quote(script)+" "+bestRaDeg+" "+bestDecDeg, timeoutMs);
}
function adjustPointing(target_ra,target_dec) {
    var target_ra_deg=target_ra*15, cmd_ra_deg=target_ra_deg, cmd_dec=target_dec;
    var best=null, current=null, reason="Iteration limit reached";
    for(var i=1;i<=10;i++) {
        log("INFO","Pointing iteration "+i+"/10; tolerance="+POINTING_TOLERANCE_ARCSEC+" arcsec");
        snapshot("Before plate solve");
        var res=execAstrometry(target_ra_deg,target_dec,300000);
        var off=res.code==0 ? parseOffsets(res.stdout) : null;
        if (!off) {reason="No valid plate solution; exit="+res.code+"; output="+res.path;log("ERROR",reason);break;}
        var raSky=off.ra*Math.cos(target_dec*Math.PI/180);
        var sep=3600*Math.sqrt(raSky*raSky+off.dec*off.dec);
        current={ra:cmd_ra_deg,dec:cmd_dec,sep:sep};
        if(best==null || sep<best.sep)best=current;
        log("INFO","Plate solve VALID: RA offset="+off.ra+" deg; Dec offset="+off.dec+" deg; sky error="+sep.toFixed(1)+" arcsec");
        if(sep<=POINTING_TOLERANCE_ARCSEC) return true;
        if(i==10) break;
        var nextRA=((cmd_ra_deg+off.ra)%360+360)%360, nextDec=cmd_dec+off.dec;
        var ct=Util.NewCThereAndNow();
        if(!isValidRaHoursDecDeg(nextRA/15,nextDec)){reason="Corrective coordinates invalid";log("ERROR",reason);break;}
        ct.RightAscension=nextRA/15;ct.Declination=nextDec;
        if(ct.Elevation<elevationLimit){reason="Corrective slew below altitude limit";log("ERROR",reason);break;}
        gotoRADec(nextRA/15,nextDec); cmd_ra_deg=nextRA;cmd_dec=nextDec;
    }
    if(best!=null) log("WARNING","Best measured pointing error="+best.sep.toFixed(1)+" arcsec; "+reason);
    else log("ERROR","No successful plate solve; target not verified. "+reason);
    // Preserve the original best-position fallback, but only if explicitly accepting unverified science.
    if(ALLOW_UNVERIFIED_POINTING && best!=null && (cmd_ra_deg!=best.ra || cmd_dec!=best.dec)) {
        log("WARNING","Returning to best measured position (not a fresh verification)");
        gotoRADec(best.ra/15,best.dec);
    }
    return false;
}
function countRcd(path) {
    // Count existing RCDs in the acquisition directory and its subdirectories,
    // excluding darks when counting the science directory. Compare before/after.
    if(!fso.FolderExists(path)) return 0;
    var folder=fso.GetFolder(path), n=0;
    var files=new Enumerator(folder.Files);
    for(;!files.atEnd();files.moveNext()) {
        if(/\.rcd$/i.test(files.item().Name)) { n++; if(n%1000==0){requireWeather();Util.WaitForMilliseconds(1);} }
    }
    var dirs=new Enumerator(folder.SubFolders);
    for(;!dirs.atEnd();dirs.moveNext()) if(String(dirs.item().Name).toLowerCase()!="dark") n+=countRcd(dirs.item().Path);
    return n;
}
function collect(kind, targetName, eventUTC, exposure, frames, pierside) {
    var sh=new ActiveXObject("WScript.Shell");
    var exe=sh.ExpandEnvironmentStrings("%USERPROFILE%")+"\\Documents\\GitHub\\ColibriGrab\\ColibriGrab\\ColibriGrab.exe";
    if(!fso.FileExists(exe))throw new Error("ColibriGrab executable missing: "+exe);
    var safe=targetName.replace(/[^A-Za-z0-9_\-]/g,"_");
    var ev=eventUTC.replace(/[^0-9A-Za-z]/g,"");
    var outDir="D:\\ColibriOccultationData\\"+getDate()+"\\Occultations\\"+safe+(kind=="dark"?"\\Dark":"");
    ensureFolder(outDir);
    var prefix=(kind=="dark"?"Dark_":"Occ_")+safe+"_"+ev+"_"+exposure+"ms"+(kind=="dark"?"":"-"+pierside);
    var command=quote(exe)+" -n "+frames+" -p "+prefix+" -e "+exposure+" -t -10 -f "+kind+" -l "+(kind=="dark"?1:0)+" -w "+quote(outDir);
    requireObservingState(); assertCameraIdle();
    var before=countRcd(outDir), result=null, delta=null;
    log("INFO","Requested frames="+frames+" exposure="+exposure+" ms; output="+outDir+" prefix="+prefix+" existing RCD count="+before);
    if(before>0)log("WARNING","Output already contains RCDs; using net new file count (overwrites cannot be verified)");
    try {result=runChild(kind=="dark"?"darks":"science",command,frames*exposure+300000);}
    finally {
        // If the child failed or weather became unsafe, prioritize shutdown over disk enumeration.
        if(result==null || result.code!=0 || weatherUnsafe) {
            log("WARNING","Frame verification deferred after failure; inspect RCDs at "+outDir);
        } else {
            try{requireWeather();delta=countRcd(outDir)-before;log(delta==frames?"INFO":"ERROR","RCD verification: requested="+frames+" net new="+delta+" path="+outDir);}
            catch(e){log("ERROR","RCD count failed: "+errorText(e));}
        }
    }
    if(result.code!=0) throw new Error("ColibriGrab "+kind+" failed, exit="+result.code+"; see "+result.path);
    if(delta!=frames) throw new Error("ColibriGrab "+kind+" frame count mismatch: expected="+frames+" net new="+delta);
    log("INFO",kind+" acquisition verified by exit code and net new RCD count (not image contents)");
}
function runOccultationDarkCollection(targetName,eventUTC,darkFrames,exposure) {
    collect("dark",targetName,eventUTC,exposure,darkFrames,"");
}
function runOccultationColibriGrab(targetName,eventUTC,exposure,duration,pierside) {
    collect("normal",targetName,eventUTC,exposure,Math.ceil(duration*1000/exposure),pierside);
}
function waitUntilUTC(startUTC) {
    var m=startUTC.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC$/);
    if(!m)throw new Error("Invalid START_UTC format: "+startUTC);
    var start=Date.UTC(Number(m[1]),Number(m[2])-1,Number(m[3]),Number(m[4]),Number(m[5]),Number(m[6]));
    var d=new Date(start);
    if(d.getUTCFullYear()!=Number(m[1]) || d.getUTCMonth()+1!=Number(m[2]) || d.getUTCDate()!=Number(m[3]) || d.getUTCHours()!=Number(m[4]) || d.getUTCMinutes()!=Number(m[5]) || d.getUTCSeconds()!=Number(m[6]))throw new Error("Invalid calendar date in START_UTC: "+startUTC);
    log("INFO","Scheduled start: "+startUTC+"; no hardware commands during standby");
    if(nowMs()>start)log("WARNING","START_UTC already passed; starting immediately as in original script");
    while(nowMs()<start) {
        requireLogging();
        var r=Math.ceil((start-nowMs())/1000);
        log("INFO","Standby: "+Math.floor(r/3600)+"h "+Math.floor(r%3600/60)+"m "+r%60+"s remaining; WEATHER "+weatherSnapshot());
        Util.WaitForMilliseconds(Math.min(30000,Math.max(1,start-nowMs())));
    }
    log("INFO","Standby complete");
}
function main() {
    var ownsHardware=false, failure=null, shutdownOK=false;
    fso=new ActiveXObject("Scripting.FileSystemObject");
    try {
        ensureFolder(fso.GetParentFolderName(LogFile));
        log("INFO","Log file ready: "+LogFile); requireLogging();
        log("INFO","Target="+TARGET_NAME+" Event="+EVENT_UTC+" Start="+START_UTC+" Exposure="+exposureMs+" ms Duration="+durationSeconds+" s; allow unverified pointing="+ALLOW_UNVERIFIED_POINTING);
        setPhase("STANDBY"); waitUntilUTC(START_UTC);
        setPhase("PREFLIGHT"); snapshot("Startup preflight"); requireLogging(); requireWeather(); assertCameraIdle();
        var ra=hmsToHours(TARGET_RA_H,TARGET_RA_M,TARGET_RA_S), dec=dmsToDeg(TARGET_DEC_SIGN,TARGET_DEC_D,TARGET_DEC_M,TARGET_DEC_S);
        if(!isValidRaHoursDecDeg(ra,dec))throw new Error("Invalid target coordinates");
        var ct=Util.NewCThereAndNow();ct.RightAscension=ra;ct.Declination=dec;
        log("INFO","Target J2000 RA="+ra+" h Dec="+dec+" deg Alt="+ct.Elevation+" Az="+ct.Azimuth);
        if(ct.Elevation<elevationLimit)throw new Error("Target below elevation limit before startup");
        ownsHardware=true;
        setPhase("CONNECT"); connectScope();
        setPhase("OPEN_SHUTTER"); domeOpen(); snapshot("After shutter opening");
        setPhase("SLAVE_DOME"); requireWeather();
        if(!Dome.Slave){log("INFO","COMMAND Dome.Slave=true");Dome.Slave=true;}
        if(!Dome.Slave)throw new Error("Dome slaving not confirmed");
        log("INFO","Dome slaving confirmed by driver");
        setPhase("UNPARK_TRACK"); requireWeather();
        if(Telescope.AtPark){log("INFO","COMMAND Telescope.Unpark()");Telescope.Unpark();}
        waitFor("Telescope unparked",function(){return !Telescope.AtPark;},MOTION_TIMEOUT_MS,true);
        if(!Telescope.Tracking){if(!Telescope.CanSetTracking)throw new Error("Cannot enable tracking");log("INFO","COMMAND Telescope.Tracking=true");Telescope.Tracking=true;}
        if(!Telescope.Tracking)throw new Error("Tracking not confirmed");
        snapshot("After unpark/track");
        setPhase("INITIAL_SLEW");
        waitFor("Initial motion stopped",function(){return !Telescope.Slewing&&!Dome.Slewing;},MOTION_TIMEOUT_MS,true);
        gotoRADec(ra,dec);
        setPhase("POINTING"); pointingVerified=adjustPointing(ra,dec);
        if(!pointingVerified && !ALLOW_UNVERIFIED_POINTING)throw new Error("Pointing verification failed; science acquisition refused; see astrometry diagnostics");
        log(pointingVerified?"INFO":"WARNING",pointingVerified?"Pointing verified within tolerance":"Proceeding with UNVERIFIED pointing by explicit configuration");
        waitMotion(); snapshot("Before darks");
        setPhase("DARKS"); runOccultationDarkCollection(TARGET_NAME,EVENT_UTC_COMPACT,N_DarkFrames,exposureMs);
        setPhase("SCIENCE"); requireObservingState(); waitMotion(); snapshot("Before science");
        var pier=Telescope.SideOfPier;
        if(pier!=0 && pier!=1)throw new Error("Unknown pier side: "+pier);
        runOccultationColibriGrab(TARGET_NAME,EVENT_UTC_COMPACT,exposureMs,durationSeconds,pier==0?"E":"W");
        scienceVerified=true;
    } catch(e) {
        failure=phase+": "+errorText(e);
        log("ERROR","RUN FAILED at "+failure);
        if(ownsHardware) snapshot("Failure state");
    } finally {
        if(ownsHardware) {
            try{shutdownOK=shutDown();}catch(e2){log("CRITICAL","Shutdown exception: "+errorText(e2));}
        } else {
            log("WARNING","Startup not attempted; no hardware movement commanded by this script; verify idle state if needed");
        }
        setPhase("SUMMARY");
        log(failure || !scienceVerified || !shutdownOK || logBroken ? "ERROR" : (pointingVerified?"INFO":"WARNING"),
            "RESULT="+(failure||!scienceVerified||!shutdownOK||logBroken?"FAILED_OR_INCOMPLETE":(pointingVerified?"COMPLETED":"COMPLETED_UNVERIFIED_POINTING"))+
            " | pointingVerified="+pointingVerified+" | scienceStarted="+scienceStarted+" | scienceFrameCountVerified="+scienceVerified+
            " | shutdownVerified="+shutdownOK+" | reason="+(failure||"none")+" | persistentLogError="+logBroken);
    }
}
