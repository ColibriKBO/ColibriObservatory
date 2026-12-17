// Load THIS file into ACP; ACP calls main() automatically.
// Routine startup ONLY after training with the Park 2 launcher has completed.
// Start physically parked at Park 2, without moving the mount by hand.
// AP driver: Park To = Park 2; Unpark From = Last Parked.
// Reconnects ACP to establish a fresh first sync, then unparks and syncs in place.
// Preserves the saved model. No training, GoTo, or elevation-setting changes.
// Leaves tracking ON after success; begin your normal observing script promptly.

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
var PARK2_SETTLE_TIMEOUT_MS = 15000;

var PARK2_TEST_ONLY = true;

function readPark2AP(s)
{
    var r = String(s.CommandString(":GR#", true));
    var d = String(s.CommandString(":GD#", true));

    if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?#?$/.test(r) ||
        !/^[+-]0[0-2]\*[0-5]\d:[0-5]\d(\.\d+)?#?$/.test(d))
        throw new Error("Unexpected Park 2 reply " + r + " / " + d);

    return {
        ra: Util.HMS_Hours(r),
        dec: Util.DMS_Degrees(d)
    };
}

function park2Gap(a, b)
{
    var h = Math.abs(a.ra - b.ra);

    return Math.max(
        Math.min(h, 24 - h) * 54000,
        Math.abs(a.dec - b.dec) * 3600
    );
}

function guardPark2(s)
{
    if (!s.Connected || s.AtPark || s.Slewing || !s.CanPark ||
        Number(Dome.ShutterStatus) !== 1 || Dome.Slewing)
        throw new Error("Park 2 conditions changed.");

    checkPark2Position(s, "Park 2 check");
}

function printPark2State(scope, label)
{
    syncPrint(label + ": Connected=" + scope.Connected +
        ", AtPark=" + scope.AtPark + ", Slewing=" + scope.Slewing +
        ", Tracking=" + scope.Tracking);
}

function waitForPark2Idle(scope, label)
{
    if (!scope.Slewing) return;
    syncPrint(label + ": waiting up to 15 seconds for Slewing=false.");
    var waited = 0;
    while (scope.Slewing && waited < PARK2_SETTLE_TIMEOUT_MS)
    {
        Util.WaitForMilliseconds(500);
        waited += 500;
    }
    printPark2State(scope, label + " after wait");
    if (scope.Slewing)
    {
        syncPrint(label + ": Alt=" + scope.Altitude +
            " deg, Az=" + scope.Azimuth + " deg.");
        throw new Error(label + ": Slewing stayed true for 15 seconds. " +
            "No sync was issued. Check the AP driver's motion status before retrying.");
    }
}

function checkPark2Position(scope, label)
{
    var altitude = Number(scope.Altitude);
    var azimuth = Number(scope.Azimuth);
    var azError = Math.abs(((azimuth - 90 + 540) % 360) - 180);
    syncPrint(label + ": Alt=" + altitude + " deg, Az=" + azimuth + " deg.");
    if (!isFinite(altitude) || !isFinite(azimuth) ||
        Math.abs(altitude) > 2 || azError > 2)
        throw new Error(label + ": reported direction is not near Park 2 (Alt 0, Az 90).");
}

