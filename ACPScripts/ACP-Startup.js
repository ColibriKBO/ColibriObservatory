// Colibri ACP startup, version 1.0. ACP invokes main() automatically.
// Test by loading this file into ACP manually before installing it beside ACP.exe.
// PREVIEW only reads status and writes a log. PREPARE enables configured connections.
// No Windows startup settings, mount/dome motion, sync, or observing commands.
// PREPARE may power slots 1-3 ON and run the configured camera initialization test.

var STARTUP = {
    Mode: "PREPARE",                 // PREVIEW or PREPARE
    ConnectTelescope: true,           // ACP also manages its configured dome connection
    ConnectWeather: true,             // Uses ACP's existing weather-server selection
    ConnectCamera: false,             // Keep false for the first ColibriGrab standby test
    RequirePark2: true,
    RequireShutterClosed: true,
    ModelFile: "C:\\Users\\Public\\Documents\\ACP Config\\Active.clb",
    DeviceWaitMs: 15000,
    WeatherReadyWaitMs: 180000,        // Allow the weather feed's startup countdown
    ProgramWaitMs: 20000,
    PollMs: 500,

    Power: {
        Enabled: false,              // Enable after configuring the private credential file
        CredentialFile: "%LOCALAPPDATA%\\ColibriStartup\\power.private.ini",
        VerifyWaitMs: 15000,
        ControllerByComputer: {
            REDBIRD: "http://10.0.20.29", GREENBIRD: "http://10.0.20.49",
            BLUEBIRD: "http://10.0.20.69"
        }
    },

    // With Power.Enabled=false, electronics must already be powered manually.
    SupportPrograms: [
        { Name: "Weather feed", File: "", FileCandidates: [
            "%DESKTOP%\\weatherPlot.bat.lnk", "%DESKTOP%\\weatherPlot.lnk",
            "%DESKTOP%\\weatherPlot.bat - Shortcut.lnk",
            "%DESKTOP%\\weatherPlot - Shortcut.lnk", "%DESKTOP%\\weatherPlot.bat"
          ], Phase: "BEFORE_POWER", Arguments: "", ProcessName: "", CommandLineContains: "",
          CommandLineAny: ["weather_plot.py", "weatherPlot.py", "weatherPlot.bat"] },
        { Name: "Seletek focuser", File: "C:\\Program Files (x86)\\Seletek\\Focuser.exe",
          Arguments: "", ProcessName: "Focuser.exe", CommandLineContains: "" }
    ],

    // Capture parameters copied from the supplied test, with Iterations corrected to 1.
    CameraTest: {
        Enabled: true,
        PilotFile: "C:\\Program Files\\Finger Lakes Instrumentation\\FliPilot\\FLIPilot.exe",
        PilotWarmupMs: 25000,
        ClosePilotAfterTestStartsMs: 15000,
        PilotCloseWaitMs: 10000,
        GrabFile: "%USERPROFILE%\\Documents\\GitHub\\ColibriGrab\\ColibriGrab\\ColibriGrab.exe",
        TestRelativeToDocuments: "GitHub\\ColibriObservatory\\ACPScripts\\ColibriGrab_TestScript.js",
        Root: "D:\\colibrigrab_tests",
        Iterations: 1,
        FramesPerIteration: 2400,
        ExposureMs: 25,             // Supplied command uses -e 125, not 25
        TemperatureC: -10,
        FrameType: "dark",
        FilterWheelPosition: 1,
        ExpectedRcdBytes: 12583296,   // Current 2x2 HDR RCD format, including header
        FreeSpaceReserveBytes: 1073741824,
        CaptureTimeoutMs: 600000
    }
};

function errorText(error)
{
    return error.description || error.message || String(error);
}

function pad2(value)
{
    return value < 10 ? "0" + value : String(value);
}

function utcStamp()
{
    var d = new Date();
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" +
        pad2(d.getUTCDate()) + "T" + pad2(d.getUTCHours()) + ":" +
        pad2(d.getUTCMinutes()) + ":" + pad2(d.getUTCSeconds()) + "Z";
}

function makeFolder(fso, path)
{
    if (fso.FolderExists(path)) return;
    var parent = fso.GetParentFolderName(path);
    if (!parent || parent === path)
        throw new Error("Cannot create startup-log directory: " + path);
    makeFolder(fso, parent);
    fso.CreateFolder(path);
}

function expandPath(context, path)
{
    return context.shell.ExpandEnvironmentStrings(String(path)
        .replace(/%DESKTOP%/ig, function() { return context.desktop; })
        .replace(/%MYDOCUMENTS%/ig, function() { return context.documents; }));
}

