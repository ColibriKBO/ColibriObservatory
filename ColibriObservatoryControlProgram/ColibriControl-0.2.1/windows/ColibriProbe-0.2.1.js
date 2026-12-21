// Colibri Control 0.2.1 | Standalone READ ONLY probe. Select this script in idle ACP.
// No Colibri station or Python is needed. No connection changes, commands, file or network access.
// Do not use as a startup or weather script. ACP invokes main().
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
function main() {
    Console.PrintLine("=== Colibri Control 0.2.1 | ACP read-only probe ===");
    Console.PrintLine("Three samples per line. A missing value is unknown.");
    var i,k,p,series={},keys=[],s;
    for(i=0;i<3;i++){
        p=inspectACP();
        p["Dome.ShutterStatus"]=probeField(function(){return Dome.ShutterStatus;});
        p["Dome.Slewing"]=probeField(function(){return Dome.Slewing;});
        p["Dome.Azimuth"]=probeField(function(){return Dome.Azimuth;});
        p["Dome.AtHome"]=probeField(function(){return Dome.AtHome;});
        p["Dome.AtPark"]=probeField(function(){return Dome.AtPark;});
        p["Dome.CanFindHome"]=probeField(function(){return Dome.CanFindHome;});
        p["Dome.CanPark"]=probeField(function(){return Dome.CanPark;});
        p["Dome.CanSetShutter"]=probeField(function(){return Dome.CanSetShutter;});
        p["Telescope.Connected"]=probeField(function(){return Telescope.Connected;});
        p["Telescope.AtPark"]=probeField(function(){return Telescope.AtPark;});
        p["Telescope.Slewing"]=probeField(function(){return Telescope.Slewing;});
        p["Telescope.Tracking"]=probeField(function(){return Telescope.Tracking;});
        p["Telescope.Altitude"]=probeField(function(){return Telescope.Altitude;});
        p["Telescope.Azimuth"]=probeField(function(){return Telescope.Azimuth;});
        for(k in p) if(p.hasOwnProperty(k)){
            if(i===0){keys.push(k);series[k]=[];}
            series[k].push(p[k].status);
        }
        if(i<2)Util.WaitForMilliseconds(750);
    }
    for(i=0;i<keys.length;i++){
        k=keys[i];s=series[k];
        Console.PrintLine(k+" = "+s.join(" | "));
    }
    Console.PrintLine("=== End of read-only probe. No equipment commands sent. ===");
}