function main()
{
    var fso = new ActiveXObject("Scripting.FileSystemObject");
    // Active.clb is in the public ACP configuration folder on these PCs.
    // Util.PointingModelDir points to the user's model library instead.
    var model = "C:\\Users\\Public\\Documents\\ACP Config\\Active.clb";
    var scope = Util.ScriptTelescope;
    var unparkAttempted = false;
    var verifiedPark2BeforeReconnect = false;

    try
    {
        if (!Util.PointingCorrectionEnabled)
            throw new Error("Enable ACP pointing correction before running the startup sync.");
        if (!fso.FileExists(model))
            throw new Error("Active pointing model not found at: " + model +
                ". Check the active model's file location before continuing.");
        syncPrint("Using saved pointing model: " + model);

        if (scope.Connected)
        {
            printPark2State(scope, "Before reconnect");
            if (scope.AtPark)
                waitForPark2Idle(scope, "Before reconnect");
            if (!scope.AtPark || scope.Slewing)
                throw new Error("Park the telescope at Park 2 before running this startup sync.");
            checkPark2Position(scope, "Before reconnect");
            verifiedPark2BeforeReconnect = true;
            if (scope.Tracking || !scope.CanPark || Dome.Slewing ||
                Number(Dome.ShutterStatus) !== 1)
                throw new Error("Check tracking, park support and dome.");

            readPark2AP(scope);
            scope.Connected = false;
        }
        scope.Connected = true; // Establish ACP's new initial-sync sequence.
        scope = Util.ScriptTelescope;
        if (!scope.Connected)
            throw new Error("ACP did not reconnect to the telescope.");
        Util.WaitForMilliseconds(500); // Allow reported driver state to refresh.
        printPark2State(scope, "After reconnect");
        waitForPark2Idle(scope, "After reconnect");
        if (!scope.AtPark)
        {
            if (!verifiedPark2BeforeReconnect)
                throw new Error("Connected with the telescope unparked. Park it at Park 2 with ACP connected, then rerun.");
            // Accept this transition only after validating the parked pose BEFORE
            // our own reconnect. The reported direction is rechecked below.
            unparkAttempted = true;
            syncPrint("Reconnect changed AtPark to false; checking the previously verified Park 2 reference.");
        }
        if (!scope.CanUnpark || !scope.CanSync || !scope.CanSetTracking)
            throw new Error("The driver must support Unpark, Sync, and tracking control.");
        checkPark2Position(scope, "After reconnect");

        if (scope.AtPark)
        {
            unparkAttempted = true;
            scope.Unpark();
        }
        else
            syncPrint("Already unparked after reconnect; skipping the extra Unpark call.");
        waitForPark2Idle(scope, "After unpark");
        if (scope.AtPark)
            throw new Error("The telescope did not unpark.");
        guardPark2(scope);

        if (!scope.Tracking)
            scope.Tracking = true;

        var last = null;
        var sample = null;
        var reason = "No agreement";

        for (var i = 0; i < 10; i++)
        {
            Util.WaitForMilliseconds(1200);

            guardPark2(scope);

            if (!scope.Tracking)
            {
                reason = "Tracking stopped";
                break;
            }

            try
            {
                var a = {
                    ra: scope.RightAscension,
                    dec: scope.Declination
                };

                if (typeof a.ra !== "number" ||
                    typeof a.dec !== "number" ||
                    !isFinite(a.ra) || !isFinite(a.dec) ||
                    a.ra < 0 || a.ra >= 24 ||
                    Math.abs(a.dec) >= 3)
                    throw new Error("Invalid ACP coordinates");

                var b = readPark2AP(scope);
                var gap = park2Gap(a, b);

                syncPrint("ACP RA " + a.ra +
                    ", AP RA " + b.ra +
                    ", max difference " +
                    gap.toFixed(2) + " arcsec");

                if (gap <= 3 && last && park2Gap(last, b) <= 3)
                {
                    sample = a;
                    break;
                }

                last = gap <= 3 ? b : null;
            }
            catch (e)
            {
                reason = e.description || e.message || String(e);
                break;
            }
        }

        guardPark2(scope);

        if (!scope.Tracking)
        {
            sample = null;
            reason = "Tracking stopped";
        }

        if (sample && !PARK2_TEST_ONLY)
        {
            syncPrint("Initial ACP sync: RA " +
                sample.ra + " h, Dec " + sample.dec + " deg.");

            scope.SyncToCoordinates(sample.ra, sample.dec);
        }

        scope.Tracking = false;
        if (scope.Tracking)
            throw new Error("Tracking did not stop after the initial sync.");

        scope.Park(); // AP driver: Park To = Park 2.
        var parkWait = 0;

        while (scope.Connected &&
            (!scope.AtPark || scope.Slewing) &&
            parkWait < 30000)
        {
            Util.WaitForMilliseconds(500);
            parkWait += 500;
        }

        if (!scope.Connected || !scope.AtPark ||
            scope.Slewing || scope.Tracking)
            throw new Error("Could not verify parked standby after sync.");

        checkPark2Position(scope, "After standby park");

        if (Number(Dome.ShutterStatus) !== 1)
            throw new Error("Shutter is not reported closed after sync.");

        if (!sample)
            throw new Error("Parked without sync. " + reason);

        if (PARK2_TEST_ONLY)
            throw new Error(
                "TEST PASSED. Parked without sync. Startup intentionally stopped."
            );

        syncPrint("Initial sync completed; Park 2, tracking OFF, shutter CLOSED.");
        syncPrint("Keep ACP connected while waiting for evening.");
    }
    catch (error)
    {
        // Do not interrupt tracking if an already-unparked mount was refused.
        if (unparkAttempted)
        {
            try { if (scope.Connected && !scope.AtPark) scope.Tracking = false; }
            catch (ignored) {}
        }
        syncPrint("Park 2 startup sync stopped: " +
            (error.description || error.message || String(error)));
        throw error;
    }
}
