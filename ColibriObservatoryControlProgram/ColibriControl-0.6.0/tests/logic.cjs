// Development checks. No browser, network, COM or live equipment is involved.
const vm=require('vm'),fs=require('fs'),path=require('path'),assert=require('assert');
const code=s=>fs.readFileSync(path.join(__dirname,'..',s),'utf8');
const read=code('ACP/ColibriReadOnly.js');
const disallow=()=>{throw Error('Write attempted')};
const guard=a=>new Proxy(a,{set:disallow});
for(const slaved of [true,false,undefined]){
 const c={Telescope:guard({Connected:true,RightAscension:2.2,AtPark:true}),Dome:guard({ShutterStatus:1,Slewing:false,CanSetShutter:true,Slaved:slaved,CanSlew:true}),
          Util:guard({WeatherConnected:true,CameraConnected:false}),Weather:guard({Available:true,Safe:false})};
 vm.createContext(c);vm.runInContext(read,c);
 const s=JSON.parse(c.sample('BLUEBIRD'));
 assert.equal(s.ra,2.2);
 assert(s.inferred&&s.dome&&s.shutter===1&&s.canRotate);
 assert.strictEqual(s.slaved,slaved??null);
 assert.strictEqual(s.safe,false);
 c.Dome=guard({ShutterStatus:4,Slewing:false,CanSetShutter:false,Slaved:false});
 c.Weather=guard({Available:false,get Safe(){throw Error()}});c.Telescope=guard({Connected:false});
 const off=JSON.parse(c.sample('BLUEBIRD'));
 assert(!off.dome&&!off.mount&&off.slaved===undefined&&off.safe===undefined)
}
for(const mode of ['ok','busy','lost','tracking','unknown','badGeometry','releaseFailed','dome','stop']){
 const input=['BLUEBIRD '+(mode==='dome'?'dome':'mount'),...Array(8).fill(mode==='stop'?'STOP':'POLL')],writes=[],output=[],created=[];
 const device={Connected:mode==='busy',Tracking:mode==='tracking',AtPark:mode==='unknown'?undefined:true,Slewing:false,Altitude:0.34,Azimuth:mode==='badGeometry'?180:90.32,Name:'Mock only'};
 vm.runInNewContext(code('app/driver.js'),{WScript:{StdIn:{ReadLine(){return input.shift()}},StdOut:{WriteLine(v){output.push(v)}}},ActiveXObject:function(id){
  created.push(id);return new Proxy(device,{set(t,k,v){writes.push([k,v]);if(!v&&mode==='releaseFailed')throw {number:42};t[k]=mode==='lost'?false:v;return true}})
 }});
 const skipped=mode==='dome'||mode==='stop';
 assert.deepStrictEqual(created,skipped?[]:['AstroPhysicsV2.Telescope']);
 assert.deepStrictEqual(writes,skipped||mode==='busy'?[]:[['Connected',true],['Connected',false]]);
 if(skipped)assert.equal(output.length,0);
 else if(mode==='busy'||mode==='lost')assert(output[0].startsWith('!'));
 else if(mode==='releaseFailed')assert(output.at(-1).startsWith('!Release failed'));
 else {assert.equal(output.at(-1),'Released');assert.equal(output.length,mode==='ok'?6:2)}
}
for(const oldRequest of [true,false]){
 const store={},samples=[],consoleLines=[];let loops=0;
 const shell={ExpandEnvironmentStrings(s){return s==='%COMPUTERNAME%'?'GREENBIRD':'folder'}};
 const fso={FileExists(p){return p.endsWith('heartbeat.txt')||p.endsWith('readback-stop.txt')||!!store[p]},
 OpenTextFile(p){return {ReadLine(){return p.endsWith('heartbeat.txt')?'GREENBIRD|'+Date.now()/1000+'|monitor':'GREENBIRD|'+(oldRequest||!samples.length?'123':samples[0].session)},Close(){}}},
 CreateTextFile(p){return {Write(s){store[p]=s;const row=JSON.parse(s);if(row.state==='sample')samples.push(row)},Close(){}}},
 DeleteFile(p){delete store[p]},MoveFile(a,b){store[b]=store[a];delete store[a]}};
 const fixture={Telescope:guard({Connected:true,AtPark:true}),Dome:guard({ShutterStatus:1,Slewing:false,CanSetShutter:true}),
 Weather:guard({Available:true,Safe:false}),Util:guard({WeatherConnected:true,WaitForMilliseconds(){loops++}}),
 Console:{PrintLine(s){consoleLines.push(s)}},ActiveXObject:function(name){return name==='WScript.Shell'?shell:fso}};
 vm.runInNewContext(read+';main();',fixture);
 assert.strictEqual(loops,oldRequest?101:1);
 assert.strictEqual(JSON.parse(Object.values(store)[0]).state,'ended');
 assert.strictEqual(consoleLines.at(-1),'Colibri readback finished.');
}
console.log('Read-only ACP, targeted stop and nine mount worker scenarios passed.');
// Exercise the dashboard string renderers with controlled inputs.
const els={},listener={};
const dom={getElementById(id){return els[id]??=( {id,innerHTML:'',hidden:false,focus(){}} )},addEventListener(k,v){listener[k]=v},querySelectorAll(){return []}};
const c={window:{addEventListener(){},scrollTo(){}},location:{hash:''},sessionStorage:{getItem(){}},document:dom,setInterval(){},setTimeout(){},clearTimeout(){},console};
vm.createContext(c);
vm.runInContext(code('app/web/app.js').replace(/\ncycle\(\);\s*$/,'\n'),c);
const evalUI=expr=>vm.runInContext(expr,c);
let s={version:'0.5.0',now:1797922494,peers:{GREENBIRD:{},REDBIRD:{},BLUEBIRD:{}},local:null,events:[],jobs:[],ips:[],transfer:'tmp',python:'python',sun:-10,lst:2};
c.fixture=s;
evalUI("state=fixture;bird='BLUEBIRD';present(true)");
assert(els.content.innerHTML.includes('Set up connections'));
const v={eq:{source:null},t:s.now,disk:22,wx:{current:{t:s.now,alert:1,state:'recent'},history:{state:'recent',mag:-11.95,t:s.now},cloud:{t:1725068836,state:'stale'},flags:['Cloud file stale']},inventory:{mount:'Registered'},issues:['Cloud file stale'],run:{fields:[{name:'<test>',errors:[580.6,9.7]}]}};
s.peers.BLUEBIRD.value=v;
evalUI('present(true)');
assert(els.content.innerHTML.includes('Alert 1'));
assert(els.content.innerHTML.includes('Cloud file stale'));
assert(els.content.innerHTML.includes('&lt;test&gt;'));
assert(evalUI('equipment()').includes('580.6 → 9.7'));
assert(evalUI('plansPage()').includes('J2000'));
assert(evalUI('weather()').includes('Polaris'));
assert(evalUI('setup()').includes('Create pairing file'));
assert(evalUI('eventsPage()').includes('Choose file'));
s.local='BLUEBIRD';s.peers={BLUEBIRD:{value:v}};
assert(evalUI('setup()').includes('Import this station'));
assert(evalUI('overview()').includes('Cloud file stale'));
evalUI('archive={state:fixture,history:{},format:"colibri.monitor.5"};checkArchive(archive);present(true)');
assert(els.banner.innerHTML.includes('Historical report'));
console.log('Dashboard render functions passed for empty laptop, connected PC, station, archive and six sections.');
c.historic=JSON.parse(code('Reports/BLUEBIRD-20261222-065454-UTC.json'));
evalUI('archive=historic;state=historic.state;range=1/12;checkArchive(historic);charts=[];');
assert(evalUI('overview()').includes('Alert 1'));
assert(evalUI('weather()').includes('-11.95'));
assert(evalUI('equipment()').includes('Unknown'));
assert.strictEqual(evalUI('charts.length'),7);
assert.strictEqual(evalUI('charts[0].data.length'),10);
console.log('Bluebird archived history and six weather series passed.');

