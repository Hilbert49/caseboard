/*
           __,__
  .--.  .-"     "-.  .--.
 / .. \/  .-. .-.  \/ .. \
| |  '|  /   Y   \  |'  | |
| \   \  \ t | s /  /   / |
 \ '- ,\.-"`` h ``"-./, -' /
  ''-' /_   ^ ^   _\ '-''
      |  \._   _./  |
      \   \ '~' /   /
       '._ '-=-' _.'
          '~---~'
*/
// Storage shim: falls back to in-memory if localStorage is blocked (sandboxed preview / kiosk profile)
const LS=(function(){
  try{const t='__ls_test__';window.localStorage.setItem(t,'1');window.localStorage.removeItem(t);return window.localStorage;}
  catch(e){
    const m={};
    setTimeout(()=>{const b=document.createElement('div');b.style.cssText='position:fixed;top:0;left:0;right:0;z-index:9999;background:var(--amber-ink);color:var(--on-accent);font-size:12px;font-weight:600;text-align:center;padding:6px 12px';b.textContent='\u26a0 Browser storage is unavailable in this environment \u2014 data will NOT be saved. Open this file in Chrome/Edge for normal use.';document.body.appendChild(b);},50);
    return{getItem:k=>(k in m?m[k]:null),setItem:(k,v)=>{m[k]=String(v);},removeItem:k=>{delete m[k];},clear:()=>{for(const k in m)delete m[k];}};
  }
})();
/* AGENCY_CONFIG_START — PUBLIC DEMO build: every value fictional. */
const AGENCY_CONFIG={
  orgName:'Demo Agency',
  orgLegal:'Demo Agency, Inc.',
  programUnit:'Pretrial and Electronic Monitoring',
  programLine:'entered the Electronic Monitoring and Pretrial Supervision programs on',
  brand:['CaseBoard','Caseload Manager'],
  titleSuffix:'Public Demo',
  staff:['Myself','Jordan Lee','Sam Carter','Riley Nakamura'],
  phoneCaseloadOwner:'Riley Nakamura',
  contactPhone:'555-0142',
  emailTo:['court@example.gov'],
  courtDistribution:['court@example.gov'],
  emReferralEmail:'referrals@example.gov',
  defaultFacility:'County Justice Center',
  cmsUrl:'', // demo: no case-management system to link to — IDs render as plain text
  examples:{
    unreachablePhone:'555-0199',
    bailiffEmail:'bailiff@example.gov',
    exclusionZone:'123 Main St, Anytown OH 00000 (protected address)',
    zoneAddr:'123 Main St',
    gpsAddr:'45 Sample Ave',
    assignments:'Jordan: JC installs AM, initials J.L.'
  }
};
/* AGENCY_CONFIG_END */
// Applies config values to static markup (title, brand, placeholders). Runs
// first in the init sequence at the bottom of this script.
function applyAgencyConfig(){
  const C=AGENCY_CONFIG,$=id=>document.getElementById(id);
  document.title='CaseBoard \u2014 '+C.titleSuffix;
  const brand=document.querySelector('.sidebar-brand');
  if(brand){brand.textContent=C.brand[0];const s=document.createElement('span');s.textContent=C.brand[1];brand.appendChild(s);}
  if($('pr-phone')&&!$('pr-phone').value)$('pr-phone').value=C.contactPhone;
  if($('al-unreach-phone'))$('al-unreach-phone').placeholder='phone (optional), e.g. '+C.examples.unreachablePhone;
  if($('al-arrest-fac'))$('al-arrest-fac').placeholder=C.defaultFacility;
  if($('m-excl'))$('m-excl').placeholder=C.examples.exclusionZone;
  if($('al-zone-addr'))$('al-zone-addr').placeholder=C.examples.zoneAddr;
  if($('al-gps-addr'))$('al-gps-addr').placeholder='address, e.g. '+C.examples.gpsAddr;
  if($('al-notify'))$('al-notify').placeholder=C.examples.bailiffEmail;
  document.querySelectorAll('.agency-name').forEach(el=>{el.textContent=C.orgName;});
  document.querySelectorAll('.agency-em-referral').forEach(el=>{el.textContent=C.emReferralEmail;});
}
const STORAGE_KEY='ptm_v3';
const IM_KEY='demo-initials-v2';
const RELEASED_KEY='ptm_released_v1';
const GRAVE_KEY='ptm_graveyard_v1'; // v1.8: deleted/purged-client tombstones, kept so a delete propagates across the team instead of the record resurrecting from another machine's copy
const LAST_BACKUP_KEY='ptm_last_backup';
const EMAIL_TO=AGENCY_CONFIG.emailTo.join(';');
let clients=[],imClients=[],released=[],graveyard=[],editingId=null,imEditingId=null,quickEditId=null,pdfDownloaded=false;
// All client lists stay alphabetical (last, first) at all times — sorted on load and on every save,
// so manually added clients slot into place instead of appending to the bottom.
function byName(a,b){return String(a.last||'').localeCompare(String(b.last||''),undefined,{sensitivity:'base'})||String(a.first||'').localeCompare(String(b.first||''),undefined,{sensitivity:'base'});}
function imByName(a,b){return String(a.ln||'').localeCompare(String(b.ln||''),undefined,{sensitivity:'base'})||String(a.fn||'').localeCompare(String(b.fn||''),undefined,{sensitivity:'base'});}
function load(){try{const d=LS.getItem(STORAGE_KEY);if(d){const v=JSON.parse(d);if(Array.isArray(v))clients=v;}}catch(e){}try{const d=LS.getItem(IM_KEY);if(d){const v=JSON.parse(d);if(Array.isArray(v))imClients=v;}}catch(e){}try{const d=LS.getItem(RELEASED_KEY);if(d){const v=JSON.parse(d);if(Array.isArray(v))released=v;}}catch(e){}try{const d=LS.getItem(GRAVE_KEY);if(d){const v=JSON.parse(d);if(Array.isArray(v))graveyard=v;}}catch(e){}clients.sort(byName);imClients.sort(imByName);released.sort(byName);
// One-time migration: convert legacy free-text report times ("before 1500") to HH:MM
clients.forEach(c=>{if(c.reportTime&&!/^\d{2}:\d{2}$/.test(c.reportTime)){const p=parseTimeLoose(c.reportTime);if(p)c.reportTime=p;}});rebuildRosterBaseline();}
// ── v1.8 shared roster: automatic per-record edit stamping ────────────────────
// Every client mutation funnels through save(). Rather than stamp who/when at each
// of the ~two-dozen call sites (and risk missing one), we keep a baseline signature
// per record and, on each save, stamp lastEditedBy/lastEditedAt on ONLY the records
// whose content actually changed. The signature deliberately excludes the stamp
// fields themselves, so stamping never re-triggers stamping. A remote merge sets
// rosterApplyingMerge=true so merged-in records keep their original author and are
// not re-attributed to whoever happens to be running this app.
let rosterApplyingMerge=false;
const rosterBaseline=Object.create(null); // client.id -> content signature at last known state
function rosterClientSig(c){
  const o={};Object.keys(c).sort().forEach(k=>{if(k!=='lastEditedBy'&&k!=='lastEditedAt'&&k!=='statusAt')o[k]=c[k];});
  return JSON.stringify(o);
}
// Seed the baseline from the current clients array WITHOUT stamping — used on load and
// after an import/restore, so freshly-loaded records aren't mistaken for local edits.
function rebuildRosterBaseline(){for(const k in rosterBaseline)delete rosterBaseline[k];clients.forEach(c=>{rosterBaseline[c.id]=rosterClientSig(c);});}
function stampClientEdits(){
  if(rosterApplyingMerge)return;
  const me=tsIdentity().name||'';
  const now=new Date().toISOString();
  clients.forEach(c=>{
    const sig=rosterClientSig(c);
    if(rosterBaseline[c.id]!==sig){ // new record or genuinely changed content
      c.lastEditedBy=me;c.lastEditedAt=now;
      rosterBaseline[c.id]=sig;
    }
  });
}
function save(){clients.sort(byName);stampClientEdits();LS.setItem(STORAGE_KEY,JSON.stringify(clients));refreshUI();rosterScheduleWrite();}
function saveReleased(){released.sort(byName);LS.setItem(RELEASED_KEY,JSON.stringify(released));refreshUI();}
function saveGraveyard(){LS.setItem(GRAVE_KEY,JSON.stringify(graveyard));}
// Stamp a record that leaves the active array (release/delete/purge) — stampClientEdits only
// sees the clients[] array, so records moving to released[]/graveyard[] are stamped here.
function rosterStamp(rec){rec.lastEditedBy=tsIdentity().name||'';rec.lastEditedAt=new Date().toISOString();return rec;}
function graveTomb(item){return rosterStamp({id:item.id,first:item.first||'',last:item.last||'',cmsId:item.cmsId||'',caseNum:item.caseNum||'',statusAt:new Date().toISOString()});}
function imSave(){imClients.sort(imByName);LS.setItem(IM_KEY,JSON.stringify(imClients));refreshUI();}
function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2);}
function toast(msg){
  const t=document.getElementById('toast');
  clearTimeout(toastHideTimer);
  // If an undo is still pending, show the new message but KEEP the undo available —
  // a follow-up action must not silently destroy the ability to undo a delete/release.
  if(undoPayload){t.innerHTML=esc(msg)+'<button onclick="doUndo()">Undo: '+esc(undoLabel)+'</button>';t.classList.add('show');return;}
  t.textContent=msg;t.classList.add('show');
  toastHideTimer=setTimeout(()=>t.classList.remove('show'),2500);
}
// ── In-app notifications & dialogs (Task 4) — replace native alert/confirm/prompt ──
// notify(): non-blocking toast. Pass {undo:<payload>} to attach an Undo affordance.
function notify(msg,opts){opts=opts||{};if(opts.undo){toastUndo(msg,opts.undo);}else{toast(msg);}}
// notifyBanner(): persistent, dismissible banner for things the user must NOT miss
// (e.g. a shared-folder write failure). Returns the banner element.
function notifyBanner(msg){
  const wrap=document.getElementById('app-banners');if(!wrap){toast(msg);return null;}
  const b=document.createElement('div');b.className='app-banner';b.setAttribute('role','alert');
  const span=document.createElement('span');span.textContent=msg;b.appendChild(span);
  const x=document.createElement('button');x.className='app-banner-x';x.setAttribute('aria-label','Dismiss');x.textContent='×';
  x.onclick=function(){b.remove();};b.appendChild(x);
  wrap.appendChild(b);return b;
}
// confirmDialog / promptDialog — Promise-based replacements. Escape/Cancel resolve
// false/null; Enter or the primary button resolves true/the input value. A simple
// Tab/Shift-Tab focus trap keeps focus inside while open (also satisfies Task 7).
let _appDialogResolve=null,_appDialogPrevFocus=null,_appDialogIsPrompt=false;
function _appDialogClose(result){
  const ov=document.getElementById('app-dialog');ov.classList.remove('open');
  document.removeEventListener('keydown',_appDialogKey,true);
  const r=_appDialogResolve;_appDialogResolve=null;
  const pf=_appDialogPrevFocus;_appDialogPrevFocus=null;
  if(pf&&pf.focus){try{pf.focus();}catch(e){}}
  if(r)r(result);
}
function _appDialogFocusables(){return Array.prototype.slice.call(document.querySelectorAll('#app-dialog button, #app-dialog input')).filter(function(el){return el.offsetParent!==null;});}
function _appDialogKey(e){
  if(e.key==='Escape'){e.preventDefault();_appDialogClose(_appDialogIsPrompt?null:false);return;}
  if(e.key==='Enter'){e.preventDefault();const inp=document.getElementById('app-dialog-input');_appDialogClose(_appDialogIsPrompt?inp.value:true);return;}
  if(e.key==='Tab'){const f=_appDialogFocusables();if(!f.length)return;const first=f[0],last=f[f.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}
}
function confirmDialog(opts){
  opts=opts||{};
  return new Promise(function(res){
    _appDialogResolve=res;_appDialogIsPrompt=false;_appDialogPrevFocus=document.activeElement;
    document.getElementById('app-dialog-title').textContent=opts.title||'Please confirm';
    document.getElementById('app-dialog-body').textContent=opts.body||'';
    document.getElementById('app-dialog-input-wrap').style.display='none';
    const cancel=document.getElementById('app-dialog-cancel');cancel.textContent=opts.cancelLabel||'Cancel';
    const ok=document.getElementById('app-dialog-confirm');ok.textContent=opts.confirmLabel||'Confirm';
    ok.className='btn '+(opts.danger?'danger-solid':'primary');
    ok.onclick=function(){_appDialogClose(true);};
    document.getElementById('app-dialog').classList.add('open');
    document.addEventListener('keydown',_appDialogKey,true);
    setTimeout(function(){ok.focus();},40);
  }).then(function(r){if(r&&typeof opts.onConfirm==='function')opts.onConfirm();return r;});
}
function promptDialog(opts){
  opts=opts||{};
  return new Promise(function(res){
    _appDialogResolve=res;_appDialogIsPrompt=true;_appDialogPrevFocus=document.activeElement;
    document.getElementById('app-dialog-title').textContent=opts.title||'';
    document.getElementById('app-dialog-body').textContent=opts.body||'';
    const wrap=document.getElementById('app-dialog-input-wrap');wrap.style.display='';
    const inp=document.getElementById('app-dialog-input');inp.value=opts.value||'';inp.placeholder=opts.placeholder||'';
    document.getElementById('app-dialog-cancel').textContent=opts.cancelLabel||'Cancel';
    const ok=document.getElementById('app-dialog-confirm');ok.textContent=opts.confirmLabel||'OK';ok.className='btn primary';
    ok.onclick=function(){_appDialogClose(inp.value);};
    document.getElementById('app-dialog').classList.add('open');
    document.addEventListener('keydown',_appDialogKey,true);
    setTimeout(function(){inp.focus();inp.select();},40);
  });
}
// ── Display density (Task 5) — persisted in ptm_density; default Compact ──
function currentDensity(){return LS.getItem('ptm_density')==='comfortable'?'comfortable':'compact';}
function applyDensity(){const d=currentDensity();document.body.classList.toggle('density-comfortable',d==='comfortable');document.querySelectorAll('.density-opt').forEach(function(b){b.classList.toggle('active',b.dataset.density===d);b.setAttribute('aria-pressed',b.dataset.density===d?'true':'false');});}
function setDensity(d){LS.setItem('ptm_density',d==='comfortable'?'comfortable':'compact');applyDensity();}
// ── Theme (v2.5.0) — persisted in ptm_theme; 'system' follows the OS setting live ──
function currentTheme(){const t=LS.getItem('ptm_theme');return t==='light'||t==='dark'?t:'system';}
function applyTheme(){
  const pref=currentTheme();
  const dark=pref==='dark'||(pref==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme',dark?'dark':'light');
  document.querySelectorAll('.theme-opt').forEach(function(b){b.classList.toggle('active',b.dataset.theme===pref);b.setAttribute('aria-pressed',b.dataset.theme===pref?'true':'false');});
}
function setTheme(t){LS.setItem('ptm_theme',t==='light'||t==='dark'?t:'system');applyTheme();}
if(window.matchMedia){try{window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(){if(currentTheme()==='system')applyTheme();});}catch(e){}}
function todayISO(){return isoOf(new Date());}
function fmtMonthDay(iso){if(!/^\d{4}-\d{2}-\d{2}$/.test(iso||''))return'??-??';const[y,m,d]=iso.split('-');return m+'-'+d;}
function isValidISODate(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))return false;const d=new Date(s+'T00:00:00');return!isNaN(d.getTime())&&isoOf(d)===s;}
// Business days elapsed since an ISO date (weekdays after the start date through today, inclusive of today)
function businessDaysSince(iso){
  if(!isValidISODate(iso))return 0;
  const start=new Date(iso+'T12:00:00'),today=new Date(todayISO()+'T12:00:00');
  let n=0;const d=new Date(start);d.setDate(d.getDate()+1);
  while(d<=today){const wd=d.getDay();if(wd!==0&&wd!==6)n++;d.setDate(d.getDate()+1);}
  return n;
}
// ── Progress reports: monthly cycle helpers ──
// Progress reports run on a calendar-month cycle and repeat every month until the client is
// released (released clients are archived out of the active roster, so they drop off
// automatically). Rules:
//   • One report per client per month.
//   • The reminder window OPENS 3 days before the end of the month, and stays up through the
//     3rd of the following month (due date) so reports can be finished just after month-end.
//   • A client is eligible for that month's report if they have been on the program LONGER
//     THAN 5 days (calendar days since install date) as of the end of the cycle month.
function firstDayOfMonth(year,monthIdx){return new Date(year,monthIdx,1,12);}
function lastDayOfMonth(year,monthIdx){return new Date(year,monthIdx+1,0,12);}
function ymIndex(year,monthIdx){return year*12+monthIdx;}
function ymFromIndex(idx){return{year:Math.floor(idx/12),monthIdx:((idx%12)+12)%12};}
function addDays(d,n){const x=new Date(d);x.setDate(x.getDate()+n);return x;}
// Whole calendar days from startD to endD (endD - startD).
function daysBetweenDates(startD,endD){
  const a=new Date(startD.getFullYear(),startD.getMonth(),startD.getDate());
  const b=new Date(endD.getFullYear(),endD.getMonth(),endD.getDate());
  return Math.round((b-a)/86400000);
}
// For "today", which month's progress-report cycle is currently active (if any), and when is it due.
function progressReportCycleFor(todayISOStr){
  const today=new Date(todayISOStr+'T12:00:00');
  const y=today.getFullYear(),m=today.getMonth();
  let idx=ymIndex(y,m);
  if(today.getDate()<=3)idx-=1; // through the 3rd, still finishing up last month's cycle
  const{year:cy,monthIdx:cm}=ymFromIndex(idx);
  const cycleMonthEnd=lastDayOfMonth(cy,cm);
  const startShowing=addDays(cycleMonthEnd,-3); // window opens 3 days before month end
  const{year:dy,monthIdx:dm}=ymFromIndex(idx+1);
  const dueDate=new Date(dy,dm,3,12); // due by the 3rd of the following month
  return{cycleYear:cy,cycleMonthIdx:cm,cycleMonthEnd,startShowing,dueDate,shouldShow:today>=startShowing};
}
function progressReportEligible(c,cycleMonthEnd){
  return isValidISODate(c.installDate)&&daysBetweenDates(new Date(c.installDate+'T12:00:00'),cycleMonthEnd)>5;
}
const MONTH_NAMES=['January','February','March','April','May','June','July','August','September','October','November','December'];
function openProgressReportsForCycle(){
  showPanel('progress');
  const cyc=progressReportCycleFor(todayISO());
  const mm=document.getElementById('pr-month');
  if(mm){mm.value=cyc.cycleYear+'-'+String(cyc.cycleMonthIdx+1).padStart(2,'0');}
  renderPrChecklist();
}
function fmtDate(s){if(!s)return'';const[y,m,d]=s.split('-');return m+'/'+d+'/'+y;}
// ── Report time: canonical storage is 24h "HH:MM" ──
// parseTimeLoose migrates the old free-text values ("before 1500", "1100 am", "9:30", "3pm").
// Bare hours 1–6 with no am/pm are assumed PM (reporting hours run 8 AM–5 PM).
function parseTimeLoose(s){
  s=String(s||'').toLowerCase().trim();
  if(!s)return'';
  if(/^\d{2}:\d{2}$/.test(s))return s;
  s=s.replace(/\b(before|by|at|until|after|no later than|nlt)\b/g,'').replace(/\./g,'').trim();
  const m=s.match(/^(\d{1,2}):?(\d{2})?\s*(am|pm|a|p)?$/);
  if(!m)return'';
  let h=parseInt(m[1],10),min=m[2]?parseInt(m[2],10):0;
  const ap=m[3]?m[3][0]:'';
  if(ap==='p'&&h<12)h+=12;
  if(ap==='a'&&h===12)h=0;
  if(!ap&&h>=1&&h<=6)h+=12;
  if(h>23||min>59)return'';
  return String(h).padStart(2,'0')+':'+String(min).padStart(2,'0');
}
function fmtTime12(hhmm){
  if(!/^\d{2}:\d{2}$/.test(hhmm||''))return hhmm||'';
  let[h,m]=hhmm.split(':').map(Number);
  const ap=h>=12?'PM':'AM';h=h%12||12;
  return h+':'+String(m).padStart(2,'0')+' '+ap;
}
function initialsOf(name){return String(name||'').trim().split(/[\s,]+/).filter(Boolean).slice(0,3).map(w=>w[0].toUpperCase()).join('');}
// ── Staff list: powers all "Supervision monitor" dropdowns. Editable by the supervisor
// in Team Sync; the list rides along in every broadcast so monitors' dropdowns stay
// in step with the supervisor's copy. "Myself" resolves to the current user's identity.
const STAFF_KEY='ptm_staff_v1';
const STAFF_DEFAULT=AGENCY_CONFIG.staff;
function staffList(){try{const v=JSON.parse(LS.getItem(STAFF_KEY)||'null');if(Array.isArray(v)&&v.length)return v.map(s=>String(s));}catch(e){}return STAFF_DEFAULT.slice();}
function staffSave(arr){LS.setItem(STAFF_KEY,JSON.stringify(arr.map(s=>String(s).trim()).filter(Boolean).slice(0,25)));tsSchedulePublish();}
function staffAdd(){const el=document.getElementById('ts-staff-new');if(!el)return;const n=el.value.trim();if(!n)return;const l=staffList();if(l.some(s=>syncNorm(s)===syncNorm(n))){toast('Already on the list');return;}l.push(n);staffSave(l);el.value='';renderTeamSync();toast(n+' added to staff list');setTimeout(()=>document.getElementById('ts-staff-new')?.focus(),30);}
function staffRemove(i){const l=staffList();const gone=l.splice(i,1);staffSave(l);renderTeamSync();toast((gone[0]||'')+' removed');}
function tsSavePhoneOwner(){const el=document.getElementById('ts-phone-owner');if(!el)return;const name=el.value.trim()||PHONE_OWNER_DEFAULT;phoneCaseloadOwnerSave(name);updateNavBadges();refreshPhoneCaseloadLabels();renderTeamSync();if(document.getElementById('panel-phone-roster').classList.contains('active'))renderPhoneRoster();toast('Phone caseload owner set to '+name+' — publish to send to the team');}
function staffDisplayName(v){return v==='Myself'?(tsIdentity().name||'Myself'):v;}
// Rebuild a <select> from the staff list, injecting any legacy free-text value so
// records saved before dropdowns existed keep their assignment visible.
function populateStaffSelect(elId,current){
  const el=document.getElementById(elId);if(!el)return;
  const list=staffList();
  const cur=String(current||'');
  const opts=['<option value="">-- none --</option>']
    .concat(list.map(s=>'<option value="'+esc(s)+'">'+esc(s)+'</option>'));
  if(cur&&!list.some(s=>s===cur))opts.push('<option value="'+esc(cur)+'">'+esc(cur)+' (legacy)</option>');
  el.innerHTML=opts.join('');
  el.value=cur;
}
function gv(id){const el=document.getElementById(id);return el?el.value.trim():'';}
function sv(id,v){const el=document.getElementById(id);if(el)el.value=v||'';}
function pro(g,t){const m={sub:'he',obj:'him',pos:'his',ref:'He'};const f={sub:'she',obj:'her',pos:'her',ref:'She'};const n={sub:'they',obj:'them',pos:'their',ref:'They'};return(g==='M'?m:g==='F'?f:n)[t]||'they';}
// "in-person" -> "in person", "via phone" -> "by phone" (reads "reported in person" / "reported by phone")
function reportedPhrase(method){const m=(method||'').toLowerCase();if(m.indexOf('phone')>=0)return'by phone';if(m.indexOf('person')>=0)return'in person';return method||'in person';}
function esc(s){if(s==null)return'';return String(s).replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));}
function digs(s){return String(s||'').replace(/\D/g,'');}
// ── CMS deep links (v2.5.1) — CMS IDs render as links straight to the client's
// CMS page. target=_blank on an out-of-scope origin leaves the installed PWA window
// and opens the user's default browser, which is the required behavior. Pattern lives
// in AGENCY_CONFIG.cmsUrl; empty pattern (public demo) = plain text everywhere.
function cmsUrlFor(id){const pat=AGENCY_CONFIG.cmsUrl||'';const v=String(id||'').trim();if(!pat||!/^\d{3,10}$/.test(v))return'';return pat.replace(/\{id\}/g,v);}
function cmsIdLink(id,label){
  const v=String(id||'').trim();if(!v)return'';
  const txt=esc(label===undefined?('CMS '+v):label);
  const u=cmsUrlFor(v);if(!u)return txt;
  return '<a class="cms-link" href="'+esc(u)+'" target="_blank" rel="noopener noreferrer" title="Open this client in CMS (opens in your browser)" onclick="event.stopPropagation()">'+txt+'</a>';
}
// ── CMS paste import (v2.6.0) — accepts the "Copy for PTM" bookmarklet payload
// (PTM1: + base64 JSON with clientId / page text / best-effort API JSON) or raw text
// copied straight off the CMS client screen. Parses only what it can prove; every
// value still lands in an editable form field for human review.
function cmsParsePayload(raw){
  raw=String(raw||'').trim();
  let d=null;
  if(raw.slice(0,5)==='PTM1:'){try{d=JSON.parse(decodeURIComponent(escape(atob(raw.slice(5).trim()))));}catch(e){}}
  const text=(d&&typeof d.text==='string')?d.text:raw;
  const out={};
  if(d&&d.clientId&&/^\d{3,10}$/.test(String(d.clientId)))out.cmsId=String(d.clientId);
  let m;
  if(!out.cmsId&&(m=text.match(/Client\s*ID:?\s*(\d{3,10})/i)))out.cmsId=m[1];
  if(m=text.match(/Primary\s*Phone:?\s*(\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4})/i))out.phone=m[1].trim();
  // Name: the standalone line just above "Client ID:" on the client screen.
  const lines=text.split(/\r?\n/).map(s=>s.trim());
  const idIdx=lines.findIndex(l=>/Client\s*ID:?\s*\d/i.test(l));
  for(let i=idIdx-1;i>=0&&i>=idIdx-4;i--){
    const l=lines[i]||'';
    if(/^[A-Za-z][A-Za-z'.-]*(\s+[A-Za-z][A-Za-z'.-]*){1,3}$/.test(l)&&!/cms|production|program|referral|client|report|shift|correspondence|group|search/i.test(l)){
      const parts=l.split(/\s+/);out.first=parts.slice(0,-1).join(' ');out.last=parts[parts.length-1];break;
    }
  }
  // "EM (02/18/2026)" in Active Programs → program install date
  if(m=text.match(/\bEM\s*\((\d{2})\/(\d{2})\/(\d{4})\)/))out.installISO=m[3]+'-'+m[1]+'-'+m[2];
  return out;
}
function cmsPasteFill(){
  const raw=gv('m-paste');
  if(!raw){notify('Paste the CMS payload or screen text first.');return;}
  const o=cmsParsePayload(raw);
  let n=0;
  if(o.first){sv('m-first',o.first);clearFieldInvalid('m-first');n++;}
  if(o.last){sv('m-last',o.last);clearFieldInvalid('m-last');n++;}
  if(o.cmsId){sv('m-cms',o.cmsId);n++;}
  if(o.phone){sv('m-phone',o.phone);n++;}
  if(o.installISO){sv('m-install-date',o.installISO);n++;}
  sv('m-paste','');
  notify(n?('Filled '+n+' field'+(n>1?'s':'')+' from CMS — review, then finish the rest.'):'Couldn’t recognize that text — fill the form manually.');
}
// ── mailto guard (v2.5.1) — Windows mail handlers truncate mailto: URLs beyond ~2KB
// (classic Outlook via ShellExecute), and the failure is SILENT: the compose window
// just opens missing the tail. Rather than risk a court notification losing names,
// long bodies are copied to the clipboard and Outlook opens with recipients+subject only.
const MAILTO_SAFE=1800;
function launchMailto(to,subject,body){
  body=body||'';
  const url='mailto:'+encodeURIComponent(to)+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
  if(url.length<=MAILTO_SAFE){window.location.href=url;return;}
  const copy=()=>{
    if(navigator.clipboard)return navigator.clipboard.writeText(body);
    return new Promise(res=>{const ta=document.createElement('textarea');ta.value=body;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();res();});
  };
  Promise.resolve().then(copy).catch(()=>{}).then(()=>confirmDialog({
    title:'Long email — body copied to clipboard',
    body:'This email is longer than Outlook reliably accepts from a direct launch, so the BODY HAS BEEN COPIED to your clipboard.\n\nContinue to open a compose window with the recipients and subject filled in, then paste (Ctrl+V) into the body.',
    confirmLabel:'Open Outlook',cancelLabel:'Cancel'
  })).then(ok=>{if(ok)window.location.href='mailto:'+encodeURIComponent(to)+'?subject='+encodeURIComponent(subject);});
}
function buildSupLine(c){const emL={GPS_OPEN:'GPS Open Schedule',GPS_RESTRICT:'GPS Restricted to Home',CAM:'CAM',GPS_CAM:'GPS Open Schedule, CAM',NONE:null};let parts=[c.sup+' PTS'];const el=emL[c.em];if(el)parts.push(el);if(c.excl)parts.push('Exclusion Zone: '+c.excl);if(c.conditions)parts.push(c.conditions);return'Supervision Level: '+parts.join(', ');}
function udsChip(c){return c&&c.uds?' <span class="uds-chip" title="Urine drug screen required at every check-in">UDS</span>':'';}
function supBadge(sup){return'<span class="badge badge-'+esc(sup)+'">'+esc(sup)+' PTS</span>';}
function emBadge(em){const labels={GPS_OPEN:'GPS Open',GPS_RESTRICT:'GPS Restricted',CAM:'CAM',GPS_CAM:'GPS+CAM',NONE:'No EM'};const cls=(em==='CAM'||em==='GPS_CAM')?'cam':em==='NONE'?'none':'gps';return'<span class="badge badge-'+cls+'">'+esc(labels[em]||em)+'</span>';}

