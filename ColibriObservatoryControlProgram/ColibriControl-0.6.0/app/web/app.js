'use strict';
const $=id=>document.getElementById(id), B=['GREENBIRD','REDBIRD','BLUEBIRD'];
if(location.hash){sessionStorage.setItem('session',location.hash.slice(1));history.replaceState(null,'','/')}
const token=sessionStorage.getItem('session')||'';
let state,live,series={},archive=null,tab='overview',bird='',range=6,focused='all',clock=0,old=0,toastTimer,charts=[],configKey='',revision=0;
const esc=v=>String(v??'—').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const num=(v,n=1,unit='')=>Number.isFinite(v)?v.toFixed(n)+unit:'—';
const bool=v=>v===true?'Yes':v===false?'No':'Unknown';
const stamp=(v,full=false)=>v&&Number.isFinite(v)&&v>0&&v<4200000000?new Date(v*1000).toISOString().slice(full?0:11,19).replace('T',' '):'—';
const age=t=>!t?'—':state.now<t-5?'Future':state.now-t>86400?num((state.now-t)/86400,1,' d'):state.now-t>3600?num((state.now-t)/3600,1,' h'):state.now-t>119?num((state.now-t)/60,0,' min'):Math.max(0,Math.floor(state.now-t))+' s';
const kv=(k,v,cls='')=>`<div class="kv"><span>${esc(k)}</span><span class="${cls}">${esc(v)}</span></div>`;
const metric=(k,v,cls='')=>`<div><small>${esc(k)}</small><strong class="${cls}">${esc(v)}</strong></div>`;
const tile=(k,v,color='')=>`<div><small>${esc(k)}</small><div class="big ${color}">${esc(v)}</div></div>`;
const tag=(t,c='')=>`<span class="tag ${c}">${esc(t)}</span>`;
const empty=t=>`<div class="empty">${esc(t)}</div>`;
const name=b=>`<span class="birdname ${b}"><i class="dot"></i>${b}</span>`;
function toast(t,e=false){$('toast').textContent=t;$('toast').className=e?'error':'';$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,8000)}
async function api(path,body){
 const options={headers:{'X-Colibri':token},signal:AbortSignal.timeout(6500)};
 if(body){options.method='POST';options.headers['Content-Type']='application/json';options.body=JSON.stringify(body)}
 const res=await fetch(path,options),data=await res.json();
 if(!res.ok)throw Error(data.error||'Local session unavailable. Press B then Enter in the launcher.');
 return body?data.value:data;
}
function post(action,q={}){if(archive)throw Error('Return to the live dashboard before editing.');return api('/local',{action,...q})}
function download(filename,data){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}
function title(t,extra=''){
 const root=archive?'Saved report':state.local?'Station  /  '+state.local:'Array  /  Elginfield';
 $('intro').innerHTML=`<div class="row"><div><div class="eyebrow">${esc(root)} &nbsp; · &nbsp; MONITOR ONLY</div><h1>${t}</h1></div><div class="actions">${extra}</div></div>`;
}
const choices=()=>Object.keys(state.peers);
function selector(){
 return choices().length>1?`<select aria-label="Telescope" id="bird">${choices().map(b=>`<option ${b===bird?'selected':''}>${b}</option>`).join('')}</select>`:name(bird)
}
const times=()=>`<div class="seg">${[1/12,1,6,24].map(n=>`<button class="${range===n?'on':''}" data-range="${n}">${n<1?'5 min':n+' h'}</button>`).join('')}</div>`;
function art(){
 return `<svg viewBox="0 0 150 112" fill="none" stroke="currentColor" aria-hidden="true">
 <circle cx="80" cy="64" r="46" opacity=".09" fill="currentColor"/><path d="M11 92h130M24 97h95M41 102h57" opacity=".28"/>
 <g stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M36 91V65c0-23 17-42 40-42s41 19 41 42v26z" opacity=".7"/>
 <path d="M39 91V66q1-37 38-43c-16 9-20 25-20 43v25M4 67h132M36 72h81M96 66c0-23-8-38-19-43" opacity=".48"/>
 <path d="m72 58-7-12 38-22 7 12zM104 25l9-5 5 9-9 5M62 51l6 10m11-22 7 11m-5 5 7 12" stroke-width="2.5"/>
 <path d="M62 76h13v11H62zm48-59h8m-4-4v8M24 36h10m-5-5v10M47 14h4m-2-2v4M127 45h6m-3-3v6" opacity=".75"/>
 <path d="M15 61a62 62 0 0 1 90-51" stroke-dasharray="1 6" opacity=".38"/></g></svg>`
}
function mount(e){
 if(!e?.source)return 'Unknown';
 if(e.mount===false)return 'Disconnected';
 if(e.mount!==true)return 'Unknown';
 if(e.slewing===true)return 'Slewing';
 if(e.tracking===true)return 'Tracking';
 if(e.atPark===true)return 'Parked';
 return e.atPark===false?'Unparked':'Unknown';
}
const shutter=e=>['Open','Closed','Opening','Closing','Error'][e?.shutter]||'Unknown';
const alertText=c=>c?.state!=='recent'?'Unavailable':c.alert===1?'Alert 1':'Alert 0';
function card(b,p){
 const v=p.value,e=v?.eq,c=v?.wx.current,field=v?.run?.fields?.at(-1),paired=!!(p.config||p.setupError);
 const label=archive?(v?'Saved':'No record'):v?(state.local?'Local':'Linked'):p.error||p.setupError?'Offline':paired?'Connecting':'Unpaired';
 const primary=v?(e.source?(e.mount==null&&e.dome===true?'Dome only':mount(e)):field?.name||'File monitor'):archive?'No data':paired?'No reply':'Set up link';
 const more=v?(e.source?e.source+' · '+age(e.t)+' old':field?'Last field in log':'Equipment unknown'):p.error||p.setupError||(!archive?'Waiting for a station profile':'');
 return `<section class="bird tile ${b}"><div class="row">${name(b)}<span class="status ${v?'good':paired?'warn':''}">${label}</span></div>
 <div class="portrait"><div><div class="eyebrow">${v?(e.source?'Equipment':field?'RunColibri':'Station'):'Connection'}</div><div class="big">${esc(primary)}</div><small>${esc(more)}</small></div>${art()}</div>
 <div class="metrics">${metric('Shutter',v?shutter(e):'—',e?.shutter===4?'bad':e?.shutter===0?'warn':'')}${metric('Dome azimuth',num(e?.domeAz,1,'°'))}${metric('WeatherPlot',v?alertText(c):'—',c?.alert===1?'bad':'')}${metric('D drive free',num(v?.disk,2,' TiB'))}</div>
 ${v?.observer?`<div class="mini mb"><span>Mount <b>${esc(e.mount===true?mount(e):e.mount===false?'Offline':'Unknown')}</b></span><span>Dome <b>${e.dome===true?e.rotating===true?'Moving':e.rotating===false?'Still':'Linked':e.dome===false?'Offline':'Unknown'}</b></span><span>ACP weather <b class="${e.safe===false?'bad':''}">${e.safe===true?'Safe':e.safe===false?'Unsafe':'Unknown'}</b></span></div>`:''}
 <div class="row">${v?tag(v.issues.length?v.issues.length+(v.issues.length===1?' notice':' notices'):'No file warnings',v.issues.length?'warn':''):`<small>${p.last?'Last reply '+stamp(p.last)+' UTC':'No live readings'}</small>`}
 <button class="link" data-bird="${b}" data-page="${v||archive?'equipment':'setup'}">${v||archive?'Details':'Connections'} →</button></div></section>`
}
function events(max=160){
 let rows=state.events.filter(e=>max<160||focused==='all'||e.bird===focused).slice(0,max);
 return rows.map(e=>`<div class="log"><div class="mono">${stamp(e.t)}<br><small>${stamp(e.t,true).slice(5,10)}</small></div><div><strong class="${esc(e.bird)}"><span class="birdname ${esc(e.bird)}">${esc(e.bird)} &middot; ${esc(e.kind)}</span></strong><p>${esc(e.text)}</p></div></div>`).join('')||empty('Changes appear here as stations report.')
}
function graph(rows,index,unit,color,large=false,from=state.now-range*3600,to=state.now,gap=125){
 const data=rows.filter(r=>r[0]>=from&&r[0]<=to+5);
 if(!data.some(r=>Number.isFinite(r[index])))return empty('No measurements in this window.');
 const id='plot'+charts.length;charts.push({id,data,index,unit,color,from,to,gap});
 return `<div class="plot ${large?'large':''}"><canvas id="${id}" aria-label="UTC history"></canvas><div class="tip" hidden></div></div>`
}
function draw(o){
 const {id,data,index,unit,color,from,to,gap}=o,cv=$(id);if(!cv)return;
 const box=cv.getBoundingClientRect(),w=box.width,h=box.height,p=window.devicePixelRatio||1;
 if(w<100)return;
 cv.width=w*p;cv.height=h*p;
 const ctx=cv.getContext('2d');ctx.scale(p,p);
 const vals=data.map(r=>r[index]).filter(Number.isFinite),mi=Math.min(...vals),ma=Math.max(...vals),pad=Math.max(.15,(ma-mi)*.15);
 const a=mi-pad,b=ma+pad,x=t=>50+(w-74)*(t-from)/(to-from),y=v=>10+(h-42)*(b-v)/(b-a);
 ctx.font='12px Consolas, monospace';ctx.lineWidth=1;
 for(let j=0;j<4;j++){
  const v=a+(b-a)*j/3;ctx.fillStyle='#96aac1';ctx.textAlign='right';ctx.fillText(v.toFixed(1),42,y(v)+4);
  ctx.strokeStyle='#26364b';ctx.beginPath();ctx.moveTo(50,y(v));ctx.lineTo(w-24,y(v));ctx.stroke()
 }
 ctx.textAlign='center';let steps=w>480?5:3;
 for(let j=0;j<=steps;j++){const t=from+(to-from)*j/steps;ctx.fillText(stamp(t).slice(0,5),x(t),h-9)}
 let last=null;ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=1.8;ctx.lineJoin='round';
 for(const r of data){
  const t=r[0],v=r[index];if(!Number.isFinite(v)){last=null;continue}
  if(last&&t-last[0]<=gap){ctx.beginPath();ctx.moveTo(x(last[0]),y(last[index]));ctx.lineTo(x(t),y(v));ctx.stroke()}
  else {ctx.beginPath();ctx.arc(x(t),y(v),2.5,0,2*Math.PI);ctx.fill()}
  last=r
 }
 if(last){ctx.beginPath();ctx.arc(x(last[0]),y(last[index]),3,0,2*Math.PI);ctx.fill()}
 const tip=cv.nextElementSibling;
 cv.onpointermove=e=>{
  const r=data.reduce((q,r)=>Math.abs(x(r[0])-e.offsetX)<Math.abs(x(q[0])-e.offsetX)?r:q);
  tip.hidden=Math.abs(x(r[0])-e.offsetX)>20||!Number.isFinite(r[index]);
  tip.textContent=stamp(r[0])+' UTC  ·  '+r[index]+unit;
  tip.style.left=Math.max(0,Math.min(w-210,e.offsetX-85))+'px';tip.style.top='0'
 };cv.onpointerleave=()=>tip.hidden=true;
}
window.addEventListener('resize',()=>charts.forEach(draw));
function historyRows(){return (archive?.history||series)[bird]?.rows||[]}
function summary(){
 const v=state.peers[bird].value,wx=v?.wx,h=wx?.history,c=wx?.current;
 return `<section><div class="row"><h2>Weather station</h2>${selector()}</div>${!v?`<p>Showing the selected PC’s copy of the shared feed.</p>${empty('No station data. Connect this PC or open a saved report.')}`:
 `<div class="row">${tag(alertText(c),c.state!=='recent'?'warn':c.alert?'bad':'')}<small>WeatherPlot &nbsp;·&nbsp; ${age(c.t)} old &nbsp;·&nbsp; Cloud file ${esc(wx.cloud.state)}</small></div>
 <div class="strip">${tile('Outside',num(h.temp,1,' °C'))}${tile('Humidity',num(h.rh,0,'%'))}${tile('Polaris',num(h.mag,2))}${tile('Rain flag',c.rain)}</div>
 <div class="row"><span class="fine">Polaris magnitude &nbsp;·&nbsp; UTC</span>${times()}</div>${graph(historyRows(),3,' mag','#72dfd4')}
 <div class="row"><small>History ${esc(h.state)} &nbsp;·&nbsp; ${stamp(h.t)} UTC</small><button class="link" data-page="weather">Weather details →</button></div>`}</section>`
}
function overview(){
 title(state.local?'Station overview':'Array overview',archive?'':`<button id="open">Open report</button><button id="export" class="primary">Save report</button>`);
 const none=!choices().some(b=>state.peers[b].value),cards=choices().map(b=>card(b,state.peers[b])).join('');
 const recent=`<section><div class="row"><h2>Recent changes</h2><button class="link" data-page="events">All events →</button></div>${events(5)}</section>`;
 const site=`<div class="row mb"><div class="actions">${tag('Sun '+num(state.sun,1,'°'))}${tag('LST '+num(state.lst,2,' h'))}<small>Elginfield estimate</small></div><span class="fine">${choices().filter(b=>state.peers[b].value).length} / ${choices().length} ${archive?'in report':'reporting'} &nbsp; · &nbsp; ${stamp(state.now,true)} UTC</span></div>`;
 const reports=choices().map(b=>state.peers[b]?.value?.wx?.current).filter(c=>c?.state==='recent');
 const mismatch=reports.length>1&&new Set(reports.map(c=>c.alert)).size>1;
 const lag=reports.length>1&&Math.max(...reports.map(c=>c.t))-Math.min(...reports.map(c=>c.t))>60;
 const warning=mismatch?'Alert flags differ across station copies. Check the latest UTC readings on each PC.':lag?'Weather copies are over a minute apart. Check WeatherPlot and station clocks.':'';
 const startRead=state.local&&!archive&&state.peers[state.local]?.value?.observer?`<div class="row callout info mb"><span><strong>ACP readout · ${esc(state.peers[state.local].value.observer.state)}</strong> &nbsp; ${esc(state.peers[state.local].value.observer.message)}</span><button data-page="equipment" class="primary">Manage readout →</button></div>`:'';
 return site+startRead+(warning?`<div class="callout mb">${warning}</div>`:'')+(!archive&&none&&!state.local?`<div class="callout info row mb"><span>Start a station on a telescope PC. Pair it over your LAN or VPN, or bring back a saved report.</span><button data-page="setup" class="primary">Set up connections</button></div>`:'')+
 (state.local?`<div class="grid local"><div>${cards}<div class="mt">${recent}</div></div>${summary()}</div>`:
 `<div class="grid cards">${cards}</div><div class="grid split mt">${summary()}${recent}</div>`)
}

