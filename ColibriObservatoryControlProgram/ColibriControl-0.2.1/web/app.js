"use strict";
const $=id=>document.getElementById(id);
const token=document.querySelector('meta[name="token"]').content;
const birds=['GREENBIRD','REDBIRD','BLUEBIRD'];
const label=b=>b[0]+b.slice(1).toLowerCase();
const names={open:"Open shutter",close:"Close shutter",home:"Find dome home",domepark:"Park dome",rotate:"Rotate dome",follow:"Slave on",release:"Slave off",unpark:"Unpark",track:"Tracking on",off:"Tracking off",park:"Park mount",secure:"Park & close",slew:"Slew to target",center:"Slew & center",recenter:"Recenter in place",solve:"Capture & solve",abort:"Abort ordinary motion"};
const esc=v=>String(v??"—").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const bool=(v,a="Yes",b="No")=>v===true?a:v===false?b:"Unknown";
const deg=(v,n=1)=>Number.isFinite(v)?v.toFixed(n)+"°":"—";
const shutter=v=>["Open","Closed","Opening","Closing","Error"][v]||"Unknown";
const pier=v=>["East","West"][v]||"Unknown";
const mount=s=>s.park2?"Park 2":s.slewing?"Moving":s.atPark===true?"Check park":s.atPark===false?"Unparked":"Unknown";
const weather=s=>s.weatherConnected===false?"Disconnected":s.available===true?bool(s.safe,"Safe","UNSAFE"):"Unavailable";
const smalltime=v=>v?v.slice(11,19):"—";
const frame=v=>v===1?"Topocentric":v===2?"J2000":"Unknown frame";
const hours=ra=>{
  if(!Number.isFinite(ra))return "—";
  const units=Math.round(ra*2400)%864000;
  return String(Math.floor(units/36000)).padStart(2,"0")+":"+String(Math.floor(units%36000/600)).padStart(2,"0")+":"+((units%600)/10).toFixed(1).padStart(4,"0");
};
const datum=(name,value,c="")=>`<div class="drow"><dt>${esc(name)}</dt><dd class="${c}">${esc(value)}</dd></div>`;
let state=null,fields=[],last=0,waiting=false,busy=false,review=null,screen="manual",failed=false,revision=0,projectTime=0;
const selected=()=>birds.filter(b=>$("sel"+b).checked);
const connected=()=>state&&!failed&&Date.now()-last<4000;
const area=(b,text)=>`<div class="${b.toLowerCase()}"><strong>${label(b)}</strong> ${text}</div>`;

