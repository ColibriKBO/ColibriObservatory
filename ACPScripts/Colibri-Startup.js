// Colibri planned restart 1.1. Keep the original Mode set to PREPARE for TEST or LIVE.
var COLIBRI_RESTART_MODE = "LIVE";  // TEST = real reboot + ACP proof. LIVE = reboot + full PREPARE. OFF = original.
// The original preparation routine starts only after a validated LIVE resume or in OFF mode.
// Colibri ACP startup, version 2.5. ACP invokes main() automatically.
// Save in Documents\GitHub\ColibriObservatory\ACPScripts\Colibri-Startup.js.
// Run this main script in ACP manually. Optional ACP-Startup.js is only a loader.
// Contains the private controller login; keep this copy out of public commits.
// PREVIEW only reads status and writes a log. PREPARE enables configured connections.
// Restores Park 2 standby, calls the existing sync helper, then optionally chains RunColibri.
// Checklist reporting is optional and never changes telescope-control decisions.
// PREPARE may power slots 1-3 ON and run the configured camera initialization test.

var STARTUP = {
    Mode: "PREPARE",                 // PREVIEW, PREPARE, or REPORT_ONLY (resend latest result)
    ConnectTelescope: true,           // ACP also manages its configured dome connection
    ConnectWeather: true,             // Uses ACP's existing weather-server selection
    ConnectCamera: false,             // Keep false for the first ColibriGrab standby test
    RequirePark2: true,
    RequireShutterClosed: true,
    StartRunColibri: true,
    Checklist: {
        Enabled: true,
        WebAppUrl: "https://script.google.com/macros/s/AKfycbz-kFtjFZQO_Igrf8OmsEiJkNs4dSAVIN0TStCDLs8pwEpqSLPu9UVXd2HCU4JBxF_kzg/exec", // Deployed Apps Script /exec URL, identical on all PCs.
        Token: "", // Filled automatically from this PC's hostname.
        TokenByComputer: {
            REDBIRD: "a6fc20ace90e4e80b4cf5812f70bf29008fb2d4f8d994686a4aca35ad3531540",
            GREENBIRD: "c75a5bac4aa04247900de917c32b075087b1152a00b64afc91c9d8048bf25f73",
            BLUEBIRD: "e1a2c5edd9f94431a03927e48e0675afab2722bb18bd46feb26e11c39e13a4d6"
        },         
        BatchTag: "nightly", // Same on all three PCs. Use a new tag for a separate test.
        ObservingDate: "",   // Blank: receiver assigns the observing night in Ontario.
        Operator: "Colibri automation",
        Purpose: "Standard SSO Survey (via RunColibri.js)",
        RequestWaitSeconds: 15
},
    ModelFile: "C:\\Users\\Public\\Documents\\ACP Config\\Active.clb",
    DeviceWaitMs: 15000,
    WeatherReadyWaitMs: 180000,        // Allow the weather feed's startup countdown
    ProgramWaitMs: 20000,
    PollMs: 500,

    Power: {
        Enabled: true,               // Next test: verify/set only slots 1-3 ON
        Username: "admin",
        Password: "Lindt2020",
        VerifyWaitMs: 15000,
        RequestWaitMs: 20000,
        CurlFile: "%DESKTOP%\\curl.exe",               // Auto-find the bundled ColibriPower curl and remember its working path
        ControllerByComputer: {
            REDBIRD: "http://10.0.20.29", GREENBIRD: "http://10.0.20.49",
            BLUEBIRD: "http://10.0.20.69"
        }
    },

    // With Power.Enabled=false, electronics must already be powered manually.
    SupportPrograms: [
        { Name: "Weather feed", ChecklistKey: "weather_script", File: "", FileCandidates: [
            "%DESKTOP%\\weatherPlot.bat.lnk", "%DESKTOP%\\weatherPlot.lnk",
            "%DESKTOP%\\weatherPlot.bat - Shortcut.lnk",
            "%DESKTOP%\\weatherPlot - Shortcut.lnk", "%DESKTOP%\\weatherPlot.bat"
          ], Phase: "BEFORE_POWER", Arguments: "", ProcessName: "", CommandLineContains: "",
          CommandLineAny: ["weather_plot.py", "weatherPlot.py", "weatherPlot.bat"] },
        { Name: "Seletek focuser", ChecklistKey: "focuser", File: "C:\\Program Files (x86)\\Seletek\\Focuser.exe",
          Arguments: "", ProcessName: "Focuser.exe", CommandLineContains: "" }
    ],

    // Full startup test: use the previously successful camera initialization settings.
    CameraTest: {
        Enabled: true,               // Run the complete camera initialization after power readback
        PilotFile: "C:\\Program Files\\Finger Lakes Instrumentation\\FliPilot\\FLIPilot.exe",
        PilotWarmupMs: 25000,
        ClosePilotAfterTestStartsMs: 15000,
        PilotCloseWaitMs: 10000,
        GrabFile: "%USERPROFILE%\\Documents\\GitHub\\ColibriGrab\\ColibriGrab\\ColibriGrab.exe",
        TestRelativeToDocuments: "GitHub\\ColibriObservatory\\ACPScripts\\ColibriGrab_TestScript.js",
        Root: "D:\\colibrigrab_tests",
        Iterations: 1,
        FramesPerIteration: 2400,
        ExposureMs: 25,              // Successful REDBIRD test used 25 ms
        TemperatureC: -10,
        FrameType: "dark",
        FilterWheelPosition: 1,
        ExpectedRcdBytes: 12583296,   // Current 2x2 HDR RCD format, including header
        FreeSpaceReserveBytes: 1073741824,
        CaptureTimeoutMs: 600000
    }
};

// Integrated startup checklist reporting. Configuration is STARTUP.Checklist above.
function checklistJson(value)
{
    if (value === null) return "null";
    if (typeof value === "string")
        return '"' + value.replace(/[\\"\x00-\x1f\x7f-\uffff]/g, function(c) {
            if (c === '"') return '\\"';
            if (c === "\\") return "\\\\";
            return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
        }) + '"';
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") return isFinite(value) ? String(value) : "null";
    var parts = [], i;
    if (Object.prototype.toString.call(value) === "[object Array]")
    {
        for (i = 0; i < value.length; i++) parts.push(checklistJson(value[i]));
        return "[" + parts.join(",") + "]";
    }
    for (i in value)
        if (Object.prototype.hasOwnProperty.call(value, i) && typeof value[i] !== "undefined")
            parts.push(checklistJson(i) + ":" + checklistJson(value[i]));
    return "{" + parts.join(",") + "}";
}

function checklistUtc(date)
{
    function p(n) { return n < 10 ? "0" + n : String(n); }
    return date.getUTCFullYear() + "-" + p(date.getUTCMonth() + 1) + "-" +
        p(date.getUTCDate()) + "T" + p(date.getUTCHours()) + ":" +
        p(date.getUTCMinutes()) + ":" + p(date.getUTCSeconds()) + "Z";
}

function checklistBootUtc(raw)
{
    var m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\.\d{6}([+-])(\d{3})$/.exec(String(raw));
    if (!m) throw new Error("Windows returned an unrecognized LastBootUpTime.");
    var offset = Number(m[8]) * (m[7] === "+" ? 1 : -1);
    return checklistUtc(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1,
        Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) - offset * 60000));
}

function writeStartupReadiness(context, ready)
{
    var file = context.fso.CreateTextFile(
        "D:\\Logs\\ColibriStartup\\StartupReady.txt", true, false);

    try {
        file.WriteLine(ready ? startupBootId() : "NOT_READY");
    }
    finally { file.Close(); }
}

function checklistUploadError(message)
{
    var error = new Error(message);
    error.checklistPublic = true;
    return error;
}

