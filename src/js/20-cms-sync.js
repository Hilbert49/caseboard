// ═══════════ CMS ROSTER SYNC ═══════════
// Load the RosterInHouseActiveNonResidential export (file or paste), filter to selected
// caseworkers (PCW), and reconcile against the app's client list. Read-only until the
// user approves each change.
const PCW_SEL_KEY='ptm_pcw_sel',LAST_SYNC_KEY='ptm_last_sync';
let syncRecs=[],syncPcwCounts={},syncSelPcw=new Set();

function openSyncModal(){
  document.getElementById('sync-step-input').style.display='';
  document.getElementById('sync-step-results').style.display='none';
  document.getElementById('sync-paste').value='';
  document.getElementById('sync-modal').classList.add('open');
  markModalOpened('sync-modal');
}
function closeSyncModal(){document.getElementById('sync-modal').classList.remove('open');delete MODAL_SNAPSHOTS['sync-modal'];}
function syncBackToInput(){document.getElementById('sync-step-input').style.display='';document.getElementById('sync-step-results').style.display='none';}
function renderSyncLastLabel(){
  const el=document.getElementById('sync-last-label');if(!el)return;
  const last=LS.getItem(LAST_SYNC_KEY);
  if(!isValidISODate(last)){el.textContent='';return;}
  const days=Math.round((new Date(todayISO()+'T12:00:00')-new Date(last+'T12:00:00'))/86400000);
  el.textContent='Last synced: '+(days<=0?'today':days===1?'yesterday':days+' days ago');
}

// ── Input: file / paste → grid ──
function syncFilePicked(e){const f=e.target.files&&e.target.files[0];if(f)syncReadFile(f);e.target.value='';}
(function(){
  const z=document.getElementById('sync-drop');
  if(z){
    z.addEventListener('dragover',e=>{e.preventDefault();z.classList.add('over');});
    z.addEventListener('dragleave',()=>z.classList.remove('over'));
    z.addEventListener('drop',e=>{e.preventDefault();z.classList.remove('over');const f=e.dataTransfer.files&&e.dataTransfer.files[0];if(f)syncReadFile(f);});
  }
})();
function syncReadFile(f){
  const name=(f.name||'').toLowerCase();
  const r=new FileReader();
  r.onerror=()=>notify('Could not read the file. Try pasting the rows instead.');
  if(/\.csv$/.test(name)){
    r.onload=ev=>{const grid=String(ev.target.result).replace(/\r/g,'').split('\n').filter(l=>l!=='').map(syncSplitCSV);syncLoadGrid(grid);};
    r.readAsText(f);
  }else{
    r.onload=ev=>{
      if(typeof XLSX==='undefined'){notify('Spreadsheet reader failed to load \u2014 paste the rows instead.');return;}
      try{
        const wb=XLSX.read(new Uint8Array(ev.target.result),{type:'array'});
        const grid=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:false,defval:''});
        syncLoadGrid(grid);
      }catch(err){notify('Could not read that spreadsheet ('+err.message+'). Try pasting the rows instead.');}
    };
    r.readAsArrayBuffer(f);
  }
}
function syncParsePaste(){
  const t=document.getElementById('sync-paste').value;
  if(!t.trim()){notify('Paste the roster rows first (include the header row).');return;}
  const lines=t.replace(/\r/g,'').split('\n').filter(l=>l.trim()!=='');
  const hasTab=lines.some(l=>l.indexOf('\t')>=0);
  const grid=lines.map(l=>hasTab?l.split('\t'):syncSplitCSV(l));
  syncLoadGrid(grid);
}
function syncSplitCSV(line){
  const out=[];let cur='',q=false;
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(q){if(ch==='"'){if(line[i+1]==='"'){cur+='"';i++;}else q=false;}else cur+=ch;}
    else{if(ch==='"')q=true;else if(ch===','){out.push(cur);cur='';}else cur+=ch;}
  }
  out.push(cur);return out;
}

