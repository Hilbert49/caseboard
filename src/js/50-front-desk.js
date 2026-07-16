// ═══════════ FRONT DESK CHECK-IN (sync/frontdesk.json) — v1.9 ═══════════
// Reception picks a client; the client's assigned monitor gets a desktop pop-up,
// an in-app banner, and a chime within one poll cycle (~25s — this file is polled
// on its own fast timer because the 5-minute broadcast cycle is way too slow for
// "somebody is standing at the window"). The monitor's Got-it click writes an ack
// back, so reception sees Waiting flip to Seen. Multi-writer file, same
// read-merge-write discipline as roster.json: union per entry id, ack/removal are
// the only mutations and both are sticky (earliest wins), removals are tombstones
// so a delete can't resurrect from another machine's copy.
const FD_FILE='frontdesk.json',FD_SEEN_KEY='ptm_fd_seen_v1';
const FD_KEEP_MS=20*60*60*1000;   // entries age out of the log after 20h
const FD_GONE_MS=60*60*1000;      // tombstones only need to outlive one poll on every machine
const FD_FRESH_MS=4*60*60*1000;   // never pop a notification for something >4h old
let fdEntries=[],fdPolling=false;
const fdOwnKids=new Set(); // entries this session created OR ack/removed — the lost-write heal re-publishes them
const fdAckSeen=new Set(); // v2.11.0 acks this session already announced (or made) — the poll's claim broadcast fires once per kid
const FD_CLAIM_FRESH_MS=3*60*1000; // announce a claim only while it's news — not on startup replay of old acks
// ── v2.9.1 lost-write heal, shared by every multi-writer event file (frontdesk, its log,
// the reported log, pages). Read-merge-write has no lock: two machines writing inside the
// same read→write window race, and the loser's new entry vanishes from the FILE while
// surviving only in the loser's memory — where nothing ever re-published it (polls are
// read-only). The roster already self-heals (localNewer → push-back); these files now do
// the equivalent: each store tracks what THIS session authored, and its poll/refresh
// re-writes when the remote copy is missing any of it (or lacks a local ack/tombstone,
// via the optional `changed` check). Prunes ids whose local entry has aged out.
function healNeeded(own,remoteEntries,idOf,localFind,changed){
  if(!own.size)return false;
  const by=Object.create(null);
  (remoteEntries||[]).forEach(r=>{const k=r&&idOf(r);if(k)by[k]=r;});
  let heal=false;
  own.forEach(id=>{
    const l=localFind(id);
    if(!l){own.delete(id);return;} // aged out locally — nothing left to heal
    const r=by[id];
    if(!r||(changed&&changed(l,r)))heal=true;
  });
  return heal;
}
function fdSeen(){try{const v=JSON.parse(LS.getItem(FD_SEEN_KEY)||'null');if(Array.isArray(v))return new Set(v.map(String));}catch(e){}return new Set();}
function fdSeenAdd(kid){const s=fdSeen();s.add(String(kid));LS.setItem(FD_SEEN_KEY,JSON.stringify([...s].slice(-400)));}
function fdValid(o){return o&&typeof o==='object'&&o.type==='ptm_frontdesk'&&Array.isArray(o.entries);}
async function fdRead(){
  if(!SyncFS.connected())return null;
  let raw=null;try{raw=await SyncFS.read(FD_FILE);}catch(e){return null;}
  if(raw==null)return null;
  try{const o=JSON.parse(raw);if(fdValid(o))return o;}catch(e){} // half-written file — skip, retry next poll
  return null;
}
function fdPrune(list){
  const now=Date.now();
  return list.filter(e=>{
    if(!e||!e.kid)return false;
    const t=Date.parse(e.ts||'');if(isNaN(t)||now-t>FD_KEEP_MS)return false;
    if(e.gone){const g=Date.parse(e.gone);if(!isNaN(g)&&now-g>FD_GONE_MS)return false;}
    return true;
  });
}
// Union by kid. Base fields are immutable after check-in; ack and gone are sticky.
function fdMerge(remoteEntries){
  const byId=Object.create(null);
  fdEntries.forEach(e=>{if(e&&e.kid)byId[e.kid]=e;});
  (remoteEntries||[]).forEach(r=>{
    if(!r||!r.kid)return;
    const l=byId[r.kid];
    if(!l){byId[r.kid]=r;return;}
    if(r.ack&&(!l.ack||String(r.ack.ts||'')<String(l.ack.ts||'')))l.ack=r.ack;
    if(r.gone&&(!l.gone||String(r.gone)<String(l.gone)))l.gone=r.gone;
  });
  fdEntries=fdPrune(Object.keys(byId).map(k=>byId[k])).sort((a,b)=>String(b.ts||'').localeCompare(String(a.ts||'')));
}
async function fdWrite(){
  if(!SyncFS.connected())return;
  try{const remote=await fdRead();if(remote)fdMerge(remote.entries);}catch(e){}
  const payload=JSON.stringify({type:'ptm_frontdesk',version:1,updatedAt:new Date().toISOString(),entries:fdPrune(fdEntries)},null,1);
  try{await SyncFS.write(FD_FILE,payload);}catch(e){console.warn('frontdesk write failed:',e);}
}
// Does this check-in belong on MY screen? Monitor names on the record may be a
// comma-separated list; a client with no assigned monitor falls to the supervisor.
function fdIsForMe(e){
  const id=tsIdentity(),me=syncNorm(id.name);
  if(!me)return false;
  const mon=String(e.monitor||'').trim();
  if(!mon)return true; // v2.0.3: unassigned client pings the whole team — first "Got it" claims it for everyone
  return mon.split(',').some(p=>syncNorm(p)===me);
}
// v2.7.0 routing: an IN-PERSON check-in banners on EVERYONE's screen (the client is
// physically in the building — the assigned monitor gets Got-it, the rest get an
// informational "X checking in with Y"). A PHONE check-in only reaches the assigned
// monitor. Reception never receives pop-ups — they create the entries.
function fdShouldNotify(e){
  if(tsIdentity().role==='reception')return false;
  if((e.method||'in-person')!=='phone')return true;
  return fdIsForMe(e);
}
// v2.11.0: an in-person arrival (incl. initials) is urgent — big banner, loud sound,
// anyone can claim. Phone check-ins keep the quieter assigned-monitor-only treatment.
function fdUrgent(e){return(e.method||'in-person')!=='phone';}
async function fdCheckIn(clientId,method){
  const id=tsIdentity();
  if(!id.name){notify('Set your name in Team Sync first, so the monitor sees who checked the client in.');return;}
  if(!SyncFS.connected()){notify('The shared folder isn\u2019t connected \u2014 check-ins can\u2019t reach the team until it is.');return;}
  const c=clients.find(x=>String(x.id)===String(clientId));
  if(!c)return;
  method=method==='phone'?'phone':'in-person';
  const noteEl=document.getElementById('fd-note-'+c.id);
  const note=String((noteEl&&noteEl.value)||'').trim().slice(0,300);
  const kid='fd'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  const e={kid,clientId:c.id,name:(c.first+' '+c.last).trim(),cmsId:c.cmsId||'',uds:!!c.uds,monitor:String(c.monitor||'').trim(),by:id.name,ts:new Date().toISOString(),ack:null,method,note,initial:!!c.initialPending};
  fdEntries.unshift(e);
  fdSeenAdd(kid); // never notify yourself for your own check-in
  fdOwnKids.add(kid);
  const inp=document.getElementById('fd-search');if(inp)inp.value='';
  fdRenderSearch();fdRenderLog();fdRenderExpected();updateNavBadges();
  toast(e.name+' checked in '+(method==='phone'?'by phone':'in person')+' \u2014 '
    +(method==='phone'
      ?(e.monitor?staffDisplayName(e.monitor)+' will be notified':'the whole team will be notified (no assigned monitor)')
      :'the whole team will see it'+(e.monitor?'; '+staffDisplayName(e.monitor)+' takes it':'')));
  await fdWrite();
  await fdLogAppend(e); // permanent check-in history (today/this-week view)
}
// v2.7.0: check in someone who is here for their INITIAL — not a roster client yet, so the
// entry rides the intake's iid and routes to the conductor. Reception's cue to hand over
// the intake paperwork travels on the flag.
async function fdCheckInIntake(iid){
  const id=tsIdentity();
  if(!id.name){notify('Set your name in Team Sync first, so the monitor sees who checked the client in.');return;}
  if(!SyncFS.connected()){notify('The shared folder isn’t connected — check-ins can’t reach the team until it is.');return;}
  const it=bcIntakes().find(x=>x.iid===iid);if(!it||!it.rec)return;
  const r=it.rec;
  const noteEl=document.getElementById('fd-note-i-'+iid);
  const note=String((noteEl&&noteEl.value)||'').trim().slice(0,300);
  const kid='fd'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  const e={kid,clientId:'',iid:it.iid,name:((r.first||'')+' '+(r.last||'')).trim(),cmsId:String(r.cmsId||''),uds:false,monitor:String(it.conductor||'').trim(),by:id.name,ts:new Date().toISOString(),ack:null,method:'in-person',note,initial:true};
  fdEntries.unshift(e);
  fdSeenAdd(kid);
  fdOwnKids.add(kid);
  const inp=document.getElementById('fd-search');if(inp)inp.value='';
  fdRenderSearch();fdRenderLog();fdRenderExpected();updateNavBadges();
  toast(e.name+' checked in for their initial meeting — hand them the intake paperwork; '+(e.monitor?staffDisplayName(e.monitor):'the team')+' will be notified.');
  await fdWrite();
  await fdLogAppend(e);
}
async function fdAck(kid){
  const id=tsIdentity();
  const e=fdEntries.find(x=>x.kid===kid);
  if(!e||e.ack)return;
  e.ack={by:id.name||'',ts:new Date().toISOString()};
  fdOwnKids.add(kid); // my ack must survive a write race too
  fdAckSeen.add(kid); // my own claim — the poll's claim broadcast must not re-announce it here
  if(fdUrgent(e))fdChimeClaim(); // audible confirmation on the claimer's machine too
  fdBannerRemove(kid);fdRenderLogIfActive();updateNavBadges();
  await fdWrite();
}
async function fdRemove(kid){
  const e=fdEntries.find(x=>x.kid===kid);
  if(!e)return;
  if(!(await confirmDialog({title:'Remove this check-in?',body:e.name,confirmLabel:'Remove',danger:true})))return;
  e.gone=new Date().toISOString();
  fdOwnKids.add(kid); // my tombstone must survive a write race too
  fdBannerRemove(kid);fdRenderLogIfActive();updateNavBadges();
  await fdWrite();
}

// ── v2.7.0 permanent check-in history (sync/frontdesk_log.json) ──
// Append-only mirror of every check-in. Unlike the active queue above it is never
// tombstoned by Remove and keeps 60 days — it powers the today / this-week view, so
// "who reported this week, by phone or in person" finally has a real answer.
const FDLOG_FILE='frontdesk_log.json',FDLOG_KEEP_MS=60*86400000;
let fdLogEntries=[];
const fdLogOwnKids=new Set(); // appends from this session — see healNeeded
function fdLogValid(o){return o&&typeof o==='object'&&o.type==='ptm_fdlog'&&Array.isArray(o.entries);}
function fdLogPrune(list){const now=Date.now();return list.filter(e=>{if(!e||!e.kid)return false;const t=Date.parse(e.ts||'');return !isNaN(t)&&now-t<=FDLOG_KEEP_MS;});}
function fdLogMerge(remoteEntries){
  const byId=Object.create(null);
  fdLogEntries.forEach(e=>{if(e&&e.kid)byId[e.kid]=e;});
  (remoteEntries||[]).forEach(r=>{if(r&&r.kid&&!byId[r.kid])byId[r.kid]=r;}); // entries are immutable — union only
  fdLogEntries=fdLogPrune(Object.keys(byId).map(k=>byId[k])).sort((a,b)=>String(b.ts||'').localeCompare(String(a.ts||'')));
}
async function fdLogRead(){
  if(!SyncFS.connected())return null;
  let raw=null;try{raw=await SyncFS.read(FDLOG_FILE);}catch(e){return null;}
  if(raw==null)return null;
  try{const o=JSON.parse(raw);if(fdLogValid(o))return o;}catch(e){} // half-written — retry next read
  return null;
}
async function fdLogAppend(e){
  if(!SyncFS.connected())return;
  const rec={kid:e.kid,clientId:e.clientId,iid:e.iid||'',name:e.name,cmsId:e.cmsId||'',monitor:e.monitor||'',by:e.by||'',ts:e.ts,method:e.method||'in-person',note:e.note||'',initial:!!e.initial};
  try{const remote=await fdLogRead();if(remote)fdLogMerge(remote.entries);}catch(err){}
  fdLogMerge([rec]);
  fdLogOwnKids.add(rec.kid);
  await fdLogWrite();
  fdRenderHistory();fdRenderExpected(); // the ✓ tick-off reads from this history
}
async function fdLogWrite(){
  try{await SyncFS.write(FDLOG_FILE,JSON.stringify({type:'ptm_fdlog',version:1,updatedAt:new Date().toISOString(),entries:fdLogPrune(fdLogEntries)},null,1));}catch(err){console.warn('frontdesk log write failed:',err);}
}
async function fdLogRefresh(manual){
  if(!SyncFS.connected()){if(manual)fdRenderHistory();return;}
  try{
    const remote=await fdLogRead();
    if(remote){
      fdLogMerge(remote.entries);
      // lost-write heal: an append a write race dropped from the file goes back out
      if(healNeeded(fdLogOwnKids,remote.entries,r=>String(r.kid),kid=>fdLogEntries.find(e=>e.kid===kid)))await fdLogWrite();
    }
  }catch(e){}
  fdRenderHistory();fdRenderExpected(); // expected-today ticks off from the same history
}
function fdMondayISO(iso){const d=new Date(iso+'T12:00:00');const dow=(d.getDay()+6)%7;d.setDate(d.getDate()-dow);return isoOf(d);}

