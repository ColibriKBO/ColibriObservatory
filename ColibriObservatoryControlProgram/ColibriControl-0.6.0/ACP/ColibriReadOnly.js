// Optional. Run from an IDLE local ACP console only.
// ACP monitoring uses the script slot for at most five minutes under normal operation.
// Set SECONDS to 0 for a single snapshot. This script never commands equipment.
var SECONDS = 300;
var sessionId = 0;
function now(){return new Date().getTime()/1000;}
function get(fn){
    try{
        var v=fn();
        if(typeof v=="boolean" || (typeof v=="number" && isFinite(v))) return v;
    }catch(ignore){}
    return null;
}
function sample(bird){
    var a=['"state":"sample"','"session":'+sessionId,'"bird":"'+bird+'"','"t":'+now()];
    function add(k,v){a.push('"'+k+'":'+String(v));return v;}
    var c=add("mount",get(function(){return Telescope.Connected;}));
    if(c===true){
        add("atPark",get(function(){return Telescope.AtPark;}));
        add("slewing",get(function(){return Telescope.Slewing;}));
        add("tracking",get(function(){return Telescope.Tracking;}));
        add("alt",get(function(){return Telescope.Altitude;}));
        add("az",get(function(){return Telescope.Azimuth;}));
        add("ra",get(function(){return Telescope.RightAscension;}));
        add("dec",get(function(){return Telescope.Declination;}));
        add("pier",get(function(){return Telescope.SideOfPier;}));
        add("canPark",get(function(){return Telescope.CanPark;}));
        add("canUnpark",get(function(){return Telescope.CanUnpark;}));
        add("canSlew",get(function(){return Telescope.CanSlewAsync;}));
    }
    var d=get(function(){return Dome.Connected;});
    var sh=get(function(){return Dome.ShutterStatus;});
    var moving=get(function(){return Dome.Slewing;});
    var motor=get(function(){return Dome.CanSetShutter;});
    var infer=d===null && typeof sh=="number" && sh>=0 && sh<=3 && Math.floor(sh)==sh &&
        typeof moving=="boolean" && motor===true;
    add("dome",infer?true:d);
    add("inferred",infer);
    if(infer || d===true){
        add("shutter",sh);
        add("rotating",moving);
        add("canShutter",motor);
        add("domeAz",get(function(){return Dome.Azimuth;}));
        add("domePark",get(function(){return Dome.AtPark;}));
        add("home",get(function(){return Dome.AtHome;}));
        add("slaved",get(function(){return Dome.Slaved;}));
        add("canSlave",get(function(){return Dome.CanSlave;}));
        var az=get(function(){return Dome.CanSetAzimuth;});
        var slew=get(function(){return Dome.CanSlew;});
        add("canRotate",az===null?slew:((slew===null || az===slew)?az:null));
    }
    var link=add("weatherConnected",get(function(){return Util.WeatherConnected;}));
    var ok=add("available",get(function(){return Weather.Available;}));
    if(link===true && ok===true)add("safe",get(function(){return Weather.Safe;}));
    add("cameraConnected",get(function(){return Util.CameraConnected;}));
    return "{"+a.join(",")+"}";
}
function main(){
    var sh=new ActiveXObject("WScript.Shell"),fs=new ActiveXObject("Scripting.FileSystemObject");
    var bird=sh.ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase();
    if(!/^(GREENBIRD|REDBIRD|BLUEBIRD)$/.test(bird))throw new Error("Unknown station.");
    var dir=sh.ExpandEnvironmentStrings("%LOCALAPPDATA%")+"\\ColibriControl05\\Station\\";
    function active(){
        var line=fs.OpenTextFile(dir+"heartbeat.txt",1,false,0);
        try{
            var row=line.ReadLine().split("|");
            return row[0]===bird && Math.abs(Number(row[1])-now())<12 && row[2]=="monitor";
        }finally{line.Close();}
    }
    function requested(){
        var file=dir+"readback-stop.txt", stream;
        try{
            if(!fs.FileExists(file))return false;
            stream=fs.OpenTextFile(file,1,false,0);
            return stream.ReadLine()==bird+"|"+sessionId;
        }catch(ignore){return false;}
        finally{if(stream)stream.Close();}
    }
    function put(data){
        var dest=dir+"acp.json",tmp=dir+"acp.tmp";
        var stream=fs.CreateTextFile(tmp,true,false);
        try{stream.Write(data);}finally{stream.Close();}
        if(fs.FileExists(dest))fs.DeleteFile(dest,true);
        fs.MoveFile(tmp,dest);
    }
    if(!fs.FileExists(dir+"heartbeat.txt") || !active())throw new Error("Start the passive 0.6.0 station on this PC first.");
    Console.PrintLine("Colibri | "+bird+" | read only | returns automatically in "+SECONDS+" seconds or less under normal operation.");
    sessionId=new Date().getTime();
    var start=now();
    try{
        for(var count=0;count<=100 && active() && !requested();count++){
            put(sample(bird));
            if(SECONDS<=0 || now()-start+3>=SECONDS)break;
            Util.WaitForMilliseconds(3000);
        }
    }finally{
        if(SECONDS>0)put('{"state":"ended","session":'+sessionId+',"bird":"'+bird+'"}');
        Console.PrintLine("Colibri readback finished.");
    }
}
