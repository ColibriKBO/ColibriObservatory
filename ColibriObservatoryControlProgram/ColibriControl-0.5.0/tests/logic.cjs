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
for(const kind of ['mount','dome'])for(const mode of ['ok','busy','lost']){
 const input=['BLUEBIRD '+kind,'POLL','STOP'],writes=[],output=[],device={Connected:mode==='busy',ShutterStatus:1,Tracking:false,Name:'Mock only',get CanSlave(){throw {number:-2}}};
 vm.runInNewContext(code('app/driver.js'),{WScript:{StdIn:{ReadLine(){let v=input.shift();if(mode==='lost'&&v==='POLL')device.Connected=false;return v}},StdOut:{WriteLine(v){output.push(v)}}},ActiveXObject:function(){return new Proxy(device,{set(t,k,v){writes.push([k,v]);t[k]=v;return true}})}});
 assert.deepStrictEqual(writes,mode==='busy'?[]:[['Connected',true],['Connected',false]]);
 if(mode==='ok')assert.equal(output.at(-1),'Released');else assert(output[0].startsWith('!'));
}
console.log('ACP sample checks and six driver scenarios passed.');
// Exercise the dashboard string renderers with controlled inputs.
const els={},listener={};
const dom={getElementById(id){return els[id]??=( {id,innerHTML:'',hidden:false,focus(){}} )},addEventListener(k,v){listener[k]=v},querySelectorAll(){return []}};
const c={window:{addEventListener(){},scrollTo(){}},location:{hash:''},sessionStorage:{getItem(){}},document:dom,setInterval(){},setTimeout(){},console};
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
