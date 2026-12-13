//tabs=4
// ColibriAsteroidSurvey.js - ACP JScript / Colibri Telescope Array
// Dedicated MaxIm DL asteroid survey; RunColibri movement and acquisition sequencing.
// Revision: RunColibri baseline, 2026-12-09; no continuous motion-flag rejection.
// Load in ACP, not Windows Script Host. ACP invokes main() automatically.
// Requires existing ExtraScripts\astrometry_correction.py and its Python/WSL environment.
// Validate with ACP simulator and a supervised real night before unattended use.

var PLAN_ONLY = false;             // No mount/dome commands; optional camera test.
var PLAN_CAMERA_TEST = true;      // Only used when PLAN_ONLY=true.
var EXPOSURE_SECONDS = 15;
var PLAN_TEST_EXPOSURE_SECONDS = EXPOSURE_SECONDS; // 0 = initialize only; 1 = quick test; 60 = science-length test.
var POINTING_SECONDS = 1;
var BINNING = 2;                  // Solver assumes full-frame 2048 x 2048.
var FILTER = 0;                   // MaxIm zero-based filter index, if wheel present.
var CAMERA_TEMP = -5;
var SUN_ALT_LIMIT = -18;
var MIN_ELEVATION = 20;          // Science cutoff; also honor ACP/mount limits.
var MAX_ELEVATION = 85;          // Set only after checking site zenith restrictions.
var REACQUIRE_MIN = 30;
var POINTING_TOL_ARCSEC = 10;
var MAX_POINTING_ITERATIONS = 10; // RunColibri adjustPointing limit.
var MAX_CORRECTION_DEG = 2;
var SOLVER_TIMEOUT_SECONDS = 300; // RunColibri astrometry timeout.
var EXPOSURE_READOUT_ALLOWANCE = 45;
var SLEW_TIMEOUT_SECONDS = 180;
var DOME_TIMEOUT_SECONDS = 240;
var USE_TOPOCENTRIC_SLEWS = true; // Same as RunColibri.
var CORRECTION_SETTLE_MS = 2500; // RunColibri adjustPointing settle interval.
var WEATHER_RECHECK_SECONDS = 30;
var MIN_FREE_GIB = 5;
var STARTUP_DARK_COUNT = 10;      // On target, after pointing, before science; 0 disables.
var ALLOW_OPEN_DOME_DARKS = true; // Only with verified light-tight camera shutter.
var END_DARK_COUNT = 10;          // After normal shutdown; 0 disables.
var MAX_SCIENCE_FRAMES = 0;       // 0 = whole available night; 3 for supervised test.
var FLIP_HA_MINUTES = 5;          // Must match AP driver configuration.
var FLIP_GUARD_SECONDS = 15;
var DATA_ROOT = "D:\\ColibriAsteroidData";
var TMP = "D:\\tmp";            // Existing astrometry workspace; no new pointing folder.
var LOG_ROOT = "D:\\Logs\\ACP";
var TARGET_RA_HOURS = null;       // Optional fixed J2000 override (both or neither).
var TARGET_DEC_DEG = null;
var PYTHON = "python";            // Same environment as RunColibri.
// Manual focus before run: deliberately no unverified autofocus integration.

var fso = null, sh = null, camera = null, ts = null, manifest = null;
var plan = null, lat = 0, lon = 0, target = null, activeExposure = false;
var activeSolver = null, ownsObservatory = false, shutdownOK = false;
var stopRequested = false, outputDir = "", solverPath = "", runID = "", seq = 0;
var lastCorrection = 0, scienceCount = 0, startupDarkCount = 0;
var startupDomeOpen = false;
var shutterOpeningPending = false, unparkPending = false;
var rad = Math.PI / 180;

function nowJD() { return Number(Util.SysJulianDate); }
function ms() { return new Date().getTime(); }
function jdDate(jd) { return new Date((jd - 2440587.5) * 86400000); }
function pad(n, w) { var s = String(n); while (s.length < w) s = "0" + s; return s; }
function stamp(d) { return d.getUTCFullYear()+pad(d.getUTCMonth()+1,2)+pad(d.getUTCDate(),2)+"_"+pad(d.getUTCHours(),2)+pad(d.getUTCMinutes(),2)+pad(d.getUTCSeconds(),2)+"_"+pad(d.getUTCMilliseconds(),3); }
function utc(d) { return d.getUTCFullYear()+"-"+pad(d.getUTCMonth()+1,2)+"-"+pad(d.getUTCDate(),2)+"T"+pad(d.getUTCHours(),2)+":"+pad(d.getUTCMinutes(),2)+":"+pad(d.getUTCSeconds(),2)+"."+pad(d.getUTCMilliseconds(),3)+"Z"; }
function mod(x,n) { return ((x%n)+n)%n; }
function wrap180(x) { return mod(x+180,360)-180; }
function wrap12(x) { return mod(x+12,24)-12; }
function finite(x) { return typeof x == "number" && isFinite(x); }
function valid(ra,dec) { return finite(ra)&&finite(dec)&&ra>=0&&ra<24&&dec>=-90&&dec<=90; }
function err(e) { return e.message || e.description || String(e); }
function log(s, level) {
    var line = utc(new Date())+" "+(level||"INFO")+": "+s;
    try { Console.PrintLine(line); } catch(e) {}
    try { if (ts !== null) ts.WriteLine(line); } catch(e2) {}
}
function fail(s) { throw new Error(s); }
function mkdir(p) { if(fso.FolderExists(p)) return; var parent=fso.GetParentFolderName(p); if(parent&&!fso.FolderExists(parent)) mkdir(parent); fso.CreateFolder(p); }
function q(s) { return '"'+s+'"'; }
function removeFile(p) { try { if(fso.FileExists(p)) fso.DeleteFile(p,true); } catch(e) { log("Cannot delete "+p+": "+err(e),"WARNING"); } }
function weatherSafe() { try { return Boolean(Weather.Available && Weather.safe); } catch(e) { return false; } }
function checkWeather() { if(stopRequested || !weatherSafe()) fail("Stop requested or weather unavailable/unsafe."); }
function pause(t) { Util.WaitForMilliseconds(t); }
function checkSpace() { if(Number(fso.GetDrive(fso.GetDriveName(DATA_ROOT)).FreeSpace)<MIN_FREE_GIB*1073741824) fail("Disk space below reserve."); }

