// Colibri planned restart installer, 1.1 - Windows Script Host (JScript).
// Run this file ONCE from the normal observatory Windows account with ACP closed.
// It edits the local copy, makes a private backup, and never reboots the computer.
// Do not load this installer in ACP. Load Colibri-Startup.js after installation.
// Only the code below the runtime boundary is added to the original script.

function installColibriRead(fs, path) {
    var t = fs.OpenTextFile(path, 1, false, 0);
    try { return t.ReadAll(); } finally { t.Close(); }
}
function installColibriBuild(original, installer) {
    var sep = "// " + "BEGIN COLIBRI PLANNED RESTART 1.1";
    // Upgrade only the unmodified v1.0 wrapper. Keep the entire local payload.
    var prev = "// " + "BEGIN COLIBRI PLANNED RESTART 1.0";
    var boundary = original.indexOf(prev);
    if (boundary >= 0) {
        var newStart = installer.indexOf(sep);
        var priorRuntime = installer.substring(newStart).replace(/PLANNED RESTART 1\.1/g,"PLANNED RESTART 1.0")
            .replace(" /r /t 0"," /g /t 0")
            .replace("Windows Autologon may leave the desktop unlocked.","Windows may sign you back in and lock.");
        var normal = function(s) { return s.replace(/\r\n/g,"\n").replace(/\n+$/,""); };
        var front = original.substring(0,boundary);
        if (newStart<0 || normal(original.substring(boundary)) !== normal(priorRuntime) ||
            !/^\/\/ Colibri planned restart 1\.0\./.test(front) ||
            !/^var COLIBRI_RESTART_MODE = "(TEST|LIVE|OFF)";/m.test(front) ||
            (front.match(/^function colibriPrepareMain\(\)/gm)||[]).length!==1 ||
            /^function\s+main\s*\(/m.test(front))
            throw new Error("Unrecognized restart wrapper. No changes.");
        return front.replace("planned restart 1.0.","planned restart 1.1.")
            .replace(/^var COLIBRI_RESTART_MODE = "(TEST|LIVE|OFF)";/m,'var COLIBRI_RESTART_MODE = "TEST";') +
            installer.substring(newStart);
    }
    if (original.indexOf(sep) >= 0 || original.indexOf("COLIBRI_RESTART_MODE") >= 0)
        throw new Error("This startup file already has the restart update. Nothing changed.");
    if (!/Colibri ACP startup[^\r\n]*\b(?:v|version )2\.(5|7)\b/i.test(original) ||
        !/var\s+STARTUP\s*=\s*\{/.test(original) ||
        !/function\s+initializeChecklist\s*\(/.test(original) ||
        !/function\s+prepare\s*\(/.test(original) ||
        !/Util\.ChainScript\(runPath\)/.test(original) ||
        !/StartupReady\.txt/.test(original) ||
        /\bcrx[A-Z]|\bcolibriPrepareMain\b|\bshutdown\.exe\b/i.test(original))
        throw new Error("Expected the original Colibri-Startup.js v2.5 or v2.7. No changes.");
    var match = /^function[ \t]+main[ \t]*\([ \t]*\)/gm;
    if ((original.match(match) || []).length !== 1)
        throw new Error("Could not identify a unique ACP entry point. No changes.");
    var pos = installer.indexOf(sep);
    if (pos < 0 || installer.lastIndexOf(sep) !== pos ||
        installer.indexOf("// END " + "COLIBRI PLANNED RESTART 1.1") < pos)
        throw new Error("The installer is incomplete.");
    var head = '// Colibri planned restart 1.1. Keep the original Mode set to PREPARE for TEST or LIVE.\r\n' +
        'var COLIBRI_RESTART_MODE = "TEST";  // TEST = real reboot + ACP proof. LIVE = reboot + full PREPARE. OFF = original.\r\n' +
        '// The original preparation routine starts only after a validated LIVE resume or in OFF mode.\r\n';
    original = original.replace(match, "function colibriPrepareMain()")
        .replace(/^\/\/ Reboot and Windows sign-in are manual\..*$/m,
                 "// Planned reboot and sign-in use the restart setting at the top of this file.");
    return head + original + "\r\n" + installer.substring(pos);
}
function installColibri() {
    var shell = new ActiveXObject("WScript.Shell");
    var fs = new ActiveXObject("Scripting.FileSystemObject");
    var host = String(shell.ExpandEnvironmentStrings("%COMPUTERNAME%")).toUpperCase();
    if (!/^(REDBIRD|GREENBIRD|BLUEBIRD)$/.test(host))
        throw new Error("Install only on REDBIRD, GREENBIRD or BLUEBIRD.");
    var p = fs.BuildPath(shell.SpecialFolders("MyDocuments"),
        "GitHub\\ColibriObservatory\\ACPScripts\\Colibri-Startup.js");
    if (!fs.FileExists(p)) throw new Error("Missing local script. Expected " + p);
    var original = installColibriRead(fs, p);
    // The two supported files are ANSI/ASCII JScript. Avoid conversion of UTF-16 or UTF-8.
    if (/[^\x09\x0a\x0d\x20-\x7e]/.test(original))
        throw new Error("This file is not plain ASCII. Skipped to preserve its encoding.");
    var result = installColibriBuild(original, installColibriRead(fs, WScript.ScriptFullName));
    var root = fs.BuildPath(shell.ExpandEnvironmentStrings("%LOCALAPPDATA%"), "ColibriRestart");
    var backup = fs.BuildPath(root, "Colibri-Startup-before-" + (new Date()).getTime() + ".bak");
    var wmi = new ActiveXObject("WbemScripting.SWbemLocator").ConnectServer(".", "root\\cimv2");
    if (!(new Enumerator(wmi.ExecQuery("SELECT ProcessId FROM Win32_Process WHERE Name='acp.exe'"))).atEnd())
        throw new Error("Install between sessions with ACP closed. Do not close an operating observatory.");
    if (fs.FileExists(fs.BuildPath(root,"pending.txt")) || fs.FileExists(fs.BuildPath(root,"handoff.txt")))
        throw new Error("A restart is pending. Do not replace the script during a restart.");
    if (fs.FileExists(fs.BuildPath(shell.SpecialFolders("Startup"),"Colibri-OneTimeResume.lnk")))
        throw new Error("Previous resume shortcut exists. Resolve the pending restart first.");
    if (shell.Popup("Update startup on " + host + "?\n\n" + p +
            "\n\nA private backup will be saved to\n" + backup +
            "\n\nThe initial mode is TEST. Installing does not reboot or start ACP.",
            120, "Colibri restart setup", 4+32+256) !== 6) return;
    if (!fs.FolderExists(root)) fs.CreateFolder(root);
    fs.CopyFile(p, backup, false);
    if (installColibriRead(fs, backup) !== original)
        throw new Error("Backup verification failed. No script was replaced.");
    var next = fs.BuildPath(fs.GetParentFolderName(p), fs.GetTempName());
    var previous = fs.BuildPath(fs.GetParentFolderName(p), fs.GetTempName());
    var out = fs.CreateTextFile(next, false, false);
    try {
        try { out.Write(result); } finally { out.Close(); }
        if (installColibriRead(fs, next) !== result || installColibriRead(fs, p) !== original)
            throw new Error("File verification failed. No script was replaced.");
        fs.MoveFile(p, previous);
        try { fs.MoveFile(next, p); }
        catch (replaceError) { fs.MoveFile(previous, p); throw replaceError; }
        fs.DeleteFile(previous);
    } finally {
        if (fs.FileExists(next)) fs.DeleteFile(next);
    }
    shell.Popup("Installed in TEST mode.\n\nIn ACP select Colibri-Startup.js. Click Run when safe to restart.\n\nPrivate backup\n" +
        backup, 0, "Colibri restart setup", 64);
}
if (typeof WScript !== "undefined" && typeof Util === "undefined") {
    try { installColibri(); }
    catch (installError) {
        WScript.Echo("Colibri setup stopped. " + (installError.description || installError.message || "File or Windows access failed."));
        WScript.Quit(1);
    }
    WScript.Quit(0);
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