function showPanel(id,btn){
  // v2.7.0 reception role: the whole app is the Front Desk screen (Team Sync stays
  // reachable for setup); every other panel silently routes back to the front desk.
  if(typeof tsIdentity==='function'&&tsIdentity().role==='reception'&&id!=='frontdesk'&&id!=='teamsync'){id='frontdesk';btn=null;}
  document.querySelectorAll('.panel').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.getElementById('panel-'+id).classList.add('active');
  (btn||document.querySelector('.nav-btn[data-panel="'+id+'"]'))?.classList.add('active');
  renderPanelById(id);
  updateNavBadges();
}
// v2.7.0: stamp the body with the reception role so CSS can strip the UI down to the
// Front Desk. Called at boot and whenever the identity is saved.
function applyRoleGating(){
  document.body.classList.toggle('role-reception',tsIdentity().role==='reception');
}
function renderPanelById(id){
  if(id==='startday'){renderStartDay();renderDash();} // dash sections live on Start of Day since v2.6.0
  if(id==='phone-roster')renderPhoneRoster();
  if(id==='daily')renderDaily();
  if(id==='roster'){renderRoster();}
  if(id==='calendar')renderCalendar();
  if(id==='notes')populateNoteClients();
  if(id==='alerts')renderAlerts();
  if(id==='progress'){populatePrClients();renderPrChecklist();}
  if(id==='ftr')renderFtr();
  if(id==='im-roster'){renderEndDayCheck();renderIMRoster();buildEmailPreview();} // v2.8.1: Meeting Roster became End of Day
  if(id==='teamsync'){renderTeamSync();repCmpAutoRefresh();}
  if(id==='frontdesk')renderFrontDesk();
}
// Re-render whatever panel is currently visible after any data change, so edits show
// immediately instead of only after switching screens. Skips the panel re-render (but still
// updates nav badges) when the user is actively typing in a field inside that panel —
// rebuilding the DOM mid-keystroke would destroy focus (e.g. FTR narrative textareas).
let _uiRefreshing=false;
function refreshUI(){
  if(_uiRefreshing)return;
  _uiRefreshing=true;
  try{
    const p=document.querySelector('.panel.active');
    const ae=document.activeElement;
    const typing=ae&&/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)&&p&&p.contains(ae);
    if(p&&!typing)renderPanelById(p.id.slice(6));
    updateNavBadges();
  }finally{_uiRefreshing=false;}
}