function checklistUpload(raw, machine, attemptId, sequence)
{
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(STARTUP.Checklist.WebAppUrl))
        throw checklistUploadError("Set WebAppUrl to the deployed Apps Script HTTPS /exec URL.");
    if (!/^[A-Za-z0-9-]{32,160}$/.test(STARTUP.Checklist.Token))
        throw checklistUploadError("Set Token to this computer's receiver token.");
    var wait = Number(STARTUP.Checklist.RequestWaitSeconds);
    if (!isFinite(wait) || wait < 1 || wait > 30)
        throw checklistUploadError("RequestWaitSeconds must be between 1 and 30.");
    var request = new ActiveXObject("WinHttp.WinHttpRequest.5.1");
    try
    {
        request.SetTimeouts(3000, 3000, 5000, wait * 1000);
        request.Open("POST", STARTUP.Checklist.WebAppUrl, true);
        request.SetRequestHeader("Content-Type", "application/json; charset=utf-8");
        request.Send('{"token":' + checklistJson(STARTUP.Checklist.Token) + ',"report":' + raw + '}');
        if (!request.WaitForResponse(wait)) throw checklistUploadError("Google reporting request timed out.");
        if (Number(request.Status) !== 200) throw checklistUploadError("Google reporting HTTP " + request.Status + ".");
        var xml = new ActiveXObject("Msxml2.DOMDocument.6.0");
        xml.async = false;
        xml.resolveExternals = false;
        xml.setProperty("ProhibitDTD", true);
        if (!xml.loadXML(String(request.ResponseText))) throw checklistUploadError("Receiver returned invalid XML (possibly a sign-in page).");
        var root = xml.documentElement;
        if (!root || root.nodeName !== "colibriChecklist" || root.getAttribute("ok") !== "1")
            throw checklistUploadError("Receiver did not acknowledge the report. Check its configuration and execution log.");
        if (root.getAttribute("machine") !== machine || root.getAttribute("attemptId") !== attemptId ||
            Number(root.getAttribute("sequence")) !== sequence)
            throw checklistUploadError("Receiver acknowledgement did not match this report.");
        return "batch=" + root.getAttribute("batch") + ", state=" + root.getAttribute("state") +
            ", accepted=" + root.getAttribute("accepted");
    }
    finally { try { request.Abort(); } catch (ignored) {} }
}

function createChecklistReporter(context, log, getWmi)
{
    if (!STARTUP.Checklist.Enabled) return null;
    var computer = context.shell
        .ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase();

    STARTUP.Checklist.Token =
        STARTUP.Checklist.TokenByComputer[computer] || "";
        
    var keys = ["restart", "weather_script", "power", "telescope", "focuser",
        "weather_connection", "pointing", "camera", "ready"];
    var report = {
        schema: 1, machine: context.shell.ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase(),
        attemptId: context.fso.GetBaseName(context.logPath), sequence: 0,
        startedUtc: checklistUtc(new Date()), updatedUtc: "", finishedUtc: "",
        observingDate: STARTUP.Checklist.ObservingDate, batchTag: STARTUP.Checklist.BatchTag,
        operator: STARTUP.Checklist.Operator, purpose: STARTUP.Checklist.Purpose,
        outcome: "running", stage: "configuration", handoff: "not_requested",
        bootUtc: "", logPath: context.logPath, error: "", checks: {}
    };
    var path = context.logPath.replace(/\.log$/i, ".checklist.json");
    var current = "";
    for (var i = 0; i < keys.length; i++) report.checks[keys[i]] = {state: "pending", detail: "Not reached."};

    function save()
    {
        report.updatedUtc = checklistUtc(new Date());
        report.sequence++;
        var file = context.fso.CreateTextFile(path, true, false);
        try { file.Write(checklistJson(report)); }
        finally { file.Close(); }
    }
    function publish()
    {
        save();
        if (!STARTUP.Checklist.WebAppUrl || !STARTUP.Checklist.Token)
        {
            log(context, "Checklist local result: " + path + "; Google reporting is not configured.");
            return;
        }
        try
        {
            var ack = checklistUpload(checklistJson(report), report.machine, report.attemptId, report.sequence);
            log(context, "Checklist receiver: " + ack);
        }
        catch (error)
        {
            // Do not print HTTP bodies, tokens, or raw exception text from networking.
            var reason = error.checklistPublic ? error.message : "Windows HTTP/XML request failed.";
            log(context, "Checklist upload was not confirmed: " + reason + " Startup continues. Result saved: " + path +
                ". Set Mode to REPORT_ONLY to resend without repeating startup, then restore PREPARE.");
        }
    }
    function step(key, state, detail)
    {
        if (!report.checks[key]) throw new Error("Unknown checklist step: " + key);
        // Rechecking a passed step must not erase its previous verified result.
        // A later exception explicitly changes the active step to failed.
        if (state !== "running" || report.checks[key].state === "pending")
            report.checks[key] = {state: state, detail: String(detail || "").slice(0, 450)};
        if (state === "running") { current = key; report.stage = key; }
        save();
    }
    function begin()
    {
        try
        {
            var rows = new Enumerator(getWmi(context).ExecQuery("SELECT LastBootUpTime FROM Win32_OperatingSystem"));
            if (rows.atEnd()) throw new Error("No operating-system record returned.");
            report.bootUtc = checklistBootUtc(rows.item().LastBootUpTime);
            step("restart", "observed", "Windows boot time: " + report.bootUtc + "; receiver verifies observing-day rule.");
        }
        catch (ignored)
        { step("restart", "not_verified", "Windows boot time could not be read; reboot is not verified."); }
        publish();
    }
    return {
        step: step,
        begin: begin,
        resend: function(resultPath)
        {
            if (Number(context.fso.GetFile(resultPath).Size) > 12000)
                throw new Error("Checklist result file is too large.");
            var file = context.fso.OpenTextFile(resultPath, 1, false, 0), raw;
            try { raw = file.AtEndOfStream ? "" : String(file.ReadAll()); }
            finally { file.Close(); }
            var seq = /"sequence":(\d+),/.exec(raw);
            if (!seq || !/"outcome":"(?:success|incomplete|failed)"/.test(raw))
                throw new Error("The latest checklist is not a completed startup result.");
            var id = context.fso.GetBaseName(resultPath).replace(/\.checklist$/i, "");
            return checklistUpload(raw, report.machine, id, Number(seq[1]));
        },
        handoff: function(value) { report.handoff = value; save(); },
        finish: function()
        {
            var required = ["weather_script", "power", "telescope", "focuser", "weather_connection", "pointing", "camera"];
            var all = true;
            for (var n = 0; n < required.length; n++) if (report.checks[required[n]].state !== "passed") all = false;
            step("ready", all ? "passed" : "not_verified", all ?
                "Preparation and Park 2 standby verified. RunColibri=" + report.handoff +
                ". No acknowledgement from inside RunColibri or on-sky accuracy test is claimed." :
                "One or more required preparation checks were skipped or unverified.");
            report.outcome = all ? "success" : "incomplete";
            report.finishedUtc = checklistUtc(new Date());
            publish();
        },
        fail: function(message)
        {
            var detail = String(message).slice(0, 650);
            if (current) step(current, "failed", detail);
            step("ready", "failed", "Startup stopped before successful completion.");
            report.error = detail;
            report.outcome = "failed";
            report.finishedUtc = checklistUtc(new Date());
            publish();
        }
    };
}

// All reporting failures stay separate from observatory preparation errors.
function checklistCall(context, method, a, b, c)
{
    if (!context || !context.checklist) return;
    try { context.checklist[method](a, b, c); }
    catch (ignored)
    {
        try { log(context, "Checklist reporting encountered a local error; telescope startup continues."); }
        catch (loggingError) {}
    }
}

function initializeChecklist(context)
{
    context.checklist = null;
    try
    {
        context.checklist = createChecklistReporter(context, log, getWmi);
        checklistCall(context, "begin");
    }
    catch (ignored)
    { log(context, "Checklist reporting could not be initialized; telescope startup continues."); }
}

function checklistStage(context, key)
{
    checklistCall(context, "step", key, "running", "In progress.");
}

function checklistPassed(context, key, detail)
{
    checklistCall(context, "step", key, "passed", detail);
}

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
    var folder = "D:\\Logs\\ColibriStartup";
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

function powerCredentials()
{
    var username = STARTUP.Power.Username;
    var password = STARTUP.Power.Password;
    if (typeof username !== "string" || !username ||
        typeof password !== "string" || !password || /REPLACE_LOCALLY/.test(password))
        throw new Error("Set the controller Username and Password in STARTUP.Power.");
    return { username: username, password: password };
}

function powerCurlCacheFile(context)
{
    var machine = context.shell.ExpandEnvironmentStrings("%COMPUTERNAME%")
        .replace(/[^A-Za-z0-9_-]/g, "_");
    return context.fso.BuildPath(context.fso.GetParentFolderName(context.logPath),
        "ColibriPower-curl_" + machine + ".txt");
}

