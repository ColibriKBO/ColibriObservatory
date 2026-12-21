// ACP globals, clock and file system are test doubles. Does not open any ASCOM object.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict"),path=require("node:path");
function execute(script,op,options={}){
 const src=fs.readFileSync(path.join(__dirname,"..","windows",script+".js"),"utf8");
 const rid="b".repeat(48),session="d".repeat(48),actions=[];
 let stop=false,reply;
 const tap=op=>(...args)=>actions.push([op,...args]);
 const mount={Connected:true,AtPark:true,Tracking:false,Slewing:false,Altitude:0,Azimuth:90,RightAscension:6,Declination:20,
   SideOfPier:1,EquatorialSystem:1,SiteLatitude:43.1933,SiteLongitude:-81.316,SiderealTime:4,CanSlewAsync:true,CanPark:true,
   CanSetTracking:true,CanUnpark:true,DestinationSideOfPier:()=>1,SlewToCoordinatesAsync:tap("slew"),AbortSlew:tap("abort"),
   Unpark:tap("unpark"),Park:tap("park"),...options.mount};
 const dome={Connected:true,ShutterStatus:1,Slewing:false,AtHome:true,AtPark:true,Slave:false,CanSetShutter:true,
    OpenShutter:tap("open"),CloseShutter:tap("close"),SlewToAzimuth:tap("rotate"),FindHome:tap("home"),Park:tap("domepark"),...options.dome};
 let files={};
 const fso={
   GetFile:()=>({Size:100}),
   OpenTextFile:f=>({ReadAll:()=>f.endsWith("request.txt")?[rid,Date.now()-(options.delay||0),op,90,-30,options.side??1].join("|"):
       ["REDBIRD",session,Date.now()].join("|"),Close(){}}),
   FileExists:f=>f.endsWith("stop")?stop:true,
   CreateTextFile:f=>({Write:s=>files[f]=s,Close(){}}),
   MoveFile:(f,d)=>{if(d.endsWith(".json")){stop=true;reply=JSON.parse(files[f]);}},DeleteFile(){}};
 const ctx={Console:{PrintLine(){}},Weather:{Safe:options.safe??true,Available:true},Util:{WeatherConnected:true,CameraConnected:false},
   Telescope:mount,Dome:dome,
   ActiveXObject:function(s){
     if(s==="WScript.Shell")return {ExpandEnvironmentStrings:x=>x==="%COMPUTERNAME%"?"REDBIRD":"local"};
     if(s==="Scripting.FileSystemObject")return fso;
     if(s==="ASCOM.Astrometry.Transform.Transform")return {SetJ2000:(r,d)=>{assert.equal(r,6)},RATopocentric:6.1,DECTopocentric:-30};
     throw Error(s);
   }};
 vm.runInNewContext(src+"\nmain();",ctx,{timeout:800});
 return {reply,actions,dome,mount};
}
for(const script of ["ColibriTelemetry","ColibriSupervised"]){
 const r=execute(script,"read");
 assert.equal(r.reply.id,"b".repeat(48));assert.equal(r.reply.ra,90);assert.equal(r.reply.lst,60);assert.equal(r.reply.canShutter,true);
 assert.equal(r.reply.bird,"REDBIRD");assert.equal(r.reply.shutter,1);assert.equal(r.reply.safe,true);assert.deepEqual(r.actions,[]);
 assert.equal(execute(script,"forward").reply.ra,91.5);
 for(const opts of [{delay:3000},{safe:false},{mount:{AtPark:false}},{dome:{ShutterStatus:4}}]){
   const ans=execute(script,"open",opts);assert.equal(ans.reply.ok,false);assert.equal(ans.actions.length,0);
 }
}
const mon=execute("ColibriTelemetry","open");
assert.equal(mon.reply.ok,false);assert.deepEqual(mon.actions,[]);
assert.deepEqual(execute("ColibriSupervised","open").actions,[["open"]]);
const sky={mount:{AtPark:false,Tracking:true},dome:{Slave:true,ShutterStatus:0}};
assert.deepEqual(execute("ColibriSupervised","slew",sky).actions,[["slew",6,-30]]);
assert.deepEqual(execute("ColibriSupervised","slew",{...sky,side:0}).actions,[]);
assert.deepEqual(execute("ColibriSupervised","slew",{...sky,dome:{Slave:true,ShutterStatus:1}}).actions,[]);
assert.deepEqual(execute("ColibriSupervised","close",{safe:false,dome:{ShutterStatus:0}}).actions,[["close"]]);
assert.deepEqual(execute("ColibriSupervised","close",{...sky}).actions,[]);
assert.equal(execute("ColibriSupervised","follow",{dome:{ShutterStatus:0}}).dome.Slave,true);
console.log("PASS | ACP JS in mock host. Telemetry, shutter, slaving, slew units, weather, pier, stale and clearance checks.");

