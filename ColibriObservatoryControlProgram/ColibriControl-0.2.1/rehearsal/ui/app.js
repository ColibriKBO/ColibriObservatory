"use strict";
const $=id=>document.getElementById(id), all=q=>[...document.querySelectorAll(q)];
const birds=["GREENBIRD","REDBIRD","BLUEBIRD"], colors={GREENBIRD:"#66d9ab",REDBIRD:"#fc8886",BLUEBIRD:"#78baff",ARRAY:"#c6d6e8"};
const kinds={survey:"Colibri survey",single:"Single target",occultation:"Occultation",opposition:"Anti-solar survey"};
const esc=x=>String(x??"").replace(/[&<>"']/g,x=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[x]));
const title=x=>x[0]+x.slice(1).toLowerCase(), human=x=>x.toLocaleString("en-CA");
const date=t=>new Date(t*1000).toISOString().slice(0,19).replace("T"," ");
const stamp=t=>t.replace("T"," ").replace("Z"," UTC");
const secs=s=>Date.parse(s)/1000;
const gb=n=>(n/1e9).toFixed(1)+" GB",angle=x=>Number(x).toFixed(1)+"°";
const val=x=>x===null?"Unknown":x?"On":"Off";
let state,selected="BLUEBIRD",page="overview",curves={},lastKey="",editIndex=null,lastRefresh=0,fetchSeq=0, toastTimer;
const form=$("job"), input=k=>form.elements.namedItem(k);
const chosen=()=>all("#choose input:checked").map(e=>e.value);
function toast(s){$("toast").textContent=s;$("toast").hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").hidden=true,5200)}
async function request(action,obj={}){
 const opts=action[0]==="/"?{cache:"no-store"}:{method:"POST",headers:{"X-Colibri":document.querySelector("meta[name=token]").content,"Content-Type":"application/json"},body:JSON.stringify({action,...obj})};
 const r=await fetch(action[0]==="/"?action:"/api",{...opts,signal:AbortSignal.timeout(9000)});
 const data=await r.json();
 if(!r.ok)throw Error(data.error||"Request failed");
 return data
}
function accept(data){state=data;lastRefresh=Date.now();$("disconnected").hidden=!data.error;$("disconnected").textContent=data.error;draw()}
async function refresh(){
 const seq=++fetchSeq;
 try{let d=await request("/state");if(seq===fetchSeq)accept(d)}
 catch(e){if(Date.now()-lastRefresh>2500){$("disconnected").hidden=false;$("disconnected").textContent="Controller offline. Display is stale. No commands can be confirmed.";all("[data-act],#inject").forEach(b=>b.disabled=true)}}
}
async function act(action,obj={}){
 ++fetchSeq;
 try{const result=await request(action,{session:state.session,assumeClearance:$("clearance").checked,...obj});++fetchSeq;accept(result);return true}
 catch(e){toast(e.message);return false}
}
function navigate(p){
 page=p;all(".page").forEach(s=>s.hidden=s.id!==p);
 all("#tabs button").forEach(b=>b.classList.toggle("active",b.dataset.view===p));
 if(p==="recovery")$("unit").value=selected;
 if(p==="plan")predict();
 if(state)draw();
 window.scrollTo(0,0);
}
function jobFor(u,b){return state.jobs[u.job??u.lastjob]||state.jobs.find(j=>j.birds.includes(b))}
function tone(u){return u.error?"bad":u.warn?"caution":u.phase==="Standby"?"":"good"}
function draw(){
 const s=state,t=s.clock,canRun=!s.running&&!s.halt&&s.jobs.length&&Object.values(s.units).every(u=>u.phase==="Standby");
 $("utc").textContent=date(t)+" UTC";$("speed").value=String(s.speed);
 const issues=birds.filter(b=>s.units[b].error);
 $("alerts").innerHTML=issues.length?'<div class="alert">'+issues.map(b=>'<b>'+title(b)+'</b> · '+esc(s.units[b].error)).join("<br>")+(page!=="recovery"?' <button class="link" data-view="recovery">Review states ↗</button>':'')+'</div>':"";
 all('[data-act="start"]').forEach(b=>b.disabled=!canRun||!!s.error);
 all('[data-act="stop"]').forEach(b=>b.disabled=!s.running);
 all(".reset,.edit").forEach(b=>b.disabled=s.running);
 if(page==="overview"){
 $("subtitle").textContent=(s.running?"Running · "+s.speed+"× · ":"")+"No hardware connections. All device states are simulated.";
 $("birds").innerHTML=birds.map(b=>{
 const u=s.units[b],total=s.jobs.filter(p=>p.birds.includes(b)).reduce((n,p)=>n+p.runs,0);
 const n=Object.values(u.progress).reduce((n,v)=>n+v,0);
 return '<button data-bird="'+b+'" aria-pressed="'+(b===selected)+'" class="bird '+(b===selected?"chosen":"")+'" style="--bird:'+colors[b]+'"><div class="instrument"><b><i></i>'+title(b)+'</b><span class="tag '+tone(u)+'">'+esc(u.phase)+'</span></div><div class="stats">'+[["Mount",u.mount],["Shutter",u.shutter],["Camera",u.camera]].map(([k,v])=>'<div><span>'+k+'</span><b>'+esc(v)+'</b></div>').join("")+'</div><div class="meter"><div style="width:'+(total?100*n/total:0)+'%"></div></div><div class="statline"><span>'+n+' / '+total+' min</span><span class="count">'+human(u.frames)+' frames</span></div></button>'
 }).join("");
 const u=s.units[selected],p=jobFor(u,selected);
 $("skytitle").textContent=title(selected)+"  /  "+(p?kinds[p.kind]:"No target");
 $("fieldname").textContent=p?p.name:"No scheduled observations";
 $("coords").innerHTML=p?[["Altitude",angle(p.position.alt)],["Azimuth",angle(p.position.az)],["Moon gap",angle(p.position.moon)],["Sun altitude",angle(p.position.sun)]].map(([k,v])=>'<div><span>'+k+'</span><b>'+v+'</b></div>').join(""):"";
 plot(p);steps(u,p);events("recent",s.events.slice(0,5));
 }
 if(page==="plan")queue();
 if(page==="recovery")recovery();
 if(page==="journal")journal()
}
function steps(u,p){
 const classic=p&&["single","survey"].includes(p.kind);
 const flow=[["Standby checks",["Preflight"]],["Camera initialization",["Pilot warmup","Camera test","Bias"]],["Open, slew & verify",["Opening","Slew","Pointing"]],...(classic?[["Coarse focus",["Autofocus"]]]:[]),["Calibration & science",["Darks","Science","Flip","Flip hold","Reacquire"]],["Park & close",["Park mount","Close shutter","Park dome","End darks"]]];
 const at=u.phase==="Complete"?flow.length:flow.findIndex(r=>r[1].includes(u.phase));
 $("seqtitle").textContent=title(selected)+" sequence";
 $("steps").innerHTML=flow.map(([label],i)=>'<div class="step '+(at>i?"passed":at===i?"live":"")+'"><b>'+(at>i?"✓":i+1)+'</b>'+label+(at===i?'<small>'+esc(u.phase)+'</small>':"")+'</div>').join("");
 $("extra").innerHTML='<div>'+esc(u.error||u.warn||u.lastAction||"Select Start rehearsal to run the night plan.")+'</div><div class="statline"><span>Residual <strong>'+(u.residual===null?"—":u.residual+"″")+'</strong></span><span>Written <strong>'+gb(u.used)+'</strong></span></div><div class="statline"><span>Focus <strong>'+esc(u.focus)+'</strong></span><span>Timing <strong>'+esc(u.gps)+'</strong></span></div>'
}
async function plot(p){
 const c=$("chart");if(!p){lastKey="";c.innerHTML="<p>Add a field in Night plan to display its track.</p>";return}
 const key=[p.start,p.ra,p.dec,p.kind].join("/");
 const width=Math.max(270,c.clientWidth);
 const renderKey=key+"|"+state.clock+"|"+width;
 if(renderKey===lastKey)return;lastKey=renderKey;
 try{
 const pts=curves[key]||(curves[key]=await request("curve",{job:p}));
 if(lastKey!==renderKey)return;
 const start=pts[0][0],end=pts[pts.length-1][0],T=state.clock;
 const upper=Math.max(90,Math.ceil(Math.max(...pts.map(v=>v[2]))/30)*30);
 const w=width,h=184,L=37,R=w-11,B=151,H=12,X=x=>L+(R-L)*(x-start)/(end-start),Y=y=>B-(B-H)*y/upper;
 const line=(x,y,x2,y2,col,extra="")=>'<line x1="'+x+'" y1="'+y+'" x2="'+x2+'" y2="'+y2+'" stroke="'+col+'" '+extra+'/>';
 const label=(x,y,txt,anchor="middle",color="#91a6bb")=>'<text x="'+x+'" y="'+y+'" fill="'+color+'" text-anchor="'+anchor+'" font-size="11" font-family="Consolas,monospace">'+txt+'</text>';
 let out='<svg role="img" aria-label="Eight hour altitude and Moon separation plot in UTC" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none"><defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#38debf" stop-opacity=".22"/><stop offset="1" stop-color="#38debf" stop-opacity=".02"/></linearGradient><clipPath id="clip"><rect x="'+L+'" y="'+H+'" width="'+(R-L)+'" height="'+(B-H)+'"/></clipPath></defs>';
 for(let i=0;i<=upper;i+=30)out+=line(L,Y(i),R,Y(i),"#2a394a")+label(L-8,Y(i)+4,i+"°","end");
 for(let i=0;i<=8;i+=width<450?2:1){const t=start+i*3600;out+=label(X(t),B+22,date(t).slice(11,16),i===0?"start":i===8?"end":"middle")}
 const path=k=>pts.map((v,i)=>(i?"L":"M")+X(v[0]).toFixed(1)+" "+Y(v[k]).toFixed(1)).join(" ");
 out+='<g clip-path="url(#clip)"><path d="'+path(1)+' L'+R+' '+B+' L'+L+' '+B+' Z" fill="url(#shade)"/>';
 for(let [k,col] of [[1,"#59dec6"],[2,"#8cc7ff"]])out+='<path d="'+path(k)+'" fill="none" stroke="'+col+'" stroke-width="2.2"/>';
 const lim=Y(p.kind==="opposition"?20:10);out+=line(L,lim,R,lim,"#edb873",'stroke-dasharray="5 5"')+"</g>";
 if(T>=start&&T<=end){out+=line(X(T),H,X(T),B,"#a7b8c9",'stroke-dasharray="3 4"');if(p.position.alt>=0)out+='<circle cx="'+X(T)+'" cy="'+Y(p.position.alt)+'" r="4.5" fill="#63ead1" stroke="#101a25" stroke-width="2"/>'}
 c.innerHTML=out+"</svg>";
 }catch(e){lastKey="";c.textContent=e.message}
}
function events(id,rows,full=false){
 $(id).innerHTML=rows.map(r=>'<div class="entry '+esc(r.level)+'"><time>'+(full?"#"+r.session+" "+r.utc.replace("T"," ").slice(0,19):r.utc.slice(11,19))+'</time><strong style="color:'+colors[r.unit]+'">'+title(r.unit)+'</strong><i></i><span>'+esc(r.detail)+'</span></div>').join("")||"<p>No events match this view.</p>"
}
let lastLog="";
async function journal(){
 const key=state.events[0]?.id+"|"+$("filter").value+"|"+$("severity").value;
 if(key===lastLog)return;lastLog=key;
 try{let rows=await request("/events");if(lastLog===key)events("logrows",rows.filter(r=>(!$("filter").value||r.unit===$("filter").value)&&(!$("severity").value||r.level===$("severity").value)),true)}
 catch(e){lastLog="";toast(e.message)}
}
$("filter").onchange=$("severity").onchange=journal;
function queue(){
 const html=state.jobs.map((p,i)=>'<div class="jobitem"><div class="queueTitle"><h3>'+esc(p.name)+'</h3><div class="actions"><button class="link edit" data-edit="'+i+'">Edit</button><button class="link edit" data-remove="'+i+'">Remove</button></div></div><small>'+kinds[p.kind]+' · '+p.birds.map(title).join(", ")+'</small><small>'+stamp(p.start)+' · '+p.runs+' min · '+gb(p.bytes)+' per PC</small><small>RA '+p.ra.toFixed(5)+'° &nbsp; Dec '+p.dec.toFixed(5)+'° '+(p.event?" · Event "+stamp(p.event):"")+'</small><small class="'+(p.startpos.holds.length?"caution":"good")+'">'+(p.startpos.holds.join(" · ")||"Start geometry within simulation limits")+'</small></div>').join("")||"<p>No jobs. Add an observation to begin.</p>";
 if($("queue").innerHTML!==html)$("queue").innerHTML=html;
 all("#queue button").forEach(b=>b.disabled=state.running)
}
function draft(){
 const d=Object.fromEntries(new FormData(form));d.birds=chosen();
 for(let k of ["start","until","event"])if(d[k])d[k]+="Z";
 return d
}
let prediction=0;
async function predict(){
 const n=++prediction;
 try{const p=await request("preview",{job:draft()});if(n!==prediction)return;
 $("prediction").innerHTML='<b>'+esc(p.holds.join(" · ")||"Start geometry within simulation limits")+'</b><br>Altitude '+angle(p.alt)+' · Moon gap '+angle(p.moon)+' · Sun '+angle(p.sun)+'<br>~'+gb(p.bytes)+' per PC before startup and disk reserve.'}
 catch(e){if(n===prediction)$("prediction").textContent=e.message}
}
function mode(){
 const k=input("kind").value,opp=k==="opposition",occ=k==="occultation";
 $("radec").hidden=opp;$("eventlabel").hidden=!occ;input("event").required=occ;
 if(opp&&chosen().length!==1)all("#choose input").forEach(c=>c.checked=c.value===selected);
 $("coordhelp").textContent=opp?"The simulator fixes the anti-solar field at setup UTC. One telescope only.":occ?"Use the star’s J2000 coordinates. The burst starts after setup. Enter event UTC below.":"RA accepts HH:MM:SS or degrees. Use signed degrees or DD:MM:SS for Dec.";
 predict()
}
function cancelEdit(){editIndex=null;$("formtitle").textContent="Add an observation";$("add").textContent="Add to queue";$("cancelEdit").hidden=true}
function edit(i){
 const p=state.jobs[i];editIndex=i;
 for(let k of ["name","kind","ra","dec","start","until","event","runs"])input(k).value=["start","until","event"].includes(k)?String(p[k]??"").replace(/Z$/,""):(p[k]??"");
 all("#choose input").forEach(c=>c.checked=p.birds.includes(c.value));$("formtitle").textContent="Edit observation";$("add").textContent="Save changes";$("cancelEdit").hidden=false;mode();input("name").focus()
}
$("cancelEdit").onclick=cancelEdit;
form.oninput=e=>{if(e.target.name==="kind")mode();else predict()};
form.onsubmit=async e=>{
 e.preventDefault();let job=draft();
 const ok=editIndex===null?await act("add",{job}):await act("jobs",{jobs:state.jobs.map((p,i)=>i===editIndex?job:p)});
 if(ok){cancelEdit();toast("Plan saved locally. Rehearsal reset.")}
};
$("speed").onchange=e=>act("speed",{speed:Number(e.target.value)});
$("loadPlan").onclick=()=>$("planFile").click();
$("planFile").onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>250000)throw Error("Plan exceeds 250 kB.");let jobs=JSON.parse(await f.text());if(confirm("Replace this simulation queue?")&&await act("jobs",{jobs}))cancelEdit()}catch(err){toast(err.message)}finally{e.target.value=""}};
$("importSchedule").onclick=async()=>{if(confirm("Replace this queue using the selected telescopes?")&&await act("schedule",{text:$("schedule").value,birds:chosen(),nightEnd:$("nightend").value+"Z"}))cancelEdit()};
async function save(route,name){try{let obj=await request(route);let url=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:"application/json"}));let a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000)}catch(e){toast(e.message)}}
$("savePlan").onclick=()=>save("/plan","Colibri-plan.json");
$("export").onclick=()=>save("/journal","Colibri-rehearsals.json");
const faults={
 crash:["PC restart","Drop this unit’s telemetry immediately. Do not infer tracking, shutter or park state after reboot."],
 weather:["Unsafe weather","Stop the array. Shutter order depends on the simulated clearance setting."],
 stale:["Stale weather feed","Missing weather data triggers the array shutdown path."],
 park:["Park timeout","Request shutdown and withhold park confirmation. Dome rotation stays inhibited."],
 shutter:["Shutter fault","Withhold the closed switch during shutdown. Inject while the simulated shutter is open."],
 power:["Mount power loss","Drop telemetry. A controller cannot drive an unpowered mount."],
 link:["Lost driver connection","Mark hardware states unknown and require operator review."],
 clock:["Clock step","Reject discontinuous time and stop this unit."],
 disk:["Disk reserve","Interrupt this capture before scheduling further output."],
 corrupt:["Corrupt frames","Reject this capture and hold the camera for inspection."],
 gps:["GPS flag anomaly","Keep camera UTC and host receipt separate. Mark the timing for review."],
 solver:["Plate solve failed","Refuse an unverified field. Inject before pointing or during science."],
 focus:["Coarse focus failed","Inject before first autofocus. Restore prior position and continue with a warning."],
 flip:["Pier-side change","Model a pier transition and re-solve at the next survey boundary."],
 model:["Missing pointing model","Stop without clearing a model or sending a sync."],
 camera:["Camera conflict","Refuse acquisition when the camera is owned elsewhere."]};
