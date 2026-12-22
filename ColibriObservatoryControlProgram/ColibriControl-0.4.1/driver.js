// Private pipe protocol. Only connection state can be written.
function run() {
    var input=WScript.StdIn, output=WScript.StdOut;
    var mode=input.ReadLine();
    if(!/^(BLUEBIRD|GREENBIRD|REDBIRD) (mount|dome)$/.test(mode)) return;
    var mount=mode.split(" ")[1]=="mount";
    var keys=("Connected Name DriverVersion AtPark Slewing Azimuth CanPark "+(mount?
      "Tracking Altitude RightAscension Declination SideOfPier EquatorialSystem SiderealTime SiteLatitude SiteLongitude CanUnpark CanSlewAsync CanSetTracking":
      "ShutterStatus AtHome Slaved CanSlave CanSetAzimuth CanSetShutter CanFindHome")).split(" ");
    var device, owned=false;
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
        device=new ActiveXObject(mount?"AstroPhysicsV2.Telescope":"MaxDome.Dome");
        if(device.Connected!==false){output.WriteLine("!Already connected or state unknown");return;}
        device.Connected=true;
        owned=true;
        while(input.ReadLine()=="POLL"){
            if(device.Connected!==true){output.WriteLine("!Link unavailable");break;}
            var line=[];
            for(var i=0;i<keys.length;i++)line.push(keys[i]+"="+read(keys[i]));
            if(device.Connected!==true){output.WriteLine("!Link lost");break;}
            output.WriteLine(line.join("&"));
        }
    }catch(e){try{output.WriteLine("!Driver or pipe error "+err(e));}catch(ignore){}}
    finally{
        if(owned){
            try{device.Connected=false;
                output.WriteLine(device.Connected===false?"Released":"!Check connection locally");
            }catch(e){output.WriteLine("!Release failed "+err(e));}
        }
    }
}
try{run();}catch(ignore){}