// Regression for an ACP host that returns undefined for Dome.Slave while slaving is managed in the UI.
const standalone=fs.readFileSync(path.join(__dirname,"..","windows","ColibriProbe-0.2.1.js"),"utf8");
const messages=[];
let reads=0;
const ro=target=>new Proxy(target,{set(){throw Error("unexpected device write")},get(o,key){return o[key]}});
const error=Object.assign(new Error("Private driver text"),{number:-2146827850});
const diagnosticHost={
 Console:{PrintLine:s=>messages.push(s)},
 Telescope:ro({AtPark:true,Altitude:0.018706159,Azimuth:90.0171811,Tracking:false,Slewing:false,Connected:true}),
 Dome:ro({Slaved:true,AtHome:false,AtPark:false,Azimuth:136.8,ShutterStatus:1,CanSetShutter:true,Slewing:false}),
 Util:ro({WeatherConnected:false,WaitForMilliseconds:n=>assert.equal(n,750)}),
 Weather:ro({get Available(){reads++;return false},get Safe(){throw error}})
};
vm.runInNewContext(standalone+"\nmain();",diagnosticHost,{timeout:900});
const text=messages.join("\n");
assert.equal(reads,3);assert.match(text,/Dome.Slave = undefined/);assert.match(text,/Dome.Slaved = true/);
assert.match(text,/Weather.Safe = error 0x/);assert.doesNotMatch(text,/Private driver text/);
for(const script of ["ColibriTelemetry","ColibriSupervised"]){
 const x=execute(script,"read",{dome:{Slave:undefined,Slaved:true,CanSlave:undefined,AtHome:false,AtPark:false}});
 assert.equal(x.reply.slaved,null);assert.equal(x.reply.canSlave,null);
 assert.equal(x.reply.acpReads["Dome.Slaved"],"true");
 assert.equal(x.reply.acpReads["Dome.Slave"],"undefined");
 assert.equal(x.reply.weatherConnected,true);
 const y=execute(script,"read",{dome:{Slave:false,Slaved:true,CanSlave:true}});
 assert.equal(y.reply.slaveConflict,true);assert.equal(y.reply.slaved,null);
 const z=execute(script,"read",{dome:{Slave:false,CanSlave:false,CanSetAzimuth:false}});
 assert.equal(z.reply.slaved,false);assert.equal(z.reply.canSlave,false);assert.equal(z.reply.canRotate,false);
 assert.equal(z.reply.acpReads["Dome.CanSetAzimuth"],"false");
 const ctx={Dome:diagnosticHost.Dome,Util:diagnosticHost.Util,Weather:diagnosticHost.Weather,Telescope:diagnosticHost.Telescope};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../windows",script+".js"),"utf8"),ctx);
 let m={};const probe=ctx.sample((key,fn)=>m[key]=ctx.value(fn));
 assert.equal(m.available,false);assert.equal(m.weatherConnected,false);assert.equal(m.weatherAvailable,false);assert.equal(m.safe,null);
 assert.match(probe,/error 0x/);
 ctx.Util={WeatherConnected:true};
 ctx.Weather={Available:false,Safe:true};ctx.sample((key,fn)=>m[key]=ctx.value(fn));
 assert.equal(m.available,false);assert.equal(m.safe,true);
 ctx.Weather={Available:true,Safe:false};ctx.sample((key,fn)=>m[key]=ctx.value(fn));
 assert.equal(m.available,true);assert.equal(m.safe,false);
}
console.log("PASS | Missing, conflicting and false ACP properties, independent weather reads, standalone script.");