// ── Grid → merged client records (rows sharing a ClientId are one person, e.g. GPS row + CAM row) ──
function syncNorm(s){return String(s==null?'':s).trim().toLowerCase().replace(/\s+/g,' ');}
function syncParseDate(s){
  s=String(s==null?'':s).trim();if(!s)return'';
  let m=s.match(/^(\d{4})-(\d{2})-(\d{2})/);if(m)return m[1]+'-'+m[2]+'-'+m[3];
  m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);if(!m)return'';
  const y=m[3].length===2?'20'+m[3]:m[3];
  return y+'-'+String(m[1]).padStart(2,'0')+'-'+String(m[2]).padStart(2,'0');
}
function syncFindHeader(grid){
  for(let i=0;i<Math.min(grid.length,30);i++){
    const r=(grid[i]||[]).map(c=>syncNorm(c));
    if(r.indexOf('name')>=0&&(r.indexOf('clientid')>=0||r.some(h=>h.indexOf('actual start')>=0)))return i;
  }
  return -1;
}
function syncLoadGrid(grid){
  const hi=syncFindHeader(grid);
  if(hi<0){notify("Couldn't find the header row. Make sure the Name and ClientId columns are included (copy the header row too).");return;}
  const H=grid[hi].map(c=>syncNorm(c));
  const idx={
    name:H.indexOf('name'),
    gender:H.indexOf('gender'),
    clientId:H.indexOf('clientid'),
    pcw:H.indexOf('pcw'),
    cases:H.findIndex(h=>h==='cases'||h==='case'||h==='case number'||h==='case #'),
    start:H.findIndex(h=>h.indexOf('actual start')>=0||h==='start date'),
    equip:H.findIndex(h=>h.indexOf('equip')>=0),
    program:H.indexOf('program')
  };
  if(idx.name<0){notify("Couldn't find a Name column in the header row.");return;}
  const map=new Map();
  for(let i=hi+1;i<grid.length;i++){
    const r=grid[i]||[];
    const nm=String(r[idx.name]==null?'':r[idx.name]).trim();
    if(!nm||/total\s*:/i.test(nm))continue;
    const cid=idx.clientId>=0?String(r[idx.clientId]==null?'':r[idx.clientId]).trim():'';
    const key=cid||('name:'+syncNorm(nm));
    let rec=map.get(key);
    if(!rec){
      let last=nm,first='';
      const ci=nm.indexOf(',');
      if(ci>=0){last=nm.slice(0,ci).trim();first=nm.slice(ci+1).trim();}
      rec={clientId:cid,last,first,
        gender:idx.gender>=0?String(r[idx.gender]||'').trim().toUpperCase():'',
        pcws:new Set(),cases:new Set(),startISO:'',gps:false,cam:false};
      map.set(key,rec);
    }
    const pcw=idx.pcw>=0?String(r[idx.pcw]||'').trim():'';
    rec.pcws.add(pcw||'(no caseworker)');
    if(idx.cases>=0){const cs=String(r[idx.cases]||'').trim();if(cs)rec.cases.add(cs);}
    if(idx.start>=0){const st=syncParseDate(r[idx.start]);if(st&&(!rec.startISO||st<rec.startISO))rec.startISO=st;}
    const eq=idx.equip>=0?String(r[idx.equip]||'').trim().toUpperCase():'';
    const pg=idx.program>=0?String(r[idx.program]||'').trim().toUpperCase():'';
    if(eq.indexOf('GPS')>=0||(!eq&&pg==='EM'))rec.gps=true;
    if(eq==='CAM'||eq.indexOf('CAM')>=0||(!eq&&pg==='AM'))rec.cam=true;
  }
  syncRecs=Array.from(map.values());
  syncPcwCounts={};
  syncRecs.forEach(rec=>rec.pcws.forEach(p=>{syncPcwCounts[p]=(syncPcwCounts[p]||0)+1;}));
  let saved=[];try{saved=JSON.parse(LS.getItem(PCW_SEL_KEY)||'[]');}catch(e){}
  syncSelPcw=new Set(saved.filter(p=>p in syncPcwCounts));
  try{LS.setItem(LAST_SYNC_KEY,todayISO());}catch(e){}
  renderSyncLastLabel();
  document.getElementById('sync-step-input').style.display='none';
  document.getElementById('sync-step-results').style.display='';
  renderSyncPcw();renderSyncResults();
}