function powerCurlFile(context)
{
    if (context.powerCurlFile) return context.powerCurlFile;
    if (STARTUP.Power.CurlFile)
    {
        var override = expandPath(context, STARTUP.Power.CurlFile);
        if (!context.fso.FileExists(override))
            throw new Error("Configured power curl.exe not found: " + override);
        context.powerCurlFile = override;
        return override;
    }
    var found = [];
    try
    {
        var rows = new Enumerator(getWmi(context).ExecQuery(
            "SELECT Name, ExecutablePath FROM Win32_Process"));
        for (; !rows.atEnd(); rows.moveNext())
        {
            var process = rows.item();
            if (!/^(colibripower(control)?|powercontrol)\.exe$/i.test(String(process.Name)))
                continue;
            if (process.ExecutablePath === null || typeof process.ExecutablePath === "undefined")
                continue;
            var path = context.fso.BuildPath(context.fso.GetParentFolderName(
                String(process.ExecutablePath)), "curl.exe");
            if (!context.fso.FileExists(path)) continue;
            var duplicate = false;
            for (var i = 0; i < found.length; i++)
                if (found[i].toLowerCase() === path.toLowerCase()) duplicate = true;
            if (!duplicate) found.push(path);
        }
    }
    catch (lookupError) { context.powerCurlLookupError = errorText(lookupError); }
    if (found.length > 1)
        throw new Error("Several ColibriPower curl.exe paths are running. Set STARTUP.Power.CurlFile explicitly.");
    if (found.length === 1)
    {
        context.powerCurlFile = found[0];
        context.rememberPowerCurl = true;
        return found[0];
    }
    var cache = powerCurlCacheFile(context);
    if (context.fso.FileExists(cache))
    {
        try
        {
            var saved = powerResponseText(context, cache, 4096).replace(/^\s+|\s+$/g, "");
            if (/^(?:[A-Za-z]:\\|\\\\)/.test(saved) && /\\curl\.exe$/i.test(saved) &&
                !/[\x00\r\n"]/.test(saved) && context.fso.FileExists(saved))
            {
                context.powerCurlFile = saved;
                return saved;
            }
        }
        catch (cacheError) { context.powerCurlLookupError = errorText(cacheError); }
    }
    throw new Error("Cannot locate ColibriPower's bundled curl.exe. Leave ColibriPower open for this first test, " +
        "or set STARTUP.Power.CurlFile to the curl.exe beside its executable.");
}

function rememberPowerCurl(context)
{
    // Remember only a bundled client that has successfully read authenticated states.
    // PREVIEW performs no call here. This small path cache contains no credentials.
    if (!context.rememberPowerCurl) return;
    try
    {
        var file = context.fso.CreateTextFile(powerCurlCacheFile(context), true, false);
        try { file.WriteLine(context.powerCurlFile); }
        finally { file.Close(); }
        context.rememberPowerCurl = false;
        log(context, "Remembered the authenticated bundled curl path for future startup runs.");
    }
    catch (cacheError)
    {
        log(context, "Could not remember the bundled curl path; set Power.CurlFile before unattended startup.");
    }
}

function curlConfigValue(value)
{
    var text = String(value);
    if (/[\x00\r\n]/.test(text))
        throw new Error("Invalid line break or NUL in power request configuration.");
    return '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function powerResponseText(context, path, maximum)
{
    if (!context.fso.FileExists(path))
        throw new Error("Power request did not create its response file.");
    var size = Number(context.fso.GetFile(path).Size);
    if (!isFinite(size) || size < 0 || size > maximum)
        throw new Error("Power response exceeds its size limit.");
    // Windows TextStream.ReadAll can raise error 62 on an empty response.
    if (size === 0) return "";
    var file = context.fso.OpenTextFile(path, 1, false, 0);
    try { return file.AtEndOfStream ? "" : String(file.ReadAll()); }
    finally { file.Close(); }
}

function controllerRequest(context, base, credentials, method, suffix, data)
{
    // Follow ColibriPower's explicit curl --digest authentication.
    // Limit this startup client to readback and ON for UI slots 1-3.
    if (!/^https?:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?$/.test(base) ||
        !((method === "GET" && suffix === "all;/physical_state/" && !data) ||
          (method === "PUT" && /^=[012]\/state\/$/.test(suffix) && data === "value=true")))
        throw new Error("Unexpected power request; only state reads and slots 1-3 ON are allowed.");
    var curl = powerCurlFile(context);
    var prefix = context.fso.BuildPath(context.fso.GetParentFolderName(context.logPath),
        "power_" + context.fso.GetTempName());
    var body = prefix + ".body", headers = prefix + ".headers", errors = prefix + ".errors";
    var ownedFiles = [], process = null;
    // Credentials travel only through stdin, never through command arguments or a file.
    var config = "url = " + curlConfigValue(base + "/restapi/relay/outlets/" + suffix) + "\n" +
        "output = " + curlConfigValue(body) + "\n" +
        "dump-header = " + curlConfigValue(headers) + "\n" +
        "stderr = " + curlConfigValue(errors) + "\n" +
        "write-out = \"%{http_code}\"\n" +
        "user = " + curlConfigValue(credentials.username + ":" + credentials.password) + "\n" +
        "request = " + curlConfigValue(method) + "\n" +
        "header = \"Accept: application/json\"\n";
    if (method === "PUT")
        config += "header = \"X-CSRF: x\"\n" +
            "header = \"Content-Type: application/x-www-form-urlencoded\"\n" +
            "data = \"value=true\"\n";
    try
    {
        var paths = [body, headers, errors];
        for (var i = 0; i < paths.length; i++)
        {
            var file = context.fso.CreateTextFile(paths[i], false, false);
            ownedFiles.push(paths[i]);
            file.Close();
        }
        process = context.shell.Exec(quoteWindowsArgument(curl) +
            ' -q --digest --noproxy "*" --connect-timeout 3 --max-time 12 --silent --show-error --config -');
        process.StdIn.Write(config);
        process.StdIn.Close();
        waitUntil(context, "Power HTTP request", function() {
            return process.Status !== 0;
        }, STARTUP.Power.RequestWaitMs);
        var output = process.StdOut;
        var statusText = (output.AtEndOfStream ? "" : String(output.ReadAll()))
            .replace(/^\s+|\s+$/g, "");
        var status = /^[0-9]{3}$/.test(statusText) ? Number(statusText) : 0;
        if (status === 401)
        {
            var responseHeaders = powerResponseText(context, headers, 65536);
            var schemes = [], match, pattern = /^WWW-Authenticate:\s*(Digest|Basic|NTLM|Negotiate)\b/gim;
            while ((match = pattern.exec(responseHeaders)) !== null)
                if (schemes.join(",").toLowerCase().indexOf(match[1].toLowerCase()) < 0)
                    schemes.push(match[1]);
            throw new Error("Power controller returned HTTP 401 after curl Digest authentication" +
                (schemes.length ? " (server offers " + schemes.join(", ") + ")" : "") +
                ". Authentication was rejected by this client; compare its selected curl and login with the working ColibriPower instance.");
        }
        if (Number(process.ExitCode) !== 0)
            throw new Error("Power curl request failed with exit code " + process.ExitCode +
                " and HTTP " + status + ". Check controller reachability and the selected curl.exe.");
        if (status < 200 || status >= 300)
        {
            var replyError = new Error(
                "Power controller returned HTTP " + status +
                " after curl Digest authentication.");
            replyError.powerWriteUnconfirmed =
                method === "PUT" && status === 0;
            throw replyError;
        }
        // A successful PUT may return 204 No Content (an empty body).
        // The caller verifies physical outlet states with a separate GET.
        if (method === "PUT") return "";
        return powerResponseText(context, body, 1048576);
    }
    finally
    {
        if (process !== null)
        {
            try { if (process.Status === 0) process.Terminate(); }
            catch (ignoredProcess) {}
        }
        for (var n = 0; n < ownedFiles.length; n++)
        {
            try { if (context.fso.FileExists(ownedFiles[n])) context.fso.DeleteFile(ownedFiles[n], true); }
            catch (ignoredFile) {}
        }
    }
}

function outletStates(context, base, credentials)
{
    var response = controllerRequest(context, base, credentials, "GET", "all;/physical_state/")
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
    var credentials = powerCredentials();
    log(context, "Verifying slots 1-3 on the " + machine + " controller: " + base);
    log(context, "Power authentication: curl Digest; executable=" + powerCurlFile(context));
    var states = outletStates(context, base, credentials);
    rememberPowerCurl(context);
    for (var i = 0; i < 3; i++)
    {
        if (states[i]) log(context, "Power slot " + (i + 1) + ": already ON.");
        else
        {
            log(context, "Setting power slot " + (i + 1) + " ON.");
            try
            {
                controllerRequest(context, base, credentials,
                    "PUT", "=" + i + "/state/", "value=true");
                log(context, "Power slot " + (i + 1) +
                    ": ON request accepted; verification follows.");
            }
            catch (writeError)
            {
                if (!writeError.powerWriteUnconfirmed) throw writeError;

                var afterWrite = outletStates(context, base, credentials);
                if (!afterWrite[i])
                    throw new Error("Power slot " + (i + 1) +
                        " is still OFF after the unconfirmed ON request.");

                log(context, "Power slot " + (i + 1) +
                    ": readback verified ON despite the unconfirmed reply.");
            }
        }
    }
    waitUntil(context, "Power state verification", function() {
        var current = outletStates(context, base, credentials);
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
    if (STARTUP.Mode !== "PREVIEW" && STARTUP.Mode !== "PREPARE" && STARTUP.Mode !== "REPORT_ONLY")
        throw new Error("Mode must be PREVIEW, PREPARE, or REPORT_ONLY.");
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
        powerCredentials(); // Validate before launching programs or contacting devices.
        powerCurlFile(context);
        if (!isFinite(STARTUP.Power.RequestWaitMs) || STARTUP.Power.RequestWaitMs < 15000)
            throw new Error("Power.RequestWaitMs must be at least 15000 ms.");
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
        if (program.ChecklistKey) checklistStage(context, program.ChecklistKey);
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
        if (program.ChecklistKey) checklistPassed(context, program.ChecklistKey,
            program.Name + " process verified running; this is not a physical device-function test.");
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

function startupBootId()
{
    var locator = new ActiveXObject("WbemScripting.SWbemLocator");
    var service = locator.ConnectServer(".", "root\\cimv2");
    var rows = new Enumerator(service.ExecQuery(
        "SELECT LastBootUpTime FROM Win32_OperatingSystem"));

    if (rows.atEnd()) throw new Error("Cannot read Windows boot time.");

    var id = String(rows.item().LastBootUpTime);
    if (!/^\d{14}\.\d{6}[+-]\d{3}$/.test(id))
        throw new Error("Invalid Windows boot time.");

    return id;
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

function printCaptureDiagnostics(context, path, command, directory)
{
    // Diagnostics must not replace the original acquisition failure.
    try
    {
        log(context, "Capture working directory: " + directory);
        log(context, "Capture command: " + command);
        if (!context.fso.FileExists(path))
        {
            log(context, "Capture log was not created: " + path);
            return;
        }
        if (Number(context.fso.GetFile(path).Size) > 1048576)
        {
            log(context, "Capture log exceeds 1 MiB; read its tail directly: " + path);
            return;
        }
        var file = context.fso.OpenTextFile(path, 1, false, 0);
        var text;
        try { text = file.ReadAll(); }
        finally { file.Close(); }
        var lines = text.replace(/\r/g, "").split("\n");
        if (!text.replace(/\s/g, ""))
            log(context, "Capture log is empty: " + path);
        else
        {
            log(context, "Last capture-log lines:");
            for (var i = Math.max(0, lines.length - 80); i < lines.length; i++)
                if (lines[i] !== "") log(context, "[ColibriGrab] " + lines[i]);
        }
    }
    catch (diagnosticError)
    {
        try { Console.PrintLine("Could not read capture diagnostics: " + errorText(diagnosticError)); }
        catch (ignored) {}
    }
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
        {
            printCaptureDiagnostics(context, captureLog, command,
                context.fso.GetParentFolderName(grabFile));
            throw new Error("ColibriGrab failed with exit code " + code + ". Inspect " + captureLog);
        }
        if (!pilotClosed)
            throw new Error("Capture ended before the timed Pilot closure. Check capture parameters and " + captureLog);
        // No size checks while files are still being written.
        validateRcdFiles(context, directory, test.FramesPerIteration, test.ExpectedRcdBytes);
    }
    log(context, "CAMERA INITIALIZATION PASSED: every completed test RCD has the required size and count.");
    return true;
}

function restoreStartupPark2(context, scope)
{
    if (!STARTUP.RequirePark2 || scope.AtPark) return;

    if (!scope.Connected || scope.Tracking || scope.Slewing)
        throw new Error("Park reset requires a connected, stationary mount with tracking OFF.");

    var alt = Number(scope.Altitude), az = Number(scope.Azimuth);
    var azError = Math.abs(((az - 90 + 540) % 360) - 180);

    if (!isFinite(alt) || !isFinite(az) ||
        Math.abs(alt) > 2 || azError > 2)
        throw new Error("Refusing automatic Park: position is not near Park 2.");

    if (Number(Dome.ShutterStatus) !== 1 || Dome.Slewing)
        throw new Error("Park reset requires a closed, stationary dome.");

    if (!scope.CanPark)
        throw new Error("The telescope driver does not support Park.");

    log(context, "Near Park 2 but AtPark=false; sending Park.");
    scope.Park();

    waitUntil(context, "Park 2 reset", function() {
        return scope.Connected && scope.AtPark &&
            !scope.Slewing && !scope.Tracking &&
            Number(Dome.ShutterStatus) === 1 && !Dome.Slewing;
    }, 60000);

    log(context, "Parked standby restored.");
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
        restoreStartupPark2(context, scope);
        verifyStandby(context, scope);
    }
    if (!context.fso.FileExists(STARTUP.ModelFile))
        throw new Error("Active model file not found: " + STARTUP.ModelFile +
            ". Check its location; this script never creates or clears a model.");

    if (STARTUP.SupportPrograms.length === 0)
        log(context, "Support-program launch not configured: weather/focuser programs must already be running.");
    checklistStage(context, "ready"); // Preflight guards above are represented by overall readiness.
    startSupportPrograms(context, "BEFORE_POWER");
    checklistStage(context, "power");
    ensurePowerOn(context);
    if (STARTUP.Power.Enabled) checklistPassed(context, "power", "Controller readback verified telescope/camera/focuser outlets 1-3 ON.");
    else checklistCall(context, "step", "power", "not_verified", "Power stage is operator controlled; no outlet readback performed.");
    startSupportPrograms(context, "AFTER_POWER");

    if (STARTUP.ConnectTelescope)
    {
        checklistStage(context, "telescope");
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
        restoreStartupPark2(context, scope);
        verifyStandby(context, scope);
        log(context, "Park 2 and closed-shutter standby state verified.");

        if (!STARTUP.RequirePark2 || !STARTUP.RequireShutterClosed)
            throw new Error(
                "Weather deferral requires verified Park 2 and a closed shutter.");

    

        checklistPassed(context, "telescope", "ACP telescope connected; Park 2 standby and configured shutter checks passed.");
    }

    if (STARTUP.ConnectWeather)
    {
        checklistStage(context, "weather_connection");
        log(context, "Connecting ACP's configured weather source if needed.");
        waitUntil(context, "Weather source", function() {
            if (!Util.WeatherConnected) Util.WeatherConnected = true;
            return Util.WeatherConnected && Weather.Available;
        }, STARTUP.WeatherReadyWaitMs);

        if (!STARTUP.ConnectTelescope ||
            !STARTUP.RequirePark2 ||
            !STARTUP.RequireShutterClosed)
            throw new Error("Closed-dome standby verification required.");

        verifyStandby(context, Util.ScriptTelescope);

        Weather.DisableUnsafeInterrupts(5);
        context.weatherDeferred = true;

        log(context,
            "Weather connected; unsafe interrupts deferred for closed-dome startup.");

        var safe = Weather.Safe;
        if (typeof safe !== "boolean")
            throw new Error("Weather source did not return a valid Safe boolean.");
        log(context, "Weather.Safe=" + safe +
            (safe ? "." : "; remain in standby. This script does not start observing."));
        checklistPassed(context, "weather_connection", "Weather source connected and available; Safe=" + safe + ". Unsafe daytime standby is permitted.");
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

    checklistStage(context, "camera");
    var cameraPassed = cameraInitialize(context);
    context.cameraPassed = cameraPassed;
    if (cameraPassed) checklistPassed(context, "camera", STARTUP.CameraTest.Iterations + " iteration(s), " +
        STARTUP.CameraTest.FramesPerIteration + " RCDs each; every count and size matched " + STARTUP.CameraTest.ExpectedRcdBytes + " bytes. Pilot initialization/closure completed.");
    else checklistCall(context, "step", "camera", "skipped", "Camera startup test disabled; no camera readiness is claimed.");
    checklistStage(context, "ready");
    if (STARTUP.ConnectTelescope) verifyStandby(context, scope);
    if (STARTUP.ConnectWeather)
    {
        checklistStage(context, "weather_connection");
        if (!Util.WeatherConnected || !Weather.Available || typeof Weather.Safe !== "boolean")
            throw new Error("The weather connection became unavailable during startup.");
        log(context, "Final weather safety status=" + Weather.Safe + "; observatory remains in standby.");
        checklistPassed(context, "weather_connection", "Final connection/availability verified; Safe=" + Weather.Safe + ".");
    }
    checklistStage(context, "camera");
    if (cameraPassed && Util.CameraConnected)
        throw new Error("ACP/MaxIm acquired the camera during the native test; readiness is withheld.");
    if (STARTUP.Power.Enabled)
    {
        var machine = context.shell.ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase();
        checklistStage(context, "power");
        var finalStates = outletStates(context, STARTUP.Power.ControllerByComputer[machine],
            powerCredentials());
        if (!finalStates[0] || !finalStates[1] || !finalStates[2])
            throw new Error("Power state changed during startup; readiness is withheld.");
        checklistPassed(context, "power", "Final controller readback: outlets 1-3 still ON.");
    }
    if (cameraPassed) checklistPassed(context, "camera", STARTUP.CameraTest.Iterations + " iteration(s), " + STARTUP.CameraTest.FramesPerIteration + " frames each at " + STARTUP.CameraTest.ExposureMs + " ms; all RCD sizes matched " + STARTUP.CameraTest.ExpectedRcdBytes + " bytes; ACP camera remained released.");
    else checklistCall(context, "step", "camera", "skipped", "Camera startup test disabled.");
    log(context, "STANDBY CHECKS PASSED for the configured stages.");
    if (cameraPassed)
        log(context, "Camera is ready for RunColibri; complete pointing initialization before observing.");
    else
        log(context, "Camera warmup/test/QC have NOT run; this is not a RunColibri-ready result.");
        log(context, "Standby preparation complete; pointing sync will run next.");
}

function loadPointingSync(context, path)
{
    var file = context.fso.OpenTextFile(path, 1, false, 0);
    var source;
    try { source = file.AtEndOfStream ? "" : file.ReadAll(); }
    finally { file.Close(); }

    source = String(source).replace(/^\uFEFF|^\xEF\xBB\xBF/, "");

    if (!/function\s+main\s*\(/.test(source))
        throw new Error("The pointing sync script has no main() function.");

    if (/\bChainScript\s*\(/.test(source))
        throw new Error("Remove ChainScript calls from SyncPointingModel.js.");

    return new Function("Util", "Console", "Dome", "ActiveXObject",
        "var main;\n" + source +
        "\nif (typeof main !== 'function') throw new Error('Sync script has no main()');\nreturn main();");
}

function retryStartupChecklist()
{
    var fso = new ActiveXObject("Scripting.FileSystemObject");
    var shell = new ActiveXObject("WScript.Shell");
    var documents = shell.SpecialFolders("MyDocuments");
    var folder = fso.GetFolder("D:\\Logs\\ColibriStartup"), latest = null;
    for (var files = new Enumerator(folder.Files); !files.atEnd(); files.moveNext())
    {
        var candidate = files.item();
        if (!/^ACP-Startup_.*\.checklist\.json$/i.test(candidate.Name)) continue;
        if (!latest || new Date(candidate.DateLastModified).getTime() > new Date(latest.DateLastModified).getTime())
            latest = candidate;
    }
    if (!latest) throw new Error("No saved startup checklist result was found.");
    var context = {fso: fso, shell: shell, documents: documents, logPath: String(latest.Path).replace(/\.checklist\.json$/i, ".log")};
    var reporter = createChecklistReporter(context, function(c, line) { Console.PrintLine(line); },
        function() { throw new Error("Report-only mode does not query or change devices."); });
    if (!reporter) throw new Error("Checklist reporting is disabled in STARTUP.Checklist.");
    Console.PrintLine("Resending existing result: " + latest.Path);
    Console.PrintLine("Checklist receiver: " + reporter.resend(String(latest.Path)));
}

function colibriPrepareMain()
{
    if (STARTUP.Mode === "REPORT_ONLY")
    {
        retryStartupChecklist();
        return;
    }
    var context = null;
    try
    {
        context = createContext();
        if (STARTUP.Mode === "PREPARE")
            writeStartupReadiness(context, false);
        log(context, "Colibri ACP startup v2.5; Mode=" + STARTUP.Mode +
            "; computer=" + context.shell.ExpandEnvironmentStrings("%COMPUTERNAME%"));
        log(context, "Startup log: " + context.logPath);
        if (STARTUP.Mode === "PREPARE") initializeChecklist(context);
        validateConfiguration(context);
        if (STARTUP.Mode === "PREVIEW") inspect(context);
        else
        {
            var syncPath = context.fso.BuildPath(context.documents,
                "GitHub\\ColibriObservatory\\ACPScripts\\SyncPointingModel.js");

            if (!context.fso.FileExists(syncPath))
                throw new Error("Cannot find pointing sync script: " + syncPath);

            var runPath = context.fso.BuildPath(context.documents,
                "GitHub\\ColibriObservatory\\ACPScripts\\RunColibri.js");

            if (STARTUP.StartRunColibri && !context.fso.FileExists(runPath))
                throw new Error("Cannot find RunColibri: " + runPath);

            var runSync = loadPointingSync(context, syncPath);

            prepare(context);
            checklistStage(context, "pointing");
            log(context, "Starting Park 2 pointing initialization.");

            Util.ChainParameter = "COLIBRI_STARTUP_LOG|" + context.logPath;
            try
            {
                runSync(Util, Console, Dome, ActiveXObject);
            }
            finally
            {
                Util.ChainParameter = "";
            }

            verifyStandby(context, Util.ScriptTelescope);
            log(context, "Pointing initialization completed; parked standby verified.");
            checklistPassed(context, "pointing", "Existing sync helper returned successfully; parked standby verified. No on-sky pointing validation is claimed.");
            checklistPassed(context, "telescope", "ACP remained connected after sync; Park 2, tracking OFF and configured shutter checks passed.");
            checklistStage(context, "ready");

            if (STARTUP.StartRunColibri)
            {
                if (!context.cameraPassed || !context.weatherDeferred)
                    throw new Error(
                        "Startup readiness is incomplete; RunColibri will not be started.");

                writeStartupReadiness(context, true);
                log(context, "Starting RunColibri: " + runPath);
                checklistCall(context, "handoff", "requested");
                Util.ChainScript(runPath);
                checklistCall(context, "handoff", "scheduled_returned");
            }
            checklistCall(context, "finish");
        }
    }
    catch (error)
    {
        if (context !== null && STARTUP.Mode === "PREPARE")
        {
            try { writeStartupReadiness(context, false); }
            catch (ignoredReadiness) {}
        }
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
        checklistCall(context, "fail", errorText(error));
        // Do not retry an Abort, disconnect shared devices, or attempt motion recovery.
        throw error;
    }
    finally
    {
        if (context !== null && context.weatherDeferred)
        {
            try { log(context, "Restoring ACP weather interrupts."); }
            finally { Weather.EnableUnsafeInterrupts(); }
        }
    }
}

// BEGIN COLIBRI PLANNED RESTART 1.1
// ACP runs main(). Only the signed-in user's temporary Startup shortcut uses
// Windows Script Host. The WSH branch cannot request a reboot or do PREPARE.
// A planned shutdown and a new boot must both be proven before ACP can resume.
// No keyboard simulation, stored sign-in secret, elevation or policy changes.

function crxRequire(ok, msg) {
    if (!ok) {
        var problem = new Error(msg);
        problem.crxMessage = msg;
        throw problem;
    }
}
function crxProblem(e) {
    // Avoid copying arbitrary COM responses or deployment settings into this log.
    return e.crxMessage || ("Windows/ACP operation failed, code " + String(e.number || "unknown"));
}
function crxNow() { return new Date().getTime(); }
function crxPad(n) { return ("0" + n).slice(-2); }
function crxUtc(n) {
    var x = new Date(n);
    return x.getUTCFullYear() + "-" + crxPad(x.getUTCMonth()+1) + "-" + crxPad(x.getUTCDate()) +
        "T" + crxPad(x.getUTCHours()) + ":" + crxPad(x.getUTCMinutes()) + ":" + crxPad(x.getUTCSeconds()) + "Z";
}
function crxStamp(n) { return crxUtc(n).replace(/[^0-9]/g,""); }
function crxTime(raw) {
    var z = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\.\d{6}([+-]\d{3})$/.exec(String(raw));
    crxRequire(z !== null, "Cannot verify Windows time.");
    return Date.UTC(+z[1],+z[2]-1,+z[3],+z[4],+z[5],+z[6]) - Number(z[7])*60000;
}
function crxSame(a,b) { return String(a).toLowerCase() === String(b).toLowerCase(); }
function crxQ(a) { return '"' + a + '"'; }
function crxFolder(fs, dir) {
    if (fs.FolderExists(dir)) return;
    var parent = fs.GetParentFolderName(dir);
    crxRequire(parent && parent !== dir, "Storage is unavailable.");
    crxFolder(fs,parent);
    fs.CreateFolder(dir);
}
function crxWrite(c,path,value,replace) {
    var f = c.fs.CreateTextFile(path,replace,false);
    try { f.WriteLine(value); } finally { f.Close(); }
}
function crxRead(c,path) {
    var f = c.fs.OpenTextFile(path,1,false,0);
    try { return f.AtEndOfStream ? "" : String(f.ReadLine()); } finally { f.Close(); }
}
function crxNote(c,msg) {
    var line = crxUtc(crxNow()) + "  " + c.host + "  " + msg;
    if (!c.windows) { try { Console.PrintLine(line); } catch (ignore) {} }
    var f;
    try {
        crxFolder(c.fs,c.logRoot);
        f = c.fs.OpenTextFile(c.logRoot + "\\Planned-Restart.log",8,true,0);
    } catch (diskError) {
        f = c.fs.OpenTextFile(c.root + "\\Restart-fallback.log",8,true,0);
    }
    try { f.WriteLine(line); } finally { f.Close(); }
}
function crxContext(windows) {
    var fs = new ActiveXObject("Scripting.FileSystemObject");
    var shell = new ActiveXObject("WScript.Shell");
    var net = new ActiveXObject("WScript.Network");
    var user = String(net.UserDomain + "\\" + net.UserName).toUpperCase();
    var host = String(net.ComputerName).toUpperCase();
    crxRequire(/^(REDBIRD|GREENBIRD|BLUEBIRD)$/.test(host) && /^[ -~]+$/.test(user) && user.indexOf("|") < 0,
        "Unknown observatory computer or user.");
    var dir = fs.BuildPath(shell.SpecialFolders("MyDocuments"), "GitHub\\ColibriObservatory\\ACPScripts");
    var self = dir + "\\Colibri-Startup.js";
    var current = windows ? WScript.ScriptFullName : Console.Script;
    crxRequire(crxSame(fs.GetAbsolutePathName(current),self),
        "Select the installed Colibri-Startup.js in " + dir);
    var root = fs.BuildPath(shell.ExpandEnvironmentStrings("%LOCALAPPDATA%"), "ColibriRestart");
    crxFolder(fs,root);
    var win = shell.ExpandEnvironmentStrings("%SystemRoot%");
    var engine = win + "\\SysWOW64\\wscript.exe";
    if (!fs.FileExists(engine)) engine = win + "\\System32\\wscript.exe";
    var home = "C:\\Program Files (x86)\\ACP Obs Control";
    var logs = "D:\\Logs\\ColibriStartup";
    var startup = shell.SpecialFolders("Startup");
    crxRequire(startup && fs.FolderExists(startup), "The Windows user Startup folder is unavailable.");
    return { fs:fs, shell:shell, host:host, user:user, dir:dir, self:self, windows:windows,
        wmi:new ActiveXObject("WbemScripting.SWbemLocator").ConnectServer(".", "root\\cimv2"),
        engine:engine, shutdown:win+"\\System32\\shutdown.exe", home:home, exe:home+"\\acp.exe",
        root:root, logRoot:logs+"\\Restart", ready:logs+"\\StartupReady.txt",
        pending:root+"\\pending.txt", handoff:root+"\\handoff.txt",
        link:fs.BuildPath(startup,"Colibri-OneTimeResume.lnk") };
}
function crxBoot(c) {
    var rows = new Enumerator(c.wmi.ExecQuery("SELECT LastBootUpTime FROM Win32_OperatingSystem"));
    crxRequire(!rows.atEnd(), "Windows boot time unavailable.");
    return crxTime(rows.item().LastBootUpTime);
}
function crxACP(c) {
    var rows = new Enumerator(c.wmi.ExecQuery(
        "SELECT ProcessId,ExecutablePath,SessionId FROM Win32_Process WHERE Name='acp.exe'"));
    if (rows.atEnd()) return "";
    var first = rows.item(), pid = String(first.ProcessId);
    crxRequire(crxSame(first.ExecutablePath,c.exe) && Number(first.SessionId) > 0 && /^[1-9]\d*$/.test(pid),
        "Cannot verify the interactive ACP process. Use the normal Windows account and matching permissions.");
    rows.moveNext();
    crxRequire(rows.atEnd(),"Multiple ACP processes found. No automatic action.");
    return pid;
}
function crxIdle(c) {
    var runs = new Enumerator(c.wmi.ExecQuery(
        "SELECT ProcessId FROM Win32_Process WHERE Name='ColibriGrab.exe' OR Name='FLIPilot.exe'"));
    crxRequire(runs.atEnd(),"Close FLI Pilot or finish the current capture safely before scheduling startup.");
}
function crxStandby(c) {
    crxIdle(c);
    crxRequire(Util.CameraConnected === false,"Release the ACP camera first.");
    var connected = Util.TelescopeConnected;
    var dome = Dome.Available;
    crxRequire(typeof connected === "boolean" && typeof dome === "boolean", "Unknown telescope or dome connection.");
    // A normal cold start has neither device connected. Only an operator can
    // attest to its physical state. Never connect devices just to check here.
    if (!connected && !dome) return "DISCONNECTED";
    crxRequire(connected && dome, "Partial device connection. Verify both mount and dome independently.");
    var scope = Util.ScriptTelescope;
    crxRequire(scope.Connected === true, "Cannot confirm telescope connection.");
    var alt = scope.Altitude, az = scope.Azimuth;
    crxRequire(scope.AtPark === true && scope.Tracking === false && scope.Slewing === false &&
        typeof alt === "number" && typeof az === "number" && isFinite(alt) && isFinite(az) &&
        Math.abs(alt) <= 2 && Math.abs(az-90) <= 2, "Park 2, stationary mount and tracking off are required.");
    crxRequire(Number(Dome.ShutterStatus) === 1 && Dome.Slewing === false,
        "The dome must be stopped with the shutter closed.");
    return "PARKED";
}
function crxStampFile(c,path) {
    crxRequire(c.fs.FileExists(path),"Missing file: " + path);
    var file = c.fs.GetFile(path);
    var modified = new Date(file.DateLastModified).getTime();
    crxRequire(Number(file.Size)>0 && isFinite(modified),"Empty or unreadable file: "+path);
    return String(file.Size) + "-" + String(modified);
}
function crxInputs(c) {
    var mode = COLIBRI_RESTART_MODE;
    crxRequire((mode === "TEST" || mode === "LIVE") && STARTUP.Mode === "PREPARE",
        "The restart setting must be TEST or LIVE with startup set to PREPARE.");
    var required = [c.self,c.exe,c.home+"\\ACP-Weather.js"];
    var i, p, value = [];
    var suffix = ["js","vbs","pls","pys","wsf"];
    for (i=0;i<suffix.length;i++) {
        p = c.home + "\\ACP-Startup." + suffix[i];
        crxRequire(!c.fs.FileExists(p),"Conflicting ACP startup script found: " + p);
    }
    if (mode === "LIVE") {
        crxRequire(STARTUP.RequirePark2 === true && STARTUP.RequireShutterClosed === true &&
            STARTUP.ConnectTelescope === true && STARTUP.ConnectWeather === true &&
            STARTUP.ConnectCamera === false && STARTUP.CameraTest.Enabled === true &&
            STARTUP.Power.Enabled === true && STARTUP.StartRunColibri === true,
            "LIVE requires the existing verification, camera test and RunColibri settings.");
        var conf = STARTUP.Checklist, token = conf.TokenByComputer && conf.TokenByComputer[c.host];
        crxRequire(conf.Enabled === true && /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(conf.WebAppUrl)) &&
            typeof token === "string" && /^[a-f0-9]{64}$/i.test(token),
            "Set up checklist reporting and this computer's token locally before LIVE.");
        required.push(c.dir+"\\SyncPointingModel.js", c.dir+"\\RunColibri.js",
            c.dir+"\\ColibriGrab_TestScript.js","C:\\Users\\Public\\Documents\\ACP Config\\Active.clb");
        var weather = c.fs.OpenTextFile(c.home+"\\ACP-Weather.js",1,false,0);
        var w;
        try { w = weather.ReadAll(); } finally { weather.Close(); }
        // Only check for known version mismatches. These checks cannot certify
        // custom weather logic. Review the local version before the first LIVE run.
        if (typeof restartSession === "function") {
            crxRequire(w.indexOf("COLIBRI2|") >= 0,"Use the matching v2.7 weather handler.");
        } else {
            crxRequire(w.indexOf("COLIBRI2|") < 0 && /if\s*\(\s*!\s*startupReadyForThisBoot\s*\(/.test(w),
                "Expected the boot-checked v2.5 weather handler before LIVE.");
        }
    }
    for (i=0;i<required.length;i++) value.push(crxStampFile(c,required[i]));
    return value.join(",");
}
function crxID() {
    return crxStamp(crxNow()) + "-" + ("00000000"+Math.floor(Math.random()*100000000)).slice(-8);
}
function crxValidId(id) { return /^\d{14}-\d{8}$/.test(String(id)); }
function crxArgs(c,id) { return crxQ(c.self) + " --colibri-resume " + id; }
function crxShortcut(c,id,add) {
    crxRequire(crxValidId(id),"Invalid restart reference.");
    if (add) {
        crxRequire(!c.fs.FileExists(c.link),"A previous Colibri startup shortcut exists. Inspect it first.");
        var s = c.shell.CreateShortcut(c.link);
        s.TargetPath = c.engine;
        s.WorkingDirectory = c.dir;
        s.Arguments = crxArgs(c,id);
        s.Description = "Colibri planned restart " + id + " (one use)";
        s.Save();
    }
    if (!add && !c.fs.FileExists(c.link)) return;
    crxRequire(c.fs.FileExists(c.link),"Could not create the logon shortcut.");
    var check = c.shell.CreateShortcut(c.link);
    crxRequire(crxSame(check.TargetPath,c.engine) && check.Arguments === crxArgs(c,id),
        "Unexpected logon shortcut. Inspect Colibri-OneTimeResume.lnk before continuing.");
    if (!add) c.fs.DeleteFile(c.link);
}
function crxDeleteMatch(c,path,id) {
    if (c.fs.FileExists(path) && crxRead(c,path).split("|")[1] === id)
        c.fs.DeleteFile(path);
}
function crxCancel(c) {
    var files = [c.pending,c.handoff], i, key;
    for (i=0;i<files.length;i++) {
        if (c.fs.FileExists(files[i])) {
            key = crxRead(c,files[i]).split("|")[1];
            crxRequire(crxValidId(key),"Invalid pending record. Inspect the private ColibriRestart folder.");
            crxDeleteMatch(c,files[i],key);
            crxShortcut(c,key,false);
            crxNote(c,key+" Canceled pending resume. This does not abort Windows shutdown or active ACP scripts.");
        }
    }
    if (c.fs.FileExists(c.link)) {
        var link = c.shell.CreateShortcut(c.link);
        var m = / --colibri-resume (\d{14}-\d{8})$/.exec(link.Arguments);
        crxRequire(m,"Unrecognized startup shortcut. Inspect it manually.");
        crxShortcut(c,m[1],false);
    }
}
function crxArm(c) {
    crxRequire(!c.windows,"The reboot must be requested inside ACP.");
    crxRequire(!c.fs.FileExists(c.pending) && !c.fs.FileExists(c.handoff) && !c.fs.FileExists(c.link),
        "An earlier resume is pending. Wait, or cancel the unused request before retrying.");
    crxRequire(c.fs.FileExists(c.engine) && c.fs.FileExists(c.shutdown),"Cannot find Windows Script Host or shutdown.exe.");
    crxRequire(crxACP(c) !== "","ACP process not found.");
    var stamp = crxInputs(c), before = crxBoot(c), state = crxStandby(c);
    var live = COLIBRI_RESTART_MODE === "LIVE";
    var prompt = c.host+" - "+COLIBRI_RESTART_MODE+" - RESTART WINDOWS NOW?\n\n"+
        (live ? "After sign-in ACP will run the full startup including equipment, checklist, sync and RunColibri.\n\n" :
                "This is a REAL restart. After sign-in the test only verifies ACP resume. No PREPARE or checklist.\n\n")+
        (state==="DISCONNECTED" ?
            "ACP cannot read the disconnected hardware. Only proceed after independent physical verification.\n" :
            "ACP reports Park 2, tracking off and a closed shutter.\n")+
        "Confirm Park 2, stationary dome, shutter fully closed, no exposure or active observatory operation. "+
        "Confirm no other auto-launch or auto-connect and all work saved. Windows Autologon may leave the desktop unlocked.\n\n"+
        "Yes confirms all the above and restarts this PC immediately.";
    if (c.shell.Popup(prompt,120,"Colibri planned restart",4+48+256) !== 6) {
        crxNote(c,"Operator declined or timed out. Nothing scheduled.");
        return;
    }
    crxRequire(crxStandby(c) === state && crxInputs(c) === stamp && Math.abs(crxBoot(c)-before)<=1000,
        "Equipment, files or Windows session changed during confirmation.");
    crxFolder(c.fs,c.logRoot);
    var id = crxID();
    var record = ["CR1",id,c.host,c.user,crxNow(),before,COLIBRI_RESTART_MODE,stamp].join("|");
    crxNote(c,id+" "+COLIBRI_RESTART_MODE+" confirmed. State "+state+". Previous boot "+crxUtc(before)+".");
    crxWrite(c,c.pending,record,false);
    try {
        crxRequire(crxRead(c,c.pending) === record,"Could not verify the local restart request.");
        crxShortcut(c,id,true);
        // The prior weather approval is never valid as permission for a new boot.
        crxWrite(c,c.ready,"NOT_READY",true);
        crxRequire(crxRead(c,c.ready)==="NOT_READY","Could not clear the previous readiness marker.");
        crxNote(c,id+" Requesting a planned Windows restart. Resume expires after 15 minutes.");
        // No /f. A nonzero /t implies a forced shutdown. Other applications can block /t 0.
        var rc = c.shell.Run(crxQ(c.shutdown)+' /r /t 0 /d p:0:0 /c "ColibriStartup-'+id+'"',1,true);
        crxRequire(rc === 0,"Windows did not accept the restart. Exit code "+rc+".");
    } catch (e) {
        crxDeleteMatch(c,c.pending,id);
        crxShortcut(c,id,false);
        throw e;
    }
}
function crxFresh(c,parts,id) {
    var when = Number(parts[4]), previous = Number(parts[5]), now = crxNow();
    crxRequire(parts[0] === "CR1" && crxValidId(id) && parts[1] === id &&
        parts[2] === c.host && parts[3] === c.user, "Attempt, computer or Windows user differs.");
    crxRequire(isFinite(when) && when>0 && now >= when && now-when <= 900000,"Restart request expired or system time changed.");
    crxRequire(parts[6] === COLIBRI_RESTART_MODE && parts[7] === crxInputs(c),
        "Mode or required files changed during the restart.");
    var boot = crxBoot(c);
    crxRequire(previous>0 && previous <= when && boot > previous+1000 &&
        boot >= when-2000 && boot <= now+1000, "No corresponding new Windows boot was verified.");
    return boot;
}
function crxShutdownProven(c,parts,boot) {
    // Match our specific shutdown comment in the System log. Reject another
    // request, an unclean restart, or a user sign-out without a reboot.
    var query = "SELECT EventCode,SourceName,TimeGenerated,Message,InsertionStrings FROM Win32_NTLogEvent "+
        "WHERE Logfile='System' AND TimeGenerated >= '"+crxStamp(Number(parts[4])-2000)+
        ".000000+000' AND (EventCode=1074 OR EventCode=41 OR EventCode=6008)";
    var entries = new Enumerator(c.wmi.ExecQuery(query)), ok = false;
    for (;!entries.atEnd();entries.moveNext()) {
        var entry = entries.item(), code = Number(entry.EventCode), src = String(entry.SourceName).toLowerCase();
        if ((code===41 && src.indexOf("kernel-power") >= 0) || (code===6008 && src==="eventlog"))
            crxRequire(false,"Unexpected shutdown recorded. Inspect the observatory manually.");
        if (code!==1074 || src!=="user32") continue;
        var info = String(entry.Message);
        try { info += " "+new VBArray(entry.InsertionStrings).toArray().join(" "); } catch (noStrings) {}
        var t = crxTime(entry.TimeGenerated);
        crxRequire(!ok && info.indexOf("ColibriStartup-"+parts[1]) >= 0 &&
            /shutdown\.exe\b/i.test(info) && t <= boot+2000 && t >= Number(parts[4])-2000,
            "Conflicting Windows restart event. Automatic resume canceled.");
        ok = true;
    }
    crxRequire(ok,"The matching User32 event 1074 was not found. Check the Windows System log.");
}
function crxClaim(c,path,id,count) {
    var record = crxRead(c,path), parts=record.split("|");
    crxRequire(parts.length===count && parts[1]===id && crxValidId(id),"Unexpected restart record.");
    var claimed = path+"."+id+".used";
    c.fs.MoveFile(path,claimed); // Only one caller can take this request.
    var same = crxRead(c,claimed) === record;
    c.fs.DeleteFile(claimed);
    crxRequire(same,"Restart record changed during use.");
    return parts;
}
function crxConnect(c) {
    // Allow the interactive shell and registered applications to finish starting.
    var pid = crxACP(c);
    if (!pid) {
        c.shell.CurrentDirectory = c.home;
        c.shell.Run(crxQ(c.exe),1,false);
    }
    var u = null, i;
    for (i=0;i<40;i++) {
        WScript.Sleep(2000);
        var current = crxACP(c);
        if (!current && !pid) continue;
        crxRequire(current && (!pid || current===pid),"ACP terminated or changed during launch.");
        pid=current;
        try {
            u = new ActiveXObject("ACP.Util");
            var active = u.ScriptActive;
            if (typeof active === "boolean") break;
        } catch (e) {}
        u = null;
    }
    crxRequire(u !== null && crxACP(c)===pid,"Could not establish an idle ACP session.");
    crxRequire(u.ScriptActive === false,"ACP is already running a script. No takeover attempted.");
    crxIdle(c);
    // Avoid taking control of sessions that auto-connected on ACP startup.
    crxRequire(u.TelescopeConnected === false && u.CameraConnected === false &&
               u.Dome.Available === false && u.WeatherConnected === false,
        "ACP auto-connected on launch. Review its auto-connect preferences and check the hardware.");
    return {util:u,pid:pid};
}
function crxWindowsResume(c,id) {
    crxRequire(c.windows && crxValidId(id),"Invalid logon request.");
    if (!c.fs.FileExists(c.pending)) {
        crxShortcut(c,id,false);
        return;
    }
    var parts = crxClaim(c,c.pending,id,8);
    crxShortcut(c,id,false);
    crxNote(c,id+" Windows user session started. Checking planned restart.");
    WScript.Sleep(20000);
    var boot = crxFresh(c,parts,id);
    crxShutdownProven(c,parts,boot);
    crxRequire(!c.fs.FileExists(c.handoff),"A previous ACP handoff is unresolved.");
    crxRequire(crxRead(c,c.ready)==="NOT_READY","Readiness changed before resume. Inspect manually.");
    crxIdle(c);
    crxNote(c,id+" Planned reboot verified. New boot "+crxUtc(boot)+". Opening ACP.");
    var acp = crxConnect(c), u = acp.util;
    crxRequire(crxSame(c.self,WScript.ScriptFullName) && u.ScriptActive === false,
        "ACP became busy or the script path changed.");
    u.LoadScript(c.self);
    crxRequire(crxSame(u.Console.Script,c.self) && u.ScriptActive === false && crxACP(c)===acp.pid,
        "Could not verify the script loaded into ACP.");
    crxFresh(c,parts,id);
    var grant = parts.concat([boot,acp.pid,crxNow()]).join("|");
    crxWrite(c,c.handoff,grant,false);
    try {
        crxNote(c,id+" Dispatching Colibri-Startup.js once in "+parts[6]+" mode. ACP PID "+acp.pid+".");
        crxRequire(u.ScriptActive===false && crxSame(u.Console.Script,c.self),"ACP script selection changed.");
        u.RunScript();
        for (var i=0;i<60 && c.fs.FileExists(c.handoff);i++) WScript.Sleep(500);
        crxRequire(!c.fs.FileExists(c.handoff),"ACP did not claim the request. No automatic retry.");
    } finally { crxDeleteMatch(c,c.handoff,id); }
}
function crxHandleWindows() {
    var c = null;
    try {
        var args = WScript.Arguments;
        if (args.length===1 && args.Item(0)==="--cancel-colibri-restart") {
            c=crxContext(true);
            crxCancel(c);
            WScript.Echo("Pending Colibri resume cleared. No shutdown or running script was stopped.");
            return;
        }
        if (args.length!==2 || args.Item(0)!=="--colibri-resume") {
            WScript.Echo("Select Colibri-Startup.js in ACP to start. Windows double-click does not run startup.");
            return;
        }
        c=crxContext(true);
        crxWindowsResume(c,String(args.Item(1)));
    } catch (err) {
        var msg = "Automatic resume stopped. "+crxProblem(err);
        try {
            if (!c) throw err;
            crxNote(c,msg+" No retry. Check ACP and the observatory before any further action.");
        } catch (lost) { WScript.Echo(msg); }
        WScript.Quit(1);
    }
}
function crxAccept(c) {
    crxRequire(!c.windows,"ACP is required.");
    var id=crxRead(c,c.handoff).split("|")[1];
    var parts = crxClaim(c,c.handoff,id,11);
    var boot = crxFresh(c,parts,id), age = crxNow()-Number(parts[10]);
    crxRequire(age>=0 && age<=60000 && Math.abs(boot-Number(parts[8]))<=1000 &&
        parts[9]===crxACP(c) && !c.fs.FileExists(c.pending) && !c.fs.FileExists(c.link),
        "Wrong ACP process or expired resume. No automatic retry.");
    crxShutdownProven(c,parts,boot);
    crxRequire(crxRead(c,c.ready)==="NOT_READY" && crxStandby(c)==="DISCONNECTED" &&
        Util.WeatherConnected===false, "Unexpected device connection or readiness state on resume.");
    if (parts[6]==="TEST") {
        crxNote(c,id+" TEST PASSED. Windows restarted, signed in and ACP ran this script. No PREPARE or checklist. Verify whether this occurred before manual unlock.");
        return false;
    }
    crxRequire(parts[6]==="LIVE","Unknown preparation request.");
    crxNote(c,id+" LIVE resume accepted. Starting the original PREPARE and checklist. See the new ACP-Startup log for results.");
    return true;
}
function main() {
    // Never let an external script host enter this branch.
    if (typeof WScript !== "undefined" && typeof Util === "undefined") return;
    if (typeof STARTUP === "undefined") {
        Console.PrintLine("This is the installer. Run it once from Windows with ACP closed. Then select Colibri-Startup.js in ACP.");
        return;
    }
    var c=null, prepareNow=false;
    try {
        if (STARTUP.Mode==="REPORT_ONLY" || STARTUP.Mode==="PREVIEW" ||
            (COLIBRI_RESTART_MODE==="OFF" && STARTUP.Mode==="PREPARE")) {
            // Never downgrade a pending LIVE/TEST handoff into manual PREPARE.
            var sh = new ActiveXObject("WScript.Shell"), fs = new ActiveXObject("Scripting.FileSystemObject");
            var root = fs.BuildPath(sh.ExpandEnvironmentStrings("%LOCALAPPDATA%"),"ColibriRestart");
            crxRequire(!fs.FileExists(root+"\\handoff.txt") && !fs.FileExists(root+"\\pending.txt"),
                "An earlier restart request is pending. Do not change modes in the middle of a restart.");
            prepareNow = true;
        } else {
            c=crxContext(false);
            if (c.fs.FileExists(c.handoff)) prepareNow=crxAccept(c);
            else crxArm(c);
        }
    } catch (restartError) {
        var why="Planned restart stopped. "+crxProblem(restartError);
        try { if (c) crxNote(c,why); else Console.PrintLine(why); } catch (noLog) {}
        throw new Error(why);
    }
    // Leave the original error reporting and weather cleanup intact.
    if (prepareNow) colibriPrepareMain();
}
if (typeof WScript !== "undefined" && typeof Util === "undefined") crxHandleWindows();
// END COLIBRI PLANNED RESTART 1.1