// ── Nav badges: missed flags, today's pending check-ins, FTR count ──
function updateNavBadges(){
  const setB=(id,n)=>{const el=document.getElementById(id);if(!el)return;el.textContent=n;el.classList.toggle('show',n>0);};
  setB('badge-missed',scopedClients().filter(c=>c.missedReport).length);
  const today=todayISO();
  let pending=0;
  try{const s=JSON.parse(LS.getItem('daily_'+today)||'{}');pending=scopedClients().filter(c=>c.reportDueDate===today&&!isNonReporting(c)&&!s[c.id]).length;}catch(e){pending=scopedClients().filter(c=>c.reportDueDate===today&&!isNonReporting(c)).length;}
  setB('badge-pending',pending);
  setB('badge-ftr',scopedClients().filter(c=>c.missedReport).length);
  // v2.8.1 End of Day badge: unlogged scheduled reports, afternoons only — a leave-time
  // reminder, not an all-day nag. (Failed initials still surface via FTR + Start of Day.)
  setB('badge-failed',new Date().getHours()>=14?pending:0);
  setB('badge-alerts',alerts.filter(alertIsOpen).length);
  setB('badge-teamsync',(typeof tsUnseen!=='undefined'&&tsUnseen)?1:0);
  // v2.5.1: a "!" on Team Sync while the folder needs its one-click re-grant
  try{const tsB=document.getElementById('badge-teamsync');if(tsB&&SyncFS.state==='needs-gesture'){tsB.textContent='!';tsB.classList.add('show');}}catch(e){}
  try{const bb=document.getElementById('bk-btn');if(bb)bb.style.display=(IS_ELECTRON||SyncFS.connected())?'':'none';}catch(e){}
  try{setB('badge-frontdesk',(typeof fdEntries!=='undefined')?fdEntries.filter(e=>!e.gone&&!e.ack&&fdIsForMe(e)).length:0);}catch(e){}
  try{const nw=sdNewItems();setB('badge-startday',nw.vio.length+nw.ints.length);}catch(e){}
  try{refreshPhoneCaseloadLabels();}catch(e){}
  try{syncChipUpdate();}catch(e){}
}

