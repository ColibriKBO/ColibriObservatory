// Run manually in ACP, only when the script slot is free. No connection or device writes.
// Saves one point-in-time observation to Documents. Null means unavailable.
function read(thunk) {
    try {
        var x = thunk();
        if (typeof x === "boolean") return x ? "true" : "false";
        if (typeof x === "number" && isFinite(x)) return String(x);
    } catch (ignore) {}
    return "null";
}
function pad(n) {return (n<10?"0":"")+n;}
function main() {
    var sh=new ActiveXObject("WScript.Shell"), f=new ActiveXObject("Scripting.FileSystemObject");
    var name=sh.ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase();
    if (!/^(GREENBIRD|REDBIRD|BLUEBIRD)$/.test(name)) throw new Error("Unrecognized telescope PC.");
    var t=new Date();
    var utc=t.getUTCFullYear()+"-"+pad(t.getUTCMonth()+1)+"-"+pad(t.getUTCDate())+"T"+
        pad(t.getUTCHours())+":"+pad(t.getUTCMinutes())+":"+pad(t.getUTCSeconds())+"Z";
    var data=['"format":"colibri.readback.1"','"machine":"'+name+'"','"utc":"'+utc+'"'];
    function add(key,fn){ data.push('"'+key+'":'+read(fn)); }
    add("connected",function(){return Util.ScriptTelescope.Connected;});
    add("atPark",function(){return Util.ScriptTelescope.AtPark;});
    add("tracking",function(){return Util.ScriptTelescope.Tracking;});
    add("slewing",function(){return Util.ScriptTelescope.Slewing;});
    add("alt",function(){return Util.ScriptTelescope.Altitude;});
    add("az",function(){return Util.ScriptTelescope.Azimuth;});
    add("pier",function(){return Util.ScriptTelescope.SideOfPier;});
    add("shutter",function(){return Dome.ShutterStatus;});
    add("domeMoving",function(){return Dome.Slewing;});
    add("domeAtPark",function(){return Dome.AtPark;});
    add("domeAtHome",function(){return Dome.AtHome;});
    add("slaved",function(){return Dome.Slave;});
    add("available",function(){return Util.WeatherConnected && Weather.Available;});
    add("safe",function(){return Weather.Safe;});
    add("cameraConnected",function(){return Util.CameraConnected;});
    var path=f.BuildPath(sh.SpecialFolders("MyDocuments"),name+"-"+utc.replace(/:/g,"")+"-readback.json");
    var stream=f.CreateTextFile(path,false,false);
    try {stream.Write("{"+data.join(",")+"}");} finally {stream.Close();}
    Console.PrintLine("Read-only snapshot saved: "+path);
}
