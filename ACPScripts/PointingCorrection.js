// Load THIS file into ACP. ACP calls main() automatically.
// Your original TrainCorrector.vbs is not edited.
// Start physically parked at Park 2.
// AP driver: Park To = Park 2; Unpark From = Last Parked.
// Revision: wait for parking/unparking motion status to settle before proceeding.

// Minimum allowed for TRAINING TARGETS. The Park 2 sync issues no slew.
var MIN_TRAINING_ELEVATION = 15.0;
var PARK2_SETTLE_TIMEOUT_MS = 15000;

function printPark2State(scope, label)
{
    Console.PrintLine(label + ": Connected=" + scope.Connected +
        ", AtPark=" + scope.AtPark + ", Slewing=" + scope.Slewing +
        ", Tracking=" + scope.Tracking);
}

function waitForPark2Idle(scope, label)
{
    if (!scope.Slewing) return;
    Console.PrintLine(label + ": waiting up to 15 seconds for Slewing=false.");
    var waited = 0;
    while (scope.Slewing && waited < PARK2_SETTLE_TIMEOUT_MS)
    {
        Util.WaitForMilliseconds(500);
        waited += 500;
    }
    printPark2State(scope, label + " after wait");
    if (scope.Slewing)
    {
        Console.PrintLine(label + ": Alt=" + scope.Altitude +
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
    Console.PrintLine(label + ": Alt=" + altitude + " deg, Az=" + azimuth + " deg.");
    if (!isFinite(altitude) || !isFinite(azimuth) ||
        Math.abs(altitude) > 2 || azError > 2)
        throw new Error(label + ": reported direction is not near Park 2 (Alt 0, Az 90).");
}

function main()
{
    var fso = new ActiveXObject("Scripting.FileSystemObject");
    var shell = new ActiveXObject("WScript.Shell");
    var documents = shell.SpecialFolders("MyDocuments");
    var folder = fso.BuildPath(documents,
        "GitHub\\ColibriObservatory\\ACPScripts\\ExtraScripts");
    var trainer = fso.BuildPath(folder, "TrainCorrector.vbs");
    var scope = Util.ScriptTelescope;
    var unparkAttempted = false;
    var verifiedPark2BeforeReconnect = false;

    try
    {
        // Accept either spelling without changing the trainer.
        if (!fso.FileExists(trainer))
            trainer = fso.BuildPath(folder, "Train Corrector.vbs");
        if (!fso.FileExists(trainer))
            throw new Error("Cannot find TrainCorrector.vbs in: " + folder);
        if (!Util.PointingCorrectionEnabled ||
            !Util.AutoMappingEnabled || !Prefs.PointingUpdates.Enabled)
            throw new Error("Enable ACP pointing correction, auto-mapping, and pointing updates.");

        // The unchanged trainer enforces ACP's minimum, horizon, and tilt limits.
        // Check configuration BEFORE resetting the model or unparking the mount.
        var minimumElevation = Number(Prefs.MinimumElevation);
        var tiltUpLimit = Number(Prefs.TiltUpLimit);
        if (!isFinite(minimumElevation) ||
            minimumElevation < MIN_TRAINING_ELEVATION)
            throw new Error("Set ACP's minimum elevation to at least " +
                MIN_TRAINING_ELEVATION + " deg before training.");
        var maximumElevation = Math.min(85.0, tiltUpLimit);
        if (!isFinite(tiltUpLimit) || minimumElevation >= maximumElevation)
            throw new Error("ACP elevation limits leave no usable training altitude range.");
        Console.PrintLine("Training targets: above " + minimumElevation +
            " deg and below " + maximumElevation +
            " deg, also constrained by ACP's horizon profile.");

        if (scope.Connected)
        {
            printPark2State(scope, "Before reconnect");
            if (scope.AtPark)
                waitForPark2Idle(scope, "Before reconnect");
            if (!scope.AtPark || scope.Slewing)
                throw new Error("Park the telescope at Park 2 before running this launcher.");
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
            Console.PrintLine("Reconnect changed AtPark to false; checking the previously verified Park 2 reference.");
        }
        if (!scope.CanUnpark || !scope.CanSync || !scope.CanSetTracking)
            throw new Error("The driver must support Unpark, Sync, and tracking control.");
        checkPark2Position(scope, "After reconnect");

        // Back up and clear BEFORE syncing; leave the trainer unchanged.
        var model = fso.BuildPath(Util.PointingModelDir, "Active.clb");
        if (fso.FileExists(model))
        {
            var stamp = Util.FormatVar(Util.SysUTCDate, "yyyymmdd@HhNnSs");
            var suffix = fso.GetTempName().replace(/\.tmp$/i, "");
            var backup = fso.BuildPath(Util.PointingModelDir,
                "Before_Park2_" + stamp + "_" + suffix + ".clb");
            fso.CopyFile(model, backup, false);
            Console.PrintLine("Previous model backed up to: " + backup);
        }
        Util.ResetPointingCorrection();

        if (scope.AtPark)
        {
            unparkAttempted = true;
            scope.Unpark();
        }
        else
            Console.PrintLine("Already unparked after reconnect; skipping the extra Unpark call.");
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
        Console.PrintLine("Initial ACP sync: RA " + ra + " h, Dec " + dec + " deg.");
        scope.SyncToCoordinates(ra, dec);

        Console.PrintLine("Starting your unchanged trainer: " + trainer);
        Console.PrintLine("If asked 'Clear/Save current model?', choose NO: the launcher already cleared it.");
        Console.PrintLine("Enter the number of mapping points when the trainer asks.");
        Util.ChainScript(trainer);
    }
    catch (error)
    {
        // Do not interrupt tracking if an already-unparked mount was refused.
        if (unparkAttempted)
        {
            try { if (scope.Connected && !scope.AtPark) scope.Tracking = false; }
            catch (ignored) {}
        }
        Console.PrintLine("Park 2 launcher stopped: " +
            (error.description || error.message || String(error)));
        throw error;
    }
}