$("scenario").innerHTML=Object.entries(faults).map(([f,[name]])=>'<option value="'+f+'">'+name+'</option>').join("");
$("scenario").onchange=()=>$("scenariohelp").textContent=faults[$("scenario").value][1];$("scenario").onchange();
$("unit").onchange=e=>{selected=e.target.value;recovery()};
$("inject").onclick=()=>act("fault",{bird:$("unit").value,fault:$("scenario").value});
function recovery(){
 $("inject").disabled=!state.running;
 $("clearance").disabled=state.running; if(state.running)$("clearance").checked=!!state.assumeClearance;
 $("evidence").innerHTML='<table><thead><tr>'+["Telescope","State","Mount","Tracking","Shutter","Dome","Weather","Shutdown"].map(t=>"<th>"+t+"</th>").join("")+'</tr></thead><tbody>'+birds.map(b=>{
 const u=state.units[b];return '<tr><td style="color:'+colors[b]+'">'+title(b)+'</td><td><span class="tag '+tone(u)+'">'+esc(u.phase)+'</span></td>'+[u.mount,val(u.tracking),u.shutter,u.dome,u.weather,u.closedVerified?"Verified in sim":u.error?"Unconfirmed":"—"].map(v=>'<td>'+esc(v)+'</td>').join("")+"</tr>"}).join("")+"</tbody></table>";
 const u=state.units[selected];
 $("why").innerHTML="<p>"+esc(u.error||u.warn||u.lastAction||"Start the example, then inject a fault during science.")+"</p>"+(u.error?'<p>For real equipment, verify mount position, tracking, shutter clearance and camera ownership independently. A simulation reset cannot recover hardware.</p>':"");
 events("recoverylog",state.events.filter(e=>e.unit==="ARRAY"||e.unit===selected).slice(0,9))
}
async function report(file){
 if(!file)return;
 $("filenames").textContent=file.name;
 try{if(file.size>16000000)throw Error("File exceeds 16 MB.");
 const r=await request("report",{text:await file.text()});
 $("report").innerHTML="<h2>"+esc(r.title)+'</h2><div class="well">'+esc(r.summary)+'</div>'+Object.entries(r.items).map(([k,v])=>'<div class="lineitem"><span>'+esc(k)+'</span><b>'+esc(v)+'</b></div>').join("")}
 catch(e){$("report").textContent=e.message}
}
$("chooseFile").onclick=()=>$("reportFile").click();
$("reportFile").onchange=e=>{report(e.target.files[0]);e.target.value=""};
$("drop").ondragover=e=>{e.preventDefault();$("drop").classList.add("drag")};
$("drop").ondragleave=()=>$("drop").classList.remove("drag");
$("drop").ondrop=e=>{e.preventDefault();$("drop").classList.remove("drag");report(e.dataTransfer.files[0])};
document.addEventListener("click",async e=>{
 let b=e.target.closest("button");if(!b||b.disabled)return;const d=b.dataset;
 if(d.view)navigate(d.view);
 if(d.bird){selected=d.bird;draw()}
 if(d.act){if(d.act==="example"&&!confirm("Replace the current plan with the example?"))return;
 if(await act(d.act)&&["reset","example"].includes(d.act))cancelEdit()}
 if(d.edit!==undefined)edit(+d.edit);
 if(d.remove!==undefined&&confirm("Remove this observation?")&&await act("remove",{index:+d.remove}))cancelEdit();
});
window.addEventListener("resize",()=>{if(state)draw()});
navigate("overview");refresh();let polling=false;
setInterval(async()=>{if(!polling){polling=true;try{await refresh()}finally{polling=false}}},620);

