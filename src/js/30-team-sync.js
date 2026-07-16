// ═══════════ TEAM SYNC — shared network drive exchange ═══════════
// One folder on the networked drive acts as the exchange point:
//   broadcast.json          — written ONLY by the supervisor (message, daily assignments,
//                             pushed clients, latest app version)
//   snapshot_<name>.json    — written ONLY by that monitor (caseload stats + flagged clients)
//   pages.json              — staff pages, anyone → every screen (v2.9.0; multi-writer,
//                             same read-merge-write discipline as frontdesk.json)
// Single-author-per-file means no write collisions. Nothing merges into anyone's roster
// without an explicit Apply click. Works two ways: File System Access API in Chrome/Edge
// (one-click folder reconnect per session), or the Electron wrapper (fully automatic).
const APP_VERSION='2.11.1';
const SYNC_ID_KEY='ptm_sync_identity',SYNC_SEEN_KEY='ptm_broadcast_seen',SYNC_DIR_KEY='ptm_sync_dir_electron',SYNC_ASSIGN_KEY='ptm_today_assignments';
// v1.7 keys — supervisor-authored lists (source of truth in the supervisor's profile),
// monitor-side broadcast cache, local intake completion, Start of Day bookkeeping
const SUP_INTAKES_KEY='ptm_sup_intakes_v1',SUP_VIOLATIONS_KEY='ptm_sup_violations_v1',PHONE_ROSTER_KEY='ptm_phone_roster_v1',SUP_TEAM_ALERTS_KEY='ptm_sup_team_alerts_v1';
const BC_CACHE_KEY='ptm_bc_cache_v1',INTAKE_LOCAL_KEY='ptm_intake_local_v1',SD_ACK_KEY='ptm_sd_acked_v1',SIGNIN_KEY='ptm_last_signin';
// v2.2.0 Task 2: once a user has connected the folder AND picked their name, the
// first-run welcome/setup rail is retired permanently on this install.
const FIRSTRUN_KEY='ptm_firstrun_done_v1';
// v2.3.0 one-time migration: the phone-caseload roster key used to be named after
// a staff member. Copy-forward, non-destructive; the old key stays for one version.
try{if(!LS.getItem(PHONE_ROSTER_KEY)&&LS.getItem('ptm_unused_legacy_key'))LS.setItem(PHONE_ROSTER_KEY,LS.getItem('ptm_unused_legacy_key'));}catch(e){}
// v2.2.0: supervisor-local display name for the phone/min-supervision caseload owner.
// See the WIRE-FORMAT NOTE near phoneRoster() for the two names that still cross the sync folder.
const PHONE_OWNER_KEY='ptm_phone_owner_v1',PHONE_OWNER_DEFAULT=AGENCY_CONFIG.phoneCaseloadOwner;
const TS_FILE_RE=/^[a-z0-9._-]+$/i;
function tsSlug(s){return String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'unknown';}
function tsCmpVer(a,b){const pa=String(a||'0').split('.').map(n=>parseInt(n,10)||0),pb=String(b||'0').split('.').map(n=>parseInt(n,10)||0);for(let i=0;i<3;i++){if((pa[i]||0)>(pb[i]||0))return 1;if((pa[i]||0)<(pb[i]||0))return -1;}return 0;}
// v2.7.0: three roles — supervisor, monitor (staff default), reception (front-desk-only UI).
function tsValidRole(r){return r==='supervisor'||r==='reception'?r:'monitor';}
function tsIdentity(){try{const v=JSON.parse(LS.getItem(SYNC_ID_KEY)||'null');if(v&&typeof v==='object')return{name:String(v.name||''),role:tsValidRole(v.role)};}catch(e){}return{name:'',role:'monitor'};}
function tsSaveIdentity(name,role){LS.setItem(SYNC_ID_KEY,JSON.stringify({name:String(name||'').trim(),role:tsValidRole(role)}));}
// ── First-run setup rail (Task 2) ──
function firstRunDone(){return LS.getItem(FIRSTRUN_KEY)==='1';}
// Which setup steps are still outstanding (folder must come first, then name).
function firstRunSteps(){return{active:!firstRunDone()&&(!SyncFS.connected()||tsIdentityState()!=='ok'),folder:!SyncFS.connected(),name:SyncFS.connected()&&tsIdentityState()!=='ok'};}
// Fires the success toast + retires the rail the moment both steps are complete.
function maybeCompleteFirstRun(){
  if(firstRunDone())return;
  if(SyncFS.connected()&&tsIdentityState()==='ok'){
    LS.setItem(FIRSTRUN_KEY,'1');
    toast("You’re set — your day will load here every morning");
    if(document.getElementById('panel-startday')&&document.getElementById('panel-startday').classList.contains('active'))renderStartDay();
  }
}
// ── v1.7 locked identity: monitors pick their name from the supervisor-defined staff
// list (no free-typed names — one stray initial and syncNorm matches nothing). The
// dropdown prefers the staff list riding the latest broadcast; before the first
// broadcast it falls back to the local default list.
function tsStaffSource(){
  const c=bcCache();
  if(c&&Array.isArray(c.staff)&&c.staff.length)return{list:c.staff.map(String),fromBroadcast:true};
  return{list:staffList(),fromBroadcast:false};
}
// 'ok' | 'unset' (fresh profile, no name picked yet) | 'invalid' (name no longer on the staff list)
function tsIdentityState(){
  const id=tsIdentity();
  if(id.role==='supervisor'||id.role==='reception')return id.name?'ok':'unset'; // free-typed names
  if(!id.name)return'unset';
  return tsStaffSource().list.some(s=>s!=='Myself'&&syncNorm(s)===syncNorm(id.name))?'ok':'invalid';
}
// All assignment/intake matching is suppressed until the identity is valid, so nobody
// silently runs on a dead identity.
function tsMatchingEnabled(){return tsIdentityState()==='ok';}
function tsSaveIdentityFromUI(){
  const role=tsValidRole(gv('ts-role'));
  const name=gv('ts-name');
  if(role==='monitor'&&!name){notify('Pick your name from the list.');return;}
  if(role==='reception'&&!name){notify('Enter a name for the front desk (e.g. "Front Desk" or the receptionist’s name).');return;}
  tsSaveIdentity(name,role);
  toast('Saved');
  applyRoleGating();
  renderTeamSync();refreshUI(); // v2.1: badges, roster, daily, dashboard all flip to the new identity's caseload immediately
  if(SyncFS.connected()&&name)tsPushSnapshot(true);
  maybeCompleteFirstRun();
  if(role==='reception')showPanel('frontdesk'); // reception lives on the Front Desk screen
}
function tsToggleSupSetup(){const w=document.getElementById('ts-role-wrap');if(w)w.style.display=w.style.display==='none'?'':'none';}

