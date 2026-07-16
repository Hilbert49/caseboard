// ═══════════ SHARED ROSTER (sync/roster.json) ═══════════
// The team's single source of truth for active client records. Unlike snapshots
// (per-author, read-only to others) the roster is read AND written by everyone, so
// any staff member can cover a colleague's clients. Reconciliation is per-record
// last-write-wins by lastEditedAt, and the merge is written so a newer LOCAL edit is
// never overwritten by an older remote copy (the main way this could quietly break).
const ROSTER_FILE='roster.json';
const ROSTER_BK_KEEP=30;
// v2.7.0 freshness tracking: when this machine last successfully read/wrote roster.json,
// and the updatedAt stamp of that copy. Drives the sidebar sync chip; the stamp rides the
// snapshot so the supervisor's Who's-current table can prove everyone has the latest data.
const ROSTER_SEEN_KEY='ptm_roster_seen_at';
let rosterLastSyncMs=0;
function rosterMarkSynced(updatedAt){
  rosterLastSyncMs=Date.now();
  if(updatedAt){try{LS.setItem(ROSTER_SEEN_KEY,String(updatedAt));}catch(e){}}
  try{syncChipUpdate();}catch(e){}
}
// ── v2.7.0 sidebar sync chip: the always-visible answer to "am I looking at current data?" ──
function syncChipUpdate(){
  const el=document.getElementById('sync-chip');if(!el)return;
  if(SyncFS.mode()==='unsupported'){el.style.display='none';return;}
  el.style.display='';
  let cls='mid',txt;
  if(!SyncFS.connected()){cls='bad';txt='● Not synced — click to connect';}
  else if(!rosterLastSyncMs){txt='● Syncing…';}
  else{
    const m=Math.floor((Date.now()-rosterLastSyncMs)/60000);
    if(m>=5)txt='● Last checked '+m+'m ago — click to check';
    else{cls='ok';txt='● Data current · checked '+(m<1?'just now':m+'m ago');}
  }
  el.className='sidebar-foot-btn sync-chip-'+cls;
  el.textContent=txt;
  const seen=LS.getItem(ROSTER_SEEN_KEY);
  el.title=seen?('Client data as of '+new Date(seen).toLocaleString()):'No shared client data read yet';
}
async function syncChipClick(btn){
  if(!SyncFS.connected()){
    if(btn)btn.disabled=true;
    let ok=false;try{ok=SyncFS.state==='needs-gesture'?await SyncFS.reconnect():await SyncFS.connect();}catch(e){}
    if(btn)btn.disabled=false;
    if(ok){await tsAfterConnect();toast('Shared folder connected');}
    else showPanel('teamsync');
  }else{
    toast('Checking the shared folder now…');
    tsManualCheck();
  }
  syncChipUpdate();
}
let rosterReady=false;   // gate: no writes until the initial connect merge/migration has run,
                         // so a fresh or emptied install can never overwrite a populated roster.json
let rosterWriteTimer=null, rosterLastBackupMs=0;