// ── Caseworker filter ──
function renderSyncPcw(){
  const el=document.getElementById('sync-pcw-list');
  el.innerHTML=Object.keys(syncPcwCounts).sort().map(p=>
    '<button class="pcw-chip'+(syncSelPcw.has(p)?' on':'')+'" data-pcw="'+esc(p)+'">'+esc(p)+' ('+syncPcwCounts[p]+')</button>').join('');
  el.onclick=e=>{const b=e.target.closest('[data-pcw]');if(!b)return;
    const p=b.dataset.pcw;
    if(syncSelPcw.has(p))syncSelPcw.delete(p);else syncSelPcw.add(p);
    try{LS.setItem(PCW_SEL_KEY,JSON.stringify(Array.from(syncSelPcw)));}catch(err){}
    renderSyncPcw();renderSyncResults();};
}
function syncSelAll(on){
  syncSelPcw=on?new Set(Object.keys(syncPcwCounts)):new Set();
  try{LS.setItem(PCW_SEL_KEY,JSON.stringify(Array.from(syncSelPcw)));}catch(e){}
  renderSyncPcw();renderSyncResults();
}

// ── Matching & reconciliation ──
function syncRecKey(rec){return rec.clientId||('name:'+syncNorm(rec.last)+','+syncNorm(rec.first));}
function syncMatchIn(list,rec){
  let c=null;
  if(rec.clientId)c=list.find(x=>String(x.cmsId||'').trim()===rec.clientId);
  if(!c&&rec.cases.size)c=list.find(x=>x.caseNum&&rec.cases.has(String(x.caseNum).trim()));
  if(!c)c=list.find(x=>syncNorm(x.last)===syncNorm(rec.last)&&syncNorm(x.first)===syncNorm(rec.first));
  return c||null;
}
function syncEmType(rec){return rec.gps&&rec.cam?'GPS_CAM':rec.cam?'CAM':rec.gps?'GPS_OPEN':'NONE';}
function syncDiffs(c,rec){
  const d=[];
  if(rec.clientId&&String(c.cmsId||'').trim()!==rec.clientId)d.push({field:'cmsId',label:'CMS ID',appV:c.cmsId||'\u2014',orV:rec.clientId,val:rec.clientId});
  if(syncNorm(c.last)!==syncNorm(rec.last)||syncNorm(c.first)!==syncNorm(rec.first))d.push({field:'name',label:'Name',appV:(c.last||'')+', '+(c.first||''),orV:rec.last+', '+rec.first,val:rec.last+'\u0001'+rec.first});
  if(rec.cases.size&&!rec.cases.has(String(c.caseNum||'').trim())){const oc=Array.from(rec.cases).join(' / ');d.push({field:'caseNum',label:'Case #',appV:c.caseNum||'\u2014',orV:oc,val:Array.from(rec.cases)[0]});}
  if(rec.startISO&&c.installDate!==rec.startISO)d.push({field:'installDate',label:'Install date',appV:c.installDate?fmtDate(c.installDate):'\u2014',orV:fmtDate(rec.startISO),val:rec.startISO});
  if((rec.gender==='M'||rec.gender==='F')&&c.gender!==rec.gender&&c.gender!=='T')d.push({field:'gender',label:'Gender',appV:c.gender==='F'?'F':'M',orV:rec.gender,val:rec.gender});
  const appGps=c.em==='GPS_OPEN'||c.em==='GPS_RESTRICT'||c.em==='GPS_CAM';
  const appCam=c.em==='CAM'||c.em==='GPS_CAM';
  if((rec.gps||rec.cam)&&(rec.gps!==appGps||rec.cam!==appCam)){
    let newEm=syncEmType(rec);
    if(newEm==='GPS_OPEN'&&c.em==='GPS_RESTRICT')newEm='GPS_RESTRICT';
    d.push({field:'em',label:'EM type',appV:c.em,orV:newEm,val:newEm});
  }
  return d;
}
function syncCompute(){
  const sel=syncRecs.filter(rec=>Array.from(rec.pcws).some(p=>syncSelPcw.has(p)));
  const newOnes=[],mismatches=[],releasedStill=[],inSync=[];
  const matchedIds=new Set();
  sel.forEach(rec=>{
    const c=syncMatchIn(clients,rec);
    if(c){matchedIds.add(c.id);
      const diffs=syncDiffs(c,rec);
      if(diffs.length)mismatches.push({c,rec,diffs});else inSync.push({c,rec});
    }else{
      const rel=syncMatchIn(released,rec);
      if(rel)releasedStill.push({rel,rec});else newOnes.push(rec);
    }
  });
  const notOnRoster=[];
  clients.forEach(c=>{
    if(matchedIds.has(c.id))return;
    const anywhere=syncMatchIn2Full(c);
    notOnRoster.push({c,elsewhere:anywhere?Array.from(anywhere.pcws).filter(p=>!syncSelPcw.has(p)).join(', '):null});
  });
  return{sel,newOnes,mismatches,notOnRoster,releasedStill,inSync};
}
function syncMatchIn2Full(c){
  const oid=String(c.cmsId||'').trim(),cn=String(c.caseNum||'').trim();
  return syncRecs.find(r=>(oid&&r.clientId===oid)||(cn&&r.cases.has(cn))||(syncNorm(r.last)===syncNorm(c.last)&&syncNorm(r.first)===syncNorm(c.first)))||null;
}

