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
        if (!scope.Tracking) scope.Tracking = true;
        if (!scope.Tracking)
            throw new Error("The telescope did not start tracking.");
        checkPark2Position(scope, "Before initial sync");

        // Preserve the native coordinate frame restored from Last Parked.
        // This activates ACP correction; it is not a new sky measurement.
        var ra = Number(scope.RightAscension);
        var dec = Number(scope.Declination);
        if (!isFinite(ra) || !isFinite(dec) ||
            ra < 0 || ra >= 24 || dec < -90 || dec > 90)
            throw new Error("The driver returned invalid RA/Dec coordinates.");
        syncPrint("Initial ACP sync: RA " + ra + " h, Dec " + dec + " deg.");
        scope.SyncToCoordinates(ra, dec);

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