// Low-precision apparent solar direction, equator/equinox of date.
// Suitable for selecting a degree-scale opposition field and twilight gates,
// not for precision solar astrometry. No external ephemeris required.
function sunOfDate(jd) {
    var T=(jd-2451545)/36525;
    var L=mod(280.46646+36000.76983*T+0.0003032*T*T,360);
    var M=mod(357.52911+35999.05029*T-0.0001537*T*T,360)*rad;
    var C=(1.914602-0.004817*T-0.000014*T*T)*Math.sin(M)+(0.019993-0.000101*T)*Math.sin(2*M)+0.000289*Math.sin(3*M);
    var omega=(125.04-1934.136*T)*rad;
    var lambda=(L+C-0.00569-0.00478*Math.sin(omega))*rad;
    var eps=(23.439291-0.0130042*T+0.00256*Math.cos(omega))*rad;
    return {ra:mod(Math.atan2(Math.cos(eps)*Math.sin(lambda),Math.cos(lambda))/rad/15,24),dec:Math.asin(Math.sin(eps)*Math.sin(lambda))/rad};
}
function lst(jd) { return mod(Number(Util.Julian_GMST(jd))+lon/15,24); }
function altitude(ra,dec,jd) {
    var h=wrap12(lst(jd)-ra)*15*rad, d=dec*rad, l=lat*rad;
    return Math.asin(Math.max(-1,Math.min(1,Math.sin(l)*Math.sin(d)+Math.cos(l)*Math.cos(d)*Math.cos(h))))/rad;
}
function sunAltitude(jd) { var s=sunOfDate(jd); return altitude(s.ra,s.dec,jd); }
function darkAt(jd) { return sunAltitude(jd)<=SUN_ALT_LIMIT; }
function crossing(a,b) { var state=darkAt(a); for(var i=0;i<20;i++){var m=(a+b)/2;if(darkAt(m)==state)a=m;else b=m;} return (a+b)/2; }
function nightWindow(jd) {
    var step=5/1440, a=jd, b=jd, i;
    if(darkAt(jd)) {
        for(i=0;i<300&&darkAt(a);i++) a-=step;
        if(darkAt(a)) fail("No evening twilight crossing found.");
        a=crossing(a,a+step);
    } else {
        for(i=0;i<300&&!darkAt(b);i++) b+=step;
        if(!darkAt(b)) fail("No upcoming dark interval found.");
        a=crossing(b-step,b);
    }
    b=a+step;
    for(i=0;i<300&&darkAt(b);i++) b+=step;
    if(darkAt(b)) fail("No morning twilight crossing found.");
    return {start:a,end:crossing(b-step,b)};
}
function transformAt(jd) {
    var t=new ActiveXObject("ASCOM.Astrometry.Transform.Transform");
    t.SiteLatitude=lat; t.SiteLongitude=lon;
    try { t.SiteElevation=Number(Telescope.SiteElevation); } catch(e) { t.SiteElevation=0; }
    t.JulianDateUTC=jd; t.Refraction=false; return t;
}
function topo(ra,dec,jd) {
    var t=transformAt(jd); try { t.SetJ2000(ra,dec); var r={ra:Number(t.RATopocentric),dec:Number(t.DECTopocentric)}; if(!valid(r.ra,r.dec))fail("Invalid topocentric conversion."); return r; } finally { try{t.Dispose();}catch(e){} }
}
function j2000(ra,dec,jd) {
    var t=transformAt(jd); try { t.SetTopocentric(ra,dec); var r={ra:Number(t.RAJ2000),dec:Number(t.DecJ2000)}; if(!valid(r.ra,r.dec))fail("Invalid J2000 conversion."); return r; } finally { try{t.Dispose();}catch(e){} }
}
function isFiniteNum(x)
{
    return (typeof x === "number") && isFinite(x) && !isNaN(x);
}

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