// ── v2.8.0 monitor reported-log (sync/reported_log.json) ──
// Shared mirror of "marked as reported" so the supervisor can reconcile it against the
// front-desk check-in history at the end of the week. Daily statuses live in each
// monitor's own localStorage (daily_<date>) and never leave that machine — this log is
// the shareable record. One entry per client per day, last-write-wins (so un-marking a
// mis-click overwrites the mark), 60-day retention like the front-desk log.
const REPLOG_FILE='reported_log.json',REPLOG_KEEP_MS=60*86400000;
let repLogEntries=[];
const repLogOwnKs=new Set(); // marks from this session — see healNeeded
function repLogValid(o){return o&&typeof o==='object'&&o.type==='ptm_replog'&&Array.isArray(o.entries);}
function repLogPrune(list){const now=Date.now();return list.filter(e=>{if(!e||!e.k)return false;const t=Date.parse(e.ts||'');return !isNaN(t)&&now-t<=REPLOG_KEEP_MS;});}
function repLogMerge(remoteEntries){
  const byK=Object.create(null);
  repLogEntries.forEach(e=>{if(e&&e.k)byK[e.k]=e;});
  (remoteEntries||[]).forEach(r=>{if(!r||!r.k)return;const l=byK[r.k];if(!l||String(r.ts||'')>String(l.ts||''))byK[r.k]=r;});
  repLogEntries=repLogPrune(Object.keys(byK).map(k=>byK[k])).sort((a,b)=>String(b.ts||'').localeCompare(String(a.ts||'')));
}
async function repLogRead(){
  if(!SyncFS.connected())return null;
  let raw=null;try{raw=await SyncFS.read(REPLOG_FILE);}catch(e){return null;}
  if(raw==null)return null;
  try{const o=JSON.parse(raw);if(repLogValid(o))return o;}catch(e){} // half-written — retry next read
  return null;
}
async function repLogMark(c,on,src){
  if(!SyncFS.connected()||!c||!c.id)return;
  const date=todayISO();
  const rec={k:c.id+'_'+date,clientId:c.id,name:(c.last||'')+', '+(c.first||''),monitor:String(c.monitor||''),by:tsIdentity().name||'',ts:new Date().toISOString(),date,on:!!on,src:src||''};
  try{const remote=await repLogRead();if(remote)repLogMerge(remote.entries);}catch(e){}
  repLogMerge([rec]);
  repLogOwnKs.add(rec.k);
  await repLogWrite();
}
async function repLogWrite(){
  try{await SyncFS.write(REPLOG_FILE,JSON.stringify({type:'ptm_replog',version:1,updatedAt:new Date().toISOString(),entries:repLogPrune(repLogEntries)},null,1));}catch(e){console.warn('reported log write failed:',e);}
}
async function repLogRefresh(){
  if(!SyncFS.connected())return;
  try{
    const remote=await repLogRead();
    if(remote){
      repLogMerge(remote.entries);
      // lost-write heal: a mark a write race dropped (or an older copy of it) goes back out —
      // same-key entries are LWW by ts, so "local newer than remote" also heals
      if(healNeeded(repLogOwnKs,remote.entries,r=>String(r.k),k=>repLogEntries.find(e=>e.k===k),(l,r)=>String(l.ts||'')>String(r.ts||'')))await repLogWrite();
    }
  }catch(e){}
}

