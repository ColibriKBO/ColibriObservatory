// Local mount diagnostic only. No dome object and no motion methods.
// Driver initialization can have side effects before the first readback.
function run() {
    var input=WScript.StdIn, output=WScript.StdOut;
    var mode=input.ReadLine();
    if(!/^(BLUEBIRD|GREENBIRD|REDBIRD) mount$/.test(mode)) return;
    var keys="AtPark Tracking Slewing Altitude Azimuth".split(" ");
    var extra="Name DriverVersion RightAscension Declination SideOfPier EquatorialSystem SiderealTime SiteLatitude SiteLongitude CanPark CanUnpark CanSlewAsync CanSetTracking".split(" ");
    var device,owned=false;
    function err(e){return "0x"+(e.number>>>0).toString(16);}
    function read(k){
        try{
            var v=device[k];
            if(typeof v=="boolean" || (typeof v=="number" && isFinite(v)))return String(v);
            if(typeof v=="string")return "s"+encodeURIComponent(v);
            return "?unknown";
        }catch(e){return "?"+err(e);}
    }
    try{
        if(input.ReadLine()!="POLL")return;
        device=new ActiveXObject("AstroPhysicsV2.Telescope");
        if(device.Connected!==false){output.WriteLine("!Already connected or state unknown");return;}
        device.Connected=true;
        owned=true;
        for(var n=0;n<5;n++){
            if(n && input.ReadLine()!="POLL")break;
            if(device.Connected!==true){output.WriteLine("!Link unavailable");break;}
            var line=["Connected=true"],v={};
            for(var i=0;i<keys.length;i++){
                var key=keys[i];v[key]=read(key);line.push(key+"="+v[key]);
            }
            var ok=v.AtPark==="true" && v.Tracking==="false" && v.Slewing==="false" &&
                Math.abs(Number(v.Altitude))<=2 && Math.abs(Number(v.Azimuth)-90)<=2;
            if(ok){
                for(var j=0;j<extra.length;j++)line.push(extra[j]+"="+read(extra[j]));
            }
            if(device.Connected!==true){output.WriteLine("!Link lost");break;}
            output.WriteLine(line.join("&"));
            if(!ok)break;
        }
    }catch(e){try{output.WriteLine("!Driver or pipe error "+err(e));}catch(ignore){}}
    finally{
        if(owned){
            try{
                device.Connected=false;
                output.WriteLine(device.Connected===false?"Released":"!Check connection locally");
            }catch(e){output.WriteLine("!Release failed "+err(e));}
        }
    }
}
try{run();}catch(ignore){}