// ── Results rendering ──
function syncRecSub(rec){
  const bits=[];
  if(rec.clientId)bits.push('CMS '+rec.clientId);
  if(rec.cases.size)bits.push(Array.from(rec.cases).join(' / '));
  if(rec.startISO)bits.push('Start '+fmtDate(rec.startISO));
  bits.push(syncEmType(rec).replace('_',' '));
  bits.push(Array.from(rec.pcws).join(', '));
  return bits.join(' \u00b7 ');
}
function renderSyncResults(){
  const out=document.getElementById('sync-results');
  const sum=document.getElementById('sync-summary');
  if(!syncSelPcw.size){sum.innerHTML='Select at least one caseworker above to compare their CMS clients against this app.';out.innerHTML='';return;}
  const R=syncCompute();
  sum.innerHTML='<strong>'+R.sel.length+'</strong> CMS client'+(R.sel.length===1?'':'s')+' for the selected caseworker'+(syncSelPcw.size>1?'s':'')+' \u00b7 '
    +'<strong>'+R.newOnes.length+'</strong> missing from this app \u00b7 '
    +'<strong>'+R.mismatches.length+'</strong> with detail mismatches \u00b7 '
    +'<strong>'+R.notOnRoster.length+'</strong> here but not on that CMS list \u00b7 '
    +'<strong>'+R.inSync.length+'</strong> in sync';
  let h='';
  if(R.newOnes.length){
    h+='<div class="sync-section"><div class="sync-section-title" style="color:var(--accent)">On CMS, missing from this app ('+R.newOnes.length+') <button class="btn sm primary" style="margin-left:auto" onclick="syncAddAll()">Add all '+R.newOnes.length+'</button></div>';
    h+=R.newOnes.map(rec=>'<div class="sync-row"><div class="sync-row-main"><div class="sync-row-name">'+esc(rec.last)+', '+esc(rec.first)+'</div><div class="sync-row-sub">'+esc(syncRecSub(rec))+'</div></div><button class="btn sm primary" data-sact="add" data-skey="'+esc(syncRecKey(rec))+'">+ Add</button></div>').join('');
    h+='<div style="font-size:12px;color:var(--muted);margin-top:2px">Added clients are tagged \u201cNeeds setup\u201d \u2014 open Edit on each to set supervision level, report schedule, phone, and address.</div></div>';
  }
  if(R.mismatches.length){
    h+='<div class="sync-section"><div class="sync-section-title" style="color:var(--amber-ink)">Detail mismatches ('+R.mismatches.length+') <button class="btn sm" style="margin-left:auto" onclick="syncApplyAllSafe()" title="Applies every phone, address, case-number, and CMS-ID difference in one click. Name, gender, and EM changes stay individual.">Apply all phone / address / case # / ID</button></div>';
    h+=R.mismatches.map(m=>{
      let rows=m.diffs.map(d=>'<div class="sync-diff"><div style="color:var(--muted);font-weight:600">'+esc(d.label)+'</div><div class="dv-app">'+esc(d.appV)+'</div><div class="dv-or">'+esc(d.orV)+'</div><button class="btn sm" data-sact="apply" data-cid="'+esc(m.c.id)+'" data-field="'+esc(d.field)+'" data-val="'+esc(d.val)+'">Use CMS</button></div>').join('');
      return '<div class="sync-row" style="flex-direction:column;align-items:stretch"><div class="sync-row-name">'+esc(m.c.last)+', '+esc(m.c.first)+' <span style="font-weight:400;font-size:12px;color:var(--muted)">app vs CMS</span></div>'+rows+'</div>';
    }).join('');
    h+='</div>';
  }
  if(R.notOnRoster.length){
    h+='<div class="sync-section"><div class="sync-section-title" style="color:var(--red-ink)">In this app, but not on that CMS list ('+R.notOnRoster.length+')</div>';
    h+=R.notOnRoster.map(n=>'<div class="sync-row"><div class="sync-row-main"><div class="sync-row-name">'+esc(n.c.last)+', '+esc(n.c.first)+'</div><div class="sync-row-sub">'+(n.elsewhere?'\u26a0 Now assigned to '+esc(n.elsewhere)+' on the CMS roster \u2014 likely transferred':'Not on the CMS roster at all \u2014 likely terminated or released in CMS')+'</div></div><button class="btn sm release" data-sact="release" data-cid="'+esc(n.c.id)+'">Release</button></div>').join('');
    h+='</div>';
  }
  if(R.releasedStill.length){
    h+='<div class="sync-section"><div class="sync-section-title" style="color:var(--purple-ink)">Released here, but still active on CMS ('+R.releasedStill.length+')</div>';
    h+=R.releasedStill.map(x=>'<div class="sync-row"><div class="sync-row-main"><div class="sync-row-name">'+esc(x.rel.last)+', '+esc(x.rel.first)+'</div><div class="sync-row-sub">Released here '+(x.rel.releasedDate?fmtDate(x.rel.releasedDate):'')+' \u2014 still on the CMS roster under '+esc(Array.from(x.rec.pcws).join(', '))+'. Restore from the Released view if this was a mistake.</div></div></div>').join('');
    h+='</div>';
  }
  if(!h)h='<div class="empty-state" style="margin-top:14px">Everything matches \u2014 your caseload here lines up with the CMS roster.</div>';
  out.innerHTML=h;
  // Delegated actions — data attributes survive apostrophes/quotes in name-based keys
  // (e.g. "name:o'brien, pat"), which inline onclick strings did not.
  out.onclick=function(e){
    const b=e.target.closest('[data-sact]');if(!b)return;
    const act=b.dataset.sact;
    if(act==='add')syncAddOne(b.dataset.skey,b);
    else if(act==='apply')syncApply(b.dataset.cid,b.dataset.field,b);
    else if(act==='release')syncRelease(b.dataset.cid);
  };
}