// ── IndexedDB for persisting the FS-API directory handle (localStorage can't hold handles) ──
function idbOpen(){return new Promise((res,rej)=>{const r=indexedDB.open('ptm_sync',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
async function idbSet(k,v){const db=await idbOpen();return new Promise((res,rej)=>{const tx=db.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);});}
async function idbGet(k){const db=await idbOpen();return new Promise((res,rej)=>{const tx=db.transaction('kv','readonly');const rq=tx.objectStore('kv').get(k);rq.onsuccess=()=>res(rq.result);rq.onerror=()=>rej(rq.error);});}

// ── Folder adapter: same interface over Electron bridge or File System Access API ──
const SyncFS={
  handle:null,       // FS-API directory handle
  path:null,         // Electron folder path
  state:'none',      // none | unsupported | disconnected | needs-gesture | connected
  mode(){return window.electronSync?'electron':(window.showDirectoryPicker?'fsapi':'unsupported');},
  connected(){return SyncFS.state==='connected';},
  async connect(){ // user gesture required (button click)
    if(SyncFS.mode()==='electron'){
      const p=await window.electronSync.chooseFolder();
      if(!p)return false;
      SyncFS.path=p;LS.setItem(SYNC_DIR_KEY,p);SyncFS.state='connected';return true;
    }
    if(SyncFS.mode()==='fsapi'){
      try{
        const h=await window.showDirectoryPicker({mode:'readwrite'});
        SyncFS.handle=h;SyncFS.state='connected';
        try{await idbSet('dir',h);}catch(e){}
        return true;
      }catch(e){return false;} // user cancelled
    }
    return false;
  },
  async restore(){ // silent, on app open
    if(SyncFS.mode()==='electron'){
      const p=LS.getItem(SYNC_DIR_KEY);
      if(p){try{await window.electronSync.listFiles(p);SyncFS.path=p;SyncFS.state='connected';return;}catch(e){}}
      SyncFS.state='disconnected';return;
    }
    if(SyncFS.mode()==='fsapi'){
      try{
        const h=await idbGet('dir');
        if(h){
          SyncFS.handle=h;
          const perm=await h.queryPermission({mode:'readwrite'});
          SyncFS.state=perm==='granted'?'connected':'needs-gesture';return;
        }
      }catch(e){}
      SyncFS.state='disconnected';return;
    }
    SyncFS.state='unsupported';
  },
  async reconnect(){ // user gesture: re-grant permission on the remembered folder
    if(SyncFS.mode()==='fsapi'&&SyncFS.handle){
      try{const perm=await SyncFS.handle.requestPermission({mode:'readwrite'});if(perm==='granted'){SyncFS.state='connected';return true;}}catch(e){}
    }
    return SyncFS.connect();
  },
  async read(name){
    if(!TS_FILE_RE.test(name))throw new Error('bad filename');
    if(SyncFS.mode()==='electron')return await window.electronSync.readFile(SyncFS.path,name); // null if missing
    try{
      const fh=await SyncFS.handle.getFileHandle(name);
      const f=await fh.getFile();return await f.text();
    }catch(e){if(e&&(e.name==='NotFoundError'))return null;throw e;}
  },
  async write(name,text){
    if(!TS_FILE_RE.test(name))throw new Error('bad filename');
    if(SyncFS.mode()==='electron'){await window.electronSync.writeFile(SyncFS.path,name,text);return;}
    const fh=await SyncFS.handle.getFileHandle(name,{create:true});
    const w=await fh.createWritable();await w.write(text);await w.close();
  },
  async list(){
    if(SyncFS.mode()==='electron')return await window.electronSync.listFiles(SyncFS.path);
    const names=[];
    for await(const entry of SyncFS.handle.values()){if(entry.kind==='file')names.push(entry.name);}
    return names;
  }
};

// ── Snapshot (monitor → supervisor) ──
function tsBuildSnapshot(){
  const id=tsIdentity();
  // v2.7.0 reception: a minimal heartbeat snapshot — no caseload, just presence, app
  // version, data freshness, and banner acknowledgements for the Who's-current table.
  if(id.role==='reception'){
    return{type:'ptm_snapshot',version:1,app:APP_VERSION,role:'reception',
      monitor:id.name,exported:new Date().toISOString(),
      stats:{caseload:0,missed:0,needsSetup:0,alertsOpen:0,prRemaining:0},
      flaggedFtr:[],courtPending:[],intakesDone:[],intakesFtr:[],myAlerts:[],
      rosterUpdatedAt:LS.getItem(ROSTER_SEEN_KEY)||'',
      bulletinAcks:bulletinAcksList()};
  }
  const cyc=progressReportCycleFor(todayISO());
  let prRemaining=0;
  if(cyc.shouldShow){
    const monthKey=cyc.cycleYear+'-'+String(cyc.cycleMonthIdx+1).padStart(2,'0');
    const due=scopedClients().filter(c=>progressReportEligible(c,cyc.cycleMonthEnd));
    prRemaining=due.filter(c=>!prIsDone(monthKey,c.id)).length;
  }
  return{
    type:'ptm_snapshot',version:1,app:APP_VERSION,role:'monitor',
    monitor:id.name,exported:new Date().toISOString(),
    // v2.7.0: which roster.json this machine last merged (drives the Who's-current table)
    // + which must-ack banners this person has read.
    rosterUpdatedAt:LS.getItem(ROSTER_SEEN_KEY)||'',
    bulletinAcks:bulletinAcksList(),
    stats:{
      caseload:scopedClients().length,
      missed:scopedClients().filter(c=>c.missedReport).length,
      needsSetup:scopedClients().filter(c=>c.needsSetup).length,
      alertsOpen:alerts.filter(alertIsOpen).length,
      prRemaining
    },
    flaggedFtr:scopedClients().filter(c=>c.missedReport).map(c=>({
      last:c.last||'',first:c.first||'',caseNum:c.caseNum||'',
      weeks:weeksMissedFor(c),needsAction:ftrNeedsAction(c)
    })),
    courtPending:alerts.filter(a=>alertIsOpen(a)&&a.courtRequired&&!a.courtNotified).map(a=>({clientName:a.clientName||'',type:a.type||''})),
    // v1.7: intake completions ride back to the supervisor; FTR = my pending intakes
    // whose Meeting Roster entry is sitting in failed-to-report
    intakesDone:(()=>{const m=intakeLocal();return Object.keys(m).filter(k=>m[k]&&m[k].doneTs).map(iid=>({iid,doneTs:m[iid].doneTs}));})(),
    intakesFtr:(()=>{
      if(!tsMatchingEnabled())return[];
      const my=syncNorm(id.name),out=[];
      bcIntakes().forEach(it=>{
        if(syncNorm(it.conductor)!==my||intakeEffStatus(it)!=='pending')return;
        const r=it.rec||{};
        const im=imClients.find(x=>!x.released&&x.status==='failed'&&((r.cmsId&&String(x.refId||'')===String(r.cmsId))||(syncNorm(x.fn)===syncNorm(r.first)&&syncNorm(x.ln)===syncNorm(r.last))));
        if(im)out.push({iid:it.iid,ftrTs:new Date().toISOString()});
      });
      return out;
    })(),
    // Violations this monitor has logged themselves — supervisor merges these into the
    // team-wide feed on next publish, so anyone's entries reach everyone else.
    myAlerts:alerts.filter(caseAlertKeep).map(alertToProjection)
  };
}
async function tsPushSnapshot(silent){
  const id=tsIdentity();
  if(!SyncFS.connected()||!id.name)return;
  try{
    await SyncFS.write('snapshot_'+tsSlug(id.name)+'.json',JSON.stringify(tsBuildSnapshot(),null,1));
    LS.setItem('ptm_snapshot_sent',new Date().toISOString());
    if(!silent)toast('Snapshot sent to the shared folder');
    renderTeamSyncIfActive();
  }catch(e){if(!silent)notifyBanner('Could not write snapshot to the shared folder: '+e.message);}
}