async function api(q){
 const res=await fetch("/api",{method:"POST",headers:{"X-Colibri":token,"Content-Type":"application/json"},body:JSON.stringify(q),signal:AbortSignal.timeout(12500)});
 const out=await res.json();
 if(!res.ok)throw Error(out.error||"Command response unknown. Verify station locally.");
 return out;
}
function notice(msg,c=""){
 $("notice").textContent=msg;$("notice").className=c;$("notice").hidden=!msg;
}
function navigate(name){
 screen=name;
 for(const id of ["manual","events","equipment","guide"])$(id).hidden=id!==name;
 document.querySelectorAll("nav button").forEach(b=>b.classList.toggle("chosen",b.dataset.view===name));
 if(state) render();
 window.scrollTo(0,0);
}
function drawDial(s){
 const turn=angle=>Number.isFinite(angle)?Number(angle.toFixed(3)):0;
 const slit=Number.isFinite(s.domeAz)?`<g transform="rotate(${turn(s.domeAz)} 50 50)"><path d="M42 19 A32 32 0 0 1 58 19" stroke-width="6" stroke-linecap="round" fill="none" class="heading"/></g>`:"";
 const scope=Number.isFinite(s.az)&&Number.isFinite(s.alt)?`<g transform="rotate(${turn(s.az)} 50 50)"><path d="M50 50 V${50-29*Math.min(1,Math.max(0,1-s.alt/90))}" stroke="#b0c6d8"/><circle cx="50" cy="${50-29*Math.min(1,Math.max(0,1-s.alt/90))}" r="3.3" fill="#eef7fc"/></g>`:"";
 return `<svg viewBox="0 0 100 100" class="dial" role="img" aria-label="Dome azimuth arc and mount pointing dot"><circle cx="50" cy="50" r="32" fill="#091720" stroke="#43596a"/><circle cx="50" cy="50" r="17" fill="none" stroke="#2b4252"/><path d="M18 50h64M50 18v64" stroke="#334c5c" stroke-dasharray="2 4"/><g text-anchor="middle"><text x="50" y="10">N</text><text x="50" y="97">S</text><text x="6" y="54">W</text><text x="94" y="54">E</text></g>${slit}${scope}</svg>`;
}
function mode(r){
 if(!r.ok)return r.paired?"OFFLINE":"UNPAIRED";
 const v=r.value;
 if(r.mode==="demo")return v.alarm?"TRIAL HOLD":"TRIAL";
 return v.armed?"ARMED · "+Math.ceil(v.armSeconds/60)+" MIN":v.protect?"PROTECT ONLY":"READ ONLY";
}
function birdCard(b,r){
 const el=$("content"+b);
 $("tag"+b).textContent=mode(r);
 $("tag"+b).className="tag "+(!r.ok?"warn":r.value.alarm?"bad":state.trial?"":r.value.armed?"warn":"");
 if(!r.ok){el.innerHTML=`<div class="offline"><b>Readings withheld</b>${esc(r.error)}</div>`;return;}
 const v=r.value,s=v.sample,j=v.active;
 const top=datum("Shutter",shutter(s.shutter),s.shutter===4?"bad":s.shutter===0?"ok":"")+
 datum("Mount",mount(s))+datum("Tracking",bool(s.tracking,"On","Off"))+
 datum("Weather",weather(s),weather(s)==="Safe"?"ok":"bad");
 const coords=datum("RA",hours(s.ra))+datum("Dec",deg(s.dec,3))+datum("Alt",deg(s.alt))+datum("Az",deg(s.az))+
 datum("Dome",deg(s.domeAz))+datum("Slave",bool(s.slaved,"On","Off"));
 let activity=j?`<b>${esc(names[j.step])} · ${j.elapsed.toFixed(1)} s</b>`:esc(v.error||v.result||(!v.armed?"Monitoring":"Awaiting command"));
 if(!j&&v.residual!=null)activity+=" · "+esc(v.residual)+"″";
 el.innerHTML=`<div class="metrics">${drawDial(s)}<dl>${top}</dl></div><dl class="coords">${coords}</dl><div class="status"><div class="sub">${esc(frame(s.eq))} · Pier ${pier(s.pier)} · ${r.age.toFixed(1)} s old</div>${activity}</div>`;
}
function details(b,r){
 if(!r.ok)return `<article><h2>${label(b)}</h2>${esc(r.error)}</article>`;
 const s=r.value.sample;
 const items={"Mode":mode(r),"Connection":s.capability,"Time / UTC":s.utc,"Mount":s.driver,"Connected":bool(s.mount),"Reference":mount(s),"Frame":frame(s.eq),"Sidereal time":hours(s.lst),"Clock agreement":bool(s.clockOK),"Pier reported":pier(s.pier),"Async slews":bool(s.canSlew),"Can park / unpark":bool(s.canPark)+" / "+bool(s.canUnpark),"Tracking control":bool(s.canTrack),"Dome":s.enclosure,"Dome reference":s.known===true?"Observed":"Unverified","At home / park":bool(s.home)+" / "+bool(s.domePark),"Shutter":shutter(s.shutter),"Can open / close":bool(s.canShutter),"Can slave":bool(s.canSlave),"Can rotate":bool(s.canRotate),"Rotating":bool(s.rotating),"Sun altitude":deg(s.sun,2),"Weather source":s.source,"Connected to weather":bool(s.weatherConnected),"Source available":bool(s.weatherAvailable??s.available),"Weather":weather(s),"Sensor age":s.weatherAge==null?"Not reported":s.weatherAge+" s","Camera / clients":s.owner,"Focus position":s.focus,"MaxStep":s.maxStep,"Temperature":s.focusTemp==null?"—":s.focusTemp+" °C","Relays 1 / 2 / 3":s.power?.map(x=>bool(x,"ON","OFF")).join(" / "),"D: free":s.freeGiB==null?"—":s.freeGiB+" GiB","Model":s.model,"Solver":bool(s.solver,"Enabled","Off"),"Last residual":r.value.residual==null?"—":r.value.residual+"″"};
 return `<article class="${b.toLowerCase()}"><h2>${label(b)}</h2><dl class="detail">${Object.entries(items).map(([k,v])=>datum(k,v)).join("")}</dl><p class="warn">${esc((s.issues||[]).join(" · "))}</p>${readings(s.acpReads)}</article>`;
}
function logData(filter=false){
 return birds.filter(b=>!filter||!$("filter").value||$("filter").value===b).flatMap(b=>state.birds[b]?.value?.events||[]).sort((a,b)=>b.utc.localeCompare(a.utc));
}
function journal(){
 const rows=logData(screen==="events").slice(0,screen==="events"?72:5);
 $(screen==="events"?"log":"recent").innerHTML=rows.map(e=>`<div class="event ${e.bird.toLowerCase()}"><time title="${esc(e.at)}">${smalltime(e.at)} UTC</time><b>${label(e.bird)}</b><i class="${["alarm","failed","refused"].includes(e.level)?"bad":e.level==="done"?"ok":""}">${esc(e.level)}</i><span>${esc(screen==="manual" && e.level==="verified"?e.text.split(" · {")[0]:e.text)}</span></div>`).join("")||'<p>No station events received.</p>';
}
function buttons(){
 const list=selected(),ready=connected()&&list.length&&list.every(b=>state.birds[b].ok);
 $("selection").textContent=list.map(label).join("  +  ")||"None";
 for(const b of birds)$("card"+b).classList.toggle("pick",list.includes(b));
 const targetOnly=$("frame").value==="horizontal";
 document.querySelectorAll("[data-op]").forEach(el=>{
   const op=el.dataset.op,protect=["park","secure","release","off","close"].includes(op);
   el.disabled=busy||!ready||list.some(b=>!(protect?state.birds[b].value.protect:state.birds[b].value.armed))||(targetOnly&&["center","recenter"].includes(op));
 });
 $("project").disabled=busy||!ready;
 $("stop").disabled=!connected()||!list.some(b=>{const j=state.birds[b].value?.active;return j&&!["park","close","open"].includes(j.step)&&!["park","close","secure","release","off"].includes(j.op);});
 $("inject").disabled=$("reset").disabled=busy||!list.length||!connected();
}
function cancelReview(){
 review=null;
 if($("review").open)$("review").close();
}
function dirty(){
 revision++;cancelReview();$("projection").innerHTML="";projectTime=0;
 buttons();
}
function select(items){
 birds.forEach(b=>{$("sel"+b).checked=items.includes(b)&&!!state?.birds[b].paired;});
 dirty();
}
function render(){
 const alerts=[];
 for(const b of birds){
  const r=state.birds[b];
  $("sel"+b).disabled=$("only"+b).disabled=!r.paired;
  birdCard(b,r);
  if(!r.paired)continue;
  if(!r.ok){alerts.push(label(b)+" · "+r.error);continue;}
  const v=r.value,s=v.sample;
  if(v.alarm)alerts.push(label(b)+" · "+v.alarm);
  else if(s.mount!==true||s.dome!==true||s.shutter==null||s.shutter===4)alerts.push(label(b)+" · Device feedback incomplete. Verify locally.");
  else if(s.shutter===1&&!s.park2)alerts.push(label(b)+" · Closed shutter, Park 2 unconfirmed.");
  else if(!state.trial&&v.protect&&v.armSeconds<=180)alerts.push(label(b)+" · "+v.armSeconds+" s of authorization remaining. Secure now.");
 }
 const live=!state.trial;
 const n=birds.filter(b=>state.birds[b].ok).length;
 $("mode").textContent=live?"SITE · PAIRED":"SIMULATOR";
 $("mode").className=live?"live":"";
 $("count").textContent=`${n} / 3 responding`;
 const t=state.trial?birds.map(b=>state.birds[b].value?.sample.utc).find(Boolean):state.utc;
 $("utc").textContent=t?t.slice(0,10)+"  "+smalltime(t)+" UTC":"UTC unknown";
 $("banner").className=live?"live":"";
 $("banner").textContent=live?"SITE  /  "+(birds.some(b=>state.birds[b].value?.protect)?"Hardware commands enabled on authorized stations. Supervise continuously.":"Monitoring. Physical controls require local authorization."):"DESKTOP TRIAL  /  Three simulated stations. No observatory connection. Select a bird and open its shutter to begin.";
 $("drill").hidden=live;
 $("alarm").hidden=!alerts.length;$("alarm").textContent=alerts.join("   |   ");
 if(screen==="equipment")$("devices").innerHTML=birds.map(b=>details(b,state.birds[b])).join("");
 if(screen==="manual"||screen==="events")journal();
 buttons();expiry();
}
function offline(){
 if(!state)return;
 failed=true;
 cancelReview();
 for(const b of birds)state.birds[b]={ok:false,paired:state.birds[b].paired,error:"Console connection lost. Inspect locally."};
 render();
 $("banner").textContent="CONNECTION LOST  /  Equipment state unknown. Use independent controls immediately.";
}
async function refresh(){
 if(waiting)return;
 waiting=true;
 try{
  const r=await fetch("/state",{headers:{"X-Colibri":token},signal:AbortSignal.timeout(3200)});
  if(!r.ok)throw Error("Session lost.");
  const next=await r.json(),initial=!state;
  if(state&&state.trial!==next.trial)throw Error("Mode changed");
  state=next;last=Date.now();failed=false;
  if(initial){fields=next.presets;options();if(next.trial){$("preset").value="0";loadField();select([birds[0]]);}}
  render();
 }catch(e){offline();if(!state)$("banner").textContent="Waiting for console. "+e.message;}
 finally{waiting=false;}
}
function options(){
 $("preset").innerHTML='<option value="">Manual entry</option>'+fields.map((f,i)=>`<option value="${i}">${esc(f.name)}</option>`).join("");
}
function loadField(){
 const f=fields[$("preset").value];
 if(!f)return;
 $("frame").value="j2000";$("ra").value=f.ra;$("dec").value=f.dec;frameChanged();
}
function frameChanged(){
 const h=$("frame").value==="horizontal";
 $("horiz").hidden=!h;$("j2").hidden=h;
 if(h)$("preset").value="";
 $("preset").disabled=h;
 $("targetHint").textContent=h?"Converts at dispatch and then tracks the equatorial direction.":"Open first. Slew review includes any slaving, unpark and tracking. Decimal RA means degrees.";
 dirty();
}
function target(){
 const name=fields[$("preset").value]?.name||"Manual field";
 return {name,frame:$("frame").value,ra:$("ra").value.trim(),dec:$("dec").value.trim().replace("−","-"),alt:$("alt").value,az:$("az").value};
}
function point(p){
 if(!p)return "";
 return `<div class="mono">${esc(p.name)} · J2000 ${hours(p.ra)} / ${deg(p.dec,5)}<br>Alt ${deg(p.alt,2)} · Az ${deg(p.az,2)} · HA ${Math.round(p.ha*4)} min<br>Moon ${deg(p.moon)} · Sun ${deg(p.sun)} · Destination pier ${pier(p.pier)}</div>`;
}
function expiry(){
 if(projectTime&&Date.now()-projectTime>15000){$("projection").innerHTML="<p>Preview expired. Check target again.</p>";projectTime=0;}
 if(!review||!review.id)return;
 const t=Math.ceil((review.until-Date.now())/1000);
 const same=connected()&&review.list.every(b=>state.birds[b].ok&&state.birds[b].value.boot===review.results[b].value.session);
 $("expires").textContent=!same?"Station changed. Review again.":t>0?t+" s to confirm":"Expired. Review again.";
 $("confirm").disabled=busy||!same||t<=0||(!state.trial&&$("confirmText").value!==review.phrase);
}
function reviewDialog(out,op,list){
 review={...out,list,until:Date.now()+1000*(out.ttl||0)};
 $("reviewTitle").textContent=(state.trial?"Trial · ":"SITE · ")+names[op];
 $("reviewList").innerHTML=list.map(b=>{
  const report=out.results[b];
  if(!report.ok)return area(b,`<span class="bad">Held · ${esc(report.error)}</span>`);
  const v=report.value,p=v.point;
  let flip=p&&p.pier!==v.pier?" · Check pier change and clearance":"";
  const a=v.action,t=a.target;
  const input=a.op==="rotate"?"Dome to "+deg(a.az,3):t?.frame==="horizontal"?"Alt / Az "+deg(t.alt,3)+" / "+deg(t.az,3):"";
  return area(b,` · ${shutter(v.shutter)} · Pier ${pier(v.pier)} · Weather ${v.weather?"safe":"unsafe or missing"}<div class="warn">${esc(input+flip)}</div>${point(p)}<div>${v.steps.map(k=>esc(names[k])).join(" → ")}</div>`);}).join("");
 $("reviewHelp").textContent=!out.id?"No commands sent. Resolve the hold or change your selection and review again.":(state.trial?"Simulated operation only. ":"Confirm physical clearance, equipment identity, independent protection and the live camera view. Verify full opening before tracking or slewing. ")+(list.length>1?"Stations execute independently. Watch each result. ":"")+(["center","recenter"].includes(op)?"Allows up to five fresh solutions and four corrective slews within 1° of the field.":"");
 $("typeArea").hidden=!out.id||state.trial;
 $("phrase").textContent=out.phrase||"";
 $("confirmText").value="";$("confirm").hidden=!out.id;
 $("confirm").textContent=state.trial?"Confirm trial":"Confirm site command";
 $("expires").textContent="";expiry();
 $("review").showModal();
 $("cancel").focus();
}
function outcomes(result,kind){
 const bad=Object.values(result).some(v=>!v.ok);
 const text=Object.entries(result).map(([b,r])=>label(b)+" · "+(r.ok?(kind==="commit"?"Accepted "+r.value.job+" — wait for readback":kind==="abort"?"Cancellation requested. Verify motion.":"Trial updated"):r.error)).join("  |  ");
 notice(text,bad?"bad":"");
}
async function send(kind,op=null){
 if(busy&&kind!=="abort")return;
 const list=selected(),version=revision;
 if(!list.length||!connected()){notice("Select a responding station.","warn");return;}
 const request={action:kind,birds:list};
 if(kind==="review")request.command={op,az:$("domeAz").value,target:target()};
 if(kind==="project")request.target=target();
 if(kind==="fault")request.fault=$("fault").value;
 if(kind==="abort"){
   request.jobs=Object.fromEntries(list.map(b=>[b,state.birds[b].value?.active?.id||""]));
   request.birds=list.filter(b=>request.jobs[b]);cancelReview();
 }else busy=true;
 if(kind==="commit"){
   if(!review?.id||$("confirm").disabled){busy=false;return;}
   request.id=review.id;request.confirm=state.trial?"TRIAL":$("confirmText").value;
   cancelReview();
 }
 buttons();
 notice(kind==="review"?"Checking selected stations…":kind==="commit"?"Submitting once. Wait for station readback…":"Checking responses…");
 try{
  const out=await api(request);
  if(kind==="review"||kind==="project"){
    if(revision!==version||!connected()){notice("Selection or target changed. Review again.","warn");return;}
    notice("");
    if(kind==="review")reviewDialog(out,op,list);
    else{
      projectTime=Date.now();
      $("projection").innerHTML=list.map(b=>area(b,out[b].ok?point(out[b].value):esc(out[b].error))).join("")+"<p>Geometry preview only. Review checks live interlocks.</p>";
    }
  }else outcomes(out,kind);
 }catch(e){notice((["commit","abort"].includes(kind)?"Outcome unconfirmed. Inspect each station before retrying. ":"")+e.message,"bad");}
 finally{if(kind!=="abort")busy=false;buttons();expiry();await refresh();}
}
function save(obj,name){
 const a=document.createElement("a");
 a.download="Colibri-"+(state.trial?"TRIAL-":"SITE-")+name+"-"+state.utc.slice(0,19).replace(/:/g,"")+".json";
 a.href=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:"application/json"}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}