function weather(){
 title('Weather history',selector()+times());
 const v=state.peers[bird].value;
 if(!v)return empty('No readings from this station.');
 const {current:c,history:h,cloud:m,flags}=v.wx,rows=historyRows(),eq=v.eq,details=(archive?.history||series)[bird];
 const hdr=(t,s)=>`<div class="row"><h2>${t}</h2>${tag(s.state,s.state==='recent'?'good':'warn')}</div><p class="mb">${stamp(s.t,true)} UTC &nbsp;·&nbsp; Age ${age(s.t)}</p>`;
 let lines=`<div class="callout ${flags.length?'':'info'} mb">${flags.length?flags.map(esc).join(' &nbsp;·&nbsp; '):'No file warnings'}<br>Three PCs can share one weather station. Alert 0 is never authorization to open.</div>
 <div class="grid cards"><section>${hdr('WeatherPlot',c)}${kv('Alert flag',c.alert,c.alert?'bad':'')}${kv('Rain flag',c.rain)}${kv('Cloud flag',c.cloud)}${kv('Observatory reading',c.obs)}${kv('ACP Weather.Safe',eq.source==='ACP'?(eq.safe===true?'True':eq.safe===false?'False':'Unknown'):'No sample')}</section>
 <section>${hdr('Station history',h)}${kv('Outside',num(h.temp,1,' °C'))}${kv('Humidity',num(h.rh,0,'%'))}${kv('Polaris magnitude',h.mag===null?'Unavailable':num(h.mag,2))}${kv('Mean wind / rain (raw)',num(h.wind,1)+' / '+num(h.rain,1))}${kv('Logged alert',h.alert)}</section>
 <section>${hdr('Cloud file',m)}${kv('Last sky',num(m.sky,2,' °C'))}${kv('Last ground',num(m.ground,2,' °C'))}${kv('Last difference',num(m.delta,2,' °C'))}<p class="tight">WeatherPlot can reuse an old cloud file. Confirm whether the sensor was retired before relying on its temperature fallback.</p></section></div>`;
 const chartsData=[['Polaris magnitude',3,' mag','#c3afff'],['Outdoor temperature',1,' °C','#6ee4cc'],['Relative humidity',2,'%','#87bbfc'],['Mean wind',4,' raw','#ffc175'],['Rain reading',5,' raw','#79baff'],['Logged alert',6,'','#fe898d']];
 lines+=`<div class="row mt"><p>UTC · Hover for values. Breaks mark missing readings or gaps over 125 s.</p><button id="csv">Save plotted rows</button></div>
 <p class="tight">History read ${stamp(details?.t)} UTC · ${esc(details?.rejected)} malformed rows skipped · ${esc(details?.failures)} file read errors.</p>
 <div class="grid two mt">${chartsData.map(([t,i,u,color])=>`<section><h2>${t}</h2>${graph(rows,i,u,color,true)}</section>`).join('')}</div>`;
 return lines
}
function readbackReview(v){
 const r=v.readback;
 if(!r||v.eq?.observer)return '';
 const label=archive?'Saved':r.state==='Sampling'&&state.now-r.last>10?'Expired':r.state;
 return `<section class="mt"><div class="row"><h2>ACP readback history</h2>${tag(label)}</div>
 <p class="tight">${stamp(r.start,true)} – ${stamp(r.last)} UTC · ${esc(r.count)} distinct samples observed by this station</p>
 <div class="grid two mt"><div>${kv('Park 2 geometry with tracking off',r.park2+' / '+r.count)}${kv('Shutter closed and dome still',r.closed+' / '+r.count)}${kv('Longest run matching both',r.longest)}</div>
 <div>${kv('ACP weather unsafe',r.unsafe,r.unsafe?'bad':'')}${kv('Weather unknown',r.unknownWeather)}${kv('Gaps over 5 seconds',r.gaps)}</div></div>
 <p class="tight">These counts describe earlier samples. They cannot establish current clearance or authorize a connection.${!archive&&state.local&&label==='Sampling'?' Type S then Enter in the station window to finish this readback.':''}</p></section>`
}
let desiredFeed='both';
function liveBox(v){
 const o=v.observer;if(!o)return '';
 const local=!!state.local&&!archive,active=o.busy;
 const trace=v.trace,disabled=!!v.driverWindow||trace?.active;
 const fresh=!!v.eq?.observer;
 const label=archive?'Historical':o.state==='Live'&&!fresh?'Expired':o.state;
 const actions=local?`<div class="actions observer-actions">
 ${active?'<button data-watch="end">Stop readout</button>':`<button class="primary" data-watch="active" ${disabled?'disabled':''}>Start readout</button><button data-watch="assist" ${disabled?'disabled':''}>Link once</button>`}
 </div>`:'';
 const options=[['both','Both'],['mount','Mount only'],['dome','Dome only']];
 const controls=local?`<div class="seg" aria-label="Readout feeds">${options.map(([key,l])=>`<button data-feed="${key}" aria-pressed="${key===(active?o.mode:desiredFeed)}" class="${key===(active?o.mode:desiredFeed)?'on':''}" ${disabled||active&&!fresh?'disabled':''}>${l}</button>`).join('')}</div>`:'';
 const path=o.entry==='assist'?'One-time link':'Active objects';
 const problem=label==='Expired'?'Sample expired. Check ACP locally.':o.message;
 return `<section class="observer mb">
 <div class="row"><div class="actions"><h2>ACP readout</h2>${tag(label,label==='Live'?'good':['Unavailable','Expired','Partial'].includes(label)?'warn':'')}</div>${actions}</div>
 <div class="row"><div><p class="fine">${esc(problem)}</p>
 <p class="tight">${esc(path)} · ${esc(o.count)} samples · ${o.last?'Last '+stamp(o.last)+' UTC':'No sample yet'} · ${esc(v.build)}</p></div>${controls}</div>
 ${local&&!active?`<p class="tight">Start readout looks for running ACP objects. If unavailable, choose Link once, wait for Waiting, then run <code>ACP\\LinkOnce.js</code> in the idle ACP console. Leave all hardware connections unchanged.</p>`:''}
 ${local&&state.winCOM===false?`<div class="callout mt">Continuous readout needs pywin32 in this station’s Python. If approved, run in PowerShell and restart only the Colibri station.<br><code>&amp; '${esc((state.python||'python').replaceAll("'","''"))}' -m pip install pywin32</code><br>File monitoring still works.</div>`:''}
 ${o.registered?.length?`<p class="tight">Registered · ${o.registered.map(esc).join(', ')} &nbsp; / &nbsp; Active objects · ${o.running?.map(esc).join(', ')||'None found'}</p>`:''}
 ${local&&bird==='GREENBIRD'?'<p class="tight warn">Greenbird · Tracking on unpark was enabled at commissioning. Direct mount tests are locked.</p>':''}
 <p class="tight">${local?'Feed selection changes property reads only. Stop readout releases this reader.':'Manage the readout locally on '+esc(bird)+'.'} No motion controls or automatic protection.</p>
 </section>`
}
function domeBox(v){
 if(!v.observer)return '';
 const r=v.trace;
 const now=v.eq?.observer;
 const record=!!state.local&&!archive;
 const flag=now?(v.holds||[]):['Waiting for continuous ACP telemetry'];
 const label=archive?'Historical':r?.active?'Recording':r?.phase||'Idle';
 const action=r?.active?'<button data-watch="finish">Finish recording</button>':`<button data-watch="record" ${now&&v.eq.dome===true&&v.eq.mount===true?'':'disabled'}>Record readback</button>`;
 const heads=flag.length?flag.map(esc).join(' · '):'No current readback flags. Local inspection still required.';
 const fields=r?`<div class="strip compact">${tile('Samples',r.count)}${tile('First azimuth',num(r.firstAz,1,'°'))}${tile('Last azimuth',num(r.lastAz,1,'°'))}${tile('Net change',num(r.offset,1,'°'))}${tile('Total travel',num(r.travel,1,'°'))}${tile('Settled samples',r.settled)}</div>
 <p class="tight">${stamp(r.start,true)} UTC · ${esc(r.phase)} · ${esc(r.reason||'Up to three minutes')}</p>
 ${r.notes?.length?`<p class="warn tight">${r.notes.map(esc).join(' · ')}</p>`:''}
 ${!r.active?`<p class="tight">${r.saveError?'Recording could not be saved.':'Station record · '+esc(r.file)}</p>`:''}`:'';
 return `<section class="mt"><div class="row"><div class="actions"><h2>Closed-shutter recording</h2>${tag(label,r?.active?'blue':'')}</div>${record?action:''}</div>
 <p class="fine">Records the mount, shutter and dome azimuth for up to three minutes. It cannot rotate or stop the dome. A stationary test is useful.</p>
 <p class="tight ${flag.length?'warn':''}">${heads}</p>${fields}</section>`
}
function apBox(v){
 if(!v.apLogs?.length)return '';
 return `<section class="mt"><div class="row"><h2>Mount driver history</h2>${tag('Log excerpts')}</div><p class="mb">First values and changes in file order. Each row starts a separate log. Its modification time and property mentions cannot establish what triggered a change.</p>
 ${v.apLogs.map(x=>`<div class="filetrace"><small>${stamp(x.t,true)} UTC</small><div class="actions">${x.rows.map(a=>`<span class="logchip"><small>${esc(a.clock||'#'+a.row)}</small> ${esc(a.field)} ${a.before===null?'':bool(a.before)+' → '}${bool(a.value)}</span>`).join('')||'No recognized state entries'}</div></div>`).join('')}
 <p class="tight">Up to 18 entries per tail. Times on the chips follow the original log clock. # indicates a row number.</p></section>`
}

