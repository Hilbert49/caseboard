// ═══════════ v1.6 DESKTOP ENHANCEMENTS (auto-backups work for ANY connected folder since v2.5.1; the rest is Electron-only, safe no-ops in a browser) ═══════════
const IS_ELECTRON=!!window.electronSync;
const BK_KEEP=14;
let bkLastHash='';

// ── Automatic backups → <syncFolder>/backups, every 30 min + on hide, newest 14 kept per person ──
function bkStamp(){const d=new Date();const p=n=>String(n).padStart(2,'0');return String(d.getFullYear())+p(d.getMonth()+1)+p(d.getDate())+'-'+p(d.getHours())+p(d.getMinutes())+p(d.getSeconds());}
function bkSlug(){return tsSlug(tsIdentity().name)||'local';}
function bkPayload(){return JSON.stringify(Object.assign(backupPayloadObj(),{savedAt:new Date().toISOString(),monitor:tsIdentity().name||''}),null,1);}
function bkHash(s){let h=0;for(let i=0;i<s.length;i++){h=(h*31+s.charCodeAt(i))|0;}return String(h);}
// v2.5.1: mode-branching backups-folder helpers — the FS-API (PWA) line gets the same
// shared-folder auto-backups the Electron wrapper always had: same file names, same
// per-person pruning, same restore modal. Keeps unencrypted client-data JSON out of
// the Downloads folder on shared machines.
async function bkDir(){return await SyncFS.handle.getDirectoryHandle('backups',{create:true});}
async function bkDirList(){
  if(SyncFS.mode()==='electron')return await window.electronSync.backupList(SyncFS.path);
  const names=[];const dir=await bkDir();
  for await(const e of dir.values()){if(e.kind==='file')names.push(e.name);}
  return names;
}
async function bkDirWrite(name,payload){
  if(SyncFS.mode()==='electron'){await window.electronSync.backupWrite(SyncFS.path,name,payload);return;}
  const dir=await bkDir();const fh=await dir.getFileHandle(name,{create:true});
  const w=await fh.createWritable();await w.write(payload);await w.close();
}
async function bkDirRead(name){
  if(SyncFS.mode()==='electron')return await window.electronSync.backupRead(SyncFS.path,name);
  const dir=await bkDir();const fh=await dir.getFileHandle(name);const f=await fh.getFile();return await f.text();
}
async function bkDirDelete(name){
  if(SyncFS.mode()==='electron'){await window.electronSync.backupDelete(SyncFS.path,name);return;}
  const dir=await bkDir();await dir.removeEntry(name);
}
async function bkAuto(){
  if(!SyncFS.connected())return;
  if(!(clients.length||imClients.length||alerts.length||released.length))return;
  const payload=bkPayload(),h=bkHash(payload);
  if(h===bkLastHash)return; // nothing changed since the last snapshot
  try{
    await bkDirWrite('backup_'+bkSlug()+'_'+bkStamp()+'.json',payload);
    bkLastHash=h;
    try{LS.setItem(LAST_BACKUP_KEY,todayISO());}catch(e){}
    renderBackupStatus();
    const mine=(await bkDirList()).filter(n=>n.indexOf('backup_'+bkSlug()+'_')===0).sort();
    while(mine.length>BK_KEEP){const old=mine.shift();try{await bkDirDelete(old);}catch(e){}}
  }catch(e){console.warn('Auto-backup failed:',e);}
}
function bkParseName(n){
  const m=n.match(/^backup_(.+)_(\d{8})-(\d{6})\.json$/);
  if(!m)return{who:n,when:''};
  const d=m[2],t=m[3];
  return{who:m[1],when:d.slice(4,6)+'/'+d.slice(6,8)+'/'+d.slice(0,4)+' '+t.slice(0,2)+':'+t.slice(2,4)};
}
function bkCloseModal(){const m=document.getElementById('bk-modal');if(m)m.remove();}
async function bkOpenModal(){
  if(!SyncFS.connected()){notify('Connect the shared sync folder first (Team Sync panel) \u2014 automatic backups are stored there.');return;}
  bkCloseModal();
  let names=[];
  try{names=await bkDirList();}catch(e){notify('Could not read the backups folder: '+e.message);return;}
  names=names.filter(n=>/^backup_.+\.json$/.test(n)).sort().reverse();
  const rows=names.length?names.map(n=>{
    const p=bkParseName(n);
    return '<div style="display:flex;align-items:center;gap:10px;padding:7px 4px;border-bottom:1px solid rgba(255,255,255,.08)">'
      +'<div style="flex:1;min-width:0"><div style="font-weight:600">'+esc(p.when||n)+'</div><div style="font-size:12px;opacity:.7">'+esc(p.who)+'</div></div>'
      +'<button class="btn sm" onclick="bkRestore(\''+esc(n)+'\')">Restore</button>'
      +'<button class="btn sm" onclick="bkDelete(\''+esc(n)+'\')">Delete</button></div>';
  }).join(''):'<div style="padding:14px;opacity:.75">No automatic backups yet \u2014 the first one is written shortly after launch once the sync folder is connected.</div>';
  const m=document.createElement('div');m.id='bk-modal';
  m.style.cssText='position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center';
  m.innerHTML='<div style="background:var(--sb-bg);color:var(--sb-text-strong);border:1px solid rgba(255,255,255,.12);border-radius:10px;width:520px;max-width:92vw;max-height:80vh;display:flex;flex-direction:column">'
    +'<div style="display:flex;align-items:center;padding:12px 16px;border-bottom:1px solid rgba(255,255,255,.1)"><div style="font-weight:700;flex:1">Automatic backups (shared folder)</div><span style="cursor:pointer;font-size:18px;line-height:1" onclick="bkCloseModal()">\u00d7</span></div>'
    +'<div style="overflow:auto;padding:6px 16px 14px">'+rows+'</div>'
    +'<div style="padding:10px 16px;border-top:1px solid rgba(255,255,255,.1);font-size:12px;opacity:.7">Saved every 30 minutes while the app is open \u2022 newest '+BK_KEEP+' kept per person \u2022 restoring replaces current data (a safety copy downloads first).</div></div>';
  m.addEventListener('click',ev=>{if(ev.target===m)bkCloseModal();});
  document.body.appendChild(m);
}
async function bkRestore(name){
  try{
    const txt=await bkDirRead(name);
    bkCloseModal();
    importData({target:{files:[new File([txt],name,{type:'application/json'})],value:''}});
  }catch(e){notify('Could not read that backup: '+e.message);}
}
async function bkDelete(name){
  if(!(await confirmDialog({title:'Delete this backup?',body:name,confirmLabel:'Delete',danger:true})))return;
  try{await bkDirDelete(name);bkOpenModal();}catch(e){notify('Could not delete: '+e.message);}
}

