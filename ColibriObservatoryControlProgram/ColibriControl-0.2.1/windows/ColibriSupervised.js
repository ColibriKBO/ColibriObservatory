var mode="bridge";
// Colibri Control 0.2.1. Run manually inside ACP on the named PC only.
// One active session per Windows user. This occupies ACP's script slot.
function must(ok,why) { if (!ok) throw new Error(why); }
function value(fn) { try {var x=fn(); if (typeof x=="boolean" || (typeof x=="number" && isFinite(x))) return x;}catch(e){} return null; }
function clock() { return (new Date()).getTime(); }
function readText(fs,path) {
    must(fs.GetFile(path).Size<1024,"Oversize station record");
    var f=fs.OpenTextFile(path,1,false,0);
    try {return f.ReadAll();} finally {f.Close();}
}
function publish(fs,path,text) {
    var file=fs.CreateTextFile(path+".tmp",false,false);
    try {file.Write(text);} finally {file.Close();}
    fs.MoveFile(path+".tmp",path);
}
// A failed getter must stay distinguishable from a Boolean false.
// Only the primitive result or error code is retained. No exception text, paths or credentials.
function probeField(getter) {
    var x, kind, n;
    try {
        x=getter();
        if (x===null) return {raw:null,status:"null"};
        kind=typeof x;
        if (kind==="boolean") return {raw:x,status:String(x)};
        if (kind==="number" && isFinite(x)) return {raw:x,status:"number "+String(x)};
        if (kind==="undefined") return {raw:null,status:"undefined"};
        return {raw:null,status:"unexpected "+kind};
    } catch(e) {
        n=typeof e.number==="number" ? "0x"+("00000000"+(e.number>>>0).toString(16)).slice(-8) : "no code";
        return {raw:null,status:"error "+n};
    }
}
function inspectACP() {
    var readings={};
    function probe(k,fn) { readings[k]=probeField(fn); }
    probe("Dome.Connected",function(){return Dome.Connected;});
    probe("Dome.Slave",function(){return Dome.Slave;});
    probe("Dome.slave",function(){return Dome.slave;});
    probe("Dome.Slaved",function(){return Dome.Slaved;});
    probe("Dome.CanSlave",function(){return Dome.CanSlave;});
    probe("Dome.CanSetAzimuth",function(){return Dome.CanSetAzimuth;});
    probe("Dome.CanSlew",function(){return Dome.CanSlew;});
    probe("Util.WeatherConnected",function(){return Util.WeatherConnected;});
    probe("Weather.Available",function(){return Weather.Available;});
    probe("Weather.Safe",function(){return Weather.Safe;});
    return readings;
}
function flag(p,k){return typeof p[k].raw==="boolean"?p[k].raw:null;}
function linkedWeather(p) {
    var c=flag(p,"Util.WeatherConnected"), a=flag(p,"Weather.Available");
    if (c===false || a===false) return false;
    return c===true && a===true?true:null;
}
function slaveConflict(p) {
    var a=flag(p,"Dome.Slave"), b=flag(p,"Dome.slave"), c=flag(p,"Dome.Slaved");
    return (a!==null && b!==null && a!==b) || (a!==null && c!==null && a!==c) ||
           (b!==null && c!==null && b!==c);
}
function diagnosticJSON(readings) {
    // All field names are hard-coded. Values are generated labels, numbers or error codes.
    var k,out=[];
    for(k in readings) if(readings.hasOwnProperty(k)){
        out.push('"'+k+'":"'+readings[k].status.replace(/[^a-zA-Z0-9+ ._-]/g,"?")+'"');
    }
    return '"acpReads":{'+out.join(",")+'}';
}
function sample(add) {
    var p=inspectACP();
    add("mount",function(){return Telescope.Connected;});
    add("atPark",function(){return Telescope.AtPark;});
    add("tracking",function(){return Telescope.Tracking;});
    add("slewing",function(){return Telescope.Slewing;});
    add("alt",function(){return Telescope.Altitude;});
    add("az",function(){return Telescope.Azimuth;});
    add("ra",function(){return Telescope.RightAscension*15;});
    add("dec",function(){return Telescope.Declination;});
    add("pier",function(){return Telescope.SideOfPier;});
    add("lat",function(){return Telescope.SiteLatitude;});
    add("lon",function(){return Telescope.SiteLongitude;});
    add("lst",function(){return Telescope.SiderealTime*15;});
    add("eq",function(){return Telescope.EquatorialSystem;});
    add("canSlew",function(){return Telescope.CanSlewAsync;});
    add("canPark",function(){return Telescope.CanPark;});
    add("canUnpark",function(){return Telescope.CanUnpark;});
    add("canTrack",function(){return Telescope.CanSetTracking;});
    add("dome",function(){
        var connected=flag(p,"Dome.Connected");
        if (connected!==null) return connected;
        // ACP versions without Connected must supply both live states.
        return typeof Dome.Slewing=="boolean" && typeof Dome.ShutterStatus=="number";
    });
    add("shutter",function(){return Dome.ShutterStatus;});
    add("rotating",function(){return Dome.Slewing;});
    add("domeAz",function(){return Dome.Azimuth;});
    add("home",function(){return Dome.AtHome;});
    add("domePark",function(){return Dome.AtPark;});
    // Diagnostic names never authorize a command or replace the exact getter used by perform().
    add("slaved",function(){return slaveConflict(p)?null:flag(p,"Dome.Slave");});
    add("slaveConflict",function(){return slaveConflict(p);});
    add("canSlave",function(){return flag(p,"Dome.CanSlave");});
    add("canShutter",function(){return Dome.CanSetShutter;});
    add("canHome",function(){return Dome.CanFindHome;});
    add("canDomePark",function(){return Dome.CanPark;});
    add("canRotate",function(){return flag(p,"Dome.CanSetAzimuth");});
    add("weatherConnected",function(){return flag(p,"Util.WeatherConnected");});
    add("weatherAvailable",function(){return flag(p,"Weather.Available");});
    add("available",function(){return linkedWeather(p);});
    add("safe",function(){return flag(p,"Weather.Safe");});
    add("cameraConnected",function(){return Util.CameraConnected;});
    return diagnosticJSON(p);
}
function transform(op,a,b,add) {
    must(a>=0 && a<360 && Math.abs(b)<=90,"Coordinates outside range");
    if (op=="destination") {
        add("pier",function(){return Telescope.DestinationSideOfPier(a/15,b);});
        return;
    }
    var t=new ActiveXObject("ASCOM.Astrometry.Transform.Transform");
    t.SiteLatitude=Telescope.SiteLatitude;
    t.SiteLongitude=Telescope.SiteLongitude;
    t.SiteElevation=224;
    t.Refraction=false;
    t.JulianDateUTC=Util.SysJulianDate;
    if(op=="forward"){
        t.SetJ2000(a/15,b);
        add("ra",function(){return t.RATopocentric*15;});
        add("dec",function(){return t.DECTopocentric;});
    } else {
        t.SetTopocentric(a/15,b);
        add("ra",function(){return t.RAJ2000*15;});
        add("dec",function(){return t.DecJ2000;});
    }
}
function main(){
    var shell=new ActiveXObject("WScript.Shell"), fs=new ActiveXObject("Scripting.FileSystemObject");
    var bird=shell.ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase();
    var root=shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")+"\\ColibriControl02\\ACP\\";
    var line=readText(fs,root+mode+".txt").split("|");
    must(/^(GREENBIRD|REDBIRD|BLUEBIRD)$/.test(bird) && line[0]===bird && /^[0-9a-f]{48}$/.test(line[1]) &&
         Math.abs(clock()-Number(line[2]))<180000,"Start the correct local station first");
    var path=root+line[1]+"\\", request=path+"request.txt", last=clock();
    publish(fs,path+"ready",bird);
    Console.PrintLine("Colibri Control | "+bird+" | "+(mode=="acp"?"READ ONLY":"SUPERVISED COMMAND BRIDGE"));
    while (!fs.FileExists(path+"stop") && clock()-last<120000) {
        if (!fs.FileExists(request)){Util.WaitForMilliseconds(80);continue;}
        var row=readText(fs,request).split("|");
        fs.DeleteFile(request,false); // consume once, before a possible device request
        last=clock();
        var id=row[0], issued=Number(row[1]), op=row[2], a=Number(row[3]), b=Number(row[4]), side=Number(row[5]);
        must(row.length===6 && /^[0-9a-f]{48}$/.test(id),"Corrupt station request");
        var data=['"id":"'+id+'"','"bird":"'+bird+'"'];
        var add=function(key,fn){data.push('"'+key+'":'+String(value(fn)));};
        try {
            must(Math.abs(clock()-issued)<=1600 && isFinite(a) && isFinite(b),"Expired or invalid request");
            if (op=="read") data.push(sample(add));
            else if (op=="forward" || op=="reverse" || op=="destination") transform(op,a,b,add);
            else perform(op,a,b,side,issued);
            data.push('"ok":true');
        } catch(e) {
            data.push('"ok":false');
            Console.PrintLine("Colibri request failed | "+op+" | "+e.message);
        }
        publish(fs,path+id+".json","{"+data.join(",")+"}");
    }
    Console.PrintLine("Colibri session ended. Confirm equipment independently.");
}
function park2() {
    return Telescope.AtPark===true && Telescope.Tracking===false && Telescope.Slewing===false &&
       Math.abs(Telescope.Altitude)<=2 && Math.abs(Telescope.Azimuth-90)<=2;
}
function perform(op,a,b,side,issued) {
    must(mode=="bridge" && Telescope.Connected===true,"No bridge or telescope");
    var status=Dome.ShutterStatus;
    if(op=="abort_mount") {
        must(Telescope.AtPark===false && Telescope.Slewing===true,"No ordinary slew");
        Telescope.AbortSlew(); return;
    }
    if(op=="abort_dome") {
        must((status===1||status===0) && Dome.Slewing===true,"No ordinary rotation");
        Dome.AbortSlew(); return;
    }
    if(op=="off") {
        must(Telescope.Slewing===false && Telescope.Tracking===true,"Check tracking");
        Telescope.Tracking=false; return;
    }
    must(Telescope.Slewing===false && Dome.Slewing===false && Util.CameraConnected===false,"Busy");
    if(op!="close" && op!="release" && op!="park")
        must(Util.WeatherConnected===true && Weather.Available===true && Weather.Safe===true,"Check ACP Weather");
    must(Math.abs(clock()-issued)<=2000,"Expired command");
    Console.PrintLine("Colibri | "+op+" | "+a+" | "+b);
    if(op=="park") {
        must(status===0 && Telescope.AtPark===false && Telescope.CanPark===true,"Park state changed");
        Telescope.Park(); return;
    }
    if(op=="slew") {
        must(status===0 && Dome.Slave===true && Telescope.Tracking===true && Telescope.AtPark===false &&
             Telescope.CanSlewAsync===true && a>=0 && a<360 && Math.abs(b)<=90 && (side===0 || side===1) &&
             Telescope.DestinationSideOfPier(a/15,b)===side,"Slew state changed");
        Telescope.SlewToCoordinatesAsync(a/15,b); return;
    }
    if(op=="track"){
        must(status===0 && Dome.Slave===true && Telescope.AtPark===false && Telescope.Tracking===false,"Tracking blocked");
        Telescope.Tracking=true;return;
    }
    must(park2() && (status===0 || status===1),"Check Park 2 or shutter");
    if(op=="unpark"){must(status===0 && Dome.Slave===true,"Unpark blocked");Telescope.Unpark();return;}
    if(op=="release"){Dome.Slave=false;return;}
    must(Dome.Slave===false,"Dome following is active");
    if(op=="open"){must(status===1,"Expected CLOSED");Dome.OpenShutter();}
    else if(op=="close"){must(status===0,"Expected OPEN");Dome.CloseShutter();}
    else if(op=="follow"){must(status===0,"Expected OPEN");Dome.Slave=true;}
    else if(op=="home")Dome.FindHome();
    else if(op=="domepark")Dome.Park();
    else if(op=="rotate"){must(a>=0 && a<360,"Azimuth outside range");Dome.SlewToAzimuth(a);}
    else throw new Error("Unknown command");
}