function equipment(){
 title('Equipment & observing log',selector());
 const v=state.peers[bird].value;
 if(!v)return empty('This station has no current sample.');
 const e=v.eq,run=v.run;
 const match=e.atPark===true&&e.slewing===false&&e.tracking===false&&Number.isFinite(e.alt)&&Math.abs(e.alt)<=2&&Number.isFinite(e.az)&&Math.abs(e.az-90)<=2;
 return `${liveBox(v)}<div class="callout info mb">${e.source?esc(e.source)+' · '+stamp(e.t,true)+' UTC · '+esc(e.status)+(e.inferred?' · Dome link inferred from properties':''):'Passive file monitoring. Live mount and dome values require a recent ACP or local driver sample.'} Equipment readings expire. A Park 2 match is a geometry estimate only.</div>
 <div class="grid cards"><section><div class="row"><h2>Astro-Physics</h2>${tag(mount(e))}</div>
 ${kv('At park',bool(e.atPark))}${kv('Park 2 estimate',match?'Consistent':'Unconfirmed')}${kv('Tracking',bool(e.tracking))}${kv('Slewing',bool(e.slewing))}
 ${kv('Altitude / azimuth',num(e.alt,2,'°')+' / '+num(e.az,2,'°'))}${kv('RA / Dec',num(e.ra,5,' h')+' / '+num(e.dec,4,'°'))}${kv('Pier side code',e.pier)}</section>
 <section><div class="row"><h2>MaxDome II</h2>${tag(shutter(e),e.shutter===4?'bad':'')}</div>
 ${kv('Azimuth',num(e.domeAz,2,'°'))}${kv('Rotating',bool(e.rotating))}${kv('At home',bool(e.home))}${kv('At park',bool(e.domePark))}
 ${kv('Slaved',bool(e.slaved))}${kv('Can change slaving',bool(e.canSlave))}${kv('Azimuth capability',bool(e.canRotate))}</section>
 <section><div class="row"><h2>Station</h2>${tag(archive?'Saved':'Recent')}</div>${kv('Sample UTC',stamp(v.t))}${kv('Free space on D',num(v.disk,2,' TiB'))}${kv('ACP weather connected',bool(e.weatherConnected))}${kv('ACP weather available',bool(e.available))}${kv('ACP Weather.Safe',bool(e.safe),e.safe===false?'bad':'')}${kv('Camera connected in ACP',bool(e.cameraConnected))}<p class="tight">ACP camera state does not establish ColibriGrab activity.</p></section></div>
 ${domeBox(v)}
 ${readbackReview(v)}
 ${apBox(v)}
 <section class="mt"><div class="row"><h2>RunColibri field history</h2><small>Last log write &nbsp; ${stamp(run?.modified,true)} UTC</small></div>
 ${run?.fields?.length?`<div class="scroll"><table><thead><tr><th>Field</th><th>Logged UTC</th><th>Target alt / az</th><th>Pointing errors (arcsec)</th></tr></thead><tbody>${[...run.fields].reverse().map(f=>`<tr><td>${esc(f.name)}</td><td>${stamp(f.t,true)}</td><td>${f.altaz?f.altaz.map(n=>num(n,2,'°')).join(' / '):'—'}</td><td>${f.errors.map(n=>num(n,1)).join(' → ')||'—'}</td></tr>`).join('')}</tbody></table></div>`:empty('No matching field entries available.')}
 <p class="tight">Up to eight field entries from the latest *-ACP.log tail. Historical targets do not indicate where the telescope is pointing now.</p></section>
 <section class="mt"><h2 class="mb">Registered drivers</h2>${Object.entries(v.inventory).map(([k,x])=>kv(k,x)).join('')}<p class="mt">A registry entry does not confirm a hardware connection.</p></section>`
}
function setup(){
 title('Station connections',`<button id="folder">Open ${state.local?'station':'transfer'} folder</button>`);
 let ip=state.ips.length===1?state.ips[0]:'';
 let info=`<div class="callout info mb">This PC &nbsp;·&nbsp; ${state.ips.map(esc).join(' · ')||'No LAN address detected'}. Use a private IPv4 address reachable over the site LAN or VPN. AnyDesk alone does not link the dashboards.</div>`;
 const cards=choices().map(b=>{
  const p=state.peers[b],d=p.config;
  return `<section><div class="row">${name(b)}${tag(state.local?(state.listening?'Listening':'Local only'):d?'Profile saved':'Unpaired',d?'good':'')}</div>
  ${p.setupError?`<p class="bad mb">${esc(p.setupError)}</p>`:''}
  ${kv('Station TCP port',p.port)}${d?kv('Station PC',d.address)+kv('Laptop',d.console)+kv('Pairing ID',d.code)+kv('Renew by (UTC)',stamp(d.expires,true).slice(0,10),d.expires<state.now+2592000?'warn':''):''}
  ${!state.local?`<div class="mt"><label>Laptop IPv4<input id="pc${b}" placeholder="Private laptop IP" value="${esc(d?.console||ip)}"></label>
  <label class="tight">${b} IPv4<input id="ip${b}" placeholder="Telescope PC IP" value="${esc(d?.address||'')}"></label>
  <button class="mt primary" data-create="${b}">${d?'Replace':'Create'} pairing file</button></div>`:
  `<div class="mt"><label>Import this station’s .colibri file<input type="file" id="install" accept=".colibri"></label></div>`}
  ${d||p.setupError?`<button class="mt" data-forget="${b}">Forget locally</button>`:''}</section>`
 }).join('');
 if(state.local)return info+`<div class="grid two">${cards}<section><h2>Link this station to your laptop</h2><ol><li>Use Start-Control on the laptop to create this station’s file.</li><li>Transfer it privately. Choose the file here and verify the addresses and pairing ID before importing.</li><li>Compare the IDs. When the laptop shows Linked, delete the transfer copies. Keep the app’s local profile.</li></ol><p>No pairing is needed to read local files. Use Save report on Overview for offline review.</p></section></div>`;
 return info+(!state.crypto?`<div class="callout mb">The laptop needs the cryptography package to create profiles. In PowerShell run <code>&amp; '${esc(state.python)}' -m pip install cryptography</code> and restart the application.</div>`:'')+
 `<div class="grid cards">${cards}</div>
 <section class="mt"><h2>One-time pairing per telescope</h2><ol>
 <li>On the telescope PC, run Start-Station and open Connections. Copy its PC address above. Use the laptop’s address as the station will see it.</li>
 <li>Create a pairing file. Use Open transfer folder to find <code>${esc(state.transfer)}</code>.</li>
 <li>Transfer only the matching .colibri file privately. In the station dashboard, choose it and verify the pairing ID. Delete both transfer copies after linking.</li>
 <li>Keep both launchers running. Each station uses a separate certificate and accepts read requests only from its paired address. Pair again after an address change or before expiry.</li></ol>
 <p>If a station stays offline, check routing, Windows firewall policy, matching IDs and both PC clocks. Never forward these ports to the internet. Replacing a profile only changes this PC until the new file is imported at the station.</p></section>`
}
function plansPage(){
 title('Target planner',`<button id="savejobs">Save plan file</button><button id="importjobs">Open plan</button><input type="file" hidden accept=".json" id="jobsFile">`);
 return `<div class="callout info mb">Planning only &nbsp;·&nbsp; J2000 estimates for Elginfield at one-minute intervals. These plans cannot move a telescope, start a run or determine safety.</div>
 <div class="grid two"><section><div class="row"><h2>New assignment</h2>${tag('UTC')}</div>
 <div class="groups">${B.map(b=>`<label class="birdname ${b}"><input type="checkbox" name="bird" value="${b}" ${bird===b?'checked':''}>${b}</label>`).join('')}</div>
 <div class="fields"><label>Target name<input id="target" maxlength="64" placeholder="Field name"></label>
 <label>Program<select id="kind"><option value="single">Single target</option><option value="survey">Survey</option><option value="occultation">Occultation</option><option value="opposition">Anti-solar</option></select></label>
 <label>RA · hh:mm:ss or degrees<input id="ra" placeholder="hh:mm:ss"></label>
 <label>Dec · ±dd:mm:ss or degrees<input id="dec" placeholder="+dd:mm:ss"></label>
 <label>Start UTC<input type="datetime-local" step="1" id="start" value="${new Date((state.now+600)*1000).toISOString().slice(0,19)}"></label>
 <label>Science minutes<input type="number" id="runs" min="1" max="900" value="30"></label>
 <label id="eventLabel" hidden>Event UTC<input step="1" type="datetime-local" id="event"></label></div>
 <div class="actions"><button id="preview">Check target</button><button class="primary" id="add">Add to plan</button></div>
 <details><summary>Import a RunColibri scheduler block</summary><p>Include the header and both SCHEDULE markers. Uses selected telescopes and replaces the local list after confirmation.</p><textarea id="schedule" rows="5"></textarea><label>Night end UTC<input type="datetime-local" id="end" step="1"></label><button class="mt" id="importSched">Review schedule</button></details></section>
 <section><h2>Visibility estimate</h2><div id="check">${empty('Enter a target to plot altitude over your planned observing window.')}</div><p class="tight">Flags use the 10° site altitude, 15° Moon separation and −18° Sun planning limits. Anti-solar runs use 20°–85° altitude and a fixed opposition position at the start. No pier, obstruction, clock, weather or shutter checks.</p></section></div>
 <section class="mt"><div class="row"><h2>Local assignments</h2><button id="clear">Clear plan</button></div><div id="assignments"></div></section>`
}
function preview(result){
 const r=result[0],j=r.job;
 charts=[];
 $('check').innerHTML=`<div class="strip compact">${tile('Start alt',num(r.alt,1,'°'))}${tile('Start az',num(r.az,1,'°'))}${tile('Min Moon gap',num(r.moon,1,'°'))}</div>
 <p class="mt">Target altitude · UTC</p>${graph(r.curve,1,'°','#6ee4cc',false,r.curve[0][0],r.curve.at(-1)[0])}
 <p>RA ${num(j.ra,4,'°')} &nbsp; Dec ${num(j.dec,4,'°')} &nbsp;·&nbsp; ${num(r.size/2**30,1,' GiB per PC')}</p>
 <p class="warn">${esc(r.holds.join(' · ')||'No planning flags. Equipment clearance unknown.')}</p>`;
 charts.forEach(draw)
}
function newJob(){
 const val=k=>$(k).value.trim();
 return {name:val('target'),kind:val('kind'),ra:val('ra'),dec:val('dec'),start:val('start')+'Z',runs:val('runs'),birds:assignment(),event:val('event')+'Z'}
}
function assignment(){return [...document.querySelectorAll('[name=bird]:checked')].map(el=>el.value)}
let jobs=[],audit=null;
async function updateJobs(list,save=false){
 const data=list.length?await post('preview',{jobs:list}):[];
 if(save)await post('save',{jobs:list});
 jobs=data.map(r=>r.job);
 if(!$('assignments'))return;
 $('assignments').innerHTML=!data.length?empty('No assignments saved on this computer.'):
 `<div class="strip compact">${B.map(b=>tile(b,num(data.reduce((n,r)=>n+(r.job.birds.includes(b)?r.size:0),0)/2**40,2,' TiB'))).join('')}</div>
 <div class="scroll"><table><thead><tr><th>Target</th><th>Telescopes</th><th>Start UTC</th><th>Min</th><th>Min alt</th><th>Flags</th><th></th></tr></thead><tbody>
 ${data.map(({job:j,holds,minAlt},i)=>`<tr><td>${esc(j.name)}</td><td>${j.birds.join(', ')}</td><td>${esc(j.start)}</td><td>${j.runs}</td><td>${num(minAlt,1,'°')}</td><td class="warn">${esc(holds.join(' · ')||'—')}</td><td><button data-remove="${i}">Remove</button></td></tr>`).join('')}</tbody></table></div><p class="mt">Estimated storage per PC assumes 2,400 RCDs per science minute plus calibration frames, or 60 s FITS for anti-solar. Allow extra time for slews, acquisition and calibration. Saved locally.</p>`
}