// ── Desktop notifications: court dates today, missed reports, open alerts, needs-setup ──
let ntfLastSig='';
function ntfFire(){
  if(!IS_ELECTRON)return;
  const t=todayISO();
  const s={
    court:scopedClients().filter(c=>c.courtDate===t).length,
    missed:scopedClients().filter(c=>c.missedReport).length,
    open:alerts.filter(alertIsOpen).length,
    setup:scopedClients().filter(c=>c.needsSetup).length
  };
  const parts=[];
  if(s.court)parts.push(s.court+' court date'+(s.court>1?'s':'')+' TODAY');
  if(s.missed)parts.push(s.missed+' missed report'+(s.missed>1?'s':''));
  if(s.open)parts.push(s.open+' open alert'+(s.open>1?'s':''));
  if(s.setup)parts.push(s.setup+' client'+(s.setup>1?'s':'')+' need'+(s.setup>1?'':'s')+' setup');
  if(!parts.length)return;
  const sig=t+'|'+JSON.stringify(s);
  if(sig===ntfLastSig)return; // don't repeat the identical toast
  ntfLastSig=sig;
  try{const n=new Notification('CaseBoard',{body:parts.join(' \u2022 ')});n.onclick=()=>window.focus();}catch(e){}
}

// ── Update check: version.txt in the sync folder; newest running copy advertises itself ──
async function verCheck(){
  if(!SyncFS.connected())return;
  try{
    const raw=await SyncFS.read('version.txt');
    const remote=(raw||'').trim();
    if(remote&&tsCmpVer(remote,APP_VERSION)>0)verBanner(remote);
    else if(!remote||tsCmpVer(APP_VERSION,remote)>0){try{await SyncFS.write('version.txt',APP_VERSION);}catch(e){}}
  }catch(e){}
}
function verBanner(v){
  if(document.getElementById('ver-banner'))return;
  const b=document.createElement('div');b.id='ver-banner';
  b.style.cssText='position:fixed;top:0;left:0;right:0;z-index:9998;background:var(--amber-strong);color:var(--on-accent);font-size:13px;font-weight:600;text-align:center;padding:7px 36px';
  b.innerHTML='A newer version (v'+esc(v)+') is available \u2014 reload the app to pick it up (sign in with the staff login if asked).'
    +'<span role="button" tabindex="0" aria-label="Dismiss" style="position:absolute;right:12px;top:5px;cursor:pointer;font-size:16px" onclick="this.parentNode.remove()" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();this.parentNode.remove();}">\u00d7</span>';
  document.body.appendChild(b);
}

// ── Native open-file dialogs (remembers your last folder) for the two import workflows ──
function pickToFile(res){const bin=atob(res.base64);const arr=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);return new File([arr],res.name);}
function ptmWirePickers(){
  if(!IS_ELECTRON)return;
  const lab=document.querySelector('label[for="importFile"]');
  if(lab)lab.addEventListener('click',async ev=>{
    ev.preventDefault();
    const r=await window.electronSync.pickFile('json');
    if(r)importData({target:{files:[pickToFile(r)],value:''}});
  });
  const drop=document.getElementById('sync-drop');
  if(drop){
    drop.onclick=null; // replace the hidden-input click with a native dialog; drag & drop untouched
    drop.addEventListener('click',async()=>{
      const r=await window.electronSync.pickFile('spreadsheet');
      if(r)syncReadFile(pickToFile(r));
    });
  }
}

// v2.9.1 housekeeping: daily statuses live under one localStorage key per working day
// (daily_YYYY-MM-DD) and nothing ever deleted them. Sweep keys past the 60-day horizon
// (same retention as the shared logs). Reads window.localStorage directly — the LS
// memory shim can't enumerate keys, and a sandboxed profile has nothing to sweep anyway.
function sweepDailyKeys(){
  try{
    const cutoff=isoOf(new Date(Date.now()-60*86400000));
    const gone=[];
    for(let i=0;i<window.localStorage.length;i++){
      const k=window.localStorage.key(i);
      const m=/^daily_(\d{4}-\d{2}-\d{2})$/.exec(k||'');
      if(m&&m[1]<cutoff)gone.push(k);
    }
    gone.forEach(k=>window.localStorage.removeItem(k));
  }catch(e){}
}

function ptmEnhanceInit(){
  ptmWirePickers();
  sweepDailyKeys();
  // bk-btn visibility now follows folder connection (updateNavBadges), not Electron.
  setTimeout(async()=>{await verCheck();ntfFire();bkAuto();autoBackupCheck();},8000); // after tsInit's silent folder restore settles
  setInterval(bkAuto,30*60*1000);
  setInterval(ntfFire,60*60*1000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')bkAuto();});
}