// ── v2.8.0 weekly reconciliation: front-desk check-ins vs monitor-logged reports ──
// Supervisor tool in Team Sync. Staff on the opt-out list don't use the app (their
// clients call them directly, nothing gets logged) so their clients are skipped
// instead of showing up as false mismatches. Defaults to the phone-caseload owner.
const REPCMP_OPTOUT_KEY='ptm_repcmp_optout_v1';
function repCmpOptOut(){
  try{const v=JSON.parse(LS.getItem(REPCMP_OPTOUT_KEY)||'null');if(Array.isArray(v))return v.map(String);}catch(e){}
  return[phoneCaseloadOwnerName()];
}
function repCmpToggleOptOut(name){
  const l=repCmpOptOut();
  const i=l.findIndex(x=>syncNorm(x)===syncNorm(name));
  if(i>=0)l.splice(i,1);else l.push(name);
  LS.setItem(REPCMP_OPTOUT_KEY,JSON.stringify(l));
  renderTeamSync();
}
function repCmpMonitorOptedOut(mon){
  const oo=repCmpOptOut();
  return String(mon||'').split(',').some(p=>p.trim()&&oo.some(x=>syncNorm(x)===syncNorm(p)));
}
async function repCmpRefresh(){
  await Promise.all([fdLogRefresh(),repLogRefresh()]);
  renderTeamSync();
  toast('Week check refreshed');
}
let repCmpAutoTs=0;
function repCmpAutoRefresh(){ // silent freshen when the supervisor opens Team Sync (throttled)
  if(tsIdentity().role!=='supervisor'||!SyncFS.connected())return;
  if(Date.now()-repCmpAutoTs<60000)return;
  repCmpAutoTs=Date.now();
  Promise.all([fdLogRefresh(),repLogRefresh()]).then(()=>{
    const p=document.getElementById('panel-teamsync');
    const ae=document.activeElement;
    const typing=ae&&/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)&&p&&p.contains(ae);
    if(p&&p.classList.contains('active')&&!typing)renderTeamSync();
  });
}
function repCmpWeekData(){
  const today=todayISO(),monday=fdMondayISO(today);
  const inWk=d=>d>=monday&&d<=today;
  const fdBy=Object.create(null);
  fdLogEntries.forEach(e=>{
    if(!e||e.initial||!e.clientId)return; // initial-meeting arrivals aren't weekly reports
    const d=isoDayOfTs(e.ts); // local day, like the reported log's e.date — never UTC
    if(!d||!inWk(d))return;
    (fdBy[e.clientId]=fdBy[e.clientId]||{})[d]=e.method||'in-person';
  });
  const repBy=Object.create(null);
  repLogEntries.forEach(e=>{
    if(!e||!e.on||!e.clientId||!inWk(String(e.date||'')))return;
    (repBy[e.clientId]=repBy[e.clientId]||{})[e.date]=e.by||'';
  });
  const rows={match:[],deskOnly:[],repOnly:[]};
  let excluded=0;
  clients.forEach(c=>{
    if(c.initialPending)return;
    const fd=fdBy[c.id]||{},rep=repBy[c.id]||{};
    const fdD=Object.keys(fd).sort(),repD=Object.keys(rep).sort();
    if(!fdD.length&&!repD.length)return; // no activity either side — nothing to reconcile
    if(repCmpMonitorOptedOut(c.monitor)){excluded++;return;}
    const deskD=fdD.filter(d=>!rep[d]);
    const monD=repD.filter(d=>!fd[d]);
    const row={c,fd,rep,deskD,monD,matchD:fdD.filter(d=>rep[d])};
    if(deskD.length)rows.deskOnly.push(row);
    else if(monD.length)rows.repOnly.push(row);
    else rows.match.push(row);
  });
  return{monday,today,rows,excluded};
}
function repCmpCardHTML(){
  const d=repCmpWeekData();
  const dayLbl=iso=>new Date(iso+'T12:00:00').toLocaleDateString('en-US',{weekday:'short'});
  const days=a=>a.map(dayLbl).join(', ');
  const nameOf=c=>esc((c.last||'')+', '+(c.first||''));
  let h='<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Week check — front desk vs monitor logs <span style="font-weight:400;text-transform:none;letter-spacing:0">— '+fmtDate(d.monday)+' to '+fmtDate(d.today)+' · desk check-ins compared against reports logged in the app</span></div>';
  h+='<div style="display:flex;gap:14px;flex-wrap:wrap;font-size:13px;margin-bottom:10px">'
    +'<span><strong style="color:var(--green-ink)">'+d.rows.match.length+'</strong> line up</span>'
    +'<span><strong style="color:var(--amber-strong)">'+d.rows.deskOnly.length+'</strong> checked in, not logged</span>'
    +'<span><strong style="color:var(--info-ink)">'+d.rows.repOnly.length+'</strong> logged, no desk record</span>'
    +(d.excluded?'<span style="color:var(--muted)">'+d.excluded+' skipped (opted-out staff)</span>':'')
    +'</div>';
  if(d.rows.deskOnly.length){
    h+='<div style="font-size:11.5px;font-weight:700;color:var(--amber-strong);margin:6px 0 5px">CHECKED IN AT THE DESK — NEVER LOGGED AS REPORTED</div>';
    h+=d.rows.deskOnly.map(r=>'<div class="sync-row"><div class="sync-row-main"><div class="sync-row-name">'+nameOf(r.c)+'</div>'
      +'<div class="sync-row-sub">At the desk '+days(r.deskD)+' — no reported mark that day. Monitor: '+(r.c.monitor?esc(staffDisplayName(r.c.monitor)):'<span style="color:var(--amber-strong)">unassigned</span>')
      +(r.matchD.length?' · other days line up ('+days(r.matchD)+')':'')+'</div></div>'
      +'<button class="btn sm" onclick="jumpToClient(\''+esc(r.c.id)+'\')">Open</button></div>').join('');
  }
  if(d.rows.repOnly.length){
    h+='<div style="font-size:11.5px;font-weight:700;color:var(--info-ink);margin:10px 0 5px">LOGGED AS REPORTED — NO FRONT-DESK RECORD</div>';
    h+=d.rows.repOnly.map(r=>'<div class="sync-row"><div class="sync-row-main"><div class="sync-row-name">'+nameOf(r.c)+'</div>'
      +'<div class="sync-row-sub">Logged '+r.monD.map(dd=>dayLbl(dd)+(r.rep[dd]?' by '+esc(r.rep[dd]):'')).join(', ')+' — the desk never saw them. Normal for a phone report taken directly; worth a look otherwise.</div></div>'
      +'<button class="btn sm" onclick="jumpToClient(\''+esc(r.c.id)+'\')">Open</button></div>').join('');
  }
  if(!d.rows.deskOnly.length&&!d.rows.repOnly.length){
    h+='<div style="font-size:13px;color:var(--muted);padding:4px 0">'+(d.rows.match.length?'Everything lines up so far this week.':'No check-ins or logged reports yet this week.')+'</div>';
  }
  if(d.rows.match.length){
    h+='<details style="margin-top:8px"><summary style="cursor:pointer;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);padding:4px 0;list-style:none">&#9656; Lined up ('+d.rows.match.length+')</summary><div style="margin-top:6px">'
      +d.rows.match.map(r=>'<div class="sync-row"><div class="sync-row-main"><div class="sync-row-name">'+nameOf(r.c)+'</div><div class="sync-row-sub">'+days(r.matchD)+' — desk check-in and logged report both present.</div></div></div>').join('')
      +'</div></details>';
  }
  const oo=repCmpOptOut();
  h+='<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--hairline)"><div style="font-size:12px;color:var(--muted);margin-bottom:6px">Staff who don’t use the app — their clients are skipped (click to toggle):</div>'
    +staffList().filter(s=>s&&s!=='Myself').map(s=>{
      const off=oo.some(x=>syncNorm(x)===syncNorm(s));
      return '<button class="pcw-chip'+(off?' on':'')+'" data-n="'+esc(s)+'" onclick="repCmpToggleOptOut(this.dataset.n)" title="'+(off?'Opted out — clients skipped in this comparison':'Included in the comparison')+'">'+esc(s)+(off?' ✕':'')+'</button>';
    }).join('')
    +'</div>';
  h+='<div style="margin-top:8px"><button class="btn sm" onclick="repCmpRefresh()">Refresh from shared folder</button></div>';
  h+='</div>';
  return h;
}
// ── v2.7.0 "Expected today": collapsible who's-due list for the front desk ──
// Initials + drug screens highlighted (reception's action items); everyone else in muted
// one-liners. People already checked in (today's permanent history) tick off and dim, so
// the list doubles as "who's still expected." Open/closed is remembered per machine.
const FD_EXPECTED_OPEN_KEY='ptm_fd_expected_open_v1';
function fdRenderExpected(){
  const box=document.getElementById('fd-expected');if(!box)return;
  const today=todayISO();
  const initials=fdPendingIntakes().filter(it=>isValidISODate(it.date)&&it.date<=today);
  // v2.6.2 pre-added stubs are roster clients (initialPending, no due date yet) — include
  // them here unless their linked intake is scheduled for a future day.
  const pendClients=clients.filter(c=>{
    if(!c.initialPending)return false;
    const it=bcIntakes().find(x=>x.iid===c.iid);
    return !it||!isValidISODate(it.date)||it.date<=today;
  });
  const due=clients.filter(c=>c.reportDueDate===today);
  if(!initials.length&&!pendClients.length&&!due.length){box.innerHTML='';return;}
  const doneToday=new Set();
  fdLogEntries.forEach(en=>{
    if(isoDayOfTs(en.ts)!==today)return;
    if(en.clientId)doneToday.add('id:'+en.clientId);
    if(en.iid)doneToday.add('iid:'+en.iid);
    if(en.name)doneToday.add('nm:'+syncNorm(en.name));
  });
  const isDoneC=c=>doneToday.has('id:'+c.id)||doneToday.has('nm:'+syncNorm((c.first||'')+' '+(c.last||'')));
  const isDoneI=it=>doneToday.has('iid:'+it.iid)||doneToday.has('nm:'+syncNorm((it.rec.first||'')+' '+(it.rec.last||'')));
  const udsDue=due.filter(c=>c.uds),plain=due.filter(c=>!c.uds);
  const t=c=>/^\d{2}:\d{2}$/.test(c.reportTime||'')?c.reportTime:'99:99';
  const byTimeName=(a,b)=>t(a).localeCompare(t(b))||String(a.last||'').localeCompare(String(b.last||''));
  udsDue.sort(byTimeName);
  // v2.7.1: non-reporting clients sink to the bottom of the muted list, marked "re-engage" —
  // reception is exactly who catches the surprise walk-in, so they stay listed.
  plain.sort((a,b)=>{const na=isNonReporting(a)?1:0,nb=isNonReporting(b)?1:0;const ma=nextMethodForClient(a)==='in-person'?0:1,mb=nextMethodForClient(b)==='in-person'?0:1;return na-nb||ma-mb||byTimeName(a,b);});
  const open=LS.getItem(FD_EXPECTED_OPEN_KEY)!=='0';
  const hiRow=(html,ck)=>'<div class="sd-row" style="border-color:var(--amber-border);background:var(--amber-soft)'+(ck?';opacity:.55':'')+'">'+html+'</div>';
  const nInit=initials.length+pendClients.length,nAll=due.length+nInit;
  let h='<details id="fd-expected-details"'+(open?' open':'')+'><summary style="cursor:pointer;font-size:12.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);padding:6px 2px;list-style:none">▸ Expected today: '
    +nAll+' client'+(nAll===1?'':'s')
    +(nInit?' · '+nInit+' initial'+(nInit>1?'s':''):'')
    +(udsDue.length?' · '+udsDue.length+' drug screen'+(udsDue.length>1?'s':''):'')
    +'</summary><div style="margin-top:6px">';
  initials.forEach(it=>{const r=it.rec,ck=isDoneI(it);
    h+=hiRow('<div><div class="daily-name">'+(ck?'✓ ':'')+esc((r.last||'')+', '+(r.first||''))+' <span class="uds-chip">INITIAL</span></div><div class="daily-meta"><span>'+(it.date<today?'was '+fmtDate(it.date):'today')+' · '+esc(staffDisplayName(it.conductor||''))+'</span><span style="color:var(--amber-ink);font-weight:600">📋 give intake paperwork</span></div></div>',ck);});
  pendClients.forEach(c=>{const ck=isDoneC(c);
    const it=bcIntakes().find(x=>x.iid===c.iid);
    h+=hiRow('<div><div class="daily-name">'+(ck?'✓ ':'')+esc((c.last||'')+', '+(c.first||''))+' <span class="uds-chip">INITIAL</span></div><div class="daily-meta"><span>'+(it&&isValidISODate(it.date)?(it.date<today?'was '+fmtDate(it.date):'today'):'scheduled')+' · '+esc(staffDisplayName((it&&it.conductor)||c.monitor||''))+'</span><span style="color:var(--amber-ink);font-weight:600">📋 give intake paperwork</span></div></div>',ck);});
  udsDue.forEach(c=>{const ck=isDoneC(c);
    h+=hiRow('<div><div class="daily-name">'+(ck?'✓ ':'')+esc((c.last||'')+', '+(c.first||''))+udsChip(c)+'</div><div class="daily-meta">'+(t(c)!=='99:99'?'<span>'+fmtTime12(c.reportTime)+'</span>':'')+(c.monitor?'<span>'+esc(staffDisplayName(c.monitor))+'</span>':'')+'<span style="color:var(--amber-ink);font-weight:600">💧 needs a drug screen</span></div></div>',ck);});
  h+=plain.map(c=>{const ck=isDoneC(c);const m=nextMethodForClient(c);
    return '<div style="display:flex;gap:8px;align-items:center;padding:3px 12px;font-size:12.5px;color:var(--muted)'+(ck?';opacity:.5':'')+'">'
    +'<span style="width:62px;flex-shrink:0">'+(t(c)!=='99:99'?fmtTime12(c.reportTime):'')+'</span>'
    +'<span style="color:var(--ink)'+(ck?';text-decoration:line-through':'')+'">'+(ck?'✓ ':'')+esc((c.last||'')+', '+(c.first||''))+'</span>'
    +'<span>'+(isNonReporting(c)?'re-engage':(m==='in-person'?'in person':'phone'))+'</span>'
    +(c.monitor?'<span>· '+esc(staffDisplayName(c.monitor))+'</span>':'')
    +'</div>';}).join('');
  h+='</div></details>';
  box.innerHTML=h;
  const det=document.getElementById('fd-expected-details');
  if(det)det.addEventListener('toggle',()=>{try{LS.setItem(FD_EXPECTED_OPEN_KEY,det.open?'1':'0');}catch(e){}});
}
function fdRenderHistory(){
  const box=document.getElementById('fd-history');if(!box)return;
  const today=todayISO(),monday=fdMondayISO(today);
  const week=fdLogEntries.filter(e=>{const d=isoDayOfTs(e.ts);return d>=monday&&d<=today;});
  const todays=week.filter(e=>isoDayOfTs(e.ts)===today);
  const earlier=week.filter(e=>isoDayOfTs(e.ts)!==today);
  const rowHTML=e=>'<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 12px;border:1px solid var(--border-2);border-radius:8px;margin-bottom:5px;background:var(--card)">'
    +'<div><div style="font-size:13px;font-weight:600">'+fdTimeLbl(e.ts)+' — '+esc(e.name)+(e.initial?' <span class="uds-chip">INITIAL</span>':'')+' '+(e.method==='phone'?'<span class="badge badge-forphone">by phone</span>':'<span class="badge badge-yours">in person</span>')+'</div>'
    +'<div style="font-size:12px;color:var(--muted)">'+(e.monitor?'Monitor: '+esc(staffDisplayName(e.monitor))+(e.by?' · ':''):'')+(e.by?'checked in by '+esc(e.by):'')+'</div>'
    +(e.note?'<div style="font-size:12px;color:var(--amber-ink);margin-top:2px">Note: '+esc(e.note)+'</div>':'')+'</div></div>';
  let h='<div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin:2px 0 8px">Today ('+todays.length+')</div>';
  h+=todays.length?todays.map(rowHTML).join(''):'<div style="font-size:12px;color:var(--muted);padding:2px 2px 8px">No check-ins recorded today.</div>';
  h+='<details style="margin-top:10px"><summary style="cursor:pointer;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);padding:4px 0;list-style:none">&#9656; Earlier this week ('+earlier.length+')</summary><div style="margin-top:8px">';
  if(earlier.length){
    const byDay={};earlier.forEach(e=>{const d=isoDayOfTs(e.ts);(byDay[d]=byDay[d]||[]).push(e);});
    Object.keys(byDay).sort().reverse().forEach(d=>{
      h+='<div style="font-size:11.5px;font-weight:700;color:var(--muted);margin:8px 0 5px">'+new Date(d+'T12:00:00').toLocaleDateString('en-US',{weekday:'long',month:'numeric',day:'numeric'})+' ('+byDay[d].length+')</div>'+byDay[d].map(rowHTML).join('');
    });
  }else h+='<div style="font-size:12px;color:var(--muted)">Nothing earlier this week (week starts Monday).</div>';
  h+='</div></details>';
  box.innerHTML=h;
}
// ── The receiving side: pop-up + banner + chime ──
// v2.11.0: one WebAudio tone player, three sounds. Staff asked for LOUD and unmistakable,
// and two DIFFERENT sounds — one for an arrival, one for a claim ("acceptance").
// seq entries are [freqHz, startSec, durSec?]; gain is peak volume (old chime was .25).
function fdPlayTones(seq,gain){
  try{
    const ctx=new (window.AudioContext||window.webkitAudioContext)();
    let end=0;
    seq.forEach(([f,at,dur])=>{
      dur=dur||.5;
      const o=ctx.createOscillator(),g=ctx.createGain();
      o.type='sine';o.frequency.value=f;o.connect(g);g.connect(ctx.destination);
      g.gain.setValueAtTime(.0001,ctx.currentTime+at);
      g.gain.exponentialRampToValueAtTime(gain,ctx.currentTime+at+.02);
      g.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+at+dur);
      o.start(ctx.currentTime+at);o.stop(ctx.currentTime+at+dur+.05);
      if(at+dur>end)end=at+dur;
    });
    setTimeout(()=>{try{ctx.close();}catch(e){}},(end+.6)*1000);
  }catch(e){} // browser autoplay policy may block before first click — banner still shows
}
function fdChime(){fdPlayTones([[880,0],[1175,.18]],.25);} // original two-tone — phone check-ins & paging keep it
function fdChimeArrival(){fdPlayTones([[880,0],[1175,.18],[1568,.36,.7],[880,1.2],[1175,1.38],[1568,1.56,.7]],.5);} // ascending ×2
function fdChimeClaim(){fdPlayTones([[1175,0],[880,.22,.65]],.5);} // descending "resolved" ding-dong
function fdTimeLbl(iso){const t=Date.parse(iso||'');return isNaN(t)?'':new Date(t).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});}
function fdBannerRemove(kid){const el=document.getElementById('fd-bn-'+kid);if(el)el.remove();}
function fdBanner(e){
  if(document.getElementById('fd-bn-'+e.kid))return;
  let wrap=document.getElementById('fd-banner-wrap');
  if(!wrap){wrap=document.createElement('div');wrap.id='fd-banner-wrap';wrap.style.cssText='position:fixed;top:0;left:0;right:0;z-index:9999';document.body.appendChild(wrap);}
  const b=document.createElement('div');b.id='fd-bn-'+e.kid;
  const phone=(e.method==='phone'),forMe=fdIsForMe(e);
  const monLbl=String(e.monitor||'').trim()?esc(staffDisplayName(e.monitor)):'';
  // v2.7.0: three flavors \u2014 phone (monitor only), in-person for my client (Got-it),
  // in-person for someone else's client (informational: "X checking in with Y").
  const lead=e.initial
    ?((forMe||!monLbl)
      ?'\ud83d\udccb <strong>'+esc(e.name)+'</strong> is here for their INITIAL MEETING'
      :'\ud83d\udccb <strong>'+esc(e.name)+'</strong> here for their initial meeting with '+monLbl)
    :phone
    ?'\u260e <strong>'+esc(e.name)+'</strong> checked in by phone'
    :(forMe||!monLbl)
      ?'\ud83d\udeb6 <strong>'+esc(e.name)+'</strong> is here at the front desk'
      :'\ud83d\udeb6 <strong>'+esc(e.name)+'</strong> checking in with '+monLbl;
  // v2.11.0: in-person arrivals get the big treatment — larger type, pulsing glow
  // (sizing must stay inline: cssText beats stylesheet classes; keyframes live in shell.html)
  b.style.cssText='background:var(--accent);color:var(--on-accent);font-size:14px;font-weight:600;text-align:center;padding:11px 44px;box-shadow:0 2px 8px rgba(0,0,0,.25);position:relative'
    +(fdUrgent(e)?';font-size:17px;padding:16px 48px;animation:fdArrivalPulse 1.6s ease-in-out infinite':'');
  b.innerHTML=lead
    +(!String(e.monitor||'').trim()?' <span style="background:var(--card);color:var(--accent);font-weight:800;border-radius:5px;padding:1px 8px;font-size:12px;letter-spacing:.04em">UNASSIGNED \u2014 FIRST AVAILABLE</span>':'')
    +(e.uds&&!phone?' <span style="background:var(--card);color:var(--amber-strong);font-weight:800;border-radius:5px;padding:1px 8px;font-size:12px;letter-spacing:.04em">UDS REQUIRED</span>':'')
    +(e.note?' <span style="background:var(--card);color:var(--amber-strong);font-weight:700;border-radius:5px;padding:1px 8px;font-size:12px">NOTE: '+esc(e.note)+'</span>':'')
    +(e.by?' <span style="font-weight:400;opacity:.85">\u2014 checked in by '+esc(e.by)+' at '+fdTimeLbl(e.ts)+'</span>':'')
    +((forMe||fdUrgent(e))?' <button class="btn sm" style="margin-left:14px;background:var(--card);color:var(--accent);border:0" onclick="fdAck(\''+e.kid+'\')">'+(forMe?'Got it \u2014 on my way':'I\u2019ve got it')+'</button>':'')
    +'<span role="button" tabindex="0" aria-label="Dismiss banner" style="position:absolute;right:13px;top:9px;cursor:pointer;font-size:17px" title="Dismiss (doesn\u2019t mark as seen)" onclick="this.parentNode.remove()" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();this.parentNode.remove();}">\u00d7</span>';
  wrap.appendChild(b);
}
// v2.11.0: short-lived green bar telling everyone who claimed the arrival — the
// "‹name› acknowledged" half of the workflow. Auto-dismisses; the log keeps the record.
// (No real staff names in comments — the demo build audits the artifact for them.)
function fdClaimNotice(e){
  if(document.getElementById('fd-cl-'+e.kid))return;
  let wrap=document.getElementById('fd-banner-wrap');
  if(!wrap){wrap=document.createElement('div');wrap.id='fd-banner-wrap';wrap.style.cssText='position:fixed;top:0;left:0;right:0;z-index:9999';document.body.appendChild(wrap);}
  const b=document.createElement('div');b.id='fd-cl-'+e.kid;
  const who=(e.ack&&e.ack.by)?esc(staffDisplayName(e.ack.by)):'A teammate';
  b.style.cssText='background:var(--green-soft);color:var(--green-ink);border-bottom:1px solid var(--green-border);font-size:15px;font-weight:600;text-align:center;padding:12px 44px;position:relative';
  b.innerHTML='✓ <strong>'+who+'</strong> is getting <strong>'+esc(e.name)+'</strong>'
    +(e.ack&&e.ack.ts?' <span style="font-weight:400;opacity:.8">('+fdTimeLbl(e.ack.ts)+')</span>':'')
    +'<span role="button" tabindex="0" aria-label="Dismiss" style="position:absolute;right:13px;top:10px;cursor:pointer;font-size:17px" onclick="this.parentNode.remove()" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();this.parentNode.remove();}">×</span>';
  wrap.appendChild(b);
  setTimeout(()=>{try{b.remove();}catch(err){}},10000);
}
function fdNotify(e){
  const phone=(e.method==='phone'),forMe=fdIsForMe(e);
  fdBanner(e);
  if(fdUrgent(e))fdChimeArrival(); // v2.11.0: someone is physically here \u2014 EVERY screen sounds off, loud
  else if(forMe)fdChime(); // phone check-in \u2014 quiet chime for the assigned monitor only
  const monLbl=String(e.monitor||'').trim()?staffDisplayName(e.monitor):'';
  const body=e.name+(e.initial?(' is here for their initial meeting'+(monLbl&&!forMe?' with '+monLbl:'')):phone?' checked in by phone':(forMe||!monLbl)?' is here at the front desk':' checking in with '+monLbl)
    +(!String(e.monitor||'').trim()?' \u2014 unassigned, first available':'')+(e.uds&&!phone?' \u2014 UDS REQUIRED':'')+(e.note?' \u2014 note: '+e.note:'')+(e.by?' (checked in by '+e.by+')':'');
  const fire=()=>{try{const n=new Notification('Front Desk',{body,tag:'ptm-fd-'+e.kid});n.onclick=()=>{window.focus();showPanel('frontdesk');};}catch(err){}};
  try{
    if(typeof Notification==='undefined')return;
    if(Notification.permission==='granted')fire();
    else if(Notification.permission!=='denied')Notification.requestPermission().then(p=>{if(p==='granted')fire();});
  }catch(err){}
}
// Fast poll — only this one small file, cheap even on the network share.
async function fdPoll(manual){
  if(fdPolling)return;fdPolling=true;
  try{
    if(!SyncFS.connected()){if(manual)toast('Shared folder not connected');return;}
    const remote=await fdRead();
    if(remote)fdMerge(remote.entries);else fdEntries=fdPrune(fdEntries);
    // lost-write heal: re-publish own entries/acks/tombstones a write race dropped from the file
    if(remote&&healNeeded(fdOwnKids,remote.entries,r=>String(r.kid),kid=>fdEntries.find(e=>e.kid===kid),(l,r)=>(!!l.ack&&!r.ack)||(!!l.gone&&!r.gone)))await fdWrite();
    // v2.11.0 claim broadcast: an ack that just arrived clears the arrival banner and —
    // while it's still news — announces who's getting the client, with the claim sound.
    // Keyed on the ack TRANSITION, not banner presence, so reception (who never gets
    // arrival banners) hears the acceptance too. fdAck pre-seeds fdAckSeen for own claims.
    const nowMs=Date.now();
    fdEntries.forEach(e=>{
      if(e.gone){fdBannerRemove(e.kid);return;}
      if(!e.ack||fdAckSeen.has(e.kid))return;
      fdAckSeen.add(e.kid);
      fdBannerRemove(e.kid);
      if(!fdUrgent(e))return; // phone acks keep the quiet flip to "Seen" in the log
      const at=Date.parse(e.ack.ts||'');
      if(!isNaN(at)&&nowMs-at<=FD_CLAIM_FRESH_MS){fdClaimNotice(e);fdChimeClaim();}
    });
    const seen=fdSeen(),now=Date.now();
    fdEntries.forEach(e=>{
      if(e.gone||e.ack||seen.has(String(e.kid)))return;
      if(!fdShouldNotify(e))return;
      const t=Date.parse(e.ts||'');if(isNaN(t)||now-t>FD_FRESH_MS){fdSeenAdd(e.kid);return;} // stale — log only, no pop-up
      fdSeenAdd(e.kid);fdNotify(e);
    });
    fdRenderLogIfActive();updateNavBadges();
    if(manual)toast('Front desk refreshed');
  }finally{fdPolling=false;}
}
// ── Panel rendering ──
// v2.7.0 reception flags — statuses the front desk should call out, phrased as what
// reception DOES next. Adding a future flag is one line here.
function fdFlagsFor(c){
  const f=[];
  if(c&&c.initialPending)f.push({icon:'📋',hint:'Here for their initial meeting — give them the intake paperwork'});
  if(c&&c.uds)f.push({icon:'💧',hint:'Needs a drug screen at this check-in'});
  return f;
}
// Pending initials from the broadcast whose person is NOT a roster client yet — people
// arriving for their initial usually aren't, so the search and Expected-today cover them.
function fdPendingIntakes(){
  return bcIntakes().filter(it=>intakeEffStatus(it)==='pending'&&it.rec&&!tsClientExists(it.rec));
}
function fdRenderSearch(){
  const box=document.getElementById('fd-search-results');if(!box)return;
  const q=gv('fd-search').toLowerCase();
  if(!q){box.innerHTML='<div style="font-size:12px;color:var(--muted);padding:4px 2px">Start typing to find a client on the shared roster.</div>';return;}
  const qd=digs(q);
  const hits=clients.filter(c=>((c.first+' '+c.last+' '+c.last+' '+c.first+' '+(c.cmsId||'')+' '+(c.caseNum||'')).toLowerCase().includes(q))||(qd.length>=3&&digs(c.phone).includes(qd))).slice(0,8);
  // v2.7.0: people arriving for their INITIAL usually aren't roster clients yet \u2014 search
  // the pending intakes from the broadcast too (a roster row wins when both match).
  const intakeHits=fdPendingIntakes().filter(it=>{const r=it.rec;
    return ((String(r.first||'')+' '+String(r.last||'')+' '+String(r.last||'')+' '+String(r.first||'')+' '+String(r.cmsId||'')+' '+String(r.caseNum||'')).toLowerCase().includes(q))||(qd.length>=3&&digs(r.phone).includes(qd));
  }).slice(0,Math.max(0,8-hits.length));
  if(!hits.length&&!intakeHits.length){box.innerHTML='<div style="font-size:12.5px;color:var(--amber-strong);padding:6px 2px">No active client matches \u201c'+esc(q)+'\u201d.</div>';return;}
  const noteInput=nid=>'<input type="text" id="'+nid+'" maxlength="300" placeholder="Optional note \u2014 e.g. says he\u2019s having an issue" autocomplete="off" style="width:100%;padding:6px 9px;border:1px solid var(--border);border-radius:7px;font-size:12px">';
  box.innerHTML=hits.map(c=>{
    const flags=fdFlagsFor(c);
    return '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:9px 12px;border:1px solid '+(flags.length?'var(--amber-border)':'var(--border-2)')+';border-radius:8px;margin-bottom:6px;background:var(--card)">'
    +'<div style="min-width:0"><div style="font-size:13.5px;font-weight:600">'+esc(c.last+', '+c.first)+udsChip(c)+'</div>'
    +'<div style="font-size:12px;color:var(--muted)">'+(c.cmsId?cmsIdLink(c.cmsId)+' \u00b7 ':'')+(c.caseNum?esc(c.caseNum)+' \u00b7 ':'')+'Monitor: '+(c.monitor?esc(staffDisplayName(c.monitor)):'<span style="color:var(--amber-strong)">Unassigned \u2014 will alert everyone</span>')+'</div>'
    +flags.map(x=>'<div class="fd-flag">'+x.icon+' '+esc(x.hint)+'</div>').join('')+'</div>'
    +'<div style="display:flex;flex-direction:column;gap:6px;flex-shrink:0;width:230px">'
    +noteInput('fd-note-'+String(c.id))
    +'<div style="display:flex;gap:6px"><button class="btn sm primary" style="flex:1" onclick="fdCheckIn(\''+String(c.id)+'\',\'in-person\')">In person</button><button class="btn sm" style="flex:1" onclick="fdCheckIn(\''+String(c.id)+'\',\'phone\')">By phone</button></div>'
    +'</div></div>';
  }).join('')
  +intakeHits.map(it=>{
    const r=it.rec;
    const dateLbl=isValidISODate(it.date)?(it.date<todayISO()?'was '+fmtDate(it.date)+' \u2014 still pending':'scheduled '+fmtDate(it.date)):'';
    return '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:9px 12px;border:1px solid var(--amber-border);border-radius:8px;margin-bottom:6px;background:var(--amber-soft)">'
    +'<div style="min-width:0"><div style="font-size:13.5px;font-weight:600">'+esc((r.last||'')+', '+(r.first||''))+' <span class="uds-chip">INITIAL MEETING</span></div>'
    +'<div style="font-size:12px;color:var(--muted)">'+(r.cmsId?cmsIdLink(r.cmsId)+' \u00b7 ':'')+(r.caseNum?esc(r.caseNum)+' \u00b7 ':'')+esc(dateLbl)+' \u00b7 conducted by '+esc(staffDisplayName(it.conductor||''))+'</div>'
    +'<div class="fd-flag">\ud83d\udccb Give them the intake paperwork</div></div>'
    +'<div style="display:flex;flex-direction:column;gap:6px;flex-shrink:0;width:230px">'
    +noteInput('fd-note-i-'+esc(it.iid))
    +'<button class="btn sm primary" onclick="fdCheckInIntake(\''+esc(it.iid)+'\')">In person</button>'
    +'</div></div>';
  }).join('');
}
function fdRenderLog(){
  const box=document.getElementById('fd-log');if(!box)return;
  const list=fdEntries.filter(e=>!e.gone);
  if(!list.length){box.innerHTML='<div style="font-size:12px;color:var(--muted);padding:4px 2px">No check-ins yet today.</div>';return;}
  const id=tsIdentity(),me=syncNorm(id.name);
  box.innerHTML=list.map(e=>{
    const mine=fdIsForMe(e);
    const canRemove=id.role==='supervisor'||syncNorm(e.by)===me;
    const status=e.ack
      ?'<span style="color:var(--green-strong);font-weight:700">\u2713 '+(fdUrgent(e)
        ?(e.ack.by?esc(staffDisplayName(e.ack.by)):'A teammate')+' is getting the client'
        :'Seen'+(e.ack.by?' by '+esc(staffDisplayName(e.ack.by)):''))
      +(e.ack.ts?' at '+fdTimeLbl(e.ack.ts):'')+'</span>'
      :'<span style="color:var(--amber-strong);font-weight:700">Waiting\u2026</span>';
    const mChip=(e.initial?' <span class="uds-chip">INITIAL</span>':'')+(e.method==='phone'?' <span class="badge badge-forphone">by phone</span>':' <span class="badge badge-yours">in person</span>');
    return'<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 12px;border:1px solid '+(e.ack?'var(--green-soft)':'var(--amber-border)')+';border-radius:8px;margin-bottom:6px;background:'+(e.ack?'var(--green-soft)':'var(--amber-soft)')+'">'
      +'<div><div style="font-size:13.5px;font-weight:600">'+fdTimeLbl(e.ts)+' \u2014 '+esc(e.name)+mChip+udsChip(e)+'</div>'
      +'<div style="font-size:12px;color:var(--muted)">For: '+(e.monitor?esc(staffDisplayName(e.monitor)):'<span style="color:var(--amber-strong)">Everyone (unassigned)</span>')+(e.by?' \u00b7 Checked in by '+esc(e.by):'')+'</div>'
      +(e.note?'<div style="font-size:12px;color:var(--amber-ink);margin-top:2px">Note: '+esc(e.note)+'</div>':'')+'</div>'
      +'<div style="display:flex;align-items:center;gap:8px;font-size:12px">'+status
      +(!e.ack&&(mine||(fdUrgent(e)&&id.role!=='reception'))?'<button class="btn sm primary" onclick="fdAck(\''+e.kid+'\')">'+(mine?'Got it':'I’ve got it')+'</button>':'')
      +(canRemove?'<span role="button" tabindex="0" aria-label="Remove check-in" style="cursor:pointer;color:var(--muted);font-size:15px" title="Remove" onclick="fdRemove(\''+e.kid+'\')" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();fdRemove(\''+e.kid+'\');}">\u00d7</span>':'')
      +'</div></div>';
  }).join('');
}
function fdRenderLogIfActive(){const p=document.getElementById('panel-frontdesk');if(p&&p.classList.contains('active'))fdRenderLog();}
function renderFrontDesk(){
  const w=document.getElementById('fd-conn-warn');
  if(w){
    if(SyncFS.connected())w.style.display='none';
    else{
      // v2.7.0: the connect gesture lives right here — one obvious button, no Team Sync
      // detour (built for the reception machine, works for everyone).
      w.style.display='';
      w.innerHTML='The shared folder isn’t connected — check-ins can’t reach the team.'
        +'<div style="margin-top:9px"><button class="btn primary" id="fd-connect-btn" onclick="fdConnect(this)">'+(SyncFS.state==='needs-gesture'?'Reconnect the shared folder':'Connect the shared folder…')+'</button></div>'
        +(tsIdentity().role==='reception'?'':'<div style="font-size:11.5px;color:var(--muted);margin-top:6px">Or connect from <a href="#" onclick="showPanel(\'teamsync\');return false" style="color:inherit;text-decoration:underline">Team Sync</a>.</div>');
    }
  }
  try{if(typeof Notification!=='undefined'&&Notification.permission==='default')Notification.requestPermission();}catch(e){}
  fdRenderSearch();fdRenderLog();fdRenderHistory();fdRenderExpected();
  if(SyncFS.connected()){fdPoll();fdLogRefresh();repLogRefresh();}
}
async function fdConnect(btn){
  if(btn)btn.disabled=true;
  let ok=false;
  try{ok=SyncFS.state==='needs-gesture'?await SyncFS.reconnect():await SyncFS.connect();}catch(e){}
  if(btn)btn.disabled=false;
  if(ok){await tsAfterConnect();toast('Shared folder connected');}
  renderFrontDesk();updateNavBadges();
}

