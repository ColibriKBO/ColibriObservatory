// Exercise the actual shipped JavaScript, with the Python server and a small in-memory DOM.
const vm=require("node:vm"),assert=require("node:assert/strict");
async function main(){
 const url=process.argv[2],html=await(await fetch(url)).text();
 const token=html.match(/name="token" content="(.*?)"/)[1];
 let elements={};
 function discover(raw){
   for(const hit of raw.matchAll(/id="([^"]+)"/g)){
     let id=hit[1];
     if(!elements[id])elements[id]={id,value:"",checked:false,disabled:false,hidden:false,textContent:"",
       set innerHTML(v){this.html=v;discover(v)},get innerHTML(){return this.html||""},
       classList:{toggle(){}},showModal(){this.open=true},close(){this.open=false},focus(){}};
   }
 }
 discover(html);
 elements.frame.value="j2000";
 const ops=Object.fromEntries([...html.matchAll(/data-op="([^"]+)"/g)].map(m=>[m[1],{dataset:{op:m[1]}}]));
 const document={getElementById:k=>{assert.ok(elements[k],k);return elements[k]},querySelector:()=>({content:token}),
  querySelectorAll:q=>q==="[data-op]"?Object.values(ops):[]};
 const ctx=vm.createContext({console,document,window:{scrollTo(){}},AbortSignal,setInterval:()=>{},setTimeout,
   fetch:(path,opt)=>fetch(url+path,{...opt,headers:{...opt.headers,Origin:url}})});
 const call=q=>vm.runInContext(q,ctx);
 call(await(await fetch(url+"/app.js")).text());
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 async function wait(test,limit=36000){
   let start=Date.now();
   do{
     await pause(200);
     await call("refresh()");
     if(call(test))return;
   }while(Date.now()<start+limit);
   throw Error(test+" | "+elements.notice.textContent+" | "+elements.alarm.textContent);
 }
 await wait("state && connected() && birds.every(b=>state.birds[b].ok)");
 assert.equal(call("selected().join()"),"GREENBIRD");
 assert.equal(ops.open.disabled,false);
 assert.match(elements.contentREDBIRD.innerHTML,/Park 2/);
 await elements.project.onclick();assert.match(elements.projection.innerHTML,/Orion/);
 async function execute(op,test){
  await ops[op].onclick();
  assert.ok(elements.review.open,op);
  assert.ok(call("review.id"),elements.reviewList.innerHTML);
  assert.equal(elements.confirm.disabled,false);
  await elements.confirm.onclick();
  assert.match(elements.notice.textContent,/Accepted/);
  await wait(test);
 }
 await execute("open","state.birds.GREENBIRD.value.result.includes('Open shutter')");
 assert.match(elements.contentBLUEBIRD.innerHTML,/Closed/);
 elements.all.onclick();await ops.open.onclick();
 assert.equal(elements.confirm.hidden,true);assert.match(elements.reviewList.innerHTML,/already/);
 elements.cancel.onclick();elements.onlyGREENBIRD.onclick();
 await execute("center","state.birds.GREENBIRD.value.result.includes('center')");
 assert.match(elements.contentGREENBIRD.innerHTML,/″/);
 await execute("secure","state.birds.GREENBIRD.value.result.includes('close')");
 assert.match(elements.contentGREENBIRD.innerHTML,/Park 2/);
 elements.onlyBLUEBIRD.onclick();elements.fault.value="weather";await elements.inject.onclick();
 await wait("state.birds.BLUEBIRD.value.sample.safe===false");
 await ops.open.onclick();assert.match(elements.reviewList.innerHTML,/Unsafe/);
 elements.cancel.onclick();await elements.reset.onclick();
 await wait("state.birds.BLUEBIRD.value.sample.safe===true");
 call("navigate('equipment')");assert.match(elements.devices.innerHTML,/Shutter/);
 const legacy={format:"colibri.survey.2",machine:"BLUEBIRD",version:"0.2.0",adapter:"acp",utc:"2026-12-21T20:05:13Z",
  inventory:{"SafetyMonitor registrations":"ASCOM.Simulator.SafetyMonitor"},
  check:["Slaving disabled for opening","Dome reference","Following capability for slews","Weather source available","Safe weather"],
  samples:Array(3).fill({slaved:null,canSlave:false,shutter:1,canRotate:null,safe:null,available:false,known:false,domeAz:136.8,sun:13.71,park2:true})};
 const report=call("surveyCard("+JSON.stringify(legacy)+")");
 assert.match(report,/did not query Dome.CanSlave/);assert.match(report,/Slaving state unreadable/);
 assert.match(report,/Above the manual darkness threshold/);assert.doesNotMatch(report,/Slaving disabled for opening/);
 legacy.version="0.2.1";legacy.check=["Availability unconfirmed"];
 legacy.samples[2].acpReads={"Dome.Slave":"undefined","Dome.Slaved":"true","Weather.Safe":"error 0x800a01b6"};
 const v21=call("surveyCard("+JSON.stringify(legacy)+")");
 assert.match(v21,/error 0x800a01b6/);assert.match(v21,/All three ACP samples/);
 call("navigate('events')");assert.match(elements.log.innerHTML,/readback/);
 call("navigate('guide')");assert.equal(elements.guide.hidden,false);
 call("offline()");assert.equal(ops.open.disabled,true);assert.match(elements.contentGREENBIRD.innerHTML,/withheld/);
 console.log("PASS | Console DOM, selected control, unsafe refusal, group hold, recentering flow, journal, stale display.");
}
main().catch(e=>{console.error(e);process.exitCode=1});
