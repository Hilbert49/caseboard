// ═══════════ STAFF PAGING (sync/pages.json) — v2.9.0 ═══════════
// Anyone — reception, monitor, supervisor — types a short message (or taps a preset)
// and it banners + chimes on EVERY other open screen within one fast poll (~25s),
// e.g. "Front desk — stepping away for a break, can someone cover?". Rides the same
// 25s timer as the front desk. Multi-writer file, same read-merge-write discipline as
// frontdesk.json, but simpler: entries are immutable once sent and only age out —
// no acks, no tombstones. A page is a shout, not a task.
const PG_FILE='pages.json',PG_SEEN_KEY='ptm_pg_seen_v1';
const PG_KEEP_MS=20*60*60*1000;   // pages age out of the log after 20h (same horizon as the desk log)
const PG_FRESH_MS=2*60*60*1000;   // never pop/chime a page older than 2h — log only
const PG_MAX_LEN=200;
const PG_PRESETS=[
  'Front desk — stepping away for a break, can someone cover?',
  'Can someone come up front, please?',
  'Phones are ringing — can someone pick up?',
  'Quick team huddle in 5 minutes',
];
let pgEntries=[],pgPolling=false;
const pgOwnPids=new Set(); // pages sent from this session — see healNeeded (lost-write heal)
function pgSeen(){try{const v=JSON.parse(LS.getItem(PG_SEEN_KEY)||'null');if(Array.isArray(v))return new Set(v.map(String));}catch(e){}return new Set();}
function pgSeenAdd(pid){const s=pgSeen();s.add(String(pid));LS.setItem(PG_SEEN_KEY,JSON.stringify([...s].slice(-400)));}
function pgValid(o){return o&&typeof o==='object'&&o.type==='ptm_pages'&&Array.isArray(o.entries);}
async function pgRead(){
  if(!SyncFS.connected())return null;
  let raw=null;try{raw=await SyncFS.read(PG_FILE);}catch(e){return null;}
  if(raw==null)return null;
  try{const o=JSON.parse(raw);if(pgValid(o))return o;}catch(e){} // half-written file — skip, retry next poll
  return null;
}
function pgPrune(list){
  const now=Date.now();
  return list.filter(e=>{
    if(!e||!e.pid||!String(e.text||'').trim())return false;
    const t=Date.parse(e.ts||'');return !isNaN(t)&&now-t<=PG_KEEP_MS;
  });
}
// Union by pid. Pages are immutable after send, so presence is the whole merge —
// the local copy wins a duplicate id (it can't differ except by corruption).
function pgMerge(remoteEntries){
  const byId=Object.create(null);
  pgEntries.forEach(e=>{if(e&&e.pid)byId[e.pid]=e;});
  (remoteEntries||[]).forEach(r=>{if(r&&r.pid&&!byId[r.pid])byId[r.pid]=r;});
  pgEntries=pgPrune(Object.keys(byId).map(k=>byId[k])).sort((a,b)=>String(b.ts||'').localeCompare(String(a.ts||'')));
}
async function pgWrite(){
  if(!SyncFS.connected())return;
  try{const remote=await pgRead();if(remote)pgMerge(remote.entries);}catch(e){}
  const payload=JSON.stringify({type:'ptm_pages',version:1,updatedAt:new Date().toISOString(),entries:pgPrune(pgEntries)},null,1);
  try{await SyncFS.write(PG_FILE,payload);}catch(e){console.warn('pages write failed:',e);}
}
// ── The receiving side: banner + chime + desktop pop-up, on every screen ──
function pgBanner(e){
  if(document.getElementById('pg-bn-'+e.pid))return;
  let wrap=document.getElementById('fd-banner-wrap'); // pages stack with front-desk banners
  if(!wrap){wrap=document.createElement('div');wrap.id='fd-banner-wrap';wrap.style.cssText='position:fixed;top:0;left:0;right:0;z-index:9999';document.body.appendChild(wrap);}
  const b=document.createElement('div');b.id='pg-bn-'+e.pid;
  b.style.cssText='background:var(--accent);color:var(--on-accent);font-size:14px;font-weight:600;text-align:center;padding:11px 44px;box-shadow:0 2px 8px rgba(0,0,0,.25);position:relative';
  b.innerHTML='📣 <span style="background:var(--card);color:var(--accent);font-weight:800;border-radius:5px;padding:1px 8px;font-size:12px;letter-spacing:.04em">STAFF PAGE</span> <strong>'+esc(e.text)+'</strong>'
    +' <span style="font-weight:400;opacity:.85">— '+esc(e.by||'?')+' at '+fdTimeLbl(e.ts)+'</span>'
    +' <button class="btn sm" style="margin-left:14px;background:var(--card);color:var(--accent);border:0" onclick="this.parentNode.remove()">Got it</button>'
    +'<span role="button" tabindex="0" aria-label="Dismiss page" style="position:absolute;right:13px;top:9px;cursor:pointer;font-size:17px" title="Dismiss" onclick="this.parentNode.remove()" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();this.parentNode.remove();}">×</span>';
  wrap.appendChild(b);
}
function pgNotify(e){
  pgBanner(e);
  fdChime(); // a page is addressed to everyone — every screen chimes
  const fire=()=>{try{const n=new Notification('Staff page — '+(e.by||'team'),{body:e.text,tag:'ptm-pg-'+e.pid});n.onclick=()=>{window.focus();};}catch(err){}};
  try{
    if(typeof Notification==='undefined')return;
    if(Notification.permission==='granted')fire();
    else if(Notification.permission!=='denied')Notification.requestPermission().then(p=>{if(p==='granted')fire();});
  }catch(err){}
}
// Fast poll — rides the front desk's 25s timer; one more tiny file, still cheap on the share.
async function pgPoll(manual){
  if(pgPolling)return;pgPolling=true;
  try{
    if(!SyncFS.connected())return;
    const remote=await pgRead();
    if(remote)pgMerge(remote.entries);else pgEntries=pgPrune(pgEntries);
    // lost-write heal: re-publish a page a write race dropped from the file
    if(remote&&healNeeded(pgOwnPids,remote.entries,r=>String(r.pid),pid=>pgEntries.find(e=>e.pid===pid)))await pgWrite();
    const seen=pgSeen(),now=Date.now();
    pgEntries.forEach(e=>{
      if(seen.has(String(e.pid)))return;
      const t=Date.parse(e.ts||'');if(isNaN(t)||now-t>PG_FRESH_MS){pgSeenAdd(e.pid);return;} // stale — log only, no pop-up
      pgSeenAdd(e.pid);pgNotify(e);
    });
    pgRenderLog();
    if(manual)toast('Pages refreshed');
  }finally{pgPolling=false;}
}
// ── The sending side: composer modal ──
function pgOpenModal(){
  const m=document.getElementById('pg-modal');if(!m)return;
  document.getElementById('pg-presets').innerHTML=PG_PRESETS.map(p=>
    '<span class="pg-chip" role="button" tabindex="0" onclick="pgUsePreset(this)" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();pgUsePreset(this);}">'+esc(p)+'</span>').join('');
  const id=tsIdentity(),st=document.getElementById('pg-status');
  st.innerHTML=!SyncFS.connected()
    ?'<span style="color:var(--red-ink);font-weight:600">The shared folder isn’t connected — pages can’t reach the team until it is (Team Sync panel).</span>'
    :!id.name
    ?'<span style="color:var(--amber-ink);font-weight:600">Set your name in Team Sync first, so the team sees who’s paging.</span>'
    :'Sends as <strong>'+esc(id.name)+'</strong>.';
  pgRenderLog();
  const t=document.getElementById('pg-text');t.value='';
  m.classList.add('open');markModalOpened('pg-modal');
  setTimeout(()=>{try{t.focus();}catch(e){}},50);
}
function pgUsePreset(el){const t=document.getElementById('pg-text');t.value=el.textContent;t.focus();}
function pgCloseModal(){const m=document.getElementById('pg-modal');if(m)m.classList.remove('open');delete MODAL_SNAPSHOTS['pg-modal'];}
async function pgSendFromUI(){
  const t=document.getElementById('pg-text');
  const text=String((t&&t.value)||'').trim().slice(0,PG_MAX_LEN);
  if(!text){notify('Type the message first (or tap one of the suggestions).');return;}
  const id=tsIdentity();
  if(!id.name){notify('Set your name in Team Sync first, so the team sees who’s paging.');return;}
  if(!SyncFS.connected()){notify('The shared folder isn’t connected — pages can’t reach the team until it is.');return;}
  const pid='pg'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  pgEntries.unshift({pid,text,by:id.name,role:id.role,ts:new Date().toISOString()});
  pgSeenAdd(pid); // never banner yourself for your own page
  pgOwnPids.add(pid);
  t.value='';
  pgCloseModal();
  toast('📣 Page sent — every open screen will see it within ~25 seconds');
  await pgWrite();
}
// Recent-pages list at the bottom of the composer (entries are already ≤20h old).
function pgRenderLog(){
  const box=document.getElementById('pg-log');if(!box)return;
  if(!pgEntries.length){box.innerHTML='';return;}
  box.innerHTML='<div style="font-size:11.5px;font-weight:700;color:var(--muted);letter-spacing:.04em;margin-bottom:2px">RECENT PAGES</div>'
    +pgEntries.slice(0,8).map(e=>'<div style="font-size:12.5px;padding:5px 0;border-top:1px solid var(--hairline)"><strong>'+esc(e.by||'?')+'</strong> <span style="color:var(--muted)">'+fdTimeLbl(e.ts)+'</span> — '+esc(e.text)+'</div>').join('');
}