// ── Relative date label: Today / Tomorrow / Nd overdue / Ddd M/D ──
function relDate(iso){
  if(!iso)return'';
  const today=todayISO();
  const diff=Math.round((new Date(iso+'T12:00:00')-new Date(today+'T12:00:00'))/86400000);
  if(diff===0)return'<span class="rel-date rel-today">Today</span>';
  if(diff===1)return'<span class="rel-date">Tomorrow</span>';
  if(diff<0)return'<span class="rel-date rel-overdue">'+(-diff)+'d overdue</span> ('+fmtDate(iso)+')';
  if(diff<=7){const dn=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(iso+'T12:00:00').getDay()];return'<span class="rel-date">'+dn+'</span> '+fmtDate(iso);}
  return fmtDate(iso);
}

// ── Quick find palette (Ctrl+K) ──
let paletteSel=0,paletteItems=[];
function openPalette(){document.getElementById('palette-overlay').classList.add('open');const i=document.getElementById('palette-input');i.value='';paletteSearch();i.focus();}
function closePalette(){document.getElementById('palette-overlay').classList.remove('open');}
function paletteSearch(){
  const q=document.getElementById('palette-input').value.trim().toLowerCase(),qd=digs(q);
  const hits=[];
  clients.forEach(c=>{const hay=(c.first+' '+c.last+' '+(c.cmsId||'')+' '+(c.caseNum||'')).toLowerCase();if(!q||hay.includes(q)||(qd.length>=3&&digs(c.phone).includes(qd)))hits.push({type:'roster',id:c.id,name:c.last+', '+c.first,sub:[c.cmsId?'CMS '+c.cmsId:'',c.sup,c.missedReport?'⚠ missed':''].filter(Boolean).join(' · '),src:'Roster'});});
  imClients.forEach(c=>{const hay=(c.fn+' '+c.ln+' '+(c.refId||'')).toLowerCase();if(!q||hay.includes(q))hits.push({type:'im',id:c.id,name:c.ln+', '+c.fn,sub:c.status==='failed'?'⚠ failed to report':'reported',src:'Meetings'});});
  paletteItems=hits.slice(0,12);paletteSel=0;
  const el=document.getElementById('palette-results');
  if(!paletteItems.length){el.innerHTML='<div class="palette-empty">'+(q?'No clients match "'+esc(q)+'"':'No clients yet')+'</div>';return;}
  el.innerHTML=paletteItems.map((h,i)=>'<div class="palette-item'+(i===paletteSel?' sel':'')+'" data-pi="'+i+'" onclick="paletteGo('+i+')"><div><div class="p-name">'+esc(h.name)+'</div><div class="p-sub">'+esc(h.sub)+'</div></div><span class="p-src">'+h.src+'</span></div>').join('');
}
function paletteGo(i){
  const h=paletteItems[i];if(!h)return;closePalette();
  if(h.type==='roster')jumpToClient(h.id);
  else{showPanel('im-roster');setTimeout(()=>{const card=document.querySelector('#im-roster-list [data-imcid="'+h.id+'"]')||Array.from(document.querySelectorAll('.im-card')).find(el=>el.textContent.includes(h.name.split(',')[0]));if(card){card.scrollIntoView({behavior:'smooth',block:'center'});card.style.boxShadow='0 0 0 3px var(--accent)';setTimeout(()=>card.style.boxShadow='',1600);}},120);}
}