// ── Broadcast (supervisor → monitors) ──
// Accepts BOTH v1 (1.6-era) and v2 broadcasts. v2 adds intakes / violations / phoneRoster;
// top-level shape is checked here, per-entry shape in tsSanitizeBroadcast (malformed
// entries are dropped, never crash the app — these are shared-file inputs).
function tsValidBroadcast(b){
  return b&&typeof b==='object'&&b.type==='ptm_broadcast'&&typeof b.ts==='string'
    &&(b.assignments===undefined||(b.assignments&&typeof b.assignments==='object'&&!Array.isArray(b.assignments)))
    &&(b.clients===undefined||Array.isArray(b.clients))
    &&(b.intakes===undefined||Array.isArray(b.intakes))
    &&(b.violations===undefined||Array.isArray(b.violations))
    &&(b.phoneRosterWire===undefined||Array.isArray(b.phoneRosterWire))
    &&(b.phoneCaseloadOwner===undefined||typeof b.phoneCaseloadOwner==='string')
    &&(b.caseAlerts===undefined||Array.isArray(b.caseAlerts))
    &&(b.bulletins===undefined||Array.isArray(b.bulletins));
}
const INTAKE_STATUSES=['pending','done','cancelled'];
const PHONE_ROSTER_STATUSES=['pending intake','active','released'];
function tsSanitizeBroadcast(b){
  const str=x=>typeof x==='string';
  b.intakes=(Array.isArray(b.intakes)?b.intakes:[]).filter(it=>it&&typeof it==='object'
    &&str(it.iid)&&it.iid&&isValidISODate(it.date)&&str(it.conductor)
    &&INTAKE_STATUSES.includes(it.status)&&str(it.createdTs)
    &&it.rec&&typeof it.rec==='object'&&!Array.isArray(it.rec));
  b.violations=(Array.isArray(b.violations)?b.violations:[]).filter(v=>v&&typeof v==='object'
    &&str(v.vid)&&v.vid&&str(v.ts)&&str(v.clientName)&&str(v.text));
  b.phoneRosterWire=(Array.isArray(b.phoneRosterWire)?b.phoneRosterWire:[]).filter(r=>r&&typeof r==='object'
    &&str(r.id)&&r.id&&(str(r.first)||str(r.last))&&PHONE_ROSTER_STATUSES.includes(r.status));
  b.caseAlerts=(Array.isArray(b.caseAlerts)?b.caseAlerts:[]).filter(a=>a&&typeof a==='object'
    &&str(a.id)&&a.id&&str(a.clientName)&&a.clientName&&isValidISODate(a.date));
  // v2.7.0 additive field — must-ack team banners
  b.bulletins=(Array.isArray(b.bulletins)?b.bulletins:[]).filter(x=>x&&typeof x==='object'
    &&str(x.bid)&&x.bid&&str(x.text)&&x.text&&str(x.ts));
  // v2.2.0 additive field — normalize to a trimmed string, drop if empty/absent (old shapes).
  if(str(b.phoneCaseloadOwner)&&b.phoneCaseloadOwner.trim())b.phoneCaseloadOwner=b.phoneCaseloadOwner.trim();
  else delete b.phoneCaseloadOwner;
  return b;
}
async function tsReadBroadcast(){
  const raw=await SyncFS.read('broadcast.json');
  if(raw==null)return null;
  let b;try{b=JSON.parse(raw);}catch(e){return null;}
  return tsValidBroadcast(b)?tsSanitizeBroadcast(b):null;
}
// ── v1.7 broadcast cache: the latest valid broadcast is kept in localStorage so Start of
// Day, the team initials board, and the phone-caseload roster render immediately on launch (before —
// or in a browser, without — the shared-folder connection). Purely a display cache;
// nothing enters the roster from it without a click.
function bcCache(){try{const b=JSON.parse(LS.getItem(BC_CACHE_KEY)||'null');if(b&&typeof b==='object')return tsSanitizeBroadcast(b);}catch(e){}return null;}
function bcCacheSave(b){
  try{LS.setItem(BC_CACHE_KEY,JSON.stringify({ts:String(b.ts||''),from:String(b.from||''),version:b.version|0,
    staff:(Array.isArray(b.staff)&&b.staff.every(s=>typeof s==='string'))?b.staff:[],
    intakes:b.intakes||[],violations:b.violations||[],phoneRoster:b.phoneRosterWire||[],caseAlerts:b.caseAlerts||[],
    bulletins:b.bulletins||[],
    ...(b.phoneCaseloadOwner?{phoneCaseloadOwner:String(b.phoneCaseloadOwner)}:{})}));}catch(e){}
}
// Broadcast-fed lists. The supervisor reads their own local (source-of-truth) copies;
// monitors read the latest broadcast cache.
function bcIntakes(){return tsIdentity().role==='supervisor'?supIntakes():((bcCache()||{}).intakes||[]);}
function bcViolations(){return tsIdentity().role==='supervisor'?supViolations():((bcCache()||{}).violations||[]);}
// (v2.7.0) bcPhoneRoster retired — the Minimum Clients panel derives from the shared roster.
// Team-wide violation visibility: the supervisor's view is their own alerts (freshly
// projected, so local edits show immediately) plus whatever staff have reported back via
// snapshot; monitors just render the latest broadcast copy.
function bcCaseAlerts(){
  if(tsIdentity().role==='supervisor')return alerts.map(alertToProjection).concat(supTeamAlerts());
  return(bcCache()||{}).caseAlerts||[];
}
// ── Supervisor-authored local lists ──
function supIntakes(){try{const v=JSON.parse(LS.getItem(SUP_INTAKES_KEY)||'null');if(Array.isArray(v))return v;}catch(e){}return[];}
function supIntakesSave(l){LS.setItem(SUP_INTAKES_KEY,JSON.stringify(l));tsSchedulePublish();}
function supViolations(){try{const v=JSON.parse(LS.getItem(SUP_VIOLATIONS_KEY)||'null');if(Array.isArray(v))return v;}catch(e){}return[];}
function supViolationsSave(l){LS.setItem(SUP_VIOLATIONS_KEY,JSON.stringify(l));tsSchedulePublish();}
// ── v2.7.0 must-acknowledge team banners ──
// Supervisor-authored; ride the broadcast as the additive `bulletins` field (last 10).
// Staff (monitors + reception) get a BLOCKING modal until each one is acknowledged; the
// acks ride back in snapshots, so the supervisor sees exactly who has read what.
const SUP_BULLETINS_KEY='ptm_sup_bulletins_v1',BULLETIN_ACK_KEY='ptm_bulletin_acks_v1';
function supBulletins(){try{const v=JSON.parse(LS.getItem(SUP_BULLETINS_KEY)||'null');if(Array.isArray(v))return v;}catch(e){}return[];}
function supBulletinsSave(l){LS.setItem(SUP_BULLETINS_KEY,JSON.stringify(l.slice(-10)));tsSchedulePublish();}
function bcBulletins(){return tsIdentity().role==='supervisor'?supBulletins():((bcCache()||{}).bulletins||[]);}
function bulletinAcks(){try{const v=JSON.parse(LS.getItem(BULLETIN_ACK_KEY)||'null');if(v&&typeof v==='object'&&!Array.isArray(v))return v;}catch(e){}return{};}
function bulletinAcksList(){const m=bulletinAcks();return Object.keys(m).map(bid=>({bid,ts:m[bid]}));}
function bulletinAckAdd(bid){
  const m=bulletinAcks();m[String(bid)]=new Date().toISOString();
  const keys=Object.keys(m); // cap: oldest acks age out well after their bulletins have
  if(keys.length>40){keys.sort((a,b)=>String(m[a]).localeCompare(String(m[b])));while(keys.length>40){delete m[keys.shift()];}}
  LS.setItem(BULLETIN_ACK_KEY,JSON.stringify(m));
}
function bulletinAck(bid){
  bulletinAckAdd(bid);
  tsPushSnapshot(true); // read-receipt reaches the supervisor within one snapshot poll
  bulletinCheck();
  toast('Acknowledged');
}
function supAddBulletin(){
  const text=gv('ts-bulletin');
  if(!text){notify('Type the banner message first.');return;}
  const list=supBulletins();
  list.push({bid:uid(),ts:new Date().toISOString(),text});
  supBulletinsSave(list); // auto-publishes
  sv('ts-bulletin','');
  renderTeamSync();
  toast('Banner queued — publishing to the team. Staff must acknowledge it to continue.');
}
async function supRemoveBulletin(bid){
  const list=supBulletins();const i=list.findIndex(x=>x.bid===bid);if(i<0)return;
  if(!(await confirmDialog({title:'Remove this banner?',body:'Staff who haven’t acknowledged it yet will no longer see it.',confirmLabel:'Remove',danger:true})))return;
  list.splice(i,1);
  supBulletinsSave(list);
  renderTeamSync();
}
// The blocking modal itself. No backdrop click, no Escape — the only way through is the
// button. Multiple unacknowledged banners queue oldest-first.
function bulletinCheck(){
  const ov=document.getElementById('bulletin-overlay');
  if(tsIdentity().role==='supervisor'){if(ov)ov.remove();return;} // the author never blocks
  const acks=bulletinAcks();
  const pend=bcBulletins().filter(x=>x&&x.bid&&!acks[String(x.bid)]).sort((a,b)=>String(a.ts||'').localeCompare(String(b.ts||'')));
  if(!pend.length){if(ov)ov.remove();return;}
  const x=pend[0];
  const from=(bcCache()||{}).from||'Supervisor';
  let when=x.ts;try{when=new Date(x.ts).toLocaleString();}catch(e){}
  const html='<div style="background:var(--card);color:var(--ink);max-width:560px;width:calc(100% - 48px);border-radius:12px;box-shadow:0 12px 48px rgba(0,0,0,.45);padding:26px 28px">'
    +'<div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--amber-strong);margin-bottom:10px">📣 Team banner — acknowledgement required'+(pend.length>1?' (1 of '+pend.length+')':'')+'</div>'
    +'<div style="font-size:15px;line-height:1.5;white-space:pre-wrap;margin-bottom:8px">'+esc(String(x.text||''))+'</div>'
    +'<div style="font-size:12px;color:var(--muted);margin-bottom:18px">— '+esc(from)+', '+esc(when)+'</div>'
    +'<button class="btn primary" style="width:100%;padding:12px;font-size:14.5px" onclick="bulletinAck(\''+esc(String(x.bid))+'\')">I’ve read this</button>'
    +'</div>';
  if(ov){ov.innerHTML=html;return;}
  const d=document.createElement('div');
  d.id='bulletin-overlay';
  d.style.cssText='position:fixed;inset:0;z-index:10500;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center';
  d.innerHTML=html;
  document.body.appendChild(d);
}
// v2.7.0: read-only legacy accessor — only the one-time MIN migration still reads this key.
function phoneRoster(){try{const v=JSON.parse(LS.getItem(PHONE_ROSTER_KEY)||'null');if(Array.isArray(v))return v;}catch(e){}return[];}
// The broadcast field `phoneRosterWire` (frozen wire name) now carries a PROJECTION of the main
// roster's MIN clients, so staff still on ≤2.6.1 keep a sensible phone-caseload view.
function minRosterProjection(){
  return clients.filter(c=>c.sup==='MIN').map(c=>({id:String(c.id),first:String(c.first||''),last:String(c.last||''),
    cmsId:String(c.cmsId||''),caseNum:String(c.caseNum||''),phone:String(c.phone||''),
    installDate:String(c.installDate||''),status:c.initialPending?'pending intake':'active'}));
}
// ── Phone-caseload owner display name (Task 0, v2.2.0) ──
// WIRE-FORMAT NOTE (v2.3.0): code, DOM ids, and localStorage now use phone-roster
// names, but two names still cross the shared sync folder and MUST keep their old
// spelling until every install is >= v3: the broadcast field `phoneRosterWire` and the
// intake flag `forPhoneOwner`. Rename them only in a coordinated v3 wire-format bump. Only the DISPLAY name is dynamic:
// it comes from the supervisor broadcast config (phoneCaseloadOwner), defaulting to the
// original owner so nothing visibly changes until a supervisor reassigns the caseload.
function phoneCaseloadOwnerName(){
  let v;
  if(tsIdentity().role==='supervisor'){v=LS.getItem(PHONE_OWNER_KEY);}
  else{const b=bcCache();v=b&&b.phoneCaseloadOwner;}
  v=(v==null?'':String(v)).trim();
  return v||PHONE_OWNER_DEFAULT;
}
// Short form for badges/inline labels, e.g. "Jordan's Clients", "FOR JORDAN — MIN".
function phoneCaseloadFirstName(){return phoneCaseloadOwnerName().split(/\s+/)[0]||PHONE_OWNER_DEFAULT.split(/\s+/)[0];}
function phoneCaseloadOwnerSave(name){LS.setItem(PHONE_OWNER_KEY,(name==null?'':String(name)).trim());tsSchedulePublish();}
// Re-stamp the static (non-render-loop) DOM labels that name the phone-caseload owner.
// Called on launch and whenever a broadcast refresh may have changed the owner name.
function refreshPhoneCaseloadLabels(){
  const full=phoneCaseloadOwnerName(),first=phoneCaseloadFirstName();
  const nav=document.getElementById('nav-phone-roster-label');if(nav)nav.textContent='Minimum Clients';
  const title=document.getElementById('phone-roster-panel-title');if(title)title.textContent='Minimum Clients';
  const desc=document.getElementById('phone-roster-desc');
  if(desc)desc.innerHTML='<strong>Every MIN-level client on the shared roster — they appear here AND on the Client Roster.</strong> &nbsp;Most check in with '+esc(full)+' by phone each week; clients on a CAM device must come in person every week for the download. Click Open to view or edit a client.';
  try{applyNavShortcutTitles();}catch(e){}
}
// Supervisor-only: a persisted mirror of alerts staff have reported via their snapshots
// (keyed by alert id — each alert has exactly one owning device, so upserts never conflict).
function supTeamAlerts(){try{const v=JSON.parse(LS.getItem(SUP_TEAM_ALERTS_KEY)||'null');if(Array.isArray(v))return v;}catch(e){}return[];}
function supTeamAlertsSave(l){LS.setItem(SUP_TEAM_ALERTS_KEY,JSON.stringify(l));}
// A lightweight, cross-device-safe projection of a full local alert record — narrative is
// precomputed here (not shipped as raw clause fields) so it renders correctly anywhere.
function alertToProjection(a){
  return{id:a.id,clientName:a.clientName||'',caseNum:a.caseNum||'',refId:a.refId||'',
    cat:a.cat||'',type:a.type||'',typeOther:a.typeOther||'',date:a.date||'',time:a.time||'',
    disp:a.disp||'pending',courtRequired:!!a.courtRequired,
    courtNotified:!!a.courtNotified,courtNotifiedDate:a.courtNotifiedDate||null,
    arDone:!!a.arDone,arDate:a.arDate||null,
    discussed:!!a.discussed,discussedDate:a.discussedDate||null,discussedOutcome:a.discussedOutcome||'',
    forStaff:a.forStaff||'',narrative:narrativeFor(a),createdAt:a.createdAt||Date.now()};
}
// Whether a violation still needs something (mirrors alertIsOpen — same fields, works on
// either a full local alert or a cross-device projection).
function alertNeedsResolution(a){return alertIsOpen(a);}
function alertNeedsReasons(a){
  const r=[];
  if(!a.arDone)r.push('action report');
  if(a.courtRequired&&!a.courtNotified)r.push('court notification');
  if(a.disp==='pending'||a.disp==='unresolved')r.push('client contact');
  return r;
}
// "Recent violations" window: still-open ones stay indefinitely (until resolved), resolved
// ones age out after 14 days — keeps the team feed useful without growing unbounded.
function caseAlertKeep(a){
  if(alertNeedsResolution(a))return true;
  const anchor=a.courtNotifiedDate||a.arDate||a.date||'';
  return!!anchor&&anchor>=isoOf(addDays(new Date(),-14));
}
// ── Monitor-local intake completion (rides back to the supervisor in the snapshot) ──
function intakeLocal(){try{const v=JSON.parse(LS.getItem(INTAKE_LOCAL_KEY)||'null');if(v&&typeof v==='object')return v;}catch(e){}return{};}
function intakeLocalSave(m){LS.setItem(INTAKE_LOCAL_KEY,JSON.stringify(m));}
function intakeEffStatus(it){const l=intakeLocal();if(l[it.iid]&&l[it.iid].doneTs)return'done';return it.status;}
function intakeMarkDone(iid){
  const m=intakeLocal();
  if(m[iid]&&m[iid].doneTs)return;
  m[iid]={doneTs:new Date().toISOString()};
  intakeLocalSave(m);
  if(document.getElementById('panel-startday').classList.contains('active'))renderStartDay();
  updateNavBadges();
  tsPushSnapshot(true); // supervisor sees it done on the next snapshot read
}
// After "Log as Reported" for a roster client: mark any matching pending intake of mine done.
function intakeMarkDoneForClient(c){
  const my=syncNorm(tsIdentity().name);
  bcIntakes().forEach(it=>{
    if(intakeEffStatus(it)!=='pending')return;
    if(syncNorm(it.conductor)!==my)return;
    const r=it.rec||{};
    const idMatch=r.cmsId&&c.cmsId&&String(r.cmsId).trim()===String(c.cmsId).trim();
    const nameMatch=syncNorm(r.last)===syncNorm(c.last)&&syncNorm(r.first)===syncNorm(c.first);
    if(idMatch||nameMatch)intakeMarkDone(it.iid);
  });
}
async function tsCheckBroadcast(manual){
  if(!SyncFS.connected())return;
  let b=null;
  try{b=await tsReadBroadcast();}catch(e){if(manual)notify('Could not read the shared folder: '+e.message);return;}
  tsLastBroadcast=b;
  tsUnseen=!!(b&&b.ts&&b.ts!==LS.getItem(SYNC_SEEN_KEY));
  // v1.7: cache the broadcast for Start of Day / phone-caseload roster, and toast rolling
  // mid-day additions (new intakes / violations by id, not just a new timestamp)
  if(b){
    const prev=bcCache()||{intakes:[],violations:[],caseAlerts:[],ts:''};
    if(b.ts!==prev.ts){
      const prevI=new Set((prev.intakes||[]).map(x=>x.iid)),prevV=new Set((prev.violations||[]).map(x=>x.vid));
      const prevCA=new Set((prev.caseAlerts||[]).map(x=>x.id));
      const nI=(b.intakes||[]).filter(x=>!prevI.has(x.iid)).length;
      const nV=(b.violations||[]).filter(x=>!prevV.has(x.vid)).length;
      const nCA=(b.caseAlerts||[]).filter(x=>!prevCA.has(x.id)).length;
      bcCacheSave(b);
      vioNotifyCheck(); // v2.6.0: pop a notification if any new violation is routed to me
      sdAckPrune();
      if(prev.ts&&(nI||nV||nCA))toast('New broadcast: '+[nI?nI+' new initial'+(nI>1?'s':''):'',nV?nV+' violation'+(nV>1?'s':''):'',nCA?nCA+' case alert'+(nCA>1?'s':''):''].filter(Boolean).join(' \u00b7 '));
      const sd=document.getElementById('panel-startday');
      if(sd&&sd.classList.contains('active'))renderStartDay();
      if(document.getElementById('panel-phone-roster').classList.contains('active'))renderPhoneRoster();
    }
  }
  bulletinCheck(); // v2.7.0: any unacknowledged must-ack banner blocks the screen right now
  updateNavBadges();
  renderTeamSyncIfActive();
  if(tsUnseen&&manual!=='silent'&&!document.getElementById('panel-teamsync').classList.contains('active'))toast('Team broadcast waiting \u2014 see Team Sync');
}
let tsLastBroadcast=null,tsUnseen=false;
function tsClientExists(rec){
  return clients.some(c=>
    (rec.cmsId&&String(c.cmsId||'').trim()===String(rec.cmsId).trim())||
    (rec.caseNum&&String(c.caseNum||'').trim()===String(rec.caseNum).trim())||
    (syncNorm(c.last)===syncNorm(rec.last)&&syncNorm(c.first)===syncNorm(rec.first)));
}
function tsApplyBroadcast(){
  const b=tsLastBroadcast;if(!b)return;
  const id=tsIdentity();
  const mine=n=>syncNorm(n)===syncNorm(id.name);
  // 0. Staff list from the supervisor keeps everyone's dropdowns in step
  if(Array.isArray(b.staff)&&b.staff.length&&b.staff.every(s=>typeof s==='string'))staffSave(b.staff);
  // 1. Daily assignments — stored for the "Today's assignments" box, nothing touches the roster
  if(b.assignments){LS.setItem(SYNC_ASSIGN_KEY,JSON.stringify({ts:b.ts,from:String(b.from||''),all:b.assignments}));}
  // 2. (v1.8) Pushed clients retired. New intakes/clients now flow through the shared
  //    roster (roster.json), which everyone already sees \u2014 so a broadcast no longer
  //    injects clients into anyone's caseload; any `clients` array on an older broadcast is ignored.
  LS.setItem(SYNC_SEEN_KEY,b.ts);tsUnseen=false;updateNavBadges();
  renderTeamSyncIfActive();
  toast('Broadcast applied');
  tsPushSnapshot(true); // fresh numbers back to the supervisor
}
function tsDismissBroadcast(){
  const b=tsLastBroadcast;if(!b)return;
  LS.setItem(SYNC_SEEN_KEY,b.ts);tsUnseen=false;updateNavBadges();renderTeamSyncIfActive();
}
// ── v2.6.0 auto-publish: publishing is a side effect of changing supervisor data.
// Every supervisor-authored list save (intakes, violations, staff, phone roster, owner,
// alerts) schedules a debounced publish; the guard flag keeps the publish's own internal
// pruning saves from re-scheduling forever.
let _tsPublishing=false,_tsAutoPubTimer=null;
function tsSchedulePublish(){
  if(_tsPublishing)return;
  try{if(tsIdentity().role!=='supervisor'||!SyncFS.connected())return;}catch(e){return;}
  clearTimeout(_tsAutoPubTimer);
  _tsAutoPubTimer=setTimeout(()=>{tsPublishBroadcast({auto:true});},4000);
}
async function tsPublishBroadcast(opts){
  opts=opts||{};const auto=!!opts.auto;
  const id=tsIdentity();
  if(!SyncFS.connected()){if(!auto)notify('Connect the shared folder first.');return;}
  _tsPublishing=true;
  try{
  // auto mode never reads the composer DOM (the panel may not be rendered) — it
  // carries the previous message/assignments forward unchanged.
  const cached=bcCache()||{};
  const msg=auto?String(cached.message||''):gv('ts-msg');
  const assignRaw=auto?'':gv('ts-assign');
  const assignments=auto?(cached.assignments&&typeof cached.assignments==='object'?cached.assignments:{}):{};
  assignRaw.split('\n').forEach(line=>{
    const i=line.indexOf(':');
    if(i>0){const k=line.slice(0,i).trim(),v=line.slice(i+1).trim();if(k&&v)assignments[k]=v;}
  });
  // v1.7: prune before publishing — intakes stay until done/cancelled AND older than 7
  // days (cumulative history, never daily-reset); violations age out after 7 days.
  const cutoff=new Date(Date.now()-7*86400000).toISOString();
  let intakes=supIntakes().filter(it=>!(
    (it.status==='done'||it.status==='cancelled')&&String(it.doneTs||it.createdTs||'')<cutoff));
  intakes=intakes.map(it=>{const{staged,...pub}=it;return pub;}); // iid is NEVER regenerated — re-publish merges by iid
  const violations=supViolations().filter(v=>String(v.ts||'')>=cutoff);
  supIntakesSave(intakes);
  supViolationsSave(violations);
  // caseAlerts: my own alerts (freshly projected, so any local edit is current) plus
  // whatever staff reported back — open ones stay indefinitely, resolved ones age out
  // after 14 days (caseAlertKeep). Prune the persisted team mirror the same way.
  const myAlertsProjected=alerts.filter(caseAlertKeep).map(alertToProjection);
  const teamAlertsKept=supTeamAlerts().filter(caseAlertKeep);
  supTeamAlertsSave(teamAlertsKept);
  const myIds=new Set(myAlertsProjected.map(a=>a.id));
  const caseAlerts=myAlertsProjected.concat(teamAlertsKept.filter(a=>!myIds.has(a.id)));
  const b={
    type:'ptm_broadcast',version:2,appLatest:APP_VERSION,
    ts:new Date().toISOString(),from:id.name||'Supervisor',
    message:msg,assignments,staff:staffList(),
    intakes,violations,phoneRosterWire:minRosterProjection(),caseAlerts,
    bulletins:supBulletins(),
    phoneCaseloadOwner:phoneCaseloadOwnerName()
  };
  try{
    // v1.6: re-read before writing — warn if someone published a broadcast this app hasn't shown yet
    let cur=null;try{cur=await tsReadBroadcast();}catch(e){}
    if(cur&&cur.ts&&(!tsLastBroadcast||cur.ts!==tsLastBroadcast.ts)){
      if(auto)return; // never silently clobber someone else's newer broadcast — the next change re-schedules
      const who=cur.from||'someone';let when=cur.ts;try{when=new Date(cur.ts).toLocaleString();}catch(e){}
      if(!(await confirmDialog({title:'A newer broadcast exists',body:'Heads up: '+who+' published a newer broadcast ('+when+') that this app hasn\u2019t shown you yet.\n\nPublishing now will REPLACE it for the whole team. Continue?',confirmLabel:'Publish & replace',danger:true})))return;
    }
    await SyncFS.write('broadcast.json',JSON.stringify(b,null,1));
    LS.setItem(SYNC_SEEN_KEY,b.ts); // don't flag my own broadcast as unseen
    bcCacheSave(tsSanitizeBroadcast(JSON.parse(JSON.stringify(b)))); // keep my own cache in step
    if(!auto)toast('Broadcast published to the shared folder');
    renderTeamSyncIfActive();
  }catch(e){notifyBanner('Could not write to the shared folder: '+e.message);}
  }finally{_tsPublishing=false;}
}
// (v1.8) tsStageClient/tsUnstage removed with the pushed-clients feature.