$("birds").innerHTML=birds.map(b=>`<article id="card${b}" class="bird ${b.toLowerCase()}"><div class="birdTitle"><div class="left"><label><input id="sel${b}" type="checkbox" disabled>${label(b)}</label><span id="tag${b}" class="tag"></span></div><button id="only${b}" class="small" aria-label="Select only ${label(b)}" disabled>Only</button></div><div id="content${b}" class="content"></div></article>`).join("");
birds.forEach(b=>{$("only"+b).onclick=()=>select([b]);$("sel"+b).onchange=dirty;});
$("all").onclick=()=>select(birds);$("none").onclick=()=>select([]);
document.querySelectorAll("[data-view]").forEach(b=>b.onclick=()=>navigate(b.dataset.view));
document.querySelectorAll("[data-op]").forEach(b=>b.onclick=()=>send("review",b.dataset.op));
$("frame").onchange=frameChanged;$("preset").onchange=loadField;
for(const k of ["ra","dec","alt","az","domeAz"])$(k).oninput=()=>{if(k!=="domeAz")$("preset").value="";dirty();};
$("stop").onclick=()=>send("abort");$("project").onclick=()=>send("project");
$("cancel").onclick=cancelReview;$("review").oncancel=()=>{review=null;};
$("confirmText").oninput=expiry;$("confirm").onclick=()=>send("commit");
$("inject").onclick=()=>send("fault");$("reset").onclick=()=>send("reset");
$("filter").onchange=journal;
$("export").onclick=()=>save(state,"status");$("saveLog").onclick=()=>save(logData(true),"events");
$("load").onclick=()=>$("file").click();
$("file").onchange=async()=>{
 try{
  const f=$("file").files[0];if(!f)return;
  if(f.size>200000)throw Error("Choose a plan JSON under 200 kB.");
  const items=JSON.parse(await f.text());
  const rows=Array.isArray(items)?items:items.jobs;
  if(!Array.isArray(rows)||!rows.length||rows.length>100||rows.some(r=>!r||typeof r.name!=="string"||r.ra==null||r.dec==null))throw Error("Choose a Colibri plan array with J2000 name, ra and dec.");
  fields=state.presets.concat(rows.map(r=>({name:r.name,ra:String(r.ra),dec:String(r.dec)})));
  options();$("preset").value=String(state.presets.length);loadField();
  notice("Loaded "+rows.length+" field(s). Confirm J2000 coordinates and selected birds. No schedule will run.");
 }catch(e){notice(e.message,"bad");}
 finally{$("file").value="";}
};
buttons();refresh();setInterval(refresh,850);setInterval(()=>{expiry();if(last&&Date.now()-last>4000&&!failed)offline();},350);
function readings(acp){
 if(!acp||typeof acp!=="object")return "";
 return '<details><summary>ACP property readings</summary><dl class="detail">'+Object.entries(acp).map(([k,x])=>datum(k,x)).join("")+"</dl></details>";
}
function surveyCard(v){
 if(v.format!=="colibri.survey.2"||!birds.includes(v.machine)||!Array.isArray(v.samples)||v.samples.length!==3||!Array.isArray(v.check))throw Error("Choose a Colibri Control 0.2 survey report.");
 const s=v.samples[2];
 const old=v.adapter==="acp"&&v.version==="0.2.0";
 let checks=[...v.check];
 const notes=[...(v.operatingNotes||[])];
 if(old){
  checks=checks.filter(x=>!["Slaving disabled for opening","Dome reference","Following capability for slews","Weather source available","Safe weather"].includes(x));
  if(typeof s.slaved!=="boolean") checks.push("Slaving state unreadable. It may be operator-managed in ACP.");
  if(s.slaved===true)checks.push("Slaving on. Manual opening requires confirmed off.");
  if(s.known!==true)checks.push("Reference unverified. Home or park was not observed in this session.");
  checks.push("The old survey did not query Dome.CanSlave. Capability unknown.");
  if(s.canRotate==null)checks.push("Azimuth control unverified.");
  if(s.available!==true)checks.push("Weather connection and feed availability were combined. Safety unverified.");
  else if(s.safe!==true)checks.push(s.safe===false?"Weather reports UNSAFE.":"Weather safety unknown.");
  if(Number.isFinite(s.sun)&&s.sun>-18)notes.push("Above the manual darkness threshold.");
  if(v.inventory?.["SafetyMonitor registrations"]==="ASCOM.Simulator.SafetyMonitor")notes.push("Only a simulator SafetyMonitor was listed. ACP Weather is separate.");
 }
 const sampleViews=v.samples.some(x=>x.acpReads)?'<details><summary>All three ACP samples</summary>'+v.samples.map((x,i)=>'<div>Sample '+(i+1)+' · '+esc(x.utc)+'</div>'+readings(x.acpReads)).join("")+'</details>':"";
 const info={"Adapter":v.adapter,"Park 2":bool(s.park2),"Shutter":shutter(s.shutter),"Slewing":bool(s.slewing),"Weather":weather(s),"Dome azimuth":deg(s.domeAz),"Pier at direction":pier(v.projection?.destinationPier),"Frame":frame(s.eq),"Transform error":Number.isFinite(v.projection?.roundTripArcsec)?v.projection.roundTripArcsec+"″":"Unknown","Async slew":bool(s.canSlew),"Following state":bool(s.slaved,"On","Off"),"Can slave":old?"Unknown":bool(s.canSlave),"Can rotate":bool(s.canRotate),"At home / park":bool(s.home)+" / "+bool(s.domePark),"Weather connected":bool(s.weatherConnected),"Weather available":bool(s.weatherAvailable),"Weather.Safe (raw)":bool(s.safe,"True","False"),"Sun altitude":deg(s.sun),"Shutter support":bool(s.canShutter),"Camera / clients":s.owner};
 return `<article class="${v.machine.toLowerCase()}"><h2>${label(v.machine)} · saved</h2><p class="mono">${esc(v.utc)}</p><strong>${checks.length} item(s) to verify</strong><ul>${checks.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>${notes.map(t=>"<p>"+esc(t)+"</p>").join("")}${sampleViews}<dl class="detail">${Object.entries(info).map(([k,w])=>datum(k,w)).join("")}</dl><details><summary>Inventory</summary><dl class="detail">${Object.entries(v.inventory).map(([k,x])=>datum(k,x)).join("")}</dl></details></article>`;
}
$("inspect").onclick=()=>$("surveyFile").click();
$("hideHistory").onclick=()=>{$("history").hidden=true;$("reports").innerHTML="";};
$("surveyFile").onchange=async()=>{
 const files=Array.from($("surveyFile").files);
 if(!files.length)return;
 $("history").hidden=false;
 try{
  if(files.length>3||files.some(f=>f.size>250000))throw Error("Select up to three survey JSON files under 250 kB each.");
  const cards=await Promise.all(files.map(async f=>surveyCard(JSON.parse(await f.text()))));
  $("reports").innerHTML=cards.join("");
 }catch(e){$("reports").textContent=e.message;}
 finally{$("surveyFile").value="";}
};