// ── Keyboard shortcuts ──
// The 12 nav panels in sidebar order, and their keyboard shortcuts (Dashboard and
// IM Output retired/merged in v2.6.0).
const NAV_ORDER=['startday','daily','calendar','im-roster','roster','notes','phone-roster','alerts','progress','ftr','frontdesk','teamsync']; // v2.8.2: End of Day moved up into the Overview group
const NAV_SHORTCUTS=['Alt+1','Alt+2','Alt+3','Alt+4','Alt+5','Alt+6','Alt+7','Alt+8','Alt+9','Alt+0','Alt+Q','Alt+W'];
// Show each panel's shortcut in its nav-button tooltip (re-run after the phone-caseload
// label may have changed the phone-caseload button text).
function applyNavShortcutTitles(){document.querySelectorAll('.nav-btn').forEach(function(btn){const p=btn.getAttribute('data-panel');const i=NAV_ORDER.indexOf(p);if(i<0)return;const sp=btn.querySelector('span');const lbl=(sp?sp.textContent:'').trim();btn.title=(lbl?lbl+' ':'')+'('+NAV_SHORTCUTS[i]+')';});}
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openPalette();return;}
  const palOpen=document.getElementById('palette-overlay').classList.contains('open');
  if(palOpen){
    if(e.key==='Escape'){closePalette();return;}
    if(e.key==='ArrowDown'){e.preventDefault();paletteSel=Math.min(paletteSel+1,paletteItems.length-1);refreshPaletteSel();return;}
    if(e.key==='ArrowUp'){e.preventDefault();paletteSel=Math.max(paletteSel-1,0);refreshPaletteSel();return;}
    if(e.key==='Enter'){e.preventDefault();paletteGo(paletteSel);return;}
    return;
  }
  if(e.key==='Escape'){
    for(const mid of A11Y_MODALS){
      const el=document.getElementById(mid);
      if(el&&el.classList.contains('open')){dismissModalById(mid);return;}
    }
  }
  // Task 7: trap Tab within an open modal so keyboard focus can't escape behind it.
  if(e.key==='Tab'){
    const om=openA11yModal();
    if(om){const f=_modalFocusables(om);if(f.length){const first=f[0],last=f[f.length-1];
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
      else if(!om.contains(document.activeElement)){e.preventDefault();first.focus();}}}
  }
  // Task 8: Alt+1–0 → first ten panels in nav order; Alt+Q/W/E/R → the remaining four.
  if(e.altKey&&!e.ctrlKey&&!e.metaKey){
    // v2.5.1: physical key (e.code), not e.key — with Alt/Option held, e.key becomes a
    // layout-dependent character (macOS Option+1 = "¡") and the shortcut silently dies.
    let idx=-1;const code=e.code||'';
    if(/^Digit[1-9]$/.test(code))idx=+code.slice(5)-1;
    else if(code==='Digit0')idx=9;
    else{const extra={KeyQ:10,KeyW:11,KeyE:12,KeyR:13};if(code in extra)idx=extra[code];}
    if(idx>=0&&idx<NAV_ORDER.length){e.preventDefault();showPanel(NAV_ORDER[idx]);}
  }
});
// Click the dimmed backdrop (not the modal box itself) to dismiss — mirrors Escape-to-close.
const MODAL_CLOSERS={'assign-modal':closeAssignModal,'client-modal':closeModal,'quick-edit-modal':closeQuickEdit,'alert-modal':closeAlertModal,'sync-modal':closeSyncModal,'pg-modal':pgCloseModal};
// ── Unsaved-changes guard: snapshot fields when a modal opens; ask before discarding edits ──
const MODAL_SNAPSHOTS={};
function modalSnapshot(id){const el=document.getElementById(id);if(!el)return'';return Array.from(el.querySelectorAll('input,select,textarea')).map(f=>(f.type==='checkbox'||f.type==='radio')?(f.checked?'1':'0'):f.value).join('\u0001');}
// ── Modal accessibility (Task 7): focus in on open, trap Tab, return focus on close ──
let _modalTriggerEl=null;
function _modalFocusables(el){return Array.prototype.slice.call(el.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter(function(x){return x.offsetParent!==null;});}
const A11Y_MODALS=['client-modal','assign-modal','alert-modal','quick-edit-modal','sync-modal','pg-modal'];
function openA11yModal(){return A11Y_MODALS.map(function(id){return document.getElementById(id);}).find(function(el){return el&&el.classList.contains('open');});}
function markModalOpened(id){
  MODAL_SNAPSHOTS[id]=modalSnapshot(id);
  // Remember what had focus so we can hand it back when the modal closes.
  if(document.activeElement&&document.activeElement!==document.body&&!document.getElementById(id).contains(document.activeElement))_modalTriggerEl=document.activeElement;
  const el=document.getElementById(id);
  // Move focus into the modal if the opener didn't already (many use a setTimeout focus).
  setTimeout(function(){if(el&&el.classList.contains('open')&&!el.contains(document.activeElement)){const f=_modalFocusables(el);if(f.length)f[0].focus();}},80);
}
function restoreModalFocus(){const t=_modalTriggerEl;_modalTriggerEl=null;if(t&&t.focus&&document.contains(t)){try{t.focus();}catch(e){}}}
async function dismissModalById(id){
  const fn=MODAL_CLOSERS[id];if(!fn)return;
  if(id in MODAL_SNAPSHOTS&&modalSnapshot(id)!==MODAL_SNAPSHOTS[id]&&!(await confirmDialog({title:'Discard changes?',body:'Discard your unsaved changes?',confirmLabel:'Discard',cancelLabel:'Keep editing',danger:true})))return;
  fn();
  restoreModalFocus();
}
document.addEventListener('click',e=>{
  if(!e.target.classList||!e.target.classList.contains('modal-overlay'))return;
  dismissModalById(e.target.id);
});
function refreshPaletteSel(){document.querySelectorAll('.palette-item').forEach((el,i)=>{el.classList.toggle('sel',i===paletteSel);if(i===paletteSel)el.scrollIntoView({block:'nearest'});});}

// ── Undo-able delete ──
let undoTimer=null,undoPayload=null,undoLabel='',toastHideTimer=null;
function toastUndo(msg,payload){
  undoPayload=payload;undoLabel=msg;
  const t=document.getElementById('toast');
  t.innerHTML=esc(msg)+'<button onclick="doUndo()">Undo</button>';
  t.classList.add('show');
  clearTimeout(undoTimer);clearTimeout(toastHideTimer);
  undoTimer=setTimeout(()=>{t.classList.remove('show');undoPayload=null;undoLabel='';},8000);
}
function doUndo(){
  if(!undoPayload)return;
  if(undoPayload.kind==='client'){const gi=graveyard.findIndex(g=>g.id===undoPayload.item.id);if(gi>=0){graveyard.splice(gi,1);saveGraveyard();}clients.splice(Math.min(undoPayload.idx,clients.length),0,undoPayload.item);save();renderRoster();renderDash();populateNoteClients();}
  if(undoPayload.kind==='release'){const ri=released.findIndex(c=>c.id===undoPayload.relId);if(ri>=0){const it=released[ri];delete it.releasedDate;delete it.releaseReason;released.splice(ri,1);clients.splice(Math.min(undoPayload.idx,clients.length),0,it);save();saveReleased();renderRoster();renderDash();populateNoteClients();}}
  if(undoPayload.kind==='im'){imClients.splice(Math.min(undoPayload.idx,imClients.length),0,undoPayload.item);imSave();renderIMRoster();}
  if(undoPayload.kind==='alert'){alerts.splice(Math.min(undoPayload.idx,alerts.length),0,undoPayload.item);alertSave();renderAlerts();}
  undoPayload=null;undoLabel='';clearTimeout(undoTimer);
  document.getElementById('toast').classList.remove('show');
  updateNavBadges();
  toast('Restored');
}