// ── Actions ──
function syncAddOne(key,btn){
  const rec=syncRecs.find(r=>syncRecKey(r)===key);if(!rec)return;
  if(syncMatchIn(clients,rec)){toast('Already on the roster');renderSyncResults();return;}
  const client={id:uid(),hon:rec.gender==='F'?'Ms.':'Mr.',first:rec.first,last:rec.last,
    gender:rec.gender==='F'?'F':'M',sup:'MIN',em:syncEmType(rec),
    cmsId:rec.clientId,caseNum:Array.from(rec.cases)[0]||'',installDate:rec.startISO||'',
    conditions:'',excl:'',address:'',phone:'',employment:'',
    nextReport:'',reportDueDate:'',reportTime:'',courtDate:'',courtRoom:'',courtMethod:'in person',court:'',
    nocontact:'',monitor:Array.from(rec.pcws).filter(p=>p!=='(no caseworker)').join(', '),officer:'',judge:'',
    missedReport:false,missedNote:'',missedSince:null,medPhase:0,needsSetup:true};
  clients.push(client);
  save();renderRoster();renderDash();populateNoteClients();updateNavBadges();
  if(btn){const row=btn.closest('.sync-row');if(row){row.classList.add('done');btn.textContent='\u2713 Added';btn.disabled=true;}}
  toast(client.last+', '+client.first+' added \u2014 tagged Needs setup');
}
async function syncAddAll(){
  const R=syncCompute();
  if(!R.newOnes.length)return;
  if(!(await confirmDialog({title:'Add '+R.newOnes.length+' client(s)?',body:'Add all '+R.newOnes.length+' client(s) from the CMS roster? Each will be tagged \u201cNeeds setup\u201d until you set their supervision level and schedule.',confirmLabel:'Add all'})))return;
  R.newOnes.forEach(rec=>syncAddOne(syncRecKey(rec),null));
  renderSyncResults();
}
function syncApply(cid,field,btn){
  const c=clients.find(x=>x.id===cid);if(!c)return;
  const val=btn.getAttribute('data-val')||'';
  if(field==='name'){const parts=val.split('\u0001');c.last=parts[0]||c.last;c.first=parts[1]||c.first;}
  else if(field==='gender'){c.gender=val;c.hon=val==='F'?'Ms.':'Mr.';}
  else c[field]=val;
  save();renderRoster();renderDash();populateNoteClients();
  toast('Updated from CMS');
  renderSyncResults();
}
function syncRelease(cid){
  releaseClient(cid);
  renderSyncResults();
}
// v2.6.0: one click applies every "safe" field diff (contact/case identifiers) from the
// CMS export. Identity-level fields (name, gender, EM type) stay click-to-confirm.
function syncApplyAllSafe(){
  const SAFE=new Set(['phone','address','caseNum','cmsId']);
  const R=syncCompute();let n=0,cl=0;
  R.mismatches.forEach(m=>{
    const c=clients.find(x=>x.id===m.c.id);if(!c)return;let hit=false;
    m.diffs.forEach(d=>{if(SAFE.has(d.field)){c[d.field]=d.val;n++;hit=true;}});
    if(hit)cl++;
  });
  if(!n){notify('No phone, address, case-number, or CMS-ID mismatches to apply.');return;}
  save();renderRoster();renderDash();populateNoteClients();
  toast(n+' field'+(n===1?'':'s')+' updated on '+cl+' client'+(cl===1?'':'s')+' from CMS');
  renderSyncResults();
}