function eventsPage(){
 title('Event history',`<select id="filter" aria-label="Filter events"><option value="all">All stations</option>${choices().map(b=>`<option ${focused===b?'selected':''}>${b}</option>`).join('')}</select>`);
 const inspection=archive?'':`<section class="mb"><div class="row"><h2>Review an earlier run</h2><button id="audit">Choose file</button></div><p>Open one dome recording, mount review, ACP survey, 0.4.1 inventory, direct monitor JSONL or PairedUTC CSV under 8 MB. This view stays separate from live readings.</p>
 ${audit?`<h3 class="mt">${esc(audit.title)}</h3><p class="warn mb">Historical records only. ${esc(audit.summary||'No current equipment state inferred.')}</p><div class="grid two">${Object.entries(audit.items).map(([k,v])=>kv(k,v)).join('')}</div>`:''}</section>`;
 return inspection+`<section><p class="mb">Last 160 changes observed by this application, in UTC. An entry records a status change or a newly seen log field, never a command acknowledgement.</p>${events()}</section>`
}
function present(force=false){
 if(!state)return;
 if(!choices().includes(bird))bird=choices().find(b=>state.peers[b].value)||choices()[0];
 $('banner').hidden=!archive&&!state.writeError;
 if(archive)$('banner').innerHTML=`Historical report &nbsp; · &nbsp; ${stamp(state.now,true)} UTC &nbsp; · &nbsp; All ages at capture &nbsp; <button id="back">Return to live</button>`;
 else if(state.writeError)$('banner').textContent='Event records cannot be saved on disk.';
 $('build').textContent='Colibri Control '+state.version+'  /  '+(archive?'Report':state.local||'Laptop');
 $('utc').textContent=stamp(state.now)+' UTC';
 document.querySelectorAll('nav button').forEach(el=>{
  el.classList.toggle('on',el.dataset.page===tab);
  el.disabled=!!archive&&['plans','setup'].includes(el.dataset.page)
 });
 if(!force&&tab==='plans')return;
 if(!force&&tab==='setup'){
   const k=JSON.stringify(choices().map(b=>[state.peers[b].config,state.peers[b].setupError]));
   if(k===configKey)return
 }
 if(tab==='setup')configKey=JSON.stringify(choices().map(b=>[state.peers[b].config,state.peers[b].setupError]));
 if(!force&&document.activeElement?.tagName==='SELECT'&&tab!=='setup'){
   if(!document.activeElement.dataset.since)document.activeElement.dataset.since=Date.now();
   if(Date.now()-Number(document.activeElement.dataset.since)<4000)return;
   document.activeElement.blur()
 }
 const focus=document.activeElement?.id;
 charts=[];
 $('content').innerHTML=({overview,weather,equipment,setup,plans:plansPage,events:eventsPage})[tab]();
 if(focus&&$(focus))$(focus).focus({preventScroll:true});
 charts.forEach(draw);
 if(tab==='plans')updateJobs(state.jobs).catch(e=>toast(e.message,true))
}
function page(name,b){
 if(archive&&['plans','setup'].includes(name))return;
 if(b)bird=b;
 tab=name;present(true);window.scrollTo(0,0)
}
async function refresh(force=false){
 const id=++revision;
 const latest=await api('/state');
 if(id!==revision)return;
 live=latest;
 if(!old||Date.now()-old>16000||force){
  const histories=await api('/history');
  if(id!==revision)return;
  series=histories;old=Date.now()
 }
 if(!archive){state=live;present(force);clock=Date.now()}
}
function guard(){
 if(archive||!clock||Date.now()-clock<9500)return;
 $('banner').hidden=false;$('banner').textContent='Local updates stopped. Readings withheld. Keep the launcher open or use B to reopen.';
 $('utc').textContent='Offline';
 if(tab!=='plans'&&tab!=='setup'){$('content').innerHTML=empty('Waiting for the local service.');$('intro').innerHTML=''}
}
async function cycle(){
 try{await refresh()}catch(e){if(!state)$('content').innerHTML=empty('Open the link from the launcher. Press B then Enter to reopen.')}
 guard();setTimeout(cycle,3000)
}
async function importFile(file,limit){
 if(!file||file.size>limit)throw Error('Select the correct file within the size limit.');
 return JSON.parse(await file.text())
}
function checkArchive(d){
 if(d.format!=='colibri.monitor.5'||!['0.5.0','0.5.1','0.6.0'].includes(d.state.version)||!Number.isFinite(d.state.now))throw Error('Select a saved 0.5.x or 0.6.0 monitor report.');
 const names=Object.keys(d.state.peers);
 if(!Array.isArray(d.state.events)||d.state.events.length>160||names.length===0||names.some(b=>!B.includes(b))||!d.state.events.every(e=>B.includes(e.bird)))throw Error('Unexpected station.');
 for(const b of names){
  const h=d.history[b]?.rows||[];
  if(h.length>3600||!h.every(r=>Array.isArray(r)&&r.length===7&&r.every(x=>x===null||Number.isFinite(x))))throw Error('Bad history rows.');
 }
}
function csv(){
 const rows=historyRows().filter(r=>r[0]>=state.now-range*3600&&r[0]<=state.now+5);
 if(!rows.length)return toast('No rows in this interval.');
 const data='unix_utc,outside_C,rh_percent,polaris_mag,wind_raw,rain_raw,alert\r\n'+rows.map(r=>r.join(',')).join('\r\n');
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'text/csv'}));a.download=bird+'-Weather.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}
document.addEventListener('change',async e=>{
 const el=e.target;
 try{
 if(el.id==='bird'){bird=el.value;el.blur();present(true)}
 if(el.id==='filter'){focused=el.value;el.blur();present(true)}
 if(el.id==='kind'){
  const anti=el.value==='opposition';$('ra').disabled=$('dec').disabled=anti;
  $('eventLabel').hidden=el.value!=='occultation'
 }
 if(el.id==='install'){
  const profile=await importFile(el.files[0],18000);el.value='';
  if(profile.role!=='station'||profile.bird!==state.local)throw Error('This pairing file belongs to another computer.');
  if(confirm(`Install profile ${profile.code} for ${profile.bird}?\nStation ${profile.address} · Laptop ${profile.console}\nUse only a trusted file from your laptop. This replaces the local pairing.`)){
   await post('install',{bird:state.local,profile});toast('Receiver started. Check the laptop for a verified connection.');await refresh(true)
  }
 }
 if(el.id==='openReport'){
  const d=await importFile(el.files[0],3500000);el.value='';checkArchive(d);
  archive=d;state=d.state;focused='all';bird='';if(d.origin)range=1/12;page('overview')
 }
 if(el.id==='auditFile'){
  const file=el.files[0];el.value='';
  if(!file||file.size>=8000000)throw Error('Choose one report under 8 MB.');
  audit=null;present(true);
  audit=await post('archive',{text:await file.text()});if(tab==='events')present(true)
 }
 if(el.id==='jobsFile'){
  const d=await importFile(el.files[0],160000);el.value='';
  if(!Array.isArray(d))throw Error('Select a target list.');
  if(confirm('Replace local assignments with this plan?'))await updateJobs(d,true)
 }
 }catch(err){
  if(el.id==='openReport'){archive=null;state=live;if(state)page('overview')}
  toast(err.message,true)
 }
});
let changingReadout=false;
document.addEventListener('click',async e=>{
 const el=e.target.closest('button');if(!el||!state)return;
 const {page:dest,bird:b,range:r,create,forget,remove}=el.dataset;
 try{
 if(dest)return page(dest,b);
 if(el.dataset.watch||el.dataset.feed){
   if(!state.local||archive||changingReadout)return;
   const o=state.peers[state.local]?.value?.observer;
   if(!o)return;
   const mode=el.dataset.feed||desiredFeed;
   if(el.dataset.feed&&!o.busy){desiredFeed=mode;return present(true)}
   const task=el.dataset.watch||'channels';
   if(task==='assist'&&!confirm('Open a 90 second local link request? Only use LinkOnce.js from this package in the idle ACP console.'))return;
   el.disabled=true;
   changingReadout=true;
   try{await post('readout',{bird:state.local,task,mode})}finally{changingReadout=false}
   if(el.dataset.feed)desiredFeed=mode;
   toast(task==='end'?'Ending readout':task==='record'?'Recording readback only':task==='finish'?'Recording ended':'Readout request accepted');
   await refresh(true);return
 }
 if(r){range=Number(r);return present(true)}
 if(create){
   if(state.peers[create].config&&!confirm('Replace the laptop profile? Transfer a new file to this station to reconnect.'))return;
   el.disabled=true;
   await post('pair',{bird:create,console:$('pc'+create).value,address:$('ip'+create).value});
   toast(create+'.colibri created. Open the transfer folder and copy this file privately.');await refresh(true)
 }
 if(forget&&confirm('Remove '+forget+' on this PC? Remove the matching profile on the other PC separately.')){
   await post('forget',{bird:forget});await refresh(true)
 }
 if(remove!==undefined)await updateJobs(jobs.filter((_,i)=>i!==Number(remove)),true);
 switch(el.id){
 case 'audit':$('auditFile').click();break;
 case 'folder':await post('folder');break;
 case 'open':$('openReport').click();break;
 case 'back':archive=null;state=live;focused='all';range=6;bird='';page('overview');guard();await refresh(true);break;
 case 'export':download((state.local||'Colibri')+'-'+Math.floor(state.now)+'.json',await api('/report'));break;
 case 'csv':csv();break;
 case 'preview':preview(await post('preview',{jobs:[newJob()]}));break;
 case 'add':await updateJobs([...jobs,newJob()],true);toast('Assignment saved locally.');break;
 case 'clear':if(confirm('Clear this computer’s saved target list?'))await updateJobs([],true);break;
 case 'savejobs':download('Colibri-Targets.json',jobs);break;
 case 'importjobs':$('jobsFile').click();break;
 case 'importSched':{
   if(!$('schedule').value.trim())throw Error('Paste a complete scheduler block.');
   const rows=await post('preview',{schedule:$('schedule').value,birds:assignment(),end:$('end').value+'Z'});
   if(confirm(`${rows.length} assignments parsed. Replace the local target list?`))await updateJobs(rows.map(r=>r.job),true);break
 }
 }
 }catch(err){toast(err.message,true)}finally{el.disabled=false}
});
setInterval(guard,900);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){guard();old=0}});
cycle();