function getRADEC()
{
    var mountRa  = Number(Telescope.RightAscension);
    var mountDec = Number(Telescope.Declination);
    var equSystem = Number(Telescope.EquatorialSystem);

    if (!isValidRaHoursDecDeg(mountRa, mountDec))
    {
        throw new Error(
            "Invalid current telescope coordinates: RA=" +
            mountRa + " Dec=" + mountDec
        );
    }

    // ASCOM equJ2000 = 2.
    // If the mount already reports J2000, no conversion is required.
    if (equSystem == 2)
    {
        return {
            ra: mountRa,
            dec: mountDec
        };
    }

    // ASCOM equTopocentric = 1.
    // This is the coordinate system used by our AP mounts.
    if (equSystem != 1)
    {
        throw new Error(
            "Unsupported telescope EquatorialSystem=" + equSystem
        );
    }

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
            transform.SiteElevation = 0;
        }

        transform.JulianDateUTC = Util.SysJulianDate;
        transform.Refraction = false;

        // Telescope.RightAscension / Declination are topocentric
        // because EquatorialSystem == 1.
        transform.SetTopocentric(mountRa, mountDec);

        var result = {
            ra:  Number(transform.RAJ2000),
            dec: Number(transform.DecJ2000)
        };

        if (!isValidRaHoursDecDeg(result.ra, result.dec))
        {
            throw new Error(
                "Invalid J2000 conversion result: RA=" +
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

function mountCoords(ra,dec,jd) {
    return getMountCoordinates(ra,dec);
}
function mountJ2000() {
    return getRADEC();
}
function targetAt(jd) {
    var t=topo(target.ra,target.dec,jd); return {alt:altitude(t.ra,t.dec,jd),ha:wrap12(lst(jd)-t.ra)};
}
function targetSafe(jd) { var a=targetAt(jd).alt; return a>=MIN_ELEVATION&&a<=MAX_ELEVATION; }
function fitsWindow(seconds) {
    var j=nowJD(), end=j+seconds/86400;
    return j>=plan.start&&end<=plan.end&&darkAt(j)&&darkAt(end)&&targetSafe(j)&&targetSafe(end)&&targetSafe((j+end)/2);
}
function validateConfig() {
    if(BINNING!==2 || EXPOSURE_SECONDS<=0 || POINTING_SECONDS<=0 || MIN_ELEVATION<10 || MAX_ELEVATION>90 || MIN_ELEVATION>=MAX_ELEVATION || SUN_ALT_LIMIT> -6 || REACQUIRE_MIN<=0 || MAX_POINTING_ITERATIONS<1 || FLIP_HA_MINUTES<0) fail("Invalid configuration.");
    if(!finite(STARTUP_DARK_COUNT)||STARTUP_DARK_COUNT<0||Math.floor(STARTUP_DARK_COUNT)!=STARTUP_DARK_COUNT||
       !finite(END_DARK_COUNT)||END_DARK_COUNT<0||Math.floor(END_DARK_COUNT)!=END_DARK_COUNT)fail("Invalid dark frame counts.");
    if(PLAN_ONLY && PLAN_CAMERA_TEST && (!finite(PLAN_TEST_EXPOSURE_SECONDS)||PLAN_TEST_EXPOSURE_SECONDS<0))fail("Invalid planning-mode test exposure duration.");
    if((TARGET_RA_HOURS===null)!=(TARGET_DEC_DEG===null))fail("Set both manual target coordinates or neither.");
    if(TARGET_RA_HOURS!==null&&!valid(TARGET_RA_HOURS,TARGET_DEC_DEG))fail("Invalid manual J2000 target.");
}
function buildPlan() {
    plan=nightWindow(nowJD());
    var mid=(plan.start+plan.end)/2, s=sunOfDate(mid);
    // Treat date-frame antipode as an approximate apparent direction at site;
    // convert to fixed J2000 using the same ASCOM transform as RunColibri.
    target=TARGET_RA_HOURS===null?j2000(mod(s.ra+12,24),-s.dec,mid):{ra:TARGET_RA_HOURS,dec:TARGET_DEC_DEG};
    log("Evening twilight: "+utc(jdDate(plan.start))+"; morning: "+utc(jdDate(plan.end)));
    log("Fixed J2000 target RA="+target.ra.toFixed(8)+" h ("+(target.ra*15).toFixed(8)+" deg), Dec="+target.dec.toFixed(8)+" deg.");
    var usable=0, first=null,last=null;
    for(var j=Math.max(nowJD(),plan.start);j<plan.end;j+=1/1440) if(targetSafe(j)){if(first===null)first=j;last=j;usable++;}
    if(first===null)fail("Target has no usable observing time remaining.");
    log("Approximate usable time (before weather/overhead): "+(usable/60).toFixed(2)+" h; first="+utc(jdDate(first))+" last="+utc(jdDate(last)));
}

function waitUntilReady() {
    var last=0;
    while(nowJD()<plan.end) {
        if(stopRequested)fail("Stop requested.");
        if(fitsWindow(EXPOSURE_SECONDS+EXPOSURE_READOUT_ALLOWANCE)&&weatherSafe())return true;
        if(ms()-last>60000){log("Standby: weather="+weatherSafe()+", Sun alt="+sunAltitude(nowJD()).toFixed(1)+", target alt="+targetAt(nowJD()).alt.toFixed(1));last=ms();}
        pause(WEATHER_RECHECK_SECONDS*1000);
    }
    return false;
}
function waitFor(test,seconds,label,guard) {
    var deadline=ms()+seconds*1000;
    while(!test()) { if(guard)checkWeather(); if(ms()>=deadline)fail(label+" timed out."); pause(500); }
}
// Log the precise ACP operation before invoking it; never swallow a hardware failure.
function hardwareStep(label, action) {
    log("[ACP] " + label);
    try { return action(); }
    catch(e) {
        var code = (typeof e.number == "number") ? " (0x" + (e.number >>> 0).toString(16) + ")" : "";
        fail("[ACP] " + label + " failed: " + err(e) + code);
    }
}
function ensureOpen() {
    checkWeather();
    var status=Number(Dome.ShutterStatus);
    if(status==0){log("Dome shutter is already open.");return;}
    if(status==1){
        shutterOpeningPending=true;
        Dome.OpenShutter();
    } else if(status==2) {
        shutterOpeningPending=true;
    } else fail("Unexpected shutter state "+status);

    // The MaxDome status can remain closed briefly after OpenShutter returns.
    // Wait for fully open, not merely while status happens to equal opening.
    var deadline=ms()+DOME_TIMEOUT_SECONDS*1000, lastStatus=-1, lastLog=-1;
    while(true) {
        checkWeather();
        status=Number(Dome.ShutterStatus);
        if(status!=lastStatus||lastLog<0||ms()-lastLog>=10000) {
            log("Waiting for dome to open; ShutterStatus="+status+" (0=open, 1=closed, 2=opening).");
            lastStatus=status;lastLog=ms();
        }
        if(status==0){shutterOpeningPending=false;return;}
        if(status!=1&&status!=2)fail("Dome opening interrupted; ShutterStatus="+status);
        if(ms()>=deadline)fail("Dome opening timed out; ShutterStatus="+status);
        pause(500);
    }
}

// RunColibri: wait for the mount, release the dome from home, wait for dome.
// ACP slaving is already enabled by the operator. No read/write of Dome.slave.
// Timeouts and weather checks bound the original 500 ms wait loops.
function waitMount() {
    var deadline=ms()+SLEW_TIMEOUT_SECONDS*1000, last=0;
    while (Telescope.Slewing == true) {
        observingSafety();
        if(ms()>=deadline)fail("Telescope slew completion timed out.");
        if(ms()-last>=10000){log("Telescope is still slewing...");last=ms();}
        Util.WaitForMilliseconds(500);
    }
    observingSafety();
}
function waitDome() {
    var deadline=ms()+DOME_TIMEOUT_SECONDS*1000, last=0;
    while (Dome.Slewing == true) {
        observingSafety();
        if(ms()>=deadline)fail("Dome alignment timed out.");
        if(ms()-last>=10000){log("Dome is still slewing. Give me a minute...");last=ms();}
        Util.WaitForMilliseconds(500);
    }
    observingSafety();
}
function alignAfterPointing(releaseHome) {
    waitMount();
    if(releaseHome)hardwareStep("Dome.UnparkHome()",function(){Dome.UnparkHome();});
    // Allow the ACP dome controller to update its status after the home release.
    if(releaseHome)Util.WaitForMilliseconds(2000);
    waitDome();
    log("Telescope/dome alignment wait complete.");
}
function observingSafety() {
    checkWeather();
    if(!Telescope.Connected)fail("Telescope disconnected.");
    if(Telescope.AtPark)fail("Telescope reports parked.");
    if(!Telescope.Tracking)fail("Tracking is off.");
    if(Dome.ShutterStatus!=0)fail("Dome not fully open; ShutterStatus="+Dome.ShutterStatus);
}
function onSkyGuard() {
    observingSafety();
    if(!darkAt(nowJD())||!targetSafe(nowJD())||nowJD()>=plan.end)fail("Darkness/elevation window ended.");
}
// RunColibri gotoRADec: requested field elevation -> getMountCoordinates ->
// synchronous Telescope.SlewToCoordinates. Caller waits as in RunColibri.
// Keep the survey's configured elevation range and weather protection.
function gotoRADec(ra,dec) {
    onSkyGuard();
    if(!isValidRaHoursDecDeg(ra,dec))fail("Invalid slew coordinates.");
    var targetCt=Util.NewCThereAndNow();
    targetCt.RightAscension=ra;
    targetCt.Declination=dec;
    var alt=Number(targetCt.Elevation);
    log("Elevation of field "+alt+" deg; RA="+ra+" h Dec="+dec+" deg.");
    if(!finite(alt)||alt<MIN_ELEVATION||alt>MAX_ELEVATION)
        fail("Requested slew elevation outside bounds: "+alt+" deg.");
    var coords=getMountCoordinates(ra,dec);
    log("Slew coordinate mode: "+coords.mode+"; J2000 RA="+ra+" Dec="+dec+"; mount RA="+coords.ra+" Dec="+coords.dec);
    hardwareStep("Telescope.SlewToCoordinates("+coords.ra+", "+coords.dec+")",function(){Telescope.SlewToCoordinates(coords.ra,coords.dec);});
    log("Finished slewing (ACP call returned).");
    return true;
}

function connectCamera(guardMode) {
    var step = "Create MaxIm.CCDCamera COM object";
    try {
        log("[MAXIM] " + step);
        camera = new ActiveXObject("MaxIm.CCDCamera");
        step = "Read/enable LinkEnabled";
        log("[MAXIM] " + step);
        if (!camera.LinkEnabled) camera.LinkEnabled = true;
        if (!camera.LinkEnabled) fail("MaxIm camera connection failed.");
        step = "Read CameraStatus";
        log("[MAXIM] " + step);
        var status = Number(camera.CameraStatus);
        if (status != 2) fail("MaxIm camera is not idle; status=" + status);
        step = "Read CanSetTemperature";
        log("[MAXIM] " + step);
        if (!camera.CanSetTemperature) fail("Camera does not report controllable cooling.");
        step = "Set TemperatureSetpoint=" + CAMERA_TEMP;
        log("[MAXIM] " + step);
        camera.TemperatureSetpoint = CAMERA_TEMP;
        step = "Set CoolerOn=true";
        log("[MAXIM] " + step);
        camera.CoolerOn = true;
        step = "Set AutoDownload=true";
        log("[MAXIM] " + step);
        camera.AutoDownload = true;
        // Calibrate() is a method, not a writable Boolean property.
        // Select No Calibration in MaxIm before running to retain raw data.
        step = "SetFullFrame() (resets binning to 1x1)";
        log("[MAXIM] " + step);
        camera.SetFullFrame();
        step = "Set BinX=" + BINNING;
        log("[MAXIM] " + step);
        camera.BinX = BINNING;
        step = "Set BinY=" + BINNING;
        log("[MAXIM] " + step);
        camera.BinY = BINNING;
        step = "Verify binning";
        log("[MAXIM] " + step);
        if (Number(camera.BinX) != BINNING || Number(camera.BinY) != BINNING)
            fail("Requested binning not accepted.");
        step = "Read camera name and frame dimensions";
        log("[MAXIM] " + step);
        log("MaxIm camera=" + camera.CameraName + ", bin=" + camera.BinX + "x" + camera.BinY + ", setpoint=" + CAMERA_TEMP + " C.");
        log("MaxIm NumX/NumY=" + camera.NumX + "/" + camera.NumY + "; confirm saved FITS is 2048x2048.");
        step = "Wait for camera temperature";
        log("[MAXIM] " + step);
        waitForCameraTemperature(guardMode);
        log("[MAXIM] Camera initialization complete. Temperature=" + camera.Temperature + " C.");
    } catch (e) {
        var code = (typeof e.number == "number") ? " (0x" + (e.number >>> 0).toString(16) + ")" : "";
        fail("[MAXIM] " + step + " failed: " + err(e) + code);
    }
}

// On-target startup darks use the ordinary on-sky safety guard.
// Plan tests and end darks require a closed, parked observatory.
// Camera initialization before startup uses a separate pre-start guard.
function calibrationGuard(mode) {
    if(stopRequested)fail("Calibration stopped.");
    if(mode=="onsky") {
        if(!ALLOW_OPEN_DOME_DARKS)fail("Open-dome darks disabled.");
        onSkyGuard();
        return;
    }
    if(!Telescope.Connected)fail("Calibration: telescope disconnected.");
    if(mode=="prestart") {
        // No exposures or motion during this camera-initialization phase.
        // The mount may already be unparked; tracking must be off before startup.
        var shutter=Number(Dome.ShutterStatus);
        if(shutter!=(startupDomeOpen?0:1))fail("Camera initialization: dome state changed; ShutterStatus="+shutter);
        if(shutter==0) {
            checkWeather();
            if(!fitsWindow(EXPOSURE_SECONDS+EXPOSURE_READOUT_ALLOWANCE))fail("Camera initialization: open-dome observing window ended.");
        }
        return;
    }
    if(mode!="closed")fail("Unknown calibration guard mode: "+mode);
    if(!Telescope.AtPark)fail("Closed-dome calibration: telescope is not parked.");
    if(Telescope.Tracking)fail("Closed-dome calibration: tracking is on.");
    if(Dome.ShutterStatus!=1)fail("Closed-dome calibration: shutter not closed; ShutterStatus="+Dome.ShutterStatus);
}
function temperatureOK() {
    var actual=Number(camera.Temperature);
    return finite(actual)&&Math.abs(actual-CAMERA_TEMP)<=2;
}
function waitForCameraTemperature(mode) {
    var deadline=ms()+600000;
    while(true) {
        calibrationGuard(mode);
        if(temperatureOK())return;
        if(ms()>deadline)fail("Camera temperature did not settle within 2 C.");
        pause(5000);
    }
}
// Run the same camera initialization and acquisition functions used by science.
// Never assume observatory ownership or issue a mount/dome command in this mode.
function runPlanCameraTest() {
    log("=== PLAN MODE: MAXIM CAMERA TEST ===");
    log("Startup state: AtPark="+Telescope.AtPark+", Tracking="+Telescope.Tracking+", ShutterStatus="+Dome.ShutterStatus);
    calibrationGuard("closed"); // Closed dome, parked stationary mount.
    mkdir(TMP);
    checkSpace();
    connectCamera("closed");
    if(PLAN_TEST_EXPOSURE_SECONDS===0) {
        log("[CAMERA TEST] PASS: MaxIm initialization and temperature check only; exposure not tested.");
        return;
    }
    var path=TMP+"\\AsteroidSurvey_CameraTest_"+runID+".fits";
    log("[CAMERA TEST] Starting "+PLAN_TEST_EXPOSURE_SECONDS+" s dark exposure using the production acquisition function.");
    expose(PLAN_TEST_EXPOSURE_SECONDS,false,path,"closed");
    log("[CAMERA TEST] PASS: MaxIm exposure and FITS save completed; bytes="+fso.GetFile(path).Size);
    log("[CAMERA TEST] Test FITS retained at "+path+"; inspect dimensions, EXPTIME, DATE-OBS and image contents.");
    log("[CAMERA TEST] Camera left connected and cooling at "+CAMERA_TEMP+" C.");
}
function stopExposure() {
    if(!activeExposure||camera===null)return;
    try{camera.AbortExposure();log("MaxIm exposure abort requested.","WARNING");}catch(e){log("Camera abort failed: "+err(e),"ERROR");}
    activeExposure=false;
}
function expose(seconds,light,path,darkMode) {
    var onSky=light||darkMode=="onsky";
    if(onSky){
        onSkyGuard();
        // Ordinary sidereal tracking and slaved dome rotation are not commanded slews.
        // Alignment is checked after gotoRADec(), not on every image.
        if(!fitsWindow(seconds+EXPOSURE_READOUT_ALLOWANCE))fail("Insufficient observing window for exposure/readout.");
        // Flip scheduling is handled between exposures by the observing loop.
    }
    if(!light) { calibrationGuard(darkMode); if(!camera.HasShutter||!temperatureOK())fail("Dark exposure requires a camera shutter and temperature within 2 C of setpoint."); }
    if(stopRequested)fail("Stop requested.");
    if(!camera.LinkEnabled||Number(camera.CameraStatus)!=2)fail("Camera is not idle/connected.");
    if(fso.FileExists(path))fail("Refusing to overwrite "+path);
    var t0=new Date(), start=ms(), deadline=start+(seconds+EXPOSURE_READOUT_ALLOWANCE)*1000;
    log((light?"Light":"Dark")+" exposure "+seconds+" s -> "+path);
    activeExposure=true;
    var step="Expose";
    try {
        var accepted;
        log("[MAXIM] Expose("+seconds+", "+(light?1:0)+")");
        if(light&&camera.HasFilterWheel)accepted=camera.Expose(seconds,1,FILTER);else accepted=camera.Expose(seconds,light?1:0);
        if(!accepted)fail("MaxIm rejected exposure.");
        step="Wait for exposure/readout";
        var lastStatus=-1;
        // Avoid reading a stale previous buffer immediately after Expose().
        while(true) {
            if(stopRequested)fail("Stop requested during exposure.");
            if(onSky)observingSafety();
            else calibrationGuard(darkMode);
            if(!light&&!temperatureOK())fail("Camera temperature changed during dark.");
            var status=Number(camera.CameraStatus);
            if(status!=lastStatus){log("[MAXIM] CameraStatus="+status);lastStatus=status;}
            if(status==0||status==1||status==20)fail("MaxIm camera status="+status);
            if(ms()-start>=seconds*1000 && camera.ImageReady && status==2)break;
            if(ms()>deadline)fail("Exposure/readout timed out.");
            pause(500);
        }
        activeExposure=false;
        if(onSky)observingSafety();
        else calibrationGuard(darkMode);
        if(!light&&!temperatureOK())fail("Camera temperature changed before dark save.");
        step="SaveImage";
        log("[MAXIM] SaveImage("+path+")");
        if(!camera.SaveImage(path)||!fso.FileExists(path)||Number(fso.GetFile(path).Size)<2880)fail("FITS save failed: "+path);
        log("Saved "+path);
        return {start:utc(t0),saved:utc(new Date())};
    } catch(e) {
        stopExposure();
        var code=(typeof e.number=="number")?" (0x"+(e.number >>> 0).toString(16)+")":"";
        fail("[MAXIM] "+step+" failed: "+err(e)+code);
    }
}

function killSolver() {
    if(activeSolver===null)return;
    try { if(activeSolver.Status==0)sh.Run("taskkill /PID "+activeSolver.ProcessID+" /T /F",0,true); } catch(e){log("Solver termination failed: "+err(e),"WARNING");}
    activeSolver=null;
}
function readText(p) { var s=fso.OpenTextFile(p,1,false); try{return s.ReadAll();}finally{s.Close();} }
function solveReference(path) {
    var base=path.substring(0,path.length-5), bat=base+".cmd", logPath=base+".log";
    var stream=fso.CreateTextFile(bat,false);
    stream.WriteLine("@echo off");
    stream.WriteLine(q(PYTHON)+" -c "+q("from astropy.io import fits; import sys; h=fits.getheader(sys.argv[1]); d=(h.get('NAXIS1'),h.get('NAXIS2')); print('Reference dimensions: '+str(d)); sys.exit(0 if d==(2048,2048) else 2)")+" "+q(path)+" > "+q(logPath)+" 2>&1");
    stream.WriteLine("if errorlevel 1 exit /b 2");
    stream.WriteLine(q(PYTHON)+" -u "+q(solverPath)+" "+(target.ra*15).toFixed(10)+" "+target.dec.toFixed(10)+" -i "+q(path)+" --solver local >> "+q(logPath)+" 2>&1");
    stream.WriteLine("exit /b %ERRORLEVEL%"); stream.Close();
    var deadline=ms()+SOLVER_TIMEOUT_SECONDS*1000;
    try {
        activeSolver=sh.Exec('cmd.exe /D /C "'+bat+'"');
        while(activeSolver.Status==0) {
            observingSafety();
            if(ms()>deadline)fail("Pointing solver timeout.");
            pause(500);
        }
        var code=activeSolver.ExitCode; activeSolver=null;
        observingSafety();
        var content=fso.FileExists(logPath)?readText(logPath):"";
        if(code!=0)fail("Pointing solve exit "+code+": "+content.slice(-1200));
        var n="[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
        var pattern=new RegExp("^\\s*("+n+")\\s+("+n+")\\s*$"), lines=content.split(/\r?\n/), match=null;
        for(var i=lines.length-1;i>=0;i--){match=pattern.exec(lines[i]);if(match)break;}
        if(!match)fail("Solver returned no numeric offsets: "+content.slice(-500));
        var off={ra:wrap180(Number(match[1])),dec:Number(match[2])};
        if(!finite(off.ra)||!finite(off.dec))fail("Nonfinite pointing correction.");
        return off;
    } finally { killSolver(); removeFile(bat); }
}
function cleanReference(path) {
    // Only files with this unique reference stem; never clear the shared temp directory.
    var stem=path.substring(0,path.length-5);
    var suffixes=[".fits",".log",".solved.fits",".axy",".corr",".match",".rdls",".solved",".wcs",".new",".xyls",".png","-indx.xyls",".cmd"];
    for(var i=0;i<suffixes.length;i++)removeFile(stem+suffixes[i]);
}
function adjustPointing(target_ra,target_dec,useCurrentPosition) {
    log("=== MaxIm FITS pointing correction ===");
    var cmd=useCurrentPosition?getRADEC():{ra:target_ra,dec:target_dec};
    var best=null, bestSep=Infinity;
    for(var i=1;i<=MAX_POINTING_ITERATIONS;i++) {
        onSkyGuard();
        if(!fitsWindow(POINTING_SECONDS+EXPOSURE_READOUT_ALLOWANCE))return "window";
        if(needsFlip()||flipSoon(POINTING_SECONDS+EXPOSURE_READOUT_ALLOWANCE))return "flip";
        var path=TMP+"\\asteroid_pointing_"+runID+"_"+pad(++seq,6)+".fits";
        // Camera errors remain fatal. A failed astrometric solve follows RunColibri fallback.
        expose(POINTING_SECONDS,true,path);
        var off;
        try { off=solveReference(path); }
        catch(e) {
            observingSafety();
            log("WARNING: Astrometry failed: "+err(e)+"; reference and solver log retained: "+path,"WARNING");
            break;
        }
        var raSky=off.ra*Math.cos(target_dec*rad), sep=Math.sqrt(raSky*raSky+off.dec*off.dec);
        log("Pointing iteration "+i+"/"+MAX_POINTING_ITERATIONS+": error="+(sep*3600).toFixed(1)+" arcsec; RA coordinate="+(off.ra*3600).toFixed(1)+" arcsec; Dec="+(off.dec*3600).toFixed(1)+" arcsec.");
        if(sep>MAX_CORRECTION_DEG){log("Implausible solve; keeping reference "+path,"WARNING");break;}
        cleanReference(path);
        if(sep<bestSep){bestSep=sep;best={ra:cmd.ra,dec:cmd.dec};}
        if(sep*3600<=POINTING_TOL_ARCSEC){log("Pointing verified within tolerance.");return "verified";}
        if(i==MAX_POINTING_ITERATIONS)break;
        var next={ra:mod(cmd.ra+off.ra/15,24),dec:cmd.dec+off.dec};
        if(!valid(next.ra,next.dec))break;
        var ct=Util.NewCThereAndNow();ct.RightAscension=next.ra;ct.Declination=next.dec;
        if(!finite(Number(ct.Elevation))||ct.Elevation<MIN_ELEVATION||ct.Elevation>MAX_ELEVATION){log("Corrective slew outside elevation bounds; retaining best position.","WARNING");break;}
        if(!fitsWindow(POINTING_SECONDS+EXPOSURE_READOUT_ALLOWANCE))return "window";
        if(needsFlip()||flipSoon(POINTING_SECONDS+EXPOSURE_READOUT_ALLOWANCE))return "flip";
        gotoRADec(next.ra,next.dec);
        waitMount();
        Util.WaitForMilliseconds(CORRECTION_SETTLE_MS);
        cmd=next;
    }
    // RunColibri leaves the mount at its current position if no valid solve was obtained.
    // Do not loop indefinitely or re-slew the nominal field after a failed first solve.
    if(best===null){log("No valid plate solve; staying at current position and continuing, as RunColibri does.","WARNING");return "unverified";}
    log("Pointing did not converge; best measured error="+(bestSep*3600).toFixed(1)+" arcsec.","WARNING");
    if(!fitsWindow(POINTING_SECONDS+EXPOSURE_READOUT_ALLOWANCE))return "window";
    if(needsFlip()||flipSoon(POINTING_SECONDS+EXPOSURE_READOUT_ALLOWANCE))return "flip";
    if(best.ra!=cmd.ra||best.dec!=cmd.dec){
        var bestCt=Util.NewCThereAndNow();bestCt.RightAscension=best.ra;bestCt.Declination=best.dec;
        if(finite(Number(bestCt.Elevation))&&bestCt.Elevation>=MIN_ELEVATION&&bestCt.Elevation<=MAX_ELEVATION){gotoRADec(best.ra,best.dec);waitMount();Util.WaitForMilliseconds(CORRECTION_SETTLE_MS);}
        else log("Best position no longer within elevation bounds; staying at current position.","WARNING");
    }
    return "unverified";
}
function needsFlip() {
    var m=mountCoords(target.ra,target.dec,nowJD());
    var side=Number(Telescope.SideOfPier), dest=Number(Telescope.DestinationSideOfPier(m.ra,m.dec));
    if((side!=0&&side!=1)||(dest!=0&&dest!=1))fail("Pier-side information unavailable.");
    return side!=dest;
}
function flipSoon(seconds) {
    // Only defer before the configured AP flip boundary; after it, needsFlip() controls.
    var ha=targetAt(nowJD()).ha*3600, boundary=FLIP_HA_MINUTES*60;
    return ha<boundary && ha+(seconds+FLIP_GUARD_SECONDS)*1.002738>=boundary;
}
function doFlip() {
    log("Flipping sides of pier (RunColibri destination-side check).");
    gotoRADec(target.ra,target.dec);
    alignAfterPointing(true);
    if(needsFlip())fail("Destination pier side not reached after commanded flip.");
    lastCorrection=0;
}
function pierLabel() { var p=Number(Telescope.SideOfPier);if(p==0)return "E";if(p==1)return "W";fail("Unknown pier side."); }
function record(path,seconds,kind,timing,side) {
    manifest.WriteLine(q(path)+","+kind+","+seconds+","+timing.start+","+timing.saved+","+target.ra.toFixed(8)+","+target.dec.toFixed(8)+","+side);
}


// Issue each startup command once and allow ACP's reported state to refresh.
function waitForMountStartup(requireTracking) {
    var deadline=ms()+SLEW_TIMEOUT_SECONDS*1000, lastLog=-1, last="";
    while(true) {
        checkWeather();
        if(!Telescope.Connected)fail("Telescope disconnected during startup.");
        if(Dome.ShutterStatus!=0)fail("Dome shutter changed during mount startup.");
        var parked=Telescope.AtPark, tracking=Telescope.Tracking;
        var desc="AtPark="+parked+", Tracking="+tracking;
        if(desc!=last||lastLog<0||ms()-lastLog>=10000) {
            log("[ACP] Waiting for "+(requireTracking?"tracking":"unpark")+": "+desc);
            last=desc;lastLog=ms();
        }
        if(parked==false&&(!requireTracking||tracking==true))return;
        if(ms()>=deadline)fail("Mount startup timed out: "+desc);
        pause(500);
    }
}
function trkOn() {
    if(!Telescope.CanSetTracking)fail("Cannot enable telescope tracking.");
    if(Telescope.AtPark) {
        unparkPending=true;
        hardwareStep("Telescope.Unpark()",function(){Telescope.Unpark();});
        waitForMountStartup(false);
        unparkPending=false;
    }
    checkWeather();
    hardwareStep("Telescope.Tracking = true",function(){Telescope.Tracking=true;});
    waitForMountStartup(true);
    log("Tracking is turned on.");
}
function trkOff() {
    if(Telescope.CanSetTracking)Telescope.Tracking=false;
    else if(Telescope.Tracking)fail("Cannot disable telescope tracking.");
}
function startObservatory() {
    if(!Telescope.Connected)fail("Connect mount before startup.");
    if(Telescope.Tracking)fail("Stop existing tracking before startup.");
    if(Dome.ShutterStatus!=(startupDomeOpen?0:1))fail("Dome state changed during startup.");
    checkWeather();
    if(camera===null||!camera.LinkEnabled||Number(camera.CameraStatus)!=2)fail("MaxIm camera not ready.");
    waitForCameraTemperature("prestart");
    if(!fitsWindow(EXPOSURE_SECONDS+EXPOSURE_READOUT_ALLOWANCE))fail("Observing window ended during startup.");
    ownsObservatory=true;
    hardwareStep("Open dome",ensureOpen);
    checkWeather();
    // trkOn unparks if needed, waits for confirmation, and enables tracking.
    // ACP slaving is already configured by the operator.
    hardwareStep("trkOn()",trkOn);
    observingSafety();
    gotoRADec(target.ra,target.dec);
    alignAfterPointing(true);
    log("At target. Beginning field acquisition.");
}

function shutdown() {
    if(!ownsObservatory)return false;
    log("=== Observatory shutdown ===");
    stopExposure(); killSolver();
    var unresolvedUnpark=unparkPending, unresolvedOpening=shutterOpeningPending;
    // Preserve Colibri's normal mount-park then dome-close ordering, but bound the
    // park wait and still attempt shutter closure if parking fails. ACP's independent
    // weather handler MUST stay enabled. Verify this ordering for local clearance.
    try {
        if(Telescope.Connected){
            trkOff();
            if(unresolvedUnpark||!Telescope.AtPark)Telescope.Park();
            waitFor(function(){return Telescope.AtPark;},SLEW_TIMEOUT_SECONDS,"Mount park",false);
        }
    } catch(e3){log("Mount parking failed: "+err(e3),"ERROR");}
    try { if(Telescope.Connected)trkOff(); }catch(e){log("Tracking-off after park failed: "+err(e),"ERROR");}
    try {
        if(unresolvedOpening||(Dome.ShutterStatus!=1&&Dome.ShutterStatus!=3))Dome.CloseShutter();
        waitFor(function(){if(Dome.ShutterStatus==4)fail("Shutter error.");return Dome.ShutterStatus==1;},DOME_TIMEOUT_SECONDS,"Dome closure",false);
    }catch(e4){log("Shutter closure failed: "+err(e4),"ERROR");}
    try {
        if(Dome.ShutterStatus==1){
            if(Dome.CanPark){if(!Dome.AtPark)Dome.Park();waitFor(function(){return Dome.AtPark;},DOME_TIMEOUT_SECONDS,"Dome park",false);}
            else if(!Dome.AtHome){Dome.FindHome();waitFor(function(){return Dome.AtHome;},DOME_TIMEOUT_SECONDS,"Dome home",false);}
        }
    }catch(e5){log("Dome park/home failed: "+err(e5),"ERROR");}
    // If startup was interrupted before command completion was confirmed,
    // an old parked/closed value alone cannot prove a safe physical state.
    try {shutdownOK=Boolean(!unresolvedUnpark&&!unresolvedOpening&&Telescope.AtPark&&Dome.ShutterStatus==1&&!Telescope.Tracking);}catch(e6){shutdownOK=false;}
    if(unresolvedUnpark||unresolvedOpening)log("Startup command was not confirmed before shutdown; verify physical telescope and shutter state in ACP.","ERROR");
    log("Shutdown verification: parked and closed="+shutdownOK,shutdownOK?"INFO":"ERROR");
    return shutdownOK;
}
function saveDark(phase,index,mode,side) {
    checkSpace();
    var dir=outputDir+"\\Dark_"+EXPOSURE_SECONDS+"s";mkdir(dir);
    var path=dir+"\\Dark_"+phase+"_"+runID+"_"+pad(index,4)+".fits";
    var timing=expose(EXPOSURE_SECONDS,false,path,mode);
    record(path,EXPOSURE_SECONDS,"DARK",timing,side);
}
function collectEndDarks(count) {
    if(count<=0)return;
    if(!shutdownOK)fail("End darks require verified shutdown.");
    calibrationGuard("closed");
    if(camera===null||!camera.LinkEnabled)fail("Camera unavailable for end darks.");
    if(!camera.HasShutter)fail("Camera reports no shutter; matching darks must be obtained manually.");
    waitForCameraTemperature("closed");
    log("Collecting "+count+" end dark exposures at "+EXPOSURE_SECONDS+" s, setpoint="+CAMERA_TEMP+" C.");
    for(var i=1;i<=count;i++) {
        saveDark("End",i,"closed","");
        log("End dark "+i+"/"+count+" complete.");
    }
}
function scienceLoop() {
    var nominalStart=true;
    while(nowJD()<plan.end) {
        checkWeather();
        if(!fitsWindow(EXPOSURE_SECONDS+EXPOSURE_READOUT_ALLOWANCE)){log("End of target visibility/darkness window.");break;}
        // Like RunColibri, compare actual and destination pier side before each acquisition.
        if(needsFlip()){doFlip();nominalStart=true;}
        else if(flipSoon(EXPOSURE_SECONDS+EXPOSURE_READOUT_ALLOWANCE)){
            log("Waiting for configured meridian flip boundary.");pause(5000);continue;
        }
        if(lastCorrection==0||ms()-lastCorrection>=REACQUIRE_MIN*60000) {
            var result=adjustPointing(target.ra,target.dec,!nominalStart);
            if(result=="window")break;
            if(result=="flip"){pause(5000);continue;}
            // Same post-correction wait as RunColibri (home release for first field/flip only).
            alignAfterPointing(nominalStart);
            lastCorrection=ms();nominalStart=false;
            log("Field acquisition finished: "+result+". Continuing acquisition.");
        }
        if(!fitsWindow(EXPOSURE_SECONDS+EXPOSURE_READOUT_ALLOWANCE))break;
        if(needsFlip()||flipSoon(EXPOSURE_SECONDS+EXPOSURE_READOUT_ALLOWANCE))continue;
        onSkyGuard();checkSpace();
        var side=pierLabel();
        if(startupDarkCount<STARTUP_DARK_COUNT) {
            if(startupDarkCount==0)log("Collecting "+STARTUP_DARK_COUNT+" startup darks on target while tracking.");
            saveDark("Startup",startupDarkCount+1,"onsky",side);
            startupDarkCount++;
            log("Startup dark "+startupDarkCount+"/"+STARTUP_DARK_COUNT+" complete.");
            continue;
        }
        var path=outputDir+"\\AntiSolar_"+runID+"_"+pad(scienceCount+1,6)+"_"+side+".fits";
        var timing=expose(EXPOSURE_SECONDS,true,path);
        record(path,EXPOSURE_SECONDS,"LIGHT",timing,side);
        scienceCount++;log("Science image "+scienceCount+" complete.");
        if(MAX_SCIENCE_FRAMES>0&&scienceCount>=MAX_SCIENCE_FRAMES){log("Configured test frame limit reached.");break;}
    }
}
function alert() { stopRequested=true;log("ACP alert: stop requested.","WARNING");stopExposure();if(ownsObservatory&&!shutdownOK)shutdown(); }
function main() {
    var normal=false;
    try {
        fso=new ActiveXObject("Scripting.FileSystemObject");sh=new ActiveXObject("WScript.Shell");
        runID=stamp(new Date());mkdir(LOG_ROOT);
        ts=fso.CreateTextFile(LOG_ROOT+"\\"+runID+"-AsteroidSurvey.log",false);
        validateConfig();
        Console.PrintLine("========== Colibri Asteroid Survey Mode Enabled ===========");
        ts.WriteLine("========== Colibri Asteroid Survey Mode Enabled ===========");

        if(!Telescope.Connected)fail("Connect telescope in ACP before planning (site coordinates required).");
        lat=Number(Telescope.SiteLatitude);lon=Number(Telescope.SiteLongitude);
        if(!finite(lat)||!finite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)fail("Invalid observatory site coordinates.");
        log("ColibriAsteroidSurvey RunColibri baseline (startup transition fix) 2026-12-09: PLAN_ONLY="+PLAN_ONLY+", site lat="+lat+", lon="+lon+", MaxIm only.");
        if(PLAN_ONLY) {
            // Camera diagnosis is independent of tonight's target visibility.
            if(PLAN_CAMERA_TEST)runPlanCameraTest();
            else log("Plan-only mode: camera test disabled.");
            buildPlan();
            log("Planning mode complete. No mount or dome commands were issued.");
            return;
        }
        buildPlan();
        var home=sh.ExpandEnvironmentStrings("%USERPROFILE%");
        solverPath=home+"\\Documents\\GitHub\\ColibriObservatory\\ACPScripts\\ExtraScripts\\astrometry_correction.py";
        if(!fso.FileExists(solverPath))fail("Pointing script not found: "+solverPath);
        if(!Weather.Available)fail("Connect ACP weather server; no bypass allowed.");
        log("Startup state: AtPark="+Telescope.AtPark+", Tracking="+Telescope.Tracking+", ShutterStatus="+Dome.ShutterStatus);
        if(Telescope.Tracking)fail("Stop existing tracking before startup; mount may be parked or unparked.");
        if(!Telescope.AtPark)log("Mount already unparked; normal RunColibri startup will continue.");
        if(Dome.ShutterStatus!=0&&Dome.ShutterStatus!=1)fail("Startup refused: dome must be fully open or fully closed; status="+Dome.ShutterStatus);
        startupDomeOpen=(Dome.ShutterStatus==0);
        if(startupDomeOpen) {
            ownsObservatory=true;
            checkWeather();
            if(!fitsWindow(EXPOSURE_SECONDS+EXPOSURE_READOUT_ALLOWANCE))fail("Dome already open but observing window not ready; shutting down instead of waiting open.");
            log("Dome already open; retaining open state.");
        }
        log("Dome slaving is operator-managed in ACP; no script-level slaving property checks. Verify slaving is enabled, dome follows the mount, and AP tracking is sidereal with zero rate offsets.");
        if(STARTUP_DARK_COUNT>0&&!ALLOW_OPEN_DOME_DARKS)fail("On-target startup darks disabled. Set STARTUP_DARK_COUNT=0 or verify a light-tight camera shutter and enable ALLOW_OPEN_DOME_DARKS.");
        mkdir(TMP);mkdir(DATA_ROOT);checkSpace();
        var d=jdDate(plan.start);var night=String(d.getUTCFullYear())+pad(d.getUTCMonth()+1,2)+pad(d.getUTCDate(),2);
        outputDir=DATA_ROOT+"\\"+night+"\\AntiSolar";mkdir(outputDir);
        manifest=fso.CreateTextFile(outputDir+"\\exposures_"+runID+".csv",false);
        manifest.WriteLine("file,kind,exposure_seconds,host_request_utc,host_saved_utc,target_ra_j2000_hours,target_dec_j2000_deg,pier_side");
        log("Output: "+outputDir+". FITS DATE-OBS/EXPTIME are authoritative once verified; CSV times are host request/save diagnostics only.");
        // Initialize MaxIm before opening the dome; acquire darks only on target.
        connectCamera("prestart");
        if(STARTUP_DARK_COUNT>0&&!camera.HasShutter)fail("Camera reports no shutter; cannot collect on-target startup darks.");
        if(startupDomeOpen) {
            calibrationGuard("prestart");
        } else if(!waitUntilReady()){log("No safe observing window remaining.");return;}
        log("Starting observatory and slewing before startup dark collection.");
        startObservatory();
        scienceLoop();
        normal=true;
    } catch(e) {log("Survey stopped: "+err(e),"ERROR");}
    finally {
        if(PLAN_ONLY)stopExposure();
        if(ownsObservatory){
            if(!shutdownOK)shutdown();
            if(normal&&shutdownOK&&!stopRequested&&MAX_SCIENCE_FRAMES==0){try{collectEndDarks(END_DARK_COUNT);}catch(de){log("End dark collection stopped: "+err(de),"WARNING");}}
        }
        if(PLAN_ONLY)log("Planning mode finished; no mount/dome commands issued; observatory shutdown not requested.");
        else log("Finished; saved "+scienceCount+" science frames and "+startupDarkCount+" startup darks. Observatory safe verification="+shutdownOK);
        try{if(manifest!==null)manifest.Close();}catch(e2){}
        try{if(ts!==null)ts.Close();}catch(e3){}
    }
}
// No main() invocation here: ACP calls it automatically.