// ── Backup / restore ──
function renderBackupStatus(){
  const el=document.getElementById('backup-status');if(!el)return;
  const last=LS.getItem(LAST_BACKUP_KEY);
  const badge=txt=>'<span style="display:inline-block;padding:2px 9px;border-radius:20px;background:var(--amber-strong);color:var(--on-accent);font-weight:600">'+txt+'</span>';
  if(!isValidISODate(last)){el.innerHTML=badge('No backup yet');return;}
  const days=Math.round((new Date(todayISO()+'T12:00:00')-new Date(last+'T12:00:00'))/86400000);
  const label=days<=0?'today':days===1?'yesterday':days+' days ago';
  el.innerHTML=days>7?badge('Backup: '+label):'<span style="color:var(--sb-text)">Last backup: '+label+'</span>';
}
function autoBackupCheck(){
  const hasData=clients.length||imClients.length||alerts.length||released.length;
  if(!hasData)return;
  // v2.5.1: connected installs back up to the shared folder (bkAuto, every 30 min) —
  // no more unencrypted client-data JSON accumulating in Downloads on shared machines.
  // needs-gesture backs up via tsAfterConnect the moment the user clicks Reconnect.
  if(SyncFS.connected()||SyncFS.state==='needs-gesture')return;
  const last=LS.getItem(LAST_BACKUP_KEY);
  let due=true;
  if(isValidISODate(last)){const days=Math.round((new Date(todayISO()+'T12:00:00')-new Date(last+'T12:00:00'))/86400000);due=days>=7;}
  if(due){try{exportData();toast('Weekly backup saved to your Downloads folder');}catch(e){console.warn('Auto-backup failed:',e);}}
}
// v2.9.1 backup payload v6: everything a machine loss would take that the shared roster
// does NOT already carry — graveyard tombstones (a restore can't resurrect team-deleted
// clients), progress-report done-marks, and the local-source-of-truth extras (supervisor
// authored lists, staff list, phone-caseload owner, week-check opt-outs, my intake
// completions). v5 backups still import; the additions restore only when present.
function backupPayloadObj(){
  return{clients,imClients,alerts,released,version:6,
    graveyard,
    prDone,
    extras:{
      supIntakes:supIntakes(),supViolations:supViolations(),supBulletins:supBulletins(),
      supTeamAlerts:supTeamAlerts(),staff:staffList(),
      phoneOwner:LS.getItem(PHONE_OWNER_KEY)||'',
      repCmpOptOut:repCmpOptOut(),intakeLocal:intakeLocal()
    }};
}
function exportData(){const blob=new Blob([JSON.stringify(backupPayloadObj(),null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='pretrial_monitor_backup_'+todayISO()+'.json';a.click();try{LS.setItem(LAST_BACKUP_KEY,todayISO());}catch(e){}renderBackupStatus();}
function importData(e){
  const file=e.target.files[0];if(!file)return;
  const reader=new FileReader();
  reader.onload=async ev=>{
    let d;
    try{d=JSON.parse(ev.target.result);}catch{notify('Could not read file \u2014 it isn\u2019t valid JSON. Nothing was changed.');return;}
    // ── Structure validation: refuse rather than partially import ──
    if(!d||typeof d!=='object'||!Array.isArray(d.clients)){notify('Invalid backup file: no client list found. Nothing was changed.');return;}
    if(typeof d.version==='number'&&d.version>6){notify('This backup was made by a NEWER version of this app (backup v'+d.version+', this file understands v6). Update this app file first, then import. Nothing was changed.');return;}
    const isRec=x=>x&&typeof x==='object'&&!Array.isArray(x);
    const badClients=d.clients.filter(x=>!isRec(x)||(x.id==null)||typeof(x.last??'')!=='string'||typeof(x.first??'')!=='string');
    if(badClients.length){notify('Invalid backup file: '+badClients.length+' client record(s) are malformed (missing id or name fields). Import cancelled \u2014 nothing was changed.');return;}
    for(const[k,label]of[['imClients','meeting records'],['alerts','alerts'],['released','released clients']]){
      if(d[k]!==undefined&&!Array.isArray(d[k])){notify('Invalid backup file: '+label+' section is corrupted. Import cancelled \u2014 nothing was changed.');return;}
      if(Array.isArray(d[k])&&d[k].some(x=>!isRec(x))){notify('Invalid backup file: some '+label+' are malformed. Import cancelled \u2014 nothing was changed.');return;}
    }
    const nI=(d.imClients||[]).length,nA=(d.alerts||[]).length,nR=(d.released||[]).length;
    // ── Explicit erasure warnings: an older/partial backup silently wiping sections was the old failure mode ──
    let warn='';
    if(alerts.length&&!nA)warn+='\n\n\u26a0 This backup contains NO alerts \u2014 your '+alerts.length+' current alert(s) will be ERASED.';
    if(imClients.length&&!nI)warn+='\n\u26a0 This backup contains NO meeting records \u2014 your '+imClients.length+' current record(s) will be ERASED.';
    if(released.length&&!nR)warn+='\n\u26a0 This backup contains NO released archive \u2014 your '+released.length+' archived client(s) will be ERASED.';
    if(!(await confirmDialog({title:'Replace all current data?',body:'Import '+d.clients.length+' supervision client(s), '+nI+' meeting record(s), '+nA+' alert(s), and '+nR+' released client(s)?\n\nThis REPLACES all current data. A safety copy of your current data will be downloaded first.'+warn,confirmLabel:'Import & replace',danger:true})))return;
    // Safety copy of the current state before it is replaced
    const hadData=clients.length||imClients.length||alerts.length||released.length;
    if(hadData){try{exportData();}catch(err){if(!(await confirmDialog({title:'Safety copy failed',body:'Could not save a safety copy of your current data. Import anyway?',confirmLabel:'Import anyway',danger:true})))return;}}
    clients=d.clients;
    rebuildRosterBaseline(); // treat a restore like a load — keep imported stamps, don't re-attribute
    imClients=d.imClients||[];
    alerts=d.alerts||[];
    released=d.released||[];
    // v6 additions — restore only when present, so a v5 backup leaves them untouched
    if(Array.isArray(d.graveyard)&&d.graveyard.every(isRec)){graveyard=d.graveyard;saveGraveyard();}
    if(isRec(d.prDone)){prDone=d.prDone;prDoneSave();}
    if(isRec(d.extras)){
      const x=d.extras,strArr=a=>Array.isArray(a)&&a.every(s=>typeof s==='string');
      if(Array.isArray(x.supIntakes))supIntakesSave(x.supIntakes.filter(isRec));
      if(Array.isArray(x.supViolations))supViolationsSave(x.supViolations.filter(isRec));
      if(Array.isArray(x.supBulletins))supBulletinsSave(x.supBulletins.filter(isRec));
      if(Array.isArray(x.supTeamAlerts))supTeamAlertsSave(x.supTeamAlerts.filter(isRec));
      if(strArr(x.staff)&&x.staff.length)staffSave(x.staff);
      if(typeof x.phoneOwner==='string'&&x.phoneOwner)phoneCaseloadOwnerSave(x.phoneOwner);
      if(strArr(x.repCmpOptOut))LS.setItem(REPCMP_OPTOUT_KEY,JSON.stringify(x.repCmpOptOut));
      if(isRec(x.intakeLocal))intakeLocalSave(x.intakeLocal);
    }
    save();imSave();alertSave();saveReleased();
    renderRoster();renderDash();populateNoteClients();renderIMRoster();updateNavBadges();
    notify('Import successful.');
  };
  reader.readAsText(file);e.target.value='';
}