function createContext()
{
    var fso = new ActiveXObject("Scripting.FileSystemObject");
    var shell = new ActiveXObject("WScript.Shell");
    var documents = shell.SpecialFolders("MyDocuments");
    var folder = fso.BuildPath(documents, "ACP Astronomy\\Logs\\ColibriStartup");
    makeFolder(fso, folder);
    var name = "ACP-Startup_" + utcStamp().replace(/[:]/g, "") + "_" +
        fso.GetTempName().replace(/\.tmp$/i, "") + ".log";
    var path = fso.BuildPath(folder, name);
    var initial = fso.CreateTextFile(path, false, false);
    initial.Close();
    return { fso: fso, shell: shell, documents: documents,
        desktop: shell.SpecialFolders("Desktop"), logPath: path, wmi: null,
        capture: null, captureDirectory: null, captureExe: null };
}

function log(context, message)
{
    var line = utcStamp() + "  " + message;
    Console.PrintLine(line);
    // Open/close each line to flush it, including when a later stage fails.
    var file = context.fso.OpenTextFile(context.logPath, 8, false, 0);
    try { file.WriteLine(line); }
    finally { file.Close(); }
}

function waitUntil(context, label, condition, timeout)
{
    var waited = 0;
    var lastError = "";
    while (true)
    {
        try { if (condition()) return; }
        catch (error) { lastError = errorText(error); }
        if (waited >= timeout)
            throw new Error(label + " timed out after " + timeout / 1000 +
                " seconds" + (lastError ? ": " + lastError : "."));
        // Keep ACP's wait outside the catch so an operator Abort is propagated.
        Util.WaitForMilliseconds(STARTUP.PollMs);
        waited += STARTUP.PollMs;
    }
}

function getWmi(context)
{
    if (context.wmi === null)
    {
        var locator = new ActiveXObject("WbemScripting.SWbemLocator");
        context.wmi = locator.ConnectServer(".", "root\\cimv2");
    }
    return context.wmi;
}

function supportProgramFile(context, program)
{
    if (program.File) return expandPath(context, program.File);
    var candidates = program.FileCandidates || [];
    var found = [];
    for (var i = 0; i < candidates.length; i++)
    {
        var path = expandPath(context, candidates[i]);
        if (context.fso.FileExists(path)) found.push(path);
    }
    if (found.length !== 1)
        throw new Error(program.Name + ": found " + found.length +
            " matching shortcuts. Set its File field to the exact shortcut path.");
    return found[0];
}