// ── Supervisor team view (reads snapshot_*.json) ──
let tsTeam=[];
async function tsRefreshTeam(manual){
  if(!SyncFS.connected())return;
  try{
    const names=(await SyncFS.list()).filter(n=>/^snapshot_[a-z0-9._-]+\.json$/i.test(n));
    const out=[];
    for(const n of names){
      try{
        const raw=await SyncFS.read(n);if(raw==null)continue;
        const s=JSON.parse(raw);
        if(s&&s.type==='ptm_snapshot'&&s.stats&&typeof s.stats==='object')out.push(s);
      }catch(e){}
    }
    tsTeam=out.sort((a,b)=>String(a.monitor||'').localeCompare(String(b.monitor||'')));
    // v1.7: merge intake completions from team snapshots into the supervisor's list —
    // the next publish then carries the updated statuses to everyone (and a completed
    // intake can never reappear as pending on re-publish).
    if(tsIdentity().role==='supervisor'){tsMergeIntakeStatuses(out);tsMergeTeamAlerts(out);}
    renderTeamSyncIfActive();
    if(manual)toast(tsTeam.length+' snapshot(s) loaded');
  }catch(e){if(manual)notify('Could not read the shared folder: '+e.message);}
}
function tsMergeIntakeStatuses(snaps){
  const list=supIntakes();
  if(!list.length)return;
  let changed=false;
  snaps.forEach(s=>{
    (Array.isArray(s.intakesDone)?s.intakesDone:[]).forEach(d=>{
      if(!d||typeof d!=='object'||typeof d.iid!=='string')return;
      const it=list.find(x=>x.iid===d.iid);
      if(it&&it.status==='pending'){
        // (v2.7.0) no phone-roster flip needed — the conductor's app put the MIN client
        // straight onto the shared roster at Start intake.
        it.status='done';it.doneTs=typeof d.doneTs==='string'?d.doneTs:new Date().toISOString();
        changed=true;
      }
    });
    (Array.isArray(s.intakesFtr)?s.intakesFtr:[]).forEach(d=>{
      if(!d||typeof d!=='object'||typeof d.iid!=='string')return;
      const it=list.find(x=>x.iid===d.iid);
      if(it&&it.status==='pending'&&!it.ftr){it.ftr=true;changed=true;}
    });
  });
  if(changed)supIntakesSave(list);
}
// Upsert violations staff have reported via their snapshots into the supervisor's team
// mirror, by id — each alert has exactly one owning device, so this never conflicts with
// the supervisor's own alerts (a separate, never-merged array).
function tsMergeTeamAlerts(snaps){
  const store=supTeamAlerts();
  const byId={};store.forEach(a=>{byId[a.id]=a;});
  let changed=false;
  snaps.forEach(s=>{
    (Array.isArray(s.myAlerts)?s.myAlerts:[]).forEach(a=>{
      if(!a||typeof a!=='object'||typeof a.id!=='string'||!a.id||typeof a.clientName!=='string')return;
      byId[a.id]=a;changed=true;
    });
  });
  if(changed)supTeamAlertsSave(Object.values(byId));
}
function tsAgeDays(iso){const d=new Date(iso);if(isNaN(d))return null;return Math.floor((Date.now()-d.getTime())/86400000);}
// v2.7.0: is a snapshot's machine current on app version + client data, relative to MY
// latest state? Data is "current" within 10 minutes of my roster.json stamp (covers the
// poll + heartbeat lag); machines on pre-2.7.0 apps send no rosterUpdatedAt and read as
// unknown — the app-version check flags those anyway.
function tsCurrency(s){
  const myDataTs=Date.parse(LS.getItem(ROSTER_SEEN_KEY)||'')||0;
  const appOk=tsCmpVer(s.app||'0',APP_VERSION)>=0;
  const dTs=Date.parse(s.rosterUpdatedAt||'');
  const dataOk=!myDataTs||(!isNaN(dTs)&&(myDataTs-dTs)<=10*60*1000);
  return{appOk,dataOk,ok:appOk&&dataOk};
}