s.version='0.5.1';v.readback={count:5,park2:5,closed:5,longest:5,last:s.now,start:s.now-12,unsafe:5,state:'Sampling'};
evalUI('archive=null;state=fixture;present(true)');
assert(evalUI('equipment()').includes('5 / 5'));
assert(evalUI('equipment()').includes('Type S'));
s.now+=15;
assert(evalUI('equipment()').includes('Expired'));
assert(!evalUI('equipment()').includes('Type S'));
console.log('Station readback history and expiry passed.');
for(const mode of ['closed','open','moving','slaved','mount','busy','releaseError','greenMount']){
 const input=['GREENBIRD '+(['mount','greenMount'].includes(mode)?'mount':'dome'),...Array(6).fill('POLL')];
 const writes=[],output=[],created=[];
 const device={Connected:mode==='busy',ShutterStatus:mode==='open'?0:1,Slewing:mode==='moving',Slaved:mode==='slaved',Azimuth:204};
 vm.runInNewContext(code(mode==='greenMount'?'app/driver.js':'app/dome_reader.js'),{WScript:{StdIn:{ReadLine(){return input.shift()}},StdOut:{WriteLine(v){output.push(v)}}},ActiveXObject:function(id){
  created.push(id);return new Proxy(device,{set(t,k,v){writes.push([k,v]);if(!v&&mode==='releaseError')throw {number:42};t[k]=v;return true}})
 }});
 const skip=['mount','greenMount'].includes(mode);
 assert.deepStrictEqual(created,skip?[]:['MaxDome.Dome']);
 assert.deepStrictEqual(writes,skip||mode==='busy'?[]:[['Connected',true],['Connected',false]]);
 if(!skip&&mode!=='busy')assert.equal(output.length,['closed','releaseError'].includes(mode)?6:2);
 if(mode==='releaseError')assert(output.at(-1).startsWith('!Release'));
}
for(const mode of ['ok','expired','wrongPc']){
 let got=0;
 const obj={ActiveXObject:function(id){return id==='WScript.Shell'?{ExpandEnvironmentStrings:s=>s==='%COMPUTERNAME%'?'GREENBIRD':'home'}:
  {FileExists:()=>true,OpenTextFile:()=>({ReadLine:()=>[mode==='wrongPc'?'BLUEBIRD':'GREENBIRD','a'.repeat(48),Math.floor(Date.now()/1000)-(mode==='expired'?120:0)].join('|'),Close(){}})}},
 GetObject(path){got++;assert(path.endsWith('.colibri-link'));return{Offer(){return true}}},
 Telescope:guard({}),Dome:guard({}),Weather:guard({}),Util:guard({}),Console:{PrintLine(){}}};
 const run=()=>vm.runInNewContext(code('ACP/LinkOnce.js')+';main();',obj);
 if(mode==='ok')run();else assert.throws(run);
 assert.equal(got,mode==='ok'?1:0)
}
s.version='0.6.0';v.observer={state:'Off',mode:'both',busy:false,count:0};v.apLogs=[];v.build='0.6.0';
assert(evalUI('equipment()').includes('Start readout'));
s.local=null;assert(!evalUI('equipment()').includes('Start readout'));
console.log('Dome-only tests, Greenbird lock, one-time script and local-only controls passed.');
// Exercise actual click routing and follow-up states without any station or COM drivers.
(async()=>{
 s.local='BLUEBIRD';s.winCOM=true;s.now=1797922494;
 s.version='0.6.0';s.peers={BLUEBIRD:{value:v}};
 v.eq={source:'ACP',observer:true,mount:true,atPark:true,dome:true,shutter:1,tracking:false,slewing:false,rotating:false,slaved:true,safe:false,t:s.now};
 v.observer={state:'Live',mode:'both',busy:true,message:'Reading ACP properties',count:5};
 v.holds=['Slaving enabled or unknown'];v.apLogs=[{t:s.now,rows:[{clock:'11:12:13',field:'tracking',before:false,value:true}]}];
 c.out=[];
 evalUI("tab='equipment';bird='BLUEBIRD';state=fixture;archive=null;present(true);post=async (action,q)=>out.push([action,q]);refresh=async()=>present(true)");
 let html=els.content.innerHTML;
 for(const key of ['Stop readout','Mount only','Dome only','Record readback','11:12:13','Slaving enabled'])assert(html.includes(key),key);
 const click=dataset=>listener.click({target:{closest:()=>({dataset,disabled:false})}});
 await click({watch:'record'});await click({feed:'mount'});await click({watch:'end'});
 assert.equal(c.out.map(x=>x[1].task).join(','),'record,channels,end');
 assert.equal(c.out[1][1].mode,'mount');
 v.trace={phase:'Recording',active:true,start:s.now,count:3,offset:0,notes:[]};
 assert(evalUI('equipment()').includes('Finish recording'));
 evalUI('archive={state:fixture,history:{},format:"colibri.monitor.5"};checkArchive(archive)');
 assert(!evalUI('equipment()').includes('data-watch'));
 await click({watch:'record'});assert.equal(c.out.length,3);
 console.log('Equipment click routing, historical restrictions and active record checks passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