function privatePowerCredentials(context)
{
    var path = expandPath(context, STARTUP.Power.CredentialFile);
    var file = context.fso.OpenTextFile(path, 1, false, 0);
    var text;
    try { text = file.ReadAll(); }
    finally { file.Close(); }
    var lines = text.split(/\r?\n/);
    var values = {};
    for (var i = 0; i < lines.length; i++)
    {
        if (/^\s*(#|;|$)/.test(lines[i])) continue;
        var equals = lines[i].indexOf("=");
        if (equals < 0) throw new Error("Malformed private power credential file.");
        var key = lines[i].slice(0, equals).replace(/^\s+|\s+$/g, "").toLowerCase();
        if (key !== "username" && key !== "password")
            throw new Error("Unknown key in the private power credential file.");
        values[key] = lines[i].slice(equals + 1);
    }
    if (!values.username || !values.password || /REPLACE_LOCALLY/.test(values.password))
        throw new Error("Configure the private power credentials locally before enabling power control.");
    return values;
}

function controllerRequest(base, credentials, method, suffix, data)
{
    var request = new ActiveXObject("WinHttp.WinHttpRequest.5.1");
    request.SetTimeouts(3000, 3000, 3000, 3000);
    request.Open(method, base + "/restapi/relay/outlets/" + suffix, false);
    request.SetCredentials(credentials.username, credentials.password, 0);
    request.SetRequestHeader("Accept", "application/json");
    if (method === "PUT")
    {
        request.SetRequestHeader("X-CSRF", "x");
        request.SetRequestHeader("Content-Type", "application/x-www-form-urlencoded");
        request.Send(data);
    }
    else request.Send();
    if (request.Status < 200 || request.Status >= 300)
        throw new Error("Power controller returned HTTP " + request.Status + ".");
    return String(request.ResponseText);
}

function outletStates(base, credentials)
{
    var response = controllerRequest(base, credentials, "GET", "all;/physical_state/")
        .replace(/\s/g, "");
    // The controller used by ColibriPower returns a JSON array of booleans.
    // Parse only that format; never eval a network response in ACP.
    if (!/^\[(true|false)(,(true|false))*\]$/.test(response))
        throw new Error("Power controller did not return a valid physical-state array.");
    var words = response.slice(1, -1).split(",");
    if (words.length < 3)
        throw new Error("Power controller returned fewer than three outlet states.");
    var states = [];
    for (var i = 0; i < words.length; i++) states.push(words[i] === "true");
    return states;
}

function ensurePowerOn(context)
{
    if (!STARTUP.Power.Enabled)
    {
        log(context, "Power remains operator controlled; slots 1-3 must already be ON.");
        return;
    }
    var machine = context.shell.ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase();
    var base = STARTUP.Power.ControllerByComputer[machine];
    var credentials = privatePowerCredentials(context);
    log(context, "Verifying slots 1-3 on the " + machine + " controller: " + base);
    var states = outletStates(base, credentials);
    for (var i = 0; i < 3; i++)
    {
        if (states[i]) log(context, "Power slot " + (i + 1) + ": already ON.");
        else
        {
            log(context, "Setting power slot " + (i + 1) + " ON.");
            controllerRequest(base, credentials, "PUT", "=" + i + "/state/", "value=true");
        }
    }
    waitUntil(context, "Power state verification", function() {
        var current = outletStates(base, credentials);
        return current[0] && current[1] && current[2];
    }, STARTUP.Power.VerifyWaitMs);
    log(context, "Power slots 1-3 verified ON; other outlets were not changed.");
}

function programIsRunning(context, program)
{
    var wantedName = String(program.ProcessName || "").toLowerCase();
    var wantedCommand = String(program.CommandLineContains || "").toLowerCase();
    var anyCommands = program.CommandLineAny || [];
    var processes = getWmi(context).ExecQuery(
        "SELECT Name, CommandLine FROM Win32_Process");
    var items = new Enumerator(processes);
    for (; !items.atEnd(); items.moveNext())
    {
        var process = items.item();
        if (wantedName && String(process.Name).toLowerCase() !== wantedName)
            continue;
        if (wantedCommand || anyCommands.length)
        {
            if (process.CommandLine === null || typeof process.CommandLine === "undefined")
            {
                if (wantedName)
                    throw new Error("Cannot inspect the existing " + wantedName +
                        " process; refusing to risk a duplicate launch.");
                continue;
            }
            var command = String(process.CommandLine).toLowerCase();
            if (wantedCommand && command.indexOf(wantedCommand) < 0) continue;
            if (anyCommands.length)
            {
                var matched = false;
                for (var j = 0; j < anyCommands.length; j++)
                    if (command.indexOf(String(anyCommands[j]).toLowerCase()) >= 0)
                        matched = true;
                if (!matched) continue;
            }
        }
        return true;
    }
    return false;
}

function validateConfiguration(context)
{
    if (STARTUP.Mode !== "PREVIEW" && STARTUP.Mode !== "PREPARE")
        throw new Error("Mode must be PREVIEW or PREPARE.");
    if (!isFinite(STARTUP.PollMs) || STARTUP.PollMs < 100 ||
        !isFinite(STARTUP.DeviceWaitMs) || STARTUP.DeviceWaitMs < STARTUP.PollMs ||
        !isFinite(STARTUP.WeatherReadyWaitMs) || STARTUP.WeatherReadyWaitMs < STARTUP.PollMs ||
        !isFinite(STARTUP.ProgramWaitMs) || STARTUP.ProgramWaitMs < STARTUP.PollMs)
        throw new Error("Invalid startup polling/timeout settings.");
    if (!STARTUP.ConnectTelescope &&
        (STARTUP.RequirePark2 || STARTUP.RequireShutterClosed))
        throw new Error("Standby verification requires ConnectTelescope=true.");
    if (STARTUP.Power.Enabled)
    {
        var machine = context.shell.ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase();
        if (!STARTUP.Power.ControllerByComputer[machine])
            throw new Error("No power-controller mapping for computer " + machine + ".");
        if (!context.fso.FileExists(expandPath(context, STARTUP.Power.CredentialFile)))
            throw new Error("Private power credential file is missing; configure it locally first.");
        if (!isFinite(STARTUP.Power.VerifyWaitMs) || STARTUP.Power.VerifyWaitMs < STARTUP.PollMs)
            throw new Error("Invalid power-verification timeout.");
    }
    if (STARTUP.CameraTest.Enabled)
    {
        var test = STARTUP.CameraTest;
        if (STARTUP.ConnectCamera)
            throw new Error("CameraTest requires ConnectCamera=false so ACP/MaxIm does not own the camera.");
        if (!context.fso.FileExists(expandPath(context, test.PilotFile)))
            throw new Error("FLI Pilot executable not found: " + expandPath(context, test.PilotFile));
        if (!context.fso.FileExists(expandPath(context, test.GrabFile)))
            throw new Error("ColibriGrab executable not found: " + expandPath(context, test.GrabFile));
        var positive = [test.Iterations, test.FramesPerIteration, test.ExposureMs,
            test.ExpectedRcdBytes, test.CaptureTimeoutMs, test.PilotCloseWaitMs];
        for (var n = 0; n < positive.length; n++)
            if (!isFinite(positive[n]) || positive[n] <= 0 || positive[n] !== Math.floor(positive[n]))
                throw new Error("Camera-test counts, exposure, sizes, and timeouts must be positive integers.");
        if (!isFinite(test.PilotWarmupMs) || test.PilotWarmupMs < 0 ||
            !isFinite(test.ClosePilotAfterTestStartsMs) || test.ClosePilotAfterTestStartsMs < 0 ||
            test.CaptureTimeoutMs <= test.ClosePilotAfterTestStartsMs ||
            !isFinite(test.TemperatureC) || !isFinite(test.FilterWheelPosition) ||
            test.FilterWheelPosition < 0 || test.FilterWheelPosition !== Math.floor(test.FilterWheelPosition) ||
            !/^(dark|light|normal|bias)$/.test(test.FrameType))
            throw new Error("Invalid camera-test timing, frame type, filter, or temperature.");
        if (!isFinite(test.FreeSpaceReserveBytes) || test.FreeSpaceReserveBytes < 0)
            throw new Error("Invalid camera-test free-space reserve.");
    }
    for (var i = 0; i < STARTUP.SupportPrograms.length; i++)
    {
        var program = STARTUP.SupportPrograms[i];
        if (program.Phase && program.Phase !== "BEFORE_POWER" && program.Phase !== "AFTER_POWER")
            throw new Error("Invalid support-program phase: " + program.Name);
        if (!program.Name || (!program.File && !program.FileCandidates) ||
            (!program.ProcessName && !program.CommandLineContains &&
             !(program.CommandLineAny && program.CommandLineAny.length)))
            throw new Error("Each support program needs Name, File, and a process identifier.");
        var path = supportProgramFile(context, program);
        if (!context.fso.FileExists(path))
            throw new Error("Support program/shortcut not found: " +
                path);
    }
}

function inspect(context)
{
    log(context, "PREVIEW: no programs will be launched and no device settings changed.");
    log(context, "Planned: Telescope=" + STARTUP.ConnectTelescope +
        ", Weather=" + STARTUP.ConnectWeather + ", Camera=" + STARTUP.ConnectCamera);
    for (var i = 0; i < STARTUP.SupportPrograms.length; i++)
        log(context, "Planned support program: " + STARTUP.SupportPrograms[i].Name +
            " -> " + supportProgramFile(context, STARTUP.SupportPrograms[i]));
    if (STARTUP.SupportPrograms.length === 0)
        log(context, "Support-program launch list is empty; weather/focuser launch is not automated yet.");
    log(context, "Active model exists=" + context.fso.FileExists(STARTUP.ModelFile) +
        ": " + STARTUP.ModelFile);
    log(context, "Power stage enabled=" + STARTUP.Power.Enabled +
        "; telescope/camera/focuser are slots 1-3. PREVIEW sends no power requests.");
    log(context, "Camera test enabled=" + STARTUP.CameraTest.Enabled +
        "; PREVIEW does not run it. Iterations=" + STARTUP.CameraTest.Iterations +
        ", frames/iteration=" + STARTUP.CameraTest.FramesPerIteration +
        ", exposure=" + STARTUP.CameraTest.ExposureMs + " ms.");
    log(context, "Camera plan (not executed): Pilot warmup=" + STARTUP.CameraTest.PilotWarmupMs / 1000 +
        " s; close Pilot after test starts=" + STARTUP.CameraTest.ClosePilotAfterTestStartsMs / 1000 + " s.");
    log(context, "Camera test exists=" + context.fso.FileExists(context.fso.BuildPath(
        context.documents, STARTUP.CameraTest.TestRelativeToDocuments)));
    try
    {
        var scope = Util.ScriptTelescope;
        log(context, "Telescope.Connected=" + scope.Connected);
        if (scope.Connected)
        {
            log(context, "AtPark=" + scope.AtPark + ", Slewing=" + scope.Slewing +
                ", Tracking=" + scope.Tracking);
            log(context, "Alt=" + scope.Altitude + ", Az=" + scope.Azimuth);
            log(context, "Dome.ShutterStatus=" + Dome.ShutterStatus +
                " (0=open, 1=closed, 2=opening, 3=closing, 4=error)");
        }
    }
    catch (error) { log(context, "Telescope/dome status unavailable: " + errorText(error)); }
    try
    {
        log(context, "Weather connected=" + Util.WeatherConnected);
        if (Util.WeatherConnected && Weather.Available)
            log(context, "Weather.Safe=" + Weather.Safe);
    }
    catch (error) { log(context, "Weather status unavailable: " + errorText(error)); }
    log(context, "PREVIEW COMPLETE. Standby preparation was not performed.");
}

function verifyStandby(context, scope)
{
    if (scope.Tracking)
        throw new Error("Tracking is ON. Standby preparation stopped; no motion command was issued.");
    if (scope.Slewing)
        throw new Error("The mount reports motion. Standby preparation stopped.");
    if (STARTUP.RequirePark2)
    {
        if (!scope.AtPark)
            throw new Error("AtPark=false. Verify Park 2 and the driver's connect/unpark settings. " +
                "This startup script does not park or unpark the telescope.");
        var alt = Number(scope.Altitude), az = Number(scope.Azimuth);
        var azError = Math.abs(((az - 90 + 540) % 360) - 180);
        if (!isFinite(alt) || !isFinite(az) || Math.abs(alt) > 2 || azError > 2)
            throw new Error("Reported position is not near Park 2: Alt=" + alt + ", Az=" + az);
    }
    if (STARTUP.RequireShutterClosed)
    {
        if (Number(Dome.ShutterStatus) !== 1)
            throw new Error("Dome shutter is not reported CLOSED. No shutter command was issued.");
        if (Dome.Slewing)
            throw new Error("The dome reports motion. No dome-motion command was issued.");
    }
}

function startSupportPrograms(context, phase)
{
    for (var i = 0; i < STARTUP.SupportPrograms.length; i++)
    {
        var program = STARTUP.SupportPrograms[i];
        if ((program.Phase || "AFTER_POWER") !== phase) continue;
        if (programIsRunning(context, program))
            log(context, program.Name + ": already running.");
        else
        {
            var command = '"' + supportProgramFile(context, program) + '"';
            if (program.Arguments) command += " " + program.Arguments;
            log(context, "Launching " + program.Name + ".");
            context.shell.Run(command, 1, false);
            waitUntil(context, program.Name + " process", function() {
                return programIsRunning(context, program);
            }, STARTUP.ProgramWaitMs);
            log(context, program.Name + ": process detected; device/feed checks follow.");
        }
    }
}

function safeCommandPath(value)
{
    value = String(value);
    if (!value || /[\x00\r\n"%]/.test(value))
        throw new Error("Unsupported characters in a camera-test command path.");
    return value;
}

function quoteWindowsArgument(value)
{
    // File paths cannot contain a quote. Double trailing backslashes for the
    // native Windows argv parser, including ColibriGrab's trailing -w separator.
    value = safeCommandPath(value);
    return '"' + value.replace(/(\\+)$/, "$1$1") + '"';
}

function cameraProcessRows(context)
{
    return getWmi(context).ExecQuery(
        "SELECT Name, ProcessId, ParentProcessId, ExecutablePath, CommandLine FROM Win32_Process");
}

function processesForFile(context, path)
{
    path = expandPath(context, path);
    var name = context.fso.GetFileName(path).toLowerCase();
    var rows = new Enumerator(cameraProcessRows(context));
    var found = [];
    for (; !rows.atEnd(); rows.moveNext())
    {
        var process = rows.item();
        if (String(process.Name).toLowerCase() !== name) continue;
        if (!process.ExecutablePath ||
            String(process.ExecutablePath).toLowerCase() !== path.toLowerCase())
            throw new Error("An existing " + name + " process could not be matched to " + path + ".");
        var pid = Number(process.ProcessId);
        if (!isFinite(pid) || pid <= 0 || pid !== Math.floor(pid))
            throw new Error("Invalid process ID reported for " + name + ".");
        found.push(pid);
    }
    return found;
}

function waitElapsed(milliseconds)
{
    var waited = 0;
    while (waited < milliseconds)
    {
        var interval = Math.min(STARTUP.PollMs, milliseconds - waited);
        Util.WaitForMilliseconds(interval);
        waited += interval;
    }
}

function closePilot(context, pilotFile, pid)
{
    var current = processesForFile(context, pilotFile);
    var present = false;
    for (var i = 0; i < current.length; i++) if (current[i] === pid) present = true;
    if (!present)
    {
        log(context, "Pilot process has already exited.");
        return;
    }
    log(context, "Requesting a non-forced close of FLI Pilot PID " + pid + ".");
    // No /F, /T, /IM, or remote target: close only the identified local GUI PID.
    var tool = context.shell.Exec(quoteWindowsArgument(
        expandPath(context, "%SystemRoot%\\System32\\taskkill.exe")) + " /PID " + pid);
    try
    {
        waitUntil(context, "FLI Pilot close command", function() {
            return tool.Status !== 0;
        }, STARTUP.CameraTest.PilotCloseWaitMs);
        var exitCode = Number(tool.ExitCode);
        if (exitCode !== 0)
            throw new Error("FLI Pilot close command failed with exit code " + exitCode + ".");
        waitUntil(context, "FLI Pilot exit", function() {
            var pids = processesForFile(context, pilotFile);
            for (var j = 0; j < pids.length; j++) if (pids[j] === pid) return false;
            return true;
        }, STARTUP.CameraTest.PilotCloseWaitMs);
    }
    finally
    {
        // This is our short-lived taskkill client, not the Pilot target.
        if (tool.Status === 0) tool.Terminate();
    }
    log(context, "FLI Pilot exited; capture continues.");
}

function cancelOwnedCapture(context)
{
    if (context.capture === null || context.capture.Status !== 0) return;
    var parent = Number(context.capture.ProcessID);
    var rows = new Enumerator(cameraProcessRows(context));
    for (; !rows.atEnd(); rows.moveNext())
    {
        var child = rows.item();
        if (Number(child.ParentProcessId) !== parent || !child.ExecutablePath ||
            String(child.ExecutablePath).toLowerCase() !== context.captureExe.toLowerCase() ||
            !child.CommandLine || String(child.CommandLine).toLowerCase()
                .indexOf(context.captureDirectory.toLowerCase()) < 0) continue;
        log(context, "Stopping this failed/aborted test's capture PID " + child.ProcessId + ".");
        var result = Number(child.Terminate(1));
        if (result !== 0) throw new Error("Could not stop owned capture PID " + child.ProcessId + ".");
    }
    context.capture.Terminate(); // Only the command shell created by this test
    context.capture = null;
}

function validateRcdFiles(context, folder, expectedCount, expectedBytes)
{
    var count = 0, bad = 0;
    function visit(path)
    {
        var directory = context.fso.GetFolder(path);
        var files = new Enumerator(directory.Files);
        for (; !files.atEnd(); files.moveNext())
        {
            var file = files.item();
            if (!/\.rcd$/i.test(String(file.Name))) continue;
            count++;
            var size = Number(file.Size);
            if (!isFinite(size) || size !== expectedBytes)
            {
                bad++;
                if (bad <= 20) log(context, "BAD RCD: " + file.Path +
                    "; bytes=" + size + ", expected=" + expectedBytes);
            }
        }
        var children = new Enumerator(directory.SubFolders);
        for (; !children.atEnd(); children.moveNext()) visit(children.item().Path);
    }
    visit(folder);
    log(context, "Completed RCD check: files=" + count + ", expected=" + expectedCount +
        ", wrong sizes=" + bad + ".");
    if (count !== expectedCount || bad !== 0)
        throw new Error("Camera test failed its completed-file count/size checks. Data retained: " + folder);
}

function cameraInitialize(context)
{
    var test = STARTUP.CameraTest;
    if (!test.Enabled)
    {
        log(context, "Camera initialization skipped by configuration.");
        return false;
    }
    if (Util.CameraConnected)
        throw new Error("ACP/MaxIm currently owns the camera. Release that connection before the native camera test.");
    var grabFile = expandPath(context, test.GrabFile);
    var pilotFile = expandPath(context, test.PilotFile);
    if (processesForFile(context, grabFile).length)
        throw new Error("ColibriGrab is already running; refusing a second camera acquisition.");
    var drive = context.fso.GetDrive(context.fso.GetDriveName(test.Root));
    var required = test.Iterations * test.FramesPerIteration * test.ExpectedRcdBytes +
        test.FreeSpaceReserveBytes;
    var free = Number(drive.FreeSpace);
    if (!isFinite(free) || !isFinite(required) || free < required)
        throw new Error("Insufficient test-disk space: need " + required + " bytes including reserve.");
    makeFolder(context.fso, test.Root);
    var run = context.fso.BuildPath(test.Root, "startup_" + utcStamp().replace(/[:]/g, "") +
        "_" + context.fso.GetTempName().replace(/\.tmp$/i, ""));
    if (context.fso.FolderExists(run))
        throw new Error("Camera test requires a fresh output directory: " + run);
    context.fso.CreateFolder(run);
    log(context, "Camera test output: " + run);

    var pids = processesForFile(context, pilotFile);
    if (pids.length > 1) throw new Error("More than one matching FLI Pilot instance is running.");
    if (!pids.length)
    {
        log(context, "Starting FLI Pilot.");
        var oldDirectory = context.shell.CurrentDirectory;
        try
        {
            context.shell.CurrentDirectory = context.fso.GetParentFolderName(pilotFile);
            context.shell.Run(quoteWindowsArgument(pilotFile), 1, false);
        }
        finally { context.shell.CurrentDirectory = oldDirectory; }
        waitUntil(context, "FLI Pilot startup", function() {
            return processesForFile(context, pilotFile).length === 1;
        }, STARTUP.ProgramWaitMs);
        pids = processesForFile(context, pilotFile);
    }
    var pilotPid = pids[0];
    log(context, "Waiting " + test.PilotWarmupMs / 1000 + " seconds for Pilot initialization.");
    waitElapsed(test.PilotWarmupMs);
    pids = processesForFile(context, pilotFile);
    if (pids.length !== 1 || pids[0] !== pilotPid)
        throw new Error("FLI Pilot exited or changed during camera warmup.");

    var pilotClosed = false;
    for (var iteration = 1; iteration <= test.Iterations; iteration++)
    {
        var directory = context.fso.BuildPath(run, "iteration_" + iteration);
        context.fso.CreateFolder(directory);
        var captureLog = context.fso.BuildPath(directory, "capture.log");
        var nativeCommand = quoteWindowsArgument(grabFile) +
            " -n " + test.FramesPerIteration + " -p colibrigrab_test_" + iteration +
            " -e " + test.ExposureMs + " -t " + test.TemperatureC + " -f " + test.FrameType +
            " -l " + test.FilterWheelPosition + " -w " + quoteWindowsArgument(directory + "\\");
        var command = quoteWindowsArgument(expandPath(context, "%ComSpec%")) +
            ' /D /V:OFF /S /C "' + nativeCommand + ' > ' + quoteWindowsArgument(captureLog) + ' 2>&1"';
        log(context, "Camera iteration " + iteration + ": " + test.FramesPerIteration +
            " frames at " + test.ExposureMs + " ms; capture log: " + captureLog);
        oldDirectory = context.shell.CurrentDirectory;
        context.captureDirectory = directory;
        context.captureExe = grabFile;
        try
        {
            context.shell.CurrentDirectory = context.fso.GetParentFolderName(grabFile);
            context.capture = context.shell.Exec(command);
        }
        finally { context.shell.CurrentDirectory = oldDirectory; }
        var waited = 0;
        while (context.capture.Status === 0)
        {
            if (!pilotClosed && waited >= test.ClosePilotAfterTestStartsMs)
            {
                closePilot(context, pilotFile, pilotPid);
                pilotClosed = true;
            }
            if (waited >= test.CaptureTimeoutMs)
                throw new Error("Camera capture timed out. No readiness result was issued.");
            if (waited > 0 && waited % 30000 === 0)
                log(context, "Capture still running; elapsed wait=" + waited / 1000 + " seconds.");
            Util.WaitForMilliseconds(STARTUP.PollMs);
            waited += STARTUP.PollMs;
        }
        var code = Number(context.capture.ExitCode);
        context.capture = null;
        if (code !== 0)
            throw new Error("ColibriGrab failed with exit code " + code + ". Inspect " + captureLog);
        if (!pilotClosed)
            throw new Error("Capture ended before the timed Pilot closure. Check capture parameters and " + captureLog);
        // No size checks while files are still being written.
        validateRcdFiles(context, directory, test.FramesPerIteration, test.ExpectedRcdBytes);
    }
    log(context, "CAMERA INITIALIZATION PASSED: every completed test RCD has the required size and count.");
    return true;
}

function prepare(context)
{
    var scope = Util.ScriptTelescope;
    // Refuse a manual rerun on an already operating telescope before other actions.
    if (scope.Connected)
    {
        if (scope.AtPark && scope.Slewing && !scope.Tracking)
            waitUntil(context, "Park settling", function() {
                return !scope.Slewing;
            }, STARTUP.DeviceWaitMs);
        verifyStandby(context, scope);
    }
    if (!context.fso.FileExists(STARTUP.ModelFile))
        throw new Error("Active model file not found: " + STARTUP.ModelFile +
            ". Check its location; this script never creates or clears a model.");

    if (STARTUP.SupportPrograms.length === 0)
        log(context, "Support-program launch not configured: weather/focuser programs must already be running.");
    startSupportPrograms(context, "BEFORE_POWER");
    ensurePowerOn(context);
    startSupportPrograms(context, "AFTER_POWER");

    if (STARTUP.ConnectTelescope)
    {
        log(context, "Connecting ACP's configured telescope/dome if needed.");
        if (!scope.Connected) scope.Connected = true;
        scope = Util.ScriptTelescope;
        waitUntil(context, "Telescope connection", function() {
            return scope.Connected;
        }, STARTUP.DeviceWaitMs);
        if (scope.AtPark && scope.Slewing)
            waitUntil(context, "Park settling", function() {
                return !scope.Slewing;
            }, STARTUP.DeviceWaitMs);
        verifyStandby(context, scope);
        log(context, "Park 2 and closed-shutter standby state verified.");
    }

    if (STARTUP.ConnectWeather)
    {
        log(context, "Connecting ACP's configured weather source if needed.");
        waitUntil(context, "Weather source", function() {
            if (!Util.WeatherConnected) Util.WeatherConnected = true;
            return Util.WeatherConnected && Weather.Available;
        }, STARTUP.WeatherReadyWaitMs);
        var safe = Weather.Safe;
        if (typeof safe !== "boolean")
            throw new Error("Weather source did not return a valid Safe boolean.");
        log(context, "Weather.Safe=" + safe +
            (safe ? "." : "; remain in standby. This script does not start observing."));
    }

    if (STARTUP.ConnectCamera)
    {
        log(context, "Connecting ACP/MaxIm camera if needed.");
        if (!Util.CameraConnected) Util.CameraConnected = true;
        waitUntil(context, "Camera connection", function() {
            return Util.CameraConnected;
        }, STARTUP.DeviceWaitMs);
    }
    else
        log(context, "Camera connection skipped by configuration; no camera ownership requested.");

    var cameraPassed = cameraInitialize(context);
    if (STARTUP.ConnectTelescope) verifyStandby(context, scope);
    if (STARTUP.ConnectWeather)
    {
        if (!Util.WeatherConnected || !Weather.Available || typeof Weather.Safe !== "boolean")
            throw new Error("The weather connection became unavailable during startup.");
        log(context, "Final weather safety status=" + Weather.Safe + "; observatory remains in standby.");
    }
    if (cameraPassed && Util.CameraConnected)
        throw new Error("ACP/MaxIm acquired the camera during the native test; readiness is withheld.");
    if (STARTUP.Power.Enabled)
    {
        var machine = context.shell.ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase();
        var finalStates = outletStates(STARTUP.Power.ControllerByComputer[machine],
            privatePowerCredentials(context));
        if (!finalStates[0] || !finalStates[1] || !finalStates[2])
            throw new Error("Power state changed during startup; readiness is withheld.");
    }
    log(context, "STANDBY CHECKS PASSED for the configured stages.");
    if (cameraPassed)
        log(context, "Camera is ready for RunColibri; complete pointing initialization before observing.");
    else
        log(context, "Camera warmup/test/QC have NOT run; this is not a RunColibri-ready result.");
    log(context, "Pointing sync is DEFERRED; do not interpret this as model activation or permission to observe.");
}

function main()
{
    var context = null;
    try
    {
        context = createContext();
        log(context, "Colibri ACP startup v1.0; Mode=" + STARTUP.Mode +
            "; computer=" + context.shell.ExpandEnvironmentStrings("%COMPUTERNAME%"));
        log(context, "Startup log: " + context.logPath);
        validateConfiguration(context);
        if (STARTUP.Mode === "PREVIEW") inspect(context);
        else prepare(context);
    }
    catch (error)
    {
        var message = "ACP startup stopped: " + errorText(error);
        if (context !== null && context.capture !== null)
        {
            try { cancelOwnedCapture(context); }
            catch (cleanupError) {
                Console.PrintLine("Could not confirm capture cleanup: " + errorText(cleanupError));
            }
        }
        try
        {
            if (context !== null) log(context, message);
            else Console.PrintLine(message);
        }
        catch (loggingError) { Console.PrintLine(message); }
        // Do not retry an Abort, disconnect shared devices, or attempt motion recovery.
        throw error;
    }
}