// ── Panel rendering ──
function renderTeamSyncIfActive(){
  const p=document.getElementById('panel-teamsync');
  if(!p||!p.classList.contains('active'))return;
  // v2.1: background refreshes (team snapshots, broadcast checks) used to rebuild this
  // panel while someone was mid-keystroke — text survived but FOCUS didn't, so typing
  // into the staff-list box (or any composer field) silently went nowhere. If a text
  // field inside the panel is focused, skip this cosmetic refresh; the next cycle
  // catches up after they click away. Deliberate actions call renderTeamSync() directly.
  const ae=document.activeElement,root=document.getElementById('ts-root');
  if(ae&&root&&root.contains(ae)&&/^(INPUT|TEXTAREA)$/.test(ae.tagName)&&ae.type!=='checkbox'&&ae.type!=='radio')return;
  renderTeamSync();
}
function renderTeamSync(){
  const root=document.getElementById('ts-root');if(!root)return;
  // Preserve half-typed composer fields across re-renders (refreshUI can fire mid-compose)
  const keep={};['ts-msg','ts-assign','ts-staff-new','ts-vio-name','ts-vio-text','ts-name','ts-bulletin'].forEach(k=>{const el=document.getElementById(k);if(el)keep[k]=el.value;});
  const id=tsIdentity(),mode=SyncFS.mode();
  let h='';
  // Identity card — supervisors type their name (they author the staff list); monitors
  // pick theirs from a locked dropdown. No free-text path for monitors.
  const idState=tsIdentityState();
  const fr=firstRunSteps(); // first-run rail: which of {folder, name} is the next step
  h+='<div class="card'+(fr.active&&fr.name?' setup-pulse':'')+'"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Who am I'+(fr.active?'<span class="setup-chip'+(fr.name?' on':'')+'">Step 2 of 2</span>':'')+'</div>';
  if(idState==='invalid'){
    h+='<div class="sd-banner block" style="margin-bottom:10px">Your name is no longer on the staff list — re-select it below. Assignments and intakes won’t match until you do.</div>';
  }
  h+='<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">';
  if(id.role!=='monitor'){ // supervisor + reception free-type their name
    h+='<div class="form-group" style="margin:0"><label>Your name</label><input type="text" id="ts-name" value="'+esc(id.name)+'" placeholder="'+(id.role==='reception'?'e.g. Front Desk':'e.g. Alex')+'" style="width:180px"></div>';
  }else{
    const src=tsStaffSource();
    const names=src.list.filter(s=>s!=='Myself');
    const selectedOk=idState==='ok';
    h+='<div class="form-group" style="margin:0"><label>Your name</label><select id="ts-name" style="width:200px"><option value="">-- select your name --</option>'
      +names.map(s=>'<option value="'+esc(s)+'"'+(selectedOk&&syncNorm(s)===syncNorm(id.name)?' selected':'')+'>'+esc(s)+'</option>').join('')+'</select></div>';
  }
  h+='<div class="form-group" id="ts-role-wrap" style="margin:0'+(id.role!=='monitor'?'':';display:none')+'"><label>Role</label><select id="ts-role" style="width:190px"><option value="monitor"'+(id.role==='monitor'?' selected':'')+'>Monitor</option><option value="supervisor"'+(id.role==='supervisor'?' selected':'')+'>Supervisor</option><option value="reception"'+(id.role==='reception'?' selected':'')+'>Reception (front desk only)</option></select></div>'
    +'<button class="btn sm" onclick="tsSaveIdentityFromUI()">Save</button>'
    +'</div>';
  if(id.role==='reception'){
    h+='<div style="font-size:12px;color:var(--muted);margin-top:8px">Reception mode: only the Front Desk screen shows. Check-ins reach the whole team; nothing else on this machine can change client data.</div>';
  }
  if(id.role==='monitor'){
    const src=tsStaffSource();
    if(!SyncFS.connected()&&idState==='unset'){
      h+='<div style="font-size:12px;color:var(--amber-ink);margin-top:8px">Connect the shared folder below FIRST — the name list comes from the supervisor’s broadcast. Then pick your name here.</div>';
    }else if(!src.fromBroadcast){
      h+='<div style="font-size:12px;color:var(--muted);margin-top:8px">Showing the built-in staff list — it will update automatically from the supervisor’s first broadcast.</div>';
    }
    h+='<div style="font-size:12px;margin-top:8px"><a href="#" onclick="tsToggleSupSetup();return false" style="color:var(--muted)">supervisor setup</a></div>';
  }
  h+='</div>';
  // Connection card
  h+='<div class="card'+(fr.active&&fr.folder?' setup-pulse':'')+'"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Shared folder'+(fr.active?'<span class="setup-chip'+(fr.folder?' on':'')+'">Step 1 of 2</span>':'')+'</div>';
  if(mode==='unsupported'){
    h+='<div style="font-size:13px;color:var(--red-ink)">This browser can\u2019t connect to a folder directly. Open this file in <strong>Chrome or Edge</strong>, or use the desktop (Electron) version for fully automatic sync.</div></div>';
    root.innerHTML=h;return;
  }
  if(SyncFS.state==='connected'){
    h+='<div style="font-size:13px;color:var(--green-ink);margin-bottom:8px">\u2713 Connected'+(mode==='electron'?' \u2014 '+esc(SyncFS.path||''):'')+' <span style="color:var(--muted)">('+(mode==='electron'?'desktop app \u2014 automatic':'browser \u2014 reconnect each session')+')</span></div>'
      +'<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" onclick="tsManualCheck()">Check for updates now</button><button class="btn sm" onclick="SyncFS.connect().then(ok=>{if(ok){toast(\'Folder changed\');renderTeamSync();}})">Change folder\u2026</button></div>';
  }else if(SyncFS.state==='needs-gesture'){
    h+='<div style="font-size:13px;color:var(--amber-ink);margin-bottom:8px">Folder remembered from last time \u2014 one click to reconnect.</div>'
      +'<button class="btn primary" onclick="SyncFS.reconnect().then(ok=>{if(ok){renderTeamSync();tsAfterConnect();}})">Reconnect shared folder</button>';
  }else{
    h+='<div style="font-size:13px;color:var(--muted);margin-bottom:8px">Pick the team sync folder on the networked drive (e.g. <code>S:\\PretrialMonitor\\sync</code>). You\u2019ll need read/write access to it.</div>'
      +'<button class="btn primary" onclick="SyncFS.connect().then(ok=>{if(ok){renderTeamSync();tsAfterConnect();}})">Connect shared folder\u2026</button>';
  }
  h+='</div>';
  if(SyncFS.state==='connected'){
    if(!id.name){
      h+='<div class="card" style="border-color:var(--amber-border);background:var(--amber-soft)"><div style="font-size:13px;color:var(--amber-ink)">Enter your name above and save \u2014 it names your snapshot file and matches assignments to you.</div></div>';
    }else if(id.role==='supervisor'){
      h+=tsSupervisorHTML(id);
    }else if(id.role==='reception'){
      h+='<div class="card"><div style="font-size:13px;color:var(--green-ink)">✓ Reception machine is set up — check-ins reach the team through this folder. Nothing else to configure; use the sidebar to get back to the <a href="#" onclick="showPanel(\'frontdesk\');return false" style="color:var(--accent)">Front Desk</a>.</div></div>';
    }else{
      h+=tsMonitorHTML(id);
    }
  }
  h+=tsToolsHTML();
  root.innerHTML=h;
  Object.keys(keep).forEach(k=>{const el=document.getElementById(k);if(el&&keep[k]!==undefined&&!el.value)el.value=keep[k];});
}
// ── v2.6.0 CMS bridge: a bookmarklet that runs ON the CMS page (same origin, so the
// logged-in session works), grabs the client id + page text + best-effort JSON from the
// two XHR endpoints, and copies a PTM1: payload for the Add Client "Fill from paste" box.
const PTM_BOOKMARKLET="javascript:(async()=>{try{const t=document.body.innerText;const id=(location.pathname.match(/\\/client\\/(\\d{3,10})/i)||t.match(/Client\\s*ID:?\\s*(\\d{3,10})/i)||[])[1]||'';const d={v:1,src:'cms',clientId:id,text:t.slice(0,6000)};if(id){const g=async u=>{try{const r=await fetch(u,{credentials:'include'});return r.ok?await r.json():null;}catch(e){return null;}};d.summary=await g('getClientConstantSummary?clientId='+id)||await g('/client/getClientConstantSummary?clientId='+id);d.programs=await g('clientPrograms?clientId='+id)||await g('/client/clientPrograms?clientId='+id);}const p='PTM1:'+btoa(unescape(encodeURIComponent(JSON.stringify(d))));await navigator.clipboard.writeText(p);alert('Copied for PTM - open + Add Client and click Fill from paste.');}catch(e){alert('PTM copy failed: '+e);}})();";
function tsToolsHTML(){
  return '<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">CMS bridge — “Copy for PTM” bookmarklet</div>'
    +'<div style="font-size:12.5px;color:var(--muted);margin-bottom:8px">One-time setup: show the bookmarks bar (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>), right-click it → <em>Add page…</em>, name it <strong>Copy for PTM</strong>, and paste the code below as the URL. Then, on any client’s CMS page: click the bookmark → in PTM open <strong>+ Add Client</strong> → <strong>Paste from CMS</strong> → <kbd>Ctrl</kbd>+<kbd>V</kbd> → Fill.</div>'
    +'<div style="display:flex;gap:8px"><input type="text" readonly id="ptm-bm" value="'+esc(PTM_BOOKMARKLET)+'" style="flex:1;font-family:ui-monospace,Consolas,monospace;font-size:11px" onclick="this.select()" aria-label="Bookmarklet code"><button class="btn sm copy" onclick="navigator.clipboard.writeText(PTM_BOOKMARKLET).then(()=>toast(\'Bookmarklet copied — paste it as a bookmark URL\'))">Copy</button></div></div>';
}
function tsMonitorHTML(id){
  let h='';
  const b=tsLastBroadcast;
  // Update-available banner
  if(b&&b.appLatest&&tsCmpVer(b.appLatest,APP_VERSION)>0){
    h+='<div class="alert-row alert-missed" style="margin-bottom:14px"><div><div class="alert-name">App update available (v'+esc(b.appLatest)+' \u2014 you\u2019re on v'+APP_VERSION+')</div><div class="alert-detail">Close this and reopen the app file from the shared drive to get the new version. Your data is safe \u2014 it lives in this browser, not the file.</div></div></div>';
  }
  // Drift guard: matching is suppressed until a valid staff-list name is selected
  const matchOK=tsMatchingEnabled();
  // Broadcast inbox
  if(b){
    const mineAssign=(matchOK&&b.assignments)?Object.keys(b.assignments).find(k=>syncNorm(k)===syncNorm(id.name)):null;
    const myClients=(b.clients||[]).filter(r=>r&&(!r.toMonitor||(matchOK&&syncNorm(r.toMonitor)===syncNorm(id.name))));
    const myIntakesN=matchOK?(b.intakes||[]).filter(it=>syncNorm(it.conductor)===syncNorm(id.name)&&intakeEffStatus(it)==='pending').length:0;
    const vioN=(b.violations||[]).length;
    h+='<div class="card'+(tsUnseen?'" style="border-color:var(--info-border);background:var(--accent-soft)':'')+'"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">'+(tsUnseen?'\u2709 New broadcast':'Last broadcast')+' \u2014 from '+esc(b.from||'supervisor')+', '+esc(isoDayOfTs(b.ts))+'</div>';
    if(b.message)h+='<div style="font-size:13px;margin-bottom:8px;white-space:pre-wrap">'+esc(b.message)+'</div>';
    if(mineAssign)h+='<div style="font-size:13px;margin-bottom:8px"><strong>Your assignment today:</strong> '+esc(b.assignments[mineAssign])+'</div>';
    if(myIntakesN)h+='<div style="font-size:13px;margin-bottom:8px"><strong>'+myIntakesN+' initial'+(myIntakesN>1?'s':'')+' assigned to you</strong> \u2014 see <a href="#" onclick="showPanel(\'startday\');return false" style="color:var(--accent)">Start of Day</a> to run them.</div>';
    if(vioN)h+='<div style="font-size:13px;margin-bottom:8px">'+vioN+' violation'+(vioN>1?'s':'')+' on the morning list \u2014 see Start of Day.</div>';
    if(myClients.length)h+='<div style="font-size:13px;margin-bottom:8px"><strong>'+myClients.length+' client(s) pushed to you:</strong> '+myClients.map(r=>esc((r.last||'')+', '+(r.first||''))).join(' \u00b7 ')+'</div>';
    if(tsUnseen)h+='<div style="display:flex;gap:8px"><button class="btn primary sm" onclick="tsApplyBroadcast()">Apply</button><button class="btn sm" onclick="tsDismissBroadcast()">Dismiss</button></div>';
    h+='</div>';
  }else{
    h+='<div class="empty-state" style="margin-bottom:14px">No broadcast in the shared folder yet.</div>';
  }
  // Today's assignments (applied)
  try{
    const a=JSON.parse(LS.getItem(SYNC_ASSIGN_KEY)||'null');
    if(a&&a.all){
      h+='<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Assignments \u2014 '+esc(isoDayOfTs(a.ts))+'</div>'
        +Object.keys(a.all).map(k=>'<div style="font-size:13px;padding:3px 0"><strong>'+esc(k)+':</strong> '+esc(String(a.all[k]))+'</div>').join('')+'</div>';
    }
  }catch(e){}
  // Snapshot
  const sent=LS.getItem('ptm_snapshot_sent');
  h+='<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">My snapshot</div>'
    +'<div style="font-size:13px;color:var(--muted);margin-bottom:8px">Sends your caseload numbers and flagged clients to the supervisor\u2019s Team view. Sent automatically when you connect and when you apply a broadcast.'+(sent?' Last sent: '+esc(sent.slice(0,10))+'.':'')+'</div>'
    +'<button class="btn sm" onclick="tsPushSnapshot()">Send snapshot now</button></div>';
  return h;
}
function tsSupervisorHTML(id){
  let h='';
  // Staff list editor — changes ride along with the next broadcast
  h+='<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Staff list <span style="font-weight:400;text-transform:none;letter-spacing:0">— powers the monitor dropdowns; sent to the team with your next broadcast</span></div>'
    +staffList().map((s,i)=>'<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid var(--hairline);font-size:13px"><span>'+esc(s)+(s==='Myself'?' <span style="color:var(--muted);font-size:12px">(resolves to whoever is signed in)</span>':'')+'</span><button class="btn sm danger" onclick="staffRemove('+i+')">Remove</button></div>').join('')
    +'<div style="display:flex;gap:8px;margin-top:10px"><input type="text" id="ts-staff-new" placeholder="Add staff member… (Enter to add)" style="flex:1" onkeydown="if(event.key===\'Enter\'){event.preventDefault();staffAdd();}"><button class="btn sm" onclick="staffAdd()">Add</button></div></div>';
  // Minimum-caseload owner — display name only; rides the next broadcast.
  h+='<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Minimum caseload owner <span style="font-weight:400;text-transform:none;letter-spacing:0">— the staff member MIN-level clients call in to; new MIN intakes join the shared roster assigned to this name</span></div>'
    +'<div style="display:flex;gap:8px"><input type="text" id="ts-phone-owner" value="'+esc(phoneCaseloadOwnerName())+'" placeholder="'+esc(PHONE_OWNER_DEFAULT)+'" style="flex:1" onkeydown="if(event.key===\'Enter\'){event.preventDefault();tsSavePhoneOwner();}"><button class="btn sm" onclick="tsSavePhoneOwner()">Save</button></div>'
    +'<div style="font-size:12px;color:var(--muted);margin-top:6px">Sent to the team with your next broadcast publish. Existing MIN clients keep whoever they were assigned to; new intakes go to this name.</div></div>';
  // Scheduled initials \u2014 structured intakes replace the free-text assignments
  const intakes=supIntakes().slice().sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.createdTs||'').localeCompare(a.createdTs||''));
  h+='<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted)">Scheduled initials</div><button class="btn primary sm" onclick="openIntakeModal()">+ Schedule an initial</button></div>'
    +'<div style="font-size:12px;color:var(--muted);margin-bottom:8px">Enter the client fully once \u2014 the conductor\u2019s app imports it with zero retyping. MIN-level intakes are conducted <em>for '+esc(phoneCaseloadFirstName())+'</em>; the client joins the shared roster as a Minimum client assigned to '+esc(phoneCaseloadFirstName())+', not the conductor\u2019s caseload. Rolling additions during the day are normal: stage, publish, done.</div>';
  if(!intakes.length){
    h+='<div style="font-size:13px;color:var(--muted)">No intakes scheduled. Click "+ Schedule an initial" to add one.</div>';
  }else{
    h+=intakes.map(it=>{
      const r=it.rec||{};
      const chip='<span class="badge badge-'+(it.status==='done'?'done':it.status==='cancelled'?'cancelled':'pend')+'">'+esc(it.status)+'</span>';
      const staged=it.staged?' <span style="font-size:12px;color:var(--amber-strong);font-weight:700">publishing…</span>':'';
      const ownerBadge=it.forPhoneOwner?' <span class="badge badge-forphone">FOR '+esc(phoneCaseloadFirstName().toUpperCase())+' \u2014 MIN</span>':'';
      const ftr=it.ftr?' <span class="badge badge-failed">failed to appear</span>':'';
      let btns='';
      if(it.status==='pending')btns+='<button class="btn sm" onclick="openIntakeModal(\''+esc(it.iid)+'\')">Edit</button>';
      if(it.staged&&it.status==='pending')btns+='<button class="btn sm danger" onclick="supRemoveIntake(\''+esc(it.iid)+'\')">Remove</button>';
      else if(it.status==='pending')btns+='<button class="btn sm danger" onclick="supCancelIntake(\''+esc(it.iid)+'\')">Cancel</button>';
      return '<div class="sync-row"><div class="sync-row-main"><div class="sync-row-name">'+esc((r.last||'')+', '+(r.first||''))+' '+chip+ownerBadge+ftr+staged+'</div>'
        +'<div class="sync-row-sub">'+esc(fmtDate(it.date))+' \u00b7 conducted by '+esc(it.conductor)+(r.sup?' \u00b7 '+esc(r.sup)+' PTS':'')+(r.caseNum?' \u00b7 '+esc(r.caseNum):'')+(it.doneTs?' \u00b7 done '+esc(String(it.doneTs).slice(0,10)):'')+'</div></div>'
        +'<div style="display:flex;gap:6px;flex-shrink:0">'+btns+'</div></div>';
    }).join('');
  }
  h+='</div>';
  // Morning violations
  const vios=supViolations().slice().sort((a,b)=>(b.ts||'').localeCompare(a.ts||''));
  h+='<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Morning violations <span style="font-weight:400;text-transform:none;letter-spacing:0">\u2014 monitors see these under "Since your last sign-in"</span></div>'
    // v2.6.0 triage: paste the tech emails whole; names are matched against the shared
    // roster and routed to each client's monitor. Manual entry below stays as fallback.
    +'<div style="margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid var(--hairline)">'
    +'<textarea id="ts-triage" rows="4" placeholder="Paste the tech violation email(s) here \u2014 client names get matched to the shared roster and routed to their monitor." style="width:100%"></textarea>'
    +'<div style="display:flex;gap:8px;margin-top:6px;align-items:center"><button class="btn sm primary" onclick="supTriageScan()">Scan pasted text</button><span id="ts-triage-status" style="font-size:12px;color:var(--muted)"></span></div>'
    +'<div id="ts-triage-results" style="margin-top:8px"></div></div>'
    +'<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:8px">'
    +'<div class="form-group" style="margin:0"><label>Client name</label><input type="text" id="ts-vio-name" placeholder="Last, First" style="width:170px"></div>'
    +'<div class="form-group" style="margin:0;flex:1;min-width:220px"><label>What happened</label><input type="text" id="ts-vio-text" placeholder="e.g. exclusion zone entry overnight, court notified" style="width:100%"></div>'
    +'<button class="btn sm" onclick="supAddViolation()">Add</button></div>';
  if(vios.length){
    h+=vios.map(v=>'<div class="sync-row"><div class="sync-row-main"><div class="sync-row-name">'+esc(v.clientName||'(no name)')+'</div><div class="sync-row-sub">'+esc(isoDayOfTs(v.ts))+' \u00b7 '+esc(v.text||'')+'</div></div><button class="btn sm danger" onclick="supRemoveViolation(\''+esc(v.vid)+'\')">Remove</button></div>').join('');
  }else{
    h+='<div style="font-size:13px;color:var(--muted)">Nothing listed. Entries age out of the broadcast after 7 days.</div>';
  }
  h+='</div>';
  // v2.8.0 weekly reconciliation: front-desk check-ins vs monitor-logged reports
  h+=repCmpCardHTML();
  // v2.7.0 must-ack team banner: compose + per-person read-receipts
  const buls=supBulletins().slice().reverse();
  h+='<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Team banner <span style="font-weight:400;text-transform:none;letter-spacing:0">— blocks every staff screen until each person clicks “I’ve read this”; receipts show below</span></div>'
    +'<div style="display:flex;gap:8px;align-items:flex-start;margin-bottom:10px"><textarea id="ts-bulletin" rows="2" placeholder="e.g. Reminder: all CAM clients now report in person every week for the download." style="flex:1"></textarea><button class="btn primary sm" onclick="supAddBulletin()">Send</button></div>';
  if(buls.length){
    // Receipt columns: the staff list plus anyone who has ever snapshotted (covers reception)
    const people=[];
    staffList().filter(s=>s&&s!=='Myself'&&syncNorm(s)!==syncNorm(id.name)).forEach(n=>people.push(n));
    tsTeam.forEach(s=>{if(s.monitor&&syncNorm(s.monitor)!==syncNorm(id.name)&&!people.some(p=>syncNorm(p)===syncNorm(s.monitor)))people.push(s.monitor);});
    const ackOf=(name,bid)=>{
      const s=tsTeam.find(t=>syncNorm(t.monitor||'')===syncNorm(name));
      if(!s)return null;
      const a=(Array.isArray(s.bulletinAcks)?s.bulletinAcks:[]).find(x=>x&&x.bid===bid);
      return a?String(a.ts||''):null;
    };
    h+=buls.map(b=>{
      let when=b.ts;try{when=new Date(b.ts).toLocaleString('en-US',{month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'});}catch(e){}
      const chips=people.map(n=>{
        const ts=ackOf(n,b.bid);
        return ts?'<span class="badge badge-done" title="read '+esc(new Date(ts).toLocaleString())+'">'+esc(n)+' ✓</span>'
                 :'<span class="badge badge-pend">'+esc(n)+' — pending</span>';
      }).join(' ');
      return '<div class="sync-row" style="flex-direction:column;align-items:stretch"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div class="sync-row-main"><div class="sync-row-name" style="white-space:pre-wrap">'+esc(b.text||'')+'</div><div class="sync-row-sub">sent '+esc(when)+'</div></div><button class="btn sm danger" onclick="supRemoveBulletin(\''+esc(b.bid)+'\')">Remove</button></div>'
        +'<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px">'+chips+'</div></div>';
    }).join('');
  }else{
    h+='<div style="font-size:13px;color:var(--muted)">No banners sent yet. The last 10 stay listed here with per-person read-receipts (updated by staff snapshots, ~5 min).</div>';
  }
  h+='</div>';
  // Composer
  h+='<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Compose broadcast</div>'
    +'<div class="form-group"><label>Message to the team (optional)</label><textarea id="ts-msg" rows="2" placeholder="e.g. Reminder: progress reports due by the 3rd." style="width:100%"></textarea></div>'
    +'<details style="margin:6px 0 10px"><summary style="cursor:pointer;font-size:12px;color:var(--muted)">Legacy free-text assignments (old format \u2014 use Scheduled initials above instead)</summary>'
    +'<div class="form-group" style="margin-top:6px"><label>Daily assignments \u2014 one per line, <code>Name: text</code></label><textarea id="ts-assign" rows="3" placeholder="'+AGENCY_CONFIG.examples.assignments+'" style="width:100%"></textarea></div></details>';
  h+='<div style="margin-top:10px"><button class="btn primary" onclick="tsPublishBroadcast()">Publish to shared folder</button></div></div>';
  // v2.7.0 Who's current \u2014 concrete proof that app + client-data updates reached every machine
  h+='<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted)">Who\u2019s current \u2014 app &amp; data per machine</div><button class="btn sm" onclick="tsRefreshTeam(true)">Refresh</button></div>';
  if(!tsTeam.length){
    h+='<div style="font-size:13px;color:var(--muted)">No snapshots yet \u2014 each machine appears here after it connects to the shared folder.</div>';
  }else{
    h+='<div style="font-size:12px;color:var(--muted);margin-bottom:6px">Green = that machine runs your app version and holds your latest client data. Rows refresh with each snapshot (about every 5 minutes while their app is open).</div>';
    h+=tsTeam.map(s=>{
      const cur=tsCurrency(s);
      const dataLbl=s.rosterUpdatedAt?new Date(s.rosterUpdatedAt).toLocaleString('en-US',{month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'}):'unknown (older app)';
      const snapAge=(()=>{const t=Date.parse(s.exported||'');if(isNaN(t))return'';const m=Math.floor((Date.now()-t)/60000);return m<1?'just now':m<60?m+'m ago':m<1440?Math.floor(m/60)+'h ago':Math.floor(m/1440)+'d ago';})();
      return '<div class="sync-row"'+(cur.ok?'':' style="border-color:var(--amber-border);background:var(--amber-soft)"')+'><div class="sync-row-main"><div class="sync-row-name">'+(cur.ok?'\ud83d\udfe2':'\ud83d\udfe0')+' '+esc(s.monitor||'?')+(s.role==='reception'?' <span class="badge badge-pend">reception</span>':'')+'</div>'
        +'<div class="sync-row-sub">app v'+esc(s.app||'?')+(cur.appOk?'':' \u2014 <strong>behind v'+APP_VERSION+', needs a reload</strong>')+' \u00b7 data as of '+esc(dataLbl)+(cur.dataOk?'':' \u26a0 older than yours')+(snapAge?' \u00b7 last seen '+snapAge:'')+'</div></div></div>';
    }).join('');
  }
  h+='</div>';
  // Team view
  h+='<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted)">Team \u2014 latest snapshots</div><button class="btn sm" onclick="tsRefreshTeam(true)">Refresh</button></div>';
  if(!tsTeam.length){
    h+='<div style="font-size:13px;color:var(--muted)">No snapshots found yet. Monitors send one automatically the first time they connect their app to this folder.</div>';
  }else{
    h+=tsTeam.map(s=>{
      const age=tsAgeDays(s.exported);
      const stale=age!=null&&age>7;
      const st=s.stats||{};
      let row='<div class="sync-row" style="flex-direction:column;align-items:stretch'+(stale?';border-color:var(--amber-border);background:var(--amber-soft)':'')+'">'
        +'<div style="display:flex;justify-content:space-between;align-items:center"><div class="sync-row-name">'+esc(s.monitor||'?')+'</div><div style="font-size:12px;color:'+(stale?'var(--amber-ink)':'var(--muted)')+'">'+(age==null?'':age===0?'today':age+'d old')+(stale?' \u26a0 stale':'')+'</div></div>'
        +'<div style="font-size:12px;color:var(--muted);margin-top:3px">Caseload '+(st.caseload||0)+' \u00b7 Missed '+(st.missed||0)+' \u00b7 Needs setup '+(st.needsSetup||0)+' \u00b7 Open alerts '+(st.alertsOpen||0)+' \u00b7 PR remaining '+(st.prRemaining||0)+'</div>';
      const exc=[];
      (Array.isArray(s.flaggedFtr)?s.flaggedFtr:[]).filter(f=>f&&f.weeks>=2).forEach(f=>exc.push('<span style="color:var(--red-ink)">'+esc((f.last||'')+', '+(f.first||''))+' \u2014 '+(f.weeks|0)+' wks missing'+(f.needsAction?' \u00b7 action report due':'')+'</span>'));
      (Array.isArray(s.courtPending)?s.courtPending:[]).forEach(a=>exc.push('<span style="color:var(--info-ink)">'+esc(a.clientName||'')+' \u2014 court notification pending ('+esc(a.type||'')+')</span>'));
      // v1.7: this staffer's intakes at a glance
      supIntakes().filter(it=>syncNorm(it.conductor)===syncNorm(s.monitor||'')&&it.status!=='cancelled').forEach(it=>{
        const r=it.rec||{};
        exc.push('<span style="color:'+(it.status==='done'?'var(--green-ink)':'var(--amber-ink)')+'">Intake '+esc(fmtDate(it.date))+' \u2014 '+esc((r.last||'')+', '+(r.first||''))+' \u00b7 '+esc(it.status)+(it.forPhoneOwner?' \u00b7 for '+esc(phoneCaseloadFirstName()):'')+(it.ftr?' \u00b7 failed to appear':'')+'</span>');
      });
      if(exc.length)row+='<div style="font-size:12px;margin-top:5px;display:flex;flex-direction:column;gap:2px">'+exc.join('')+'</div>';
      row+='</div>';
      return row;
    }).join('');
  }
  h+='</div>';
  return h;
}
function tsManualCheck(){
  const id=tsIdentity();
  rosterRefresh(); // pull the latest shared roster (and push any newer local edits back)
  if(id.role==='supervisor'){tsRefreshTeam(true);tsCheckBroadcast('silent');}
  else{tsCheckBroadcast(true).then(()=>{if(!tsUnseen)toast('No new broadcast');});tsPushSnapshot(true);}
}
async function tsAfterConnect(){
  const id=tsIdentity();
  await rosterInitialSync(); // shared roster: seed or merge my caseload in before anything else
  runAutoFlagsOnce(); // v2.9.1: overdue-report flags only AFTER the merge — see checkAutoFlags
  if(id.role==='supervisor'){await tsRefreshTeam(false);await tsCheckBroadcast('silent');}
  else{await tsCheckBroadcast('silent');await tsPushSnapshot(true);}
  fdPoll(); // front desk: pick up anything waiting the moment the folder connects
  pgPoll(); // staff pages likewise
  renderTeamSyncIfActive();
  maybeCompleteFirstRun();
  bkAuto(); // shared-folder auto-backup as soon as a folder is (re)connected
  vioNotifyCheck();
  refreshUI(); // supervisor exceptions + monitor badges reflect the fresh team data
}
async function tsInit(){
  await SyncFS.restore();
  // Supervisors hold no caseload of their own, so default them to the all-clients view.
  if(tsIdentity().role==='supervisor'){rosterFilter.scope='all';const sc=document.getElementById('chip-scope');if(sc){sc.classList.remove('on');sc.textContent='All clients';}}
  if(SyncFS.connected())await tsAfterConnect();
  // v2.9.1: no shared folder on this install — local data is all there is, flag now.
  // (needs-gesture waits for the reconnect click; see the note at checkAutoFlags.)
  if(!SyncFS.connected()&&SyncFS.state!=='needs-gesture')runAutoFlagsOnce();
  renderTeamSyncIfActive();
  updateNavBadges();
  if(SyncFS.state==='needs-gesture')refreshUI(); // surface the Start of Day reconnect banner on first paint
  setInterval(()=>{ // periodic re-check while the app is open
    if(!SyncFS.connected())return;
    const id=tsIdentity();
    // v2.6.0: the supervisor's "Needs attention" list lives on Start of Day now, so team
    // snapshots refresh every cycle regardless of which panel is open.
    if(id.role==='supervisor'){tsRefreshTeam(false).then(()=>{try{refreshUI();}catch(e){}});tsCheckBroadcast('silent');}
    // v2.7.0: everyone else heartbeats a snapshot each cycle, so the supervisor's
    // Who's-current table and banner read-receipts stay live without manual sends.
    else{tsCheckBroadcast('silent');tsPushSnapshot(true);}
  },5*60*1000);
  // v2.7.0: the roster pull runs on its own fast timer (one small file, cheap on the LAN
  // share) so a supervisor edit reaches every screen within ~a minute, and the sidebar
  // sync chip ticks even when nothing else is happening.
  setInterval(()=>{
    if(SyncFS.connected())rosterRefresh();
    try{syncChipUpdate();}catch(e){}
  },60*1000);
  // Front desk runs on its own fast timer — one tiny file, so 25s is cheap on the
  // share, and "the client is standing at the window" can't wait for the 5-min cycle.
  setInterval(()=>{if(SyncFS.connected()){fdPoll();pgPoll();}},25*1000);
}