function rosterTime(c){const t=Date.parse((c&&c.lastEditedAt)||'');return isNaN(t)?0:t;}
function rosterNorm(s){return String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
// Same real person if CMS id, case number, or normalized name matches — used to dedupe
// the same client appearing under different locally-generated ids on two machines.
function rosterSamePerson(a,b){
  const ao=String(a.cmsId||'').trim().toLowerCase(),bo=String(b.cmsId||'').trim().toLowerCase();
  if(ao&&ao===bo)return true;
  const ac=String(a.caseNum||'').trim().toLowerCase(),bc=String(b.caseNum||'').trim().toLowerCase();
  if(ac&&ac===bc)return true;
  const al=rosterNorm(a.last),bl=rosterNorm(b.last),af=rosterNorm(a.first),bf=rosterNorm(b.first);
  return (al||af)&&al===bl&&af===bf;
}
async function rosterReadRemote(){
  if(!SyncFS.connected())return null;
  let raw=null;try{raw=await SyncFS.read(ROSTER_FILE);}catch(e){return null;}
  if(raw==null)return null;
  try{const o=JSON.parse(raw);if(o&&o.type==='ptm_roster'&&Array.isArray(o.clients))return o;}catch(e){}
  return null; // missing or malformed/partial (e.g. a half-written file) — skip this cycle, retry next
}
function rosterBuildPayload(){
  const recs=clients.map(c=>Object.assign({},c,{status:'active'}))
    .concat(released.map(c=>Object.assign({},c,{status:'released'})))
    .concat(graveyard.map(c=>Object.assign({},c,{status:'deleted'})));
  return JSON.stringify({type:'ptm_roster',version:1,updatedAt:new Date().toISOString(),updatedBy:tsIdentity().name||'',clients:recs},null,1);
}
async function rosterWrite(){
  if(tsIdentity().role==='reception')return; // reception is roster-read-only by design
  if(!SyncFS.connected()||!rosterReady)return;
  // Read-merge-write: fold whatever is on disk into local state BEFORE writing, so this
  // machine never drops records it hasn't refreshed yet, nor clobbers a newer edit another
  // machine just made. Still plain per-record last-write-wins — no locking.
  try{const remote=await rosterReadRemote();if(remote)rosterMergeIntoLocal(remote);}catch(e){}
  let payload;try{payload=rosterBuildPayload();}catch(e){return;}
  try{await SyncFS.write(ROSTER_FILE,payload);}catch(e){console.warn('roster write failed:',e);return;}
  try{rosterMarkSynced(JSON.parse(payload).updatedAt);}catch(e){rosterMarkSynced('');} // our own write = we hold the latest copy
  if(Date.now()-rosterLastBackupMs>10*60*1000){rosterLastBackupMs=Date.now();rosterBackup(payload);} // throttled
}
function rosterScheduleWrite(){
  if(tsIdentity().role==='reception')return; // reception is roster-read-only by design
  if(!SyncFS.connected()||!rosterReady)return;
  clearTimeout(rosterWriteTimer);
  rosterWriteTimer=setTimeout(rosterWrite,5000); // debounce: routine caseload edits propagate a few seconds later
}
// Timestamped roster backups in <syncFolder>/backups, newest ROSTER_BK_KEEP kept.
async function rosterBackup(payload){
  const name='roster_'+bkStamp()+'.json', RE=/^roster_\d{8}-\d{6}\.json$/;
  try{
    if(SyncFS.mode()==='electron'){
      await window.electronSync.backupWrite(SyncFS.path,name,payload);
      const all=(await window.electronSync.backupList(SyncFS.path)).filter(n=>RE.test(n)).sort();
      while(all.length>ROSTER_BK_KEEP){const old=all.shift();try{await window.electronSync.backupDelete(SyncFS.path,old);}catch(e){}}
    }else if(SyncFS.mode()==='fsapi'&&SyncFS.handle){
      const dir=await SyncFS.handle.getDirectoryHandle('backups',{create:true});
      const fh=await dir.getFileHandle(name,{create:true});const w=await fh.createWritable();await w.write(payload);await w.close();
      const names=[];for await(const e of dir.values()){if(e.kind==='file'&&RE.test(e.name))names.push(e.name);}
      names.sort();while(names.length>ROSTER_BK_KEEP){const old=names.shift();try{await dir.removeEntry(old);}catch(e){}}
    }
  }catch(e){console.warn('roster backup failed:',e);}
}
// Merge a remote roster into the local clients array (per-record LWW by id). Returns the
// count of local records that are NEWER than their remote copy (i.e. edits the shared file
// hasn't caught up to yet) so the caller can push them back. Sets rosterApplyingMerge so
// merged records are not re-attributed to the local user.
// v2.0.2: status (active/released/deleted) is decided by its OWN clock (statusAt), not by
// content last-write-wins. Before this, "released" was just another edit: any machine that
// touched the record afterwards (marking a report, a quick edit) held a newer stamp, its
// ACTIVE copy won the merge, and the client resurrected on everyone's roster. Now an
// ordinary edit updates fields but can never flip status; only release/restore/delete move
// the status clock, and the latest status decision sticks. Deleted still outranks on ties.
const STATUS_RANK={deleted:2,released:1,active:0};
function rosterStatusTime(rec){
  const t=Date.parse((rec&&rec.statusAt)||'');
  if(!isNaN(t))return t;
  // Legacy records without statusAt: a non-active status claims its edit stamp; a plain
  // active copy claims 0, so it can never out-vote an explicit release/delete.
  return (rec&&rec.status&&rec.status!=='active')?rosterTime(rec):0;
}
function rosterMergeIntoLocal(remote){
  if(!remote||!Array.isArray(remote.clients))return 0;
  const byId=Object.create(null);
  // Local records carry no status field (the array they live in implies it); tag them so
  // the merge treats every record uniformly, then split back out by winning status.
  const seed=(arr,st)=>arr.forEach(c=>{byId[c.id]=Object.assign({},c,{status:st});});
  seed(clients,'active'); seed(released,'released'); seed(graveyard,'deleted');
  let localNewer=0;
  remote.clients.forEach(r=>{
    if(!r||!r.id)return;
    const local=byId[r.id];
    if(!local){byId[r.id]=Object.assign({status:'active'},r);return;}
    // Content contest: newer edit stamp supplies the fields.
    const rt=rosterTime(r),lt=rosterTime(local);
    let merged;
    if(rt>lt)merged=Object.assign({},r);
    else{merged=Object.assign({},local);if(rt<lt)localNewer++;}
    // Status contest: newer statusAt supplies status + its baggage. Ties: higher rank wins
    // (deleted > released > active) so a tombstone never loses a dead heat.
    const rs=rosterStatusTime(r),ls=rosterStatusTime(local);
    const statusSrc=(rs>ls||(rs===ls&&STATUS_RANK[r.status||'active']>STATUS_RANK[local.status||'active']))?r:local;
    if(statusSrc===local&&rs<ls)localNewer++; // our status decision hasn't reached the file yet
    merged.status=statusSrc.status||'active';
    merged.statusAt=statusSrc.statusAt;
    if(merged.status==='released'){merged.releasedDate=statusSrc.releasedDate||merged.releasedDate||'';merged.releaseReason=statusSrc.releaseReason||merged.releaseReason||'';}
    else{delete merged.releasedDate;delete merged.releaseReason;}
    byId[r.id]=merged;
  });
  const nextA=[],nextR=[],nextG=[];
  Object.keys(byId).forEach(k=>{
    const c=byId[k], st=c.status||'active', x=Object.assign({},c); delete x.status;
    if(st==='released')nextR.push(x);
    else if(st==='deleted')nextG.push(x);
    else nextA.push(x);
  });
  rosterApplyingMerge=true;
  clients=nextA; clients.sort(byName);
  released=nextR; released.sort(byName);
  graveyard=nextG;
  LS.setItem(STORAGE_KEY,JSON.stringify(clients));
  LS.setItem(RELEASED_KEY,JSON.stringify(released));
  LS.setItem(GRAVE_KEY,JSON.stringify(graveyard));
  rebuildRosterBaseline();  // merged state is the new baseline — a later save won't re-stamp it
  rosterApplyingMerge=false;
  refreshUI();
  return localNewer;
}
// Read + merge on demand (Refresh / periodic). Pushes back only if we hold newer local edits.
async function rosterRefresh(){
  if(!SyncFS.connected()||!rosterReady)return;
  const remote=await rosterReadRemote();
  if(!remote)return;
  rosterMarkSynced(remote.updatedAt);
  if(rosterMergeIntoLocal(remote))rosterScheduleWrite();
}
// First-connect migration. Seeds the roster if absent; otherwise unions local records in,
// deduping the same person under different ids and converging on the roster's canonical id.
// Never discards local data.
async function rosterInitialSync(){
  if(!SyncFS.connected())return;
  const remote=await rosterReadRemote();
  if(!remote){ rosterReady=true; await rosterWrite(); return; } // first machine seeds from its caseload
  rosterMarkSynced(remote.updatedAt);
  const rosterById=Object.create(null); remote.clients.forEach(r=>{if(r&&r.id)rosterById[r.id]=r;});
  clients.forEach(local=>{
    if(rosterById[local.id])return;                     // same id present -> normal LWW handles it
    const match=remote.clients.find(r=>rosterSamePerson(r,local));
    if(match){
      if(rosterTime(local)>rosterTime(match)){          // local edit is newer -> its payload wins, roster id kept
        const idx=remote.clients.indexOf(match);
        if(idx>=0)remote.clients[idx]=Object.assign({},local,{id:match.id});
      }
      local.id=match.id;                                // remap so the merge lines them up (no duplicate)
    }else{
      remote.clients.push(Object.assign({status:'active'},local)); // genuinely new to the team
    }
  });
  rosterReady=true;
  rebuildRosterBaseline();       // ids may have been remapped above
  rosterMergeIntoLocal(remote);
  await rosterWrite();           // reflect local-only / local-newer records back to the team
}

