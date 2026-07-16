// ═══════════ ALERT PROCESSING ═══════════
const ALERT_KEY='demo-alerts-v1';
let alerts=[];let editingAlertId=null;
let alertFilter={openOnly:false};
const DISP_LABEL={'pending':'Pending review','resolved-contact':'Resolved — client contacted','resolved-equipment':'Resolved — equipment issue','unresolved':'Unresolved — unable to contact','escalated':'Escalated — officer/court notified'};
const DISP_BADGE={'pending':'badge-pend','resolved-contact':'badge-resolved','resolved-equipment':'badge-resolved','unresolved':'badge-unres','escalated':'badge-esc'};
function alertLoad(){try{const d=LS.getItem(ALERT_KEY);if(d)alerts=JSON.parse(d);}catch(e){}}
function alertSave(){LS.setItem(ALERT_KEY,JSON.stringify(alerts));refreshUI();try{tsSchedulePublish();}catch(e){}}
// "Needs action" = workflow incomplete: action report not in CMS, or court not yet notified (when required)
function alertIsOpen(a){
  if(!a.arDone)return true;
  if(a.courtRequired&&!a.courtNotified)return true;
  return a.disp==='pending'||a.disp==='unresolved';
}
// ── Violations surfaced against the client (separate from alertIsOpen's paperwork
// tracking): "discussed" = has the monitor actually gone over this with the client at a
// check-in. Matches local alerts by clientId, falling back to the exact roster name
// string the same way prefillPrDetails already does for manually-logged alerts — plus
// anything a supervisor logged for this client that's ridden in on the broadcast (matched
// more forgivingly there, via syncNorm, since it's crossing devices). ──
function clientOpenViolations(c){
  if(!c)return[];
  const nameKey=(c.last||'')+', '+(c.first||'');
  // Merge by id BEFORE filtering on discussed — a local copy must always win over its
  // (possibly stale) broadcast counterpart, even after it's been marked discussed, or a
  // resolved violation would incorrectly keep reappearing from the old cached copy.
  const byId={};
  bcCaseAlerts().filter(a=>syncNorm(a.clientName)===syncNorm(nameKey)).forEach(a=>{byId[a.id]=a;});
  alerts.filter(a=>(a.clientId===c.id||a.clientName===nameKey)).forEach(a=>{byId[a.id]=a;});
  return Object.values(byId).filter(a=>!a.discussed).sort((a,b)=>(a.date||'').localeCompare(b.date||''));
}
function jumpToClientAlerts(id){
  const c=clients.find(x=>x.id===id);if(!c)return;
  showPanel('alerts');
  populateAlertClients();
  const fsel=document.getElementById('alert-filter-client');
  const nameKey=c.last+', '+c.first;
  if(fsel&&[...fsel.options].some(o=>o.value===nameKey))fsel.value=nameKey;
  renderAlerts();
}

// ── Progress Reports ──
const ICO_CLIP='<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>';
const PR_PROGRAM_LINE=AGENCY_CONFIG.programLine;
let prEdited=false,prStatusTouched=false;
function populatePrClients(){
  const sel=document.getElementById('pr-client');if(!sel)return;
  const v=sel.value;
  sel.innerHTML='<option value="">-- Select client --</option>'+scopedClients().map(c=>'<option value="'+esc(c.id)+'">'+esc(c.last)+', '+esc(c.first)+(c.caseNum?' ('+esc(c.caseNum)+')':'')+'</option>').join('');
  sel.value=v;
}
function prGender(c){return c&&c.gender==='F'?'F':c&&c.gender==='M'?'M':'';}
function onPrClientChange(){
  const c=clients.find(x=>x.id===document.getElementById('pr-client').value);
  if(c){
    // v2.0.4: selecting a client loads THEIR info fresh — honorific, entry date, and a clean
    // compliance slate — so nothing lingers from the previous report. Reporting period and
    // contact phone deliberately persist: those stay the same across the monthly batch.
    const g=prGender(c);
    document.getElementById('pr-honorific').value=g==='F'?'Ms.':g==='M'?'Mr.':(c.hon||'Mr.');
    document.getElementById('pr-entry').value=isValidISODate(c.installDate)?c.installDate:'';
    sv('pr-status','compliant');
    sv('pr-details','');
    document.getElementById('pr-fees').selectedIndex=0;
    document.getElementById('pr-details-wrap').style.display='none';
    const pf=document.getElementById('pr-prefill-status');if(pf)pf.textContent='';
  }
  if(!document.getElementById('pr-month').value)document.getElementById('pr-month').value=todayISO().slice(0,7);
  prEdited=false;
  prStatusTouched=false;
  document.getElementById('pr-summary-status').textContent='';
  renderPrSummary();
  document.getElementById('pr-output-card').style.display=document.getElementById('pr-client').value?'block':'none';
  prAutoSuggestViolations();
}
function onPrStatusChange(){
  prStatusTouched=true;
  const st=document.getElementById('pr-status').value;
  document.getElementById('pr-details-wrap').style.display=st==='compliant'?'none':'grid';
  onPrFieldChange();
}
// Logged violations for this client+month auto-suggest a compliance status — but only if
// the officer hasn't already made a real choice (status untouched, details still blank).
// Always fully overridable; never fires twice for the same touch.
function prAutoSuggestViolations(){
  const c=clients.find(x=>x.id===gv('pr-client'));
  const month=gv('pr-month');
  if(!c||!/^\d{4}-\d{2}$/.test(month))return;
  if(prStatusTouched||gv('pr-status')!=='compliant'||gv('pr-details').trim())return;
  const nameKey=c.last+', '+c.first;
  const mine=alerts.filter(a=>(a.clientId===c.id||a.clientName===nameKey)&&(a.date||'').slice(0,7)===month);
  if(!mine.length)return;
  sv('pr-status','moderate');
  document.getElementById('pr-details-wrap').style.display='grid';
  prefillPrDetails();
  toast(mine.length+' violation'+(mine.length>1?'s':'')+' logged for '+c.last+' this month — status set to Moderately compliant, review and adjust');
}
function onPrFieldChange(){if(!prEdited)renderPrSummary();}
function prHe(){const h=document.getElementById('pr-honorific').value;return h==='Ms.'?'she':h==='Mr.'?'he':'they';}
function prHeCap(){const h=document.getElementById('pr-honorific').value;return h==='Ms.'?'She':h==='Mr.'?'He':'They';}
function prClientFullName(){
  const c=clients.find(x=>x.id===document.getElementById('pr-client').value);
  const hon=document.getElementById('pr-honorific').value;
  if(!c)return hon?hon+' ':'';
  return (hon?hon+' ':'')+c.first+' '+c.last;
}
function draftPrSummary(){
  const c=clients.find(x=>x.id===document.getElementById('pr-client').value);
  if(!c)return'';
  const full=prClientFullName();
  const entryRaw=document.getElementById('pr-entry').value.trim();const entry=isValidISODate(entryRaw)?fmtDateShort(entryRaw):(entryRaw||'__/__/__');
  const status=document.getElementById('pr-status').value;
  const he=prHe(),heCap=prHeCap();
  const details=document.getElementById('pr-details').value.trim().replace(/\s*\.?\s*$/,'');
  const parts=[];
  parts.push(full+' '+PR_PROGRAM_LINE+' '+entry+'.');
  if(status==='compliant'){
    parts.push('While on the programs '+he+' has been compliant with the program conditions.');
    parts.push('The client\u2019s device is inspected at each in person supervision meeting, there has been no signs of tampering and the fit has been appropriate.');
  }else if(status==='moderate'){
    parts.push('While on the programs '+he+' has been moderately compliant with the program conditions.');
    parts.push('Specifically, '+(details||'[describe the specifics]')+'.');
  }else{
    parts.push('While on the programs '+he+' has failed to be compliant with the program conditions, specifically, '+(details||'[describe the specifics]')+'.');
  }
  const fees=document.getElementById('pr-fees').value;
  const feeText=fees==='current'?heCap+' is current on program fees.':fees==='behind'?heCap+' is behind on program fees.':heCap+' is not required to pay program fees.';
  parts.push(feeText);
  const phone=document.getElementById('pr-phone').value.trim()||AGENCY_CONFIG.contactPhone;
  parts.push('If you have any questions please contact '+AGENCY_CONFIG.orgName+' at '+phone+'.');
  return parts.join(' ');
}
function renderPrSummary(){const t=document.getElementById('pr-summary-text');if(t)t.value=draftPrSummary();}
function prSummaryFor(){const t=document.getElementById('pr-summary-text');return (prEdited&&t.value.trim())?t.value:draftPrSummary();}
function markPrEdited(){prEdited=true;document.getElementById('pr-summary-status').textContent='Edited';}
async function redraftPrSummary(btn){
  if(prEdited&&!(await confirmDialog({title:'Replace with a fresh draft?',body:'Replace your edited summary with a fresh draft from the fields?',confirmLabel:'Replace',cancelLabel:'Keep mine'})))return;
  prEdited=false;document.getElementById('pr-summary-status').textContent='Re-drafted';
  renderPrSummary();
}
function prefillPrDetails(btn){
  const c=clients.find(x=>x.id===document.getElementById('pr-client').value);
  const month=document.getElementById('pr-month').value;
  const statusEl=document.getElementById('pr-prefill-status');
  if(!c||!month){statusEl.textContent='Pick a client and month first';return;}
  const mine=alerts.filter(a=>(a.clientId===c.id||a.clientName===(c.last+', '+c.first))&&(a.date||'').slice(0,7)===month);
  if(!mine.length){statusEl.textContent='No logged alerts for this month';return;}
  const byType={};
  mine.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'')).forEach(a=>{
    const ty=a.type||a.cat||'alert';
    (byType[ty]=byType[ty]||[]).push(fmtDateShort(a.date));
  });
  const last=(document.getElementById('pr-honorific').value+' '+(c.last||'')).trim();
  const clauses=Object.keys(byType).map(ty=>{
    const dates=byType[ty];const plural=dates.length>1;
    const dlist=dates.length>1?dates.slice(0,-1).join(', ')+', and '+dates[dates.length-1]:dates[0];
    return last+' generated '+(plural?'':(/^[aeiou]/i.test(ty)?'an ':'a '))+ty+(plural?' alerts':' alert')+' on '+dlist;
  });
  document.getElementById('pr-details').value=clauses.join('; ');
  statusEl.textContent='Prefilled from '+mine.length+' alert'+(mine.length>1?'s':'')+' — edit as needed';
  onPrFieldChange();
}
function copyPrSummary(btn){
  const text=prSummaryFor();
  const done=()=>{const o=btn.textContent;btn.textContent='Copied!';setTimeout(()=>btn.textContent=o,2000);
    const cid=gv('pr-client'),month=gv('pr-month');
    if(cid&&/^\d{4}-\d{2}$/.test(month)&&!prIsDone(month,cid)){prSetDone(month,cid,true);renderPrChecklist();toast('Marked done for the month');}
  };
  if(navigator.clipboard)navigator.clipboard.writeText(text).then(done);
  else{const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();done();}
}

// ── Progress report completion tracking (monthly checklist) ──
const PR_DONE_KEY='ptm_pr_done';
let prDone={};
function prDoneLoad(){try{const d=LS.getItem(PR_DONE_KEY);if(d)prDone=JSON.parse(d)||{};}catch(e){prDone={};}}
function prDoneSave(){try{LS.setItem(PR_DONE_KEY,JSON.stringify(prDone));}catch(e){}refreshUI();}
function prIsDone(month,cid){return !!(prDone[month]&&prDone[month][cid]);}
function prSetDone(month,cid,on){if(!prDone[month])prDone[month]={};if(on)prDone[month][cid]=todayISO();else delete prDone[month][cid];prDoneSave();}
function prEligibleFor(month){
  if(!/^\d{4}-\d{2}$/.test(month||''))return[];
  const y=+month.slice(0,4),mi=+month.slice(5,7)-1;
  const end=lastDayOfMonth(y,mi);
  return scopedClients().filter(c=>progressReportEligible(c,end)).slice().sort((a,b)=>(a.last||'').localeCompare(b.last||''));
}
function prSelectClient(cid){
  const sel=document.getElementById('pr-client');if(!sel)return;
  sel.value=cid;onPrClientChange();
  sel.scrollIntoView({behavior:'smooth',block:'center'});
}
function prToggleDone(cid){
  const month=gv('pr-month');if(!/^\d{4}-\d{2}$/.test(month))return;
  prSetDone(month,cid,!prIsDone(month,cid));
  renderPrChecklist();
  if(document.getElementById('panel-startday').classList.contains('active'))renderDash();
}
function renderPrChecklist(){
  const card=document.getElementById('pr-checklist-card');if(!card)return;
  const month=gv('pr-month');
  const elig=prEligibleFor(month);
  if(!elig.length){card.style.display='none';return;}
  card.style.display='';
  const doneCount=elig.filter(c=>prIsDone(month,c.id)).length;
  const y=+month.slice(0,4),mi=+month.slice(5,7)-1;
  document.getElementById('pr-check-title').textContent='Monthly checklist — '+MONTH_NAMES[mi]+' '+y;
  document.getElementById('pr-check-count').innerHTML='<strong>'+doneCount+' of '+elig.length+'</strong> done';
  document.getElementById('pr-check-list').innerHTML=elig.map(c=>{
    const done=prIsDone(month,c.id);const dd=done?prDone[month][c.id]:'';
    return '<div class="sync-row" style="'+(done?'background:var(--green-soft);border-color:var(--green-border);':'')+'padding:7px 12px;align-items:center">'
      +'<div class="sync-row-main"><a href="#" onclick="prSelectClient(\''+esc(c.id)+'\');return false" style="font-weight:600;color:var(--ink);text-decoration:none">'+esc(c.last)+', '+esc(c.first)+'</a>'
      +' <span style="font-size:12px;color:'+(done?'var(--green-ink)':'var(--muted)')+';margin-left:8px">'+(done?'Done '+fmtDate(dd):'Pending')+'</span></div>'
      +'<button class="filter-chip'+(done?' on':'')+'" style="padding:4px 11px;font-size:12px" onclick="prToggleDone(\''+esc(c.id)+'\')">'+(done?'\u2713 Done':'Mark done')+'</button></div>';
  }).join('');
}

// ── Failure to Report ──
// Weeks run Sunday–Saturday.
function sundayOf(d){const x=new Date(d);x.setHours(12,0,0,0);x.setDate(x.getDate()-x.getDay());return x;}
// isoOf: LOCAL calendar date (YYYY-MM-DD). Never derive a display/compare date
// with bare toISOString().slice(0,10) — that's UTC and flips after ~8pm ET.
function isoOf(d){return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);}
// isoDayOfTs: LOCAL calendar day of an ISO timestamp. Same rule as isoOf — the wire
// stamps entries with toISOString(), so slicing those is UTC and mis-buckets evening
// entries onto the next day (v2.9.1: the week check compared UTC desk days against
// local reported days).
function isoDayOfTs(ts){const t=Date.parse(ts||'');return isNaN(t)?'':isoOf(new Date(t));}
function ftrWeekStartISO(){const el=document.getElementById('ftr-week');if(el&&isValidISODate(el.value))return isoOf(sundayOf(new Date(el.value+'T12:00:00')));return isoOf(sundayOf(new Date()));}
// v2.6.0: arrow navigation — 0 jumps back to the current week, ±1 steps a week.
function ftrNav(dir){
  const el=document.getElementById('ftr-week');if(!el)return;
  if(dir===0){el.value='';}
  else{const cur=ftrWeekStartISO();const d=new Date(cur+'T12:00:00');d.setDate(d.getDate()+dir*7);el.value=isoOf(d);}
  renderFtr();
}
// Monday of the week AFTER the week containing the given date — the standard "next chance to
// report" date any time a client fails to report (initial or weekly).
function nextMondayFrom(dateISO){
  const d=new Date(dateISO+'T12:00:00');
  const day=d.getDay(); // 0=Sun...6=Sat
  const thisMonday=new Date(d);thisMonday.setDate(d.getDate()+(1-day));
  const nextMonday=new Date(thisMonday);nextMonday.setDate(thisMonday.getDate()+7);
  return isoOf(nextMonday);
}
// How many consecutive weeks a still-missing client has been missing, anchored to the date they
// FIRST missed (c.missedSince) — not reportDueDate, which now gets pushed to next Monday every
// time they're (re-)flagged, so it can't be used as the anchor. Falls back to reportDueDate for
// records saved before missedSince existed.
// v2.7.1: "non-reporting" = probably not walking in — flagged missed, or re-engaging after
// a no-showed initial. The daily surfaces quarantine these so the main feed only shows
// people genuinely expected; FTR/action-report tracking is unaffected.
function isNonReporting(c){return !!(c&&(c.missedReport||c.reengage));}
function weeksMissedFor(c){
  if(!c||!c.missedReport)return 1;
  const anchor=isValidISODate(c.missedSince)?c.missedSince:c.reportDueDate;
  if(!isValidISODate(anchor))return 1;
  const dueSun=sundayOf(new Date(anchor+'T12:00:00'));
  const nowSun=sundayOf(new Date());
  return Math.max(1,Math.round((nowSun-dueSun)/(7*86400000))+1);
}
// Auto-suggest an action report at 2+ missed weeks, but always respect an explicit officer choice.
function ftrNeedsAction(c){return c.needsActionReport!==undefined?!!c.needsActionReport:weeksMissedFor(c)>=2;}
// The weekly roster is snapshotted the first time a given week is viewed (everyone due by
// week's end) and topped up on every later call with anyone newly due — so clients added
// mid-week still show, clients who report move to "reported" instead of disappearing, and
// anyone still missedReport stays visible even after their frozen due date ages out of view.
function ftrRosterIdsFor(weekStartISO){
  const key='ftr_week_'+weekStartISO;
  let ids=null;
  try{ids=JSON.parse(LS.getItem(key)||'null');}catch(e){ids=null;}
  const end=new Date(weekStartISO+'T12:00:00');end.setDate(end.getDate()+6);
  const endISO=isoOf(end);
  const qualifying=scopedClients().filter(c=>c.reportDueDate&&c.reportDueDate<=endISO).map(c=>c.id);
  const merged=new Set(ids||[]);
  qualifying.forEach(id=>merged.add(id));
  ids=Array.from(merged);
  try{LS.setItem(key,JSON.stringify(ids));}catch(e){}
  return ids;
}
function ftrWeeklyRoster(weekStartISO){
  const ids=new Set(ftrRosterIdsFor(weekStartISO));
  return scopedClients().filter(c=>ids.has(c.id)||c.missedReport);
}
function ftrWeekEndISO(weekStartISO){const end=new Date(weekStartISO+'T12:00:00');end.setDate(end.getDate()+6);return isoOf(end);}
function ftrStillMissingList(weekStartISO){
  return ftrWeeklyRoster(weekStartISO).filter(c=>c.missedReport).sort((a,b)=>weeksMissedFor(b)-weeksMissedFor(a)||(a.last||'').localeCompare(b.last||''));
}
// Not missed, and their due date hasn't yet advanced past this week — i.e. not resolved yet.
function ftrPendingList(weekStartISO){
  const weekEndISO=ftrWeekEndISO(weekStartISO);
  return ftrWeeklyRoster(weekStartISO).filter(c=>!c.missedReport&&!(c.reportDueDate&&c.reportDueDate>weekEndISO)).sort((a,b)=>(a.reportDueDate||'').localeCompare(b.reportDueDate||''));
}
// Not missed, and their due date has already advanced past this week — genuinely reported.
function ftrReportedList(weekStartISO){
  const weekEndISO=ftrWeekEndISO(weekStartISO);
  return ftrWeeklyRoster(weekStartISO).filter(c=>!c.missedReport&&c.reportDueDate&&c.reportDueDate>weekEndISO).sort((a,b)=>(a.last||'').localeCompare(b.last||''));
}
function ftrFlaggedClients(weekStartISO){return ftrStillMissingList(weekStartISO).filter(ftrNeedsAction);}
// Called after any change to a client's missedReport flag — just refreshes the FTR view/badges.
function syncFtrFromMissed(c){
  const ftrPanel=document.getElementById('panel-ftr');
  if(ftrPanel&&ftrPanel.classList.contains('active'))renderFtr();
  updateNavBadges();
}
// Match a Meeting Roster (im-roster) record to a full supervision-roster client, if one exists.
function findMainRosterMatch(im){
  return clients.find(c=>(im.refId&&c.cmsId&&c.cmsId===im.refId)||((c.first||'').toLowerCase()===(im.fn||'').toLowerCase()&&(c.last||'').toLowerCase()===(im.ln||'').toLowerCase()&&(im.fn||im.ln)));
}
// A missed INITIAL meeting is handled the same day (court notified day-of via the Meeting
// Roster's own Output & Email flow) and does not itself put a client on the weekly Failure to
// Report list. Once that scheduled day has fully passed still unresolved, the client gets a
// fresh report scheduled for the THURSDAY of next week (v2.7.0 — off the packed Monday feed);
// a clean slate, not yet a missed weekly report. Only if they ALSO miss that date does the
// normal missedReport flow (and weekly FTR tracking) pick them up. v2.7.0: a pure no-show
// never got "Start intake" clicked, so nobody held them — the bridge now CREATES the roster
// client (thin record, tagged Needs setup) on the conductor's roster so they can't fall
// through the cracks; runs on the machine that holds the Meeting-Roster record and syncs
// out via roster.json like any other client.
function bridgeInitialFailuresToWeekly(){
  const today=todayISO();let changed=false,imChanged=false;
  imClients.forEach(im=>{
    if(im.status!=='failed'||im.released||im.bridgedToWeekly||im.fromMissed)return;
    const failDate=im.installDate||im.date;
    if(!isValidISODate(failDate)||failDate>=today)return; // still same day — leave time to log them as reported
    const dueISO=isoOf(addDays(new Date(nextMondayFrom(today)+'T12:00:00'),3)); // Thursday of next week
    let match=findMainRosterMatch(im);
    if(!match){
      // Monitor resolution mirrors the note flow: MIN initials belong to the phone-caseload
      // owner; 'Myself' resolves on this (the conductor's) machine.
      const mon=im.supLvl==='MIN'?phoneCaseloadOwnerName():staffDisplayName(String(im.monitor||'').trim());
      match={id:uid(),hon:'Mr.',first:String(im.fn||''),last:String(im.ln||''),gender:'M',
        sup:['MIN','MED','MAX'].includes(im.supLvl)?im.supLvl:'MIN',em:'NONE',
        cmsId:String(im.refId||''),caseNum:String(im.caseNum||''),
        installDate:isValidISODate(im.installDate)?im.installDate:'',conditions:'',excl:'',address:'',phone:'',employment:'',
        nextReport:'',reportDueDate:'',reportTime:'',courtDate:'',courtRoom:'',courtMethod:'in person',court:'',
        nocontact:'',uds:!!im.uds,monitor:mon,officer:String(im.officer||''),judge:String(im.judge||''),
        missedReport:false,missedNote:'',missedSince:null,medPhase:0,needsSetup:true};
      clients.push(match);
    }
    match.reportDueDate=dueISO;
    match.nextReport=fmtDate(dueISO);
    match.missedReport=false;match.missedNote='';match.missedSince=null;
    match.initialPending=false;match.iid=undefined; // a pre-added stub graduates to a scheduled client
    match.reengage=true; // v2.7.1: quarantined out of the main daily feed until they actually report
    changed=true;
    im.bridgedToWeekly=true;imChanged=true;
  });
  if(changed)save();
  if(imChanged)imSave();
}
function ftrHon(c){return c.hon||'';}
function ftrFullName(c){return((c.first||'')+' '+(c.last||'')).trim();}
function ftrCaseNum(c){return c.caseNum||'';}
function fmtWeekOf(weekStartISO){const[y,m,d]=weekStartISO.split('-');return m+'/'+d+'/'+y.slice(2);}

function buildFtrCourtEmailSubject(weekStartISO){return'Failure to Report — Action Reports — Week of '+fmtWeekOf(weekStartISO);}
function buildFtrCourtEmailBody(weekStartISO){
  const missing=ftrStillMissingList(weekStartISO);
  const flagged=missing.filter(ftrNeedsAction);
  const oneWeek=missing.filter(c=>!ftrNeedsAction(c));
  const line=c=>ftrFullName(c)+(c.caseNum?' '+c.caseNum:'');
  let s='';
  if(oneWeek.length)s+='The following failed to report for the week of '+fmtWeekOf(weekStartISO)+':\n\n'+oneWeek.map(line).join('\n')+'\n\n';
  if(flagged.length)s+='The following failed to report for two or more weeks:\n\n'+flagged.map(line).join('\n')+'\n\n';
  if(!oneWeek.length&&!flagged.length)s+='No clients failed to report for the week of '+fmtWeekOf(weekStartISO)+'.\n\n';
  return s.trim();
}

// ── Per-client CMS action-report narrative (category-driven) ──
function ftrState(c){
  if(!c.ftr)c.ftr={weeklyMissed:true,weeks:'',gps:'monitored',gpsDate:'',gpsDate2:'',cam:'na',cVm:false,cVmNum:'',cAudio:false,cDisc:false,cDiscNum:'',cUnreach:false,deviceRepl:false,deviceReplDate:'',deviceReplLoc:('the '+AGENCY_CONFIG.defaultFacility),incarc:'no',incarcDate:'',custodyLoc:('the '+AGENCY_CONFIG.defaultFacility),releasedDate:'',extra:''};
  return c.ftr;
}
function ftrHeName(c){const h=ftrHon(c);return h==='Ms.'?'she':h==='Mr.'?'he':'they';}
function ftrHisName(c){const h=ftrHon(c);return h==='Ms.'?'her':h==='Mr.'?'his':'their';}
function ftrSubjName(c){const h=ftrHon(c);return (h?h+' ':'')+(c.last||'');}
function ftrFirstRef(c){const h=ftrHon(c);return (h?h+' ':'')+ftrFullName(c);}
function draftFtrNarrative(c,weekStartISO){
  const f=ftrState(c);
  const subj=ftrSubjName(c),his=ftrHisName(c),he=ftrHeName(c);
  const parts=[];
  // Opener — missed meeting(s)
  const seg=[];
  if(f.weeklyMissed){
    const wk=(f.weeks||'').trim();
    const multi=/and|,|&/.test(wk);
    seg.push('the week'+(multi?'s':'')+' of '+(wk||'[weeks]')+' for '+his+' weekly supervision meeting'+(multi?'s':''));
  }
  let opener=ftrFirstRef(c)+' failed to report '+(seg.length?seg.join(', and '):'as instructed')+'.';
  parts.push(opener);
  // Device / GPS status
  if(f.gps==='charging')parts.push('Additionally, '+subj+' is currently unmonitored on GPS, due to failure to properly charge the GPS device.');
  else if(f.gps==='dead')parts.push('Additionally, '+subj+' generated a Dead Battery alert'+(f.gpsDate?' on '+f.gpsDate:'')+' and remains unmonitored as of the time of this report.');
  else if(f.gps==='tamper')parts.push('Additionally, '+subj+' generated a Backplate Tamper alert'+(f.gpsDate?' on '+f.gpsDate:'')+', followed by the device losing signal'+(f.gpsDate2?' on '+f.gpsDate2:'')+'. '+subj+' remains unmonitored as of the time of this report.');
  else if(f.gps==='nocell')parts.push('Additionally, '+subj+' has been in a No GPS No Cell alert, due to improper charging of the GPS device'+(f.gpsDate?', since '+f.gpsDate:'')+', and remains unmonitored at this time.');
  // CAM
  if(f.cam==='unmon')parts.push(subj+' was placed on alcohol monitoring through a CAM device and has not reported to download the readings, resulting in '+(he==='they'?'them':he==='she'?'her':'him')+' being unmonitored.');
  // Device replacement
  if(f.deviceRepl)parts.push(subj+'\u2019s GPS device was replaced at '+(f.deviceReplLoc||('the '+AGENCY_CONFIG.defaultFacility))+(f.deviceReplDate?' on '+f.deviceReplDate:'')+', and '+subj+' was instructed at that time to report to '+AGENCY_CONFIG.orgName+'. '+subj+' failed to report as instructed.');
  // Contact attempts
  const contact=[];
  if(f.cVm)contact.push('Multiple messages have been left at '+his+' listed number'+(f.cVmNum?', '+f.cVmNum+',':'')+' instructing '+subj+' to contact '+AGENCY_CONFIG.orgName+'.');
  if(f.cAudio)contact.push('Audio commands have been sent to the client\u2019s device instructing '+(he==='they'?'them':he==='she'?'her':'him')+' to contact '+AGENCY_CONFIG.orgName+'.');
  if(f.cDisc)contact.push(subj+'\u2019s listed number'+(f.cDiscNum?', '+f.cDiscNum+',':'')+' is currently disconnected.');
  if(f.cUnreach)contact.push('We have been unsuccessful in contacting '+subj+' directly.');
  parts.push(...contact);
  // Incarceration closer
  if(f.incarc==='no')parts.push(subj+' is not currently incarcerated.');
  else if(f.incarc==='custody')parts.push(subj+' was taken into custody'+(f.incarcDate?' on '+f.incarcDate:'')+(f.custodyLoc?' at '+f.custodyLoc:'')+' and remains incarcerated as of the time of this report.');
  else if(f.incarc==='released')parts.push(subj+' was released from custody'+(f.releasedDate?' on '+f.releasedDate:'')+' and is not currently incarcerated.');
  if((f.extra||'').trim())parts.push(f.extra.trim());
  return parts.join(' ');
}
function ftrNarrativeFor(c,weekStartISO){return (c.ftrEdited&&(c.ftrNarrative||'').trim())?c.ftrNarrative:draftFtrNarrative(c,weekStartISO);}

// Prefill the "week(s) of" text from the client's frozen missed due-date through the report week
function ftrDefaultWeeks(c,weekStartISO){
  if(!isValidISODate(c.reportDueDate))return fmtWeekOf(weekStartISO);
  const start=sundayOf(new Date(c.reportDueDate+'T12:00:00'));
  const end=sundayOf(new Date(weekStartISO+'T12:00:00'));
  const weeks=[];
  for(let d=new Date(start);d<=end;d.setDate(d.getDate()+7))weeks.push(fmtWeekOf(isoOf(d)));
  if(!weeks.length)return fmtWeekOf(weekStartISO);
  if(weeks.length===1)return weeks[0];
  return weeks.slice(0,-1).join(', ')+' and '+weeks[weeks.length-1];
}

function renderFtr(){
  const wkEl=document.getElementById('ftr-week');
  if(wkEl&&!wkEl.value)wkEl.value=ftrWeekStartISO();
  const weekStartISO=ftrWeekStartISO();
  document.getElementById('ftr-week-label').textContent='Week of '+fmtWeekOf(weekStartISO);

  const missing=ftrStillMissingList(weekStartISO);
  const pending=ftrPendingList(weekStartISO);
  const reportedOk=ftrReportedList(weekStartISO);
  const stillNeed=missing.concat(pending);
  const total=stillNeed.length+reportedOk.length;

  const summaryEl=document.getElementById('ftr-summary');
  if(summaryEl)summaryEl.innerHTML=
    '<span><strong>'+total+'</strong> on this week\u2019s roster</span>'+
    '<span class="daily-stat-reported"><strong>'+reportedOk.length+'</strong> reported</span>'+
    '<span class="daily-stat-missed"><strong>'+stillNeed.length+'</strong> still need to report</span>';

  const missEl=document.getElementById('ftr-missing-list');
  if(missEl){
    if(!stillNeed.length){
      missEl.innerHTML='<div class="empty-state">Everyone on this week\u2019s roster has reported. &#127881;</div>';
    }else{
      missEl.innerHTML=stillNeed.map(c=>c.missedReport?ftrMissingCardHTML(c,weekStartISO):ftrPendingRowHTML(c)).join('');
    }
    missEl.onclick=function(e){
      const btn=e.target.closest('[data-ftract]');if(!btn)return;
      dailyAction(btn.dataset.cid,btn.dataset.ftract);
    };
    missEl.onchange=function(e){
      const chk=e.target.closest('[data-ftrneed]');if(!chk)return;
      toggleFtrNeedsAction(chk.dataset.cid,chk.checked);
    };
  }

  const repEl=document.getElementById('ftr-reported-list');
  const repCountEl=document.getElementById('ftr-reported-count');
  if(repCountEl)repCountEl.textContent=reportedOk.length;
  if(repEl){
    repEl.innerHTML=reportedOk.length?reportedOk.map(c=>'<div class="daily-row reported"><div><div class="daily-name">'+esc(c.last)+', '+esc(c.first)+'</div><div class="daily-meta"><span>Reported \u2014 next due '+fmtDate(c.reportDueDate)+'</span></div></div></div>').join(''):'<div class="empty-state">No one yet.</div>';
  }

  renderFtrCourtEmail(weekStartISO);
}

// Compact row for clients due later this week who haven't reported or been flagged missed yet.
function ftrPendingRowHTML(c){
  const method=nextMethodForClient(c);
  const methodCls=method==='in-person'?'in-person':'';
  const id=esc(c.id);
  return '<div class="daily-row"><div><div class="daily-name">'+esc(c.last)+', '+esc(c.first)+(c.cmsId?' <span style="font-size:12px;color:var(--muted);font-weight:500">&middot; '+cmsIdLink(c.cmsId)+'</span>':'')+' '+supBadge(c.sup)+' <span class="daily-method-badge '+methodCls+'">'+method+'</span></div><div class="daily-meta">'+(c.phone?'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg> '+esc(c.phone)+'</span>':'')+'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> Due '+fmtDate(c.reportDueDate)+'</span></div></div><div class="daily-actions"><button class="daily-check-btn reported-btn" data-ftract="reported" data-cid="'+id+'"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Reported</button><button class="daily-check-btn missed-btn" data-ftract="missed" data-cid="'+id+'"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> Missed</button></div></div>';
}

// Expanded card for a client currently flagged missed: weeks-missed badge, "needs action report"
// checkbox, and — only when checked — the full CMS action-report drafting card below it.
function ftrMissingCardHTML(c,weekStartISO){
  const wk=weeksMissedFor(c);
  const needsAction=ftrNeedsAction(c);
  const id=esc(c.id);
  let html='<div class="card" style="margin-bottom:12px">'+
    '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap">'+
      '<div>'+
        '<div class="client-name" style="margin-bottom:3px">'+esc(c.last)+', '+esc(c.first)+(c.cmsId?' <span style="font-size:12px;color:var(--muted);font-weight:500">&middot; '+cmsIdLink(c.cmsId)+'</span>':'')+'</div>'+
        '<div class="client-meta">'+supBadge(c.sup)+' <span class="badge" style="background:'+(wk>=2?'var(--amber-strong)':'var(--muted-2)')+';color:var(--on-accent)">'+wk+(wk===1?' week missed':' weeks missed')+'</span></div>'+
        '<div class="client-detail" style="margin-top:5px">'+(c.phone?'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg> '+esc(c.phone)+'</span>':'')+'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> Due '+fmtDate(c.reportDueDate)+'</span></div>'+
        (c.missedNote?'<div class="missed-badge-row"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> '+esc(c.missedNote)+'</div>':'')+
      '</div>'+
      '<button class="daily-check-btn reported-btn" data-ftract="reported" data-cid="'+id+'"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Reported</button>'+
    '</div>'+
    '<label style="display:flex;align-items:center;gap:7px;margin-top:10px;font-size:12px;color:var(--muted-2);cursor:pointer">'+
      '<input type="checkbox" data-ftrneed="1" data-cid="'+id+'" '+(needsAction?'checked':'')+' style="width:16px;height:16px;accent-color:var(--accent)"> '+
      'Needs an action report'+(c.needsActionReport===undefined&&wk>=2?' <span style="color:var(--muted)">(auto-suggested \u2014 2+ weeks missed)</span>':'')+
    '</label>';
  if(needsAction)html+=ftrActionCardHTML(c,weekStartISO);
  html+='</div>';
  return html;
}

// The CMS action-report drafting card — category-driven checkboxes/selects feeding a live
// narrative textarea, plus "logged in CMS" / "court notified" tracking chips.
function ftrActionCardHTML(c,weekStartISO){
  const f=ftrState(c);
  if(f.weeklyMissed&&!(f.weeks||'').trim())f.weeks=ftrDefaultWeeks(c,weekStartISO);
  const id=esc(c.id); // for HTML id="ftr-narr-..." attributes
  const qid="'"+String(c.id).replace(/'/g,"\\'")+"'"; // safely quoted for embedding as a JS argument in inline handlers
  const chk=(prop,lbl)=>'<label class="clause"><input type="checkbox" '+(f[prop]?'checked':'')+' onchange="ftrSet('+qid+',\''+prop+'\',this.checked)"> '+lbl+'</label>';
  const txt=(prop,ph,w)=>'<input type="text" value="'+esc(f[prop]||'')+'" placeholder="'+ph+'" oninput="ftrSet('+qid+',\''+prop+'\',this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:inherit;width:'+(w||'120px')+'">';
  const gpsOpt=(v,lbl)=>'<option value="'+v+'"'+(f.gps===v?' selected':'')+'>'+lbl+'</option>';
  const scrOpt=(v,lbl)=>'<option value="'+v+'"'+(f.cam===v?' selected':'')+'>'+lbl+'</option>';
  const incOpt=(v,lbl)=>'<option value="'+v+'"'+(f.incarc===v?' selected':'')+'>'+lbl+'</option>';
  const chip=(on,lbl,dt,fn)=>'<button class="filter-chip'+(on?' on':'')+'" style="padding:4px 11px;font-size:12px" onclick="'+fn+'">'+(on?'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> ':'')+lbl+(on&&dt?' '+fmtDate(dt):'')+'</button>';
  return '<div style="border-top:1px solid var(--hairline);margin-top:10px;padding-top:10px">'+
    '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">'+chk('weeklyMissed','Missed weekly meeting(s) — week(s) of')+txt('weeks','05/03/26 and 05/10/26','240px')+'</div>'+
    '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:8px">'+
      '<label style="font-size:12px;color:var(--muted-2)">GPS <select onchange="ftrSet('+qid+',\'gps\',this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:inherit">'+gpsOpt('monitored','Monitored')+gpsOpt('charging','Unmonitored — improper charging')+gpsOpt('dead','Dead Battery alert')+gpsOpt('tamper','Backplate Tamper → lost signal')+gpsOpt('nocell','No GPS No Cell')+'</select></label>'+
      ((f.gps==='dead'||f.gps==='tamper'||f.gps==='nocell')?'<label style="font-size:12px;color:var(--muted);align-self:center">date '+txt('gpsDate','MM/DD/YY','90px')+'</label>':'')+
      (f.gps==='tamper'?'<label style="font-size:12px;color:var(--muted);align-self:center">lost signal '+txt('gpsDate2','MM/DD/YY','90px')+'</label>':'')+
      '<label style="font-size:12px;color:var(--muted-2)">CAM <select onchange="ftrSet('+qid+',\'cam\',this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:inherit">'+scrOpt('na','n/a')+scrOpt('unmon','Unmonitored — no download')+'</select></label>'+
    '</div>'+
    '<div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:8px">'+
      chk('cVm','Voicemails left')+chk('cAudio','Audio commands sent')+chk('cDisc','Number disconnected')+chk('cUnreach','Unreachable')+
    '</div>'+
    '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:8px;align-items:center">'+chk('deviceRepl','Device replaced, instructed to report')+(f.deviceRepl?'<span style="font-size:12px;color:var(--muted)">at</span>'+txt('deviceReplLoc','location','200px')+'<span style="font-size:12px;color:var(--muted)">on</span>'+txt('deviceReplDate','MM/DD/YY','90px'):'')+'</div>'+
    '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:8px;align-items:center">'+
      '<label style="font-size:12px;color:var(--muted-2)">Incarceration <select onchange="ftrSet('+qid+',\'incarc\',this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:inherit">'+incOpt('no','Not incarcerated')+incOpt('custody','Taken into custody')+incOpt('released','Released from custody')+'</select></label>'+
      (f.incarc==='custody'?'<span style="font-size:12px;color:var(--muted)">on</span>'+txt('incarcDate','MM/DD/YY','90px')+'<span style="font-size:12px;color:var(--muted)">at</span>'+txt('custodyLoc','location','200px'):'')+
      (f.incarc==='released'?'<span style="font-size:12px;color:var(--muted)">on</span>'+txt('releasedDate','MM/DD/YY','90px'):'')+
    '</div>'+
    '<div class="note-output-header" style="margin-top:6px"><div class="note-output-label">Action report (CMS)</div><button class="btn sm copy" onclick="copyFtrNarrative('+qid+',this)">Copy report</button></div>'+
    '<textarea id="ftr-narr-'+id+'" oninput="ftrMarkEdited('+qid+',this.value)" style="width:100%;min-height:120px;padding:10px 12px;border:1.5px solid var(--border);border-radius:7px;font-size:13px;font-family:inherit;line-height:1.5;resize:vertical;box-sizing:border-box;margin-top:4px">'+esc(ftrNarrativeFor(c,weekStartISO))+'</textarea>'+
    '<div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;align-items:center"><button class="btn sm" onclick="ftrRedraft('+qid+',this)"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> Re-draft from fields</button><span id="ftr-narr-status-'+id+'" style="font-size:12px;color:var(--muted)">'+(c.ftrEdited?'Edited':'')+'</span></div>'+
    '<div style="font-size:12px;color:var(--muted);margin:6px 0 10px">Additional notes (appended): '+txt('extra','optional','100%')+'</div>'+
    '<div style="display:flex;gap:6px;flex-wrap:wrap">'+
      chip(!!c.actionReportSent,'Action report in CMS',c.actionReportSentDate,'ftrToggleActionReportSent(\''+c.id+'\')')+
      chip(!!c.courtNotified,'Court notified',c.courtNotifiedDate,'ftrToggleCourtNotified(\''+c.id+'\')')+
    '</div>'+
  '</div>';
}

function toggleFtrNeedsAction(id,checked){
  const c=clients.find(x=>x.id===id);if(!c)return;
  c.needsActionReport=checked;
  save();renderFtr();updateNavBadges();
}
function ftrToggleActionReportSent(id){
  const c=clients.find(x=>x.id===id);if(!c)return;
  c.actionReportSent=!c.actionReportSent;c.actionReportSentDate=c.actionReportSent?todayISO():null;
  save();renderFtr();
  toast((c.last||'Client')+' — action report '+(c.actionReportSent?'logged':'unmarked'));
}
function ftrToggleCourtNotified(id){
  const c=clients.find(x=>x.id===id);if(!c)return;
  c.courtNotified=!c.courtNotified;c.courtNotifiedDate=c.courtNotified?todayISO():null;
  save();renderFtr();
  toast((c.last||'Client')+' — court notification '+(c.courtNotified?'logged':'unmarked'));
}
function renderFtrCourtEmail(weekStartISO){
  const toEl=document.getElementById('ftr-court-to');if(toEl)toEl.textContent=COURT_DISTRIBUTION;
  const subjEl=document.getElementById('ftr-subject');if(subjEl)subjEl.textContent=buildFtrCourtEmailSubject(weekStartISO);
  const bodyEl=document.getElementById('ftr-email-text');
  if(bodyEl&&document.activeElement!==bodyEl)bodyEl.value=buildFtrCourtEmailBody(weekStartISO);
  const btn=document.getElementById('ftr-email-launch');
  if(btn)btn.onclick=function(){
    const body=bodyEl?bodyEl.value:buildFtrCourtEmailBody(weekStartISO);
    launchMailto(COURT_DISTRIBUTION,buildFtrCourtEmailSubject(weekStartISO),body);
  };
}
function ftrFind(id){return clients.find(c=>c.id===id);}
function ftrSet(id,prop,val){
  const c=ftrFind(id);if(!c)return;ftrState(c)[prop]=val;
  save();
  if(!c.ftrEdited){const t=document.getElementById('ftr-narr-'+id);if(t)t.value=draftFtrNarrative(c,ftrWeekStartISO());}
  // a few fields change which sub-inputs show → re-render
  if(prop==='gps'||prop==='incarc'||prop==='deviceRepl')renderFtr();
}
function ftrMarkEdited(id,val){const c=ftrFind(id);if(!c)return;c.ftrEdited=true;c.ftrNarrative=val;save();const s=document.getElementById('ftr-narr-status-'+id);if(s)s.textContent='Edited';}
async function ftrRedraft(id,btn){const c=ftrFind(id);if(!c)return;if(c.ftrEdited&&!(await confirmDialog({title:'Replace with a fresh draft?',body:'Replace your edited report with a fresh draft from the fields?',confirmLabel:'Replace',cancelLabel:'Keep mine'})))return;c.ftrEdited=false;c.ftrNarrative='';save();const t=document.getElementById('ftr-narr-'+id);if(t)t.value=draftFtrNarrative(c,ftrWeekStartISO());const s=document.getElementById('ftr-narr-status-'+id);if(s)s.textContent='Re-drafted';}
function copyFtrNarrative(id,btn){const c=ftrFind(id);if(!c)return;const text=ftrNarrativeFor(c,ftrWeekStartISO());const done=()=>{const o=btn.textContent;btn.textContent='Copied!';setTimeout(()=>btn.textContent=o,2000);};if(navigator.clipboard)navigator.clipboard.writeText(text).then(done);else{const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();done();}}
function copyFtrEmail(btn){const text=document.getElementById('ftr-email-text').value;const done=()=>{const o=btn.textContent;btn.textContent='Copied!';setTimeout(()=>btn.textContent=o,2000);};if(navigator.clipboard)navigator.clipboard.writeText(text).then(done);else{const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();done();}}

function populateAlertClients(){
  const _aOpt=c=>'<option value="'+esc(c.id)+'">'+esc(c.last)+', '+esc(c.first)+(c.caseNum?' ('+esc(c.caseNum)+')':'')+'</option>';
  const _aMine=scopedClients(),_aIds=new Set(_aMine.map(c=>c.id)),_aOth=clients.filter(c=>!_aIds.has(c.id));
  const opts='<option value="">-- Select client --</option>'+(_aOth.length?'<optgroup label="My caseload">'+_aMine.map(_aOpt).join('')+'</optgroup><optgroup label="Other monitors\u2019 clients (coverage)">'+_aOth.map(_aOpt).join('')+'</optgroup>':_aMine.map(_aOpt).join(''))+'<option value="__manual">Other / not on roster</option>';
  const sel=document.getElementById('al-client');if(sel){const v=sel.value;sel.innerHTML=opts;sel.value=v;}
  const names=[...new Set(alerts.map(a=>a.clientName))].sort();
  const fsel=document.getElementById('alert-filter-client');
  if(fsel){const v=fsel.value;fsel.innerHTML='<option value="">All clients</option>'+names.map(n=>'<option>'+esc(n)+'</option>').join('');fsel.value=v;}
}
// ── Category-driven alert type options (wording appears verbatim in the report) ──
const ALERT_TYPE_OPTS={
  signal:['Dead Battery 24 hours','No GPS No Cell 12 hours','No GPS No Cell 24 hours','No GPS No Cell 24 hours plus','Lost GPS Signal','Low Battery'],
  tamper:['GPS tamper','Strap tamper','Backplate tamper','Device damage'],
  zone:['exclusion zone','inclusion zone'],
  arrest:['New arrest'],
  cam:['CAM confirmed consumption','CAM tamper with alcohol'],
  other:['Other']
};
const ALERT_CAT_BEHAVIOR={signal:'Tampering with Equipment',tamper:'Tampering with Equipment',zone:'Violation of exclusion zone',arrest:'New arrest/charge - level unknown',cam:'Positive UDS/alcohol test',other:''};
function fillAlertTypeOpts(cat,selected){
  const sel=document.getElementById('al-type');if(!sel)return;
  const opts=ALERT_TYPE_OPTS[cat]||ALERT_TYPE_OPTS.other;
  sel.innerHTML=opts.map(o=>'<option>'+esc(o)+'</option>').join('');
  if(selected&&opts.includes(selected))sel.value=selected;
}
function onAlertCatChange(){
  const cat=document.getElementById('al-cat').value;
  fillAlertTypeOpts(cat);
  ['signal','tamper','zone','arrest','cam'].forEach(k=>{
    const el=document.getElementById('catf-'+k);if(el)el.classList.toggle('show',k===cat);
  });
  document.getElementById('al-type-other-wrap').style.display=cat==='other'?'block':'none';
}
function toggleClauseSub(subId,cb){const el=document.getElementById(subId);if(el)el.classList.toggle('show',cb.checked);}
function onZoneStatusChange(){document.getElementById('al-zone-clear-wrap').style.display=document.getElementById('al-zone-status').value==='cleared'?'grid':'none';}
function onArrestStatusChange(){document.getElementById('al-arrest-rel-wrap').style.display=document.getElementById('al-arrest-status').value==='released'?'grid':'none';}

function onAlertClientChange(){
  const v=document.getElementById('al-client').value;
  document.getElementById('al-manual-row').style.display=v==='__manual'?'grid':'none';
  // Default honorific + assigned monitor from the roster client (never clobbers a value
  // already chosen — editing an existing alert, or a monitor picked by hand, wins)
  if(v&&v!=='__manual'){
    const c=clients.find(x=>x.id===v);
    if(c){
      document.getElementById('al-honorific').value=c.gender==='F'?'Ms.':(c.gender==='M'?'Mr.':'');
      if(!gv('al-staff'))populateStaffSelect('al-staff',c.monitor||'');
    }
  }
}
function openAlertModal(id,presetClientId){
  editingAlertId=id||null;
  const a=id?alerts.find(x=>x.id===id):null;
  document.getElementById('alert-modal-title').textContent=id?'Edit Alert':'Log Alert';
  populateAlertClients();
  const f=(fid,val)=>{const el=document.getElementById(fid);if(el)el.value=val??'';};
  const ck=(fid,val)=>{const el=document.getElementById(fid);if(el)el.checked=!!val;};
  populateStaffSelect('al-staff',a?.forStaff||'');
  f('al-client',a?(a.clientId||'__manual'):(presetClientId||''));
  f('al-manual-name',a&&!a.clientId?a.clientName:'');
  f('al-manual-case',a&&!a.clientId?a.caseNum:'');
  // Category + type
  const cat=a?.cat||'signal';
  f('al-cat',cat);
  onAlertCatChange();
  fillAlertTypeOpts(cat,a?.type);
  f('al-type-other',a?.typeOther||'');
  f('al-date',a?.date||todayISO());
  f('al-time',a?.time||new Date().toTimeString().slice(0,5));
  f('al-timephrase',a?.timephrase||'exact');
  f('al-disp',a?.disp||'pending');
  f('al-honorific',a?.honorific??'Mr.');
  // Category-specific
  f('al-zone-addr',a?.zoneAddr);f('al-zone-status',a?.zoneStatus||'');f('al-zone-clear-time',a?.zoneClearTime);
  f('al-arrest-fac',a?.arrestFac);f('al-arrest-status',a?.arrestStatus||'remains');f('al-arrest-rel-date',a?.arrestRelDate);
  f('al-cam-cons',a?.camCons);f('al-cam-tamp',a?.camTamp);
  ck('al-sig-charge',a?.sigCharge);
  onZoneStatusChange();onArrestStatusChange();
  // Clauses
  ck('al-c-unreach',a?.cUnreach);f('al-unreach-phone',a?.unreachPhone);
  ck('al-c-audio',a?.cAudio);
  ck('al-c-vm',a?.cVm);f('al-vm-phone',a?.vmPhone);
  ck('al-c-nonum',a?.cNoNum);
  ck('al-c-leave',a?.cLeave);f('al-leave-outcome',a?.leaveOutcome||'agreed-failed');f('al-leave-reason',a?.leaveReason);
  ck('al-c-gps',a?.cGps);f('al-gps-addr',a?.gpsAddr);ck('al-gps-excl',a?.gpsExcl);
  ck('al-c-nomove',a?.cNoMove);
  ck('al-c-atexcl',a?.cAtExcl);
  ck('al-c-unmon',a?.cUnmon);
  ck('al-c-notinc',a?.cNotInc);
  f('al-extra',a?.extra);
  // Reveal clause sub-rows for checked boxes
  ['al-c-unreach-sub|al-c-unreach','al-c-vm-sub|al-c-vm','al-c-leave-sub|al-c-leave','al-c-gps-sub|al-c-gps'].forEach(p=>{
    const[sub,cb]=p.split('|');document.getElementById(sub).classList.toggle('show',document.getElementById(cb).checked);
  });
  f('al-notify',a?.notifyEmail);
  const req=a?(a.courtRequired?'1':'0'):'1';
  document.querySelectorAll('input[name="al-court-req"]').forEach(r=>r.checked=r.value===req);
  onAlertClientChange();
  if(a)f('al-honorific',a.honorific??'Mr.'); // restore after onAlertClientChange may overwrite
  document.getElementById('alert-modal').classList.add('open');
  markModalOpened('alert-modal');
  setTimeout(()=>document.getElementById('al-client')?.focus(),60);
}
function closeAlertModal(){document.getElementById('alert-modal').classList.remove('open');delete MODAL_SNAPSHOTS['alert-modal'];editingAlertId=null;}
function saveAlert(){
  const cid=gv('al-client');
  if(!cid){notify('Select a client (or choose "Other / not on roster").');return;}
  let clientId=null,clientName='',refId='',caseNum='';
  if(cid==='__manual'){
    clientName=gv('al-manual-name');caseNum=gv('al-manual-case');
    if(!clientName){notify('Enter the client name.');return;}
  }else{
    const c=clients.find(x=>x.id===cid);if(!c){notify('Client not found.');return;}
    clientId=c.id;clientName=c.last+', '+c.first;refId=c.cmsId||'';caseNum=c.caseNum||'';
  }
  const prev=editingAlertId?alerts.find(x=>x.id===editingAlertId):null;
  const courtRequired=document.querySelector('input[name="al-court-req"]:checked')?.value==='1';
  const cat=gv('al-cat');
  const ckv=fid=>!!document.getElementById(fid)?.checked;
  const type=cat==='other'?(gv('al-type-other')||'Other'):gv('al-type');
  const rec={
    id:editingAlertId||uid(),
    clientId,clientName,refId,caseNum,
    cat,type,typeOther:gv('al-type-other'),
    date:gv('al-date')||todayISO(),time:gv('al-time'),timephrase:gv('al-timephrase'),
    disp:gv('al-disp'),honorific:gv('al-honorific'),
    // category-specific
    zoneAddr:gv('al-zone-addr'),zoneStatus:gv('al-zone-status'),zoneClearTime:gv('al-zone-clear-time'),
    arrestFac:gv('al-arrest-fac'),arrestStatus:gv('al-arrest-status'),arrestRelDate:gv('al-arrest-rel-date'),
    camCons:gv('al-cam-cons'),camTamp:gv('al-cam-tamp'),
    sigCharge:ckv('al-sig-charge'),
    // clauses
    cUnreach:ckv('al-c-unreach'),unreachPhone:gv('al-unreach-phone'),
    cAudio:ckv('al-c-audio'),
    cVm:ckv('al-c-vm'),vmPhone:gv('al-vm-phone'),
    cNoNum:ckv('al-c-nonum'),
    cLeave:ckv('al-c-leave'),leaveOutcome:gv('al-leave-outcome'),leaveReason:gv('al-leave-reason'),
    cGps:ckv('al-c-gps'),gpsAddr:gv('al-gps-addr'),gpsExcl:ckv('al-gps-excl'),
    cNoMove:ckv('al-c-nomove'),
    cAtExcl:ckv('al-c-atexcl'),
    cUnmon:ckv('al-c-unmon'),
    cNotInc:ckv('al-c-notinc'),
    extra:gv('al-extra'),
    reportNarrative:prev?.reportNarrative||'',
    notifyEmail:gv('al-notify'),
    courtRequired,forStaff:gv('al-staff'),
    arDone:prev?.arDone||false,arDate:prev?.arDate||null,
    courtNotified:prev?.courtNotified||false,courtNotifiedDate:prev?.courtNotifiedDate||null,
    discussed:prev?.discussed||false,discussedDate:prev?.discussedDate||null,discussedOutcome:prev?.discussedOutcome||'',
    createdAt:prev?.createdAt||Date.now()
  };
  const wasEdit=!!editingAlertId;
  if(editingAlertId){const i=alerts.findIndex(x=>x.id===editingAlertId);alerts[i]=rec;}
  else alerts.unshift(rec);
  alertSave();closeAlertModal();
  // Keep the month filter showing the alert just saved
  const mEl=document.getElementById('alert-month');if(mEl)mEl.value=rec.date.slice(0,7);
  renderAlerts();updateNavBadges();
  showAlertOutputs(rec.id);
  toast(wasEdit?'Alert updated':'Alert logged — outputs ready');
}
function deleteAlert(id){
  const idx=alerts.findIndex(a=>a.id===id);if(idx<0)return;
  const item=alerts[idx];alerts.splice(idx,1);
  alertSave();renderAlerts();updateNavBadges();
  document.getElementById('alert-outputs').style.display='none';
  toastUndo(item.clientName+' — alert deleted',{kind:'alert',idx,item});
}
function toggleAlertStep(id,step){
  const a=alerts.find(x=>x.id===id);if(!a)return;
  if(step==='ar'){a.arDone=!a.arDone;a.arDate=a.arDone?todayISO():null;toast(a.clientName+' — action report '+(a.arDone?'logged ('+fmtDate(a.arDate)+')':'unmarked'));}
  if(step==='court'){a.courtNotified=!a.courtNotified;a.courtNotifiedDate=a.courtNotified?todayISO():null;toast(a.clientName+' — court notification '+(a.courtNotified?'logged ('+fmtDate(a.courtNotifiedDate)+')':'unmarked'));}
  alertSave();renderAlerts();updateNavBadges();
  if(currentOutputAlertId===id&&document.getElementById('alert-outputs').style.display!=='none')showAlertOutputs(id);
}

function fmtAlertDT(a){return fmtDate(a.date)+(a.time?' at '+a.time:'');}
// Short date MM/DD/YY for narrative prose (matches CMS report style)
function fmtDateShort(iso){if(!iso)return'';const[y,m,d]=iso.split('-');return m+'/'+d+'/'+y.slice(2);}
// CMS narrative entry header date: M/D/YYYY, no leading zeros
function fmtDateNoLead(iso){if(!iso)return'';const[y,m,d]=iso.split('-');return parseInt(m,10)+'/'+parseInt(d,10)+'/'+y;}
// 24h time -> military (2130). Accepts "21:30" or "2130".
function militaryTime(t){if(!t)return'';return t.replace(':','').slice(0,4);}
function clientLastName(a){return a.clientName.includes(',')?a.clientName.split(',')[0].trim():a.clientName.trim().split(/\s+/).pop();}

// ── Report author (persisted per user) ──
const AUTHOR_KEY='demo-report-author';
function getAuthorName(){try{return LS.getItem(AUTHOR_KEY)||'';}catch(e){return'';}}
function saveAuthorName(v){try{LS.setItem(AUTHOR_KEY,v||'');}catch(e){}}

// ── Court distribution list (default recipients from agency workflow) ──
const COURT_DISTRIBUTION=AGENCY_CONFIG.courtDistribution.join(';');

// ── Draft the CMS narrative prose from the structured fields (user edits after) ──
function alertFullName(a){
  // "Last, First" -> "First Last"; else as-is
  if(a.clientName&&a.clientName.includes(','))return a.clientName.split(',').reverse().map(s=>s.trim()).join(' ');
  return a.clientName||'';
}
// Build the "at TIME on DATE" phrase honoring the relative-phrasing option
function whenPhrase(a){
  const mt=militaryTime(a.time);const ds=fmtDateShort(a.date);
  switch(a.timephrase){
    case 'yesterday evening': return 'yesterday evening';
    case 'this morning': return 'this morning';
    case 'this evening': return 'this evening';
    case 'last night': return 'last night';
    case 'exacttime-reltoday': return (mt?'at '+mt+' ':'')+'this morning';
    default: return (mt?'at '+mt:'')+(ds?(mt?' ':'')+'on '+ds:'');
  }
}
function draftAlertNarrative(a){
  const HON=a.honorific?a.honorific+' ':'';
  const last=clientLastName(a);
  const full=alertFullName(a);
  const subjectFull=HON+full;          // first reference: Mr. Anthony Brown
  const subj=HON+last;                 // later references: Mr. Brown
  const posses=a.honorific==='Ms.'?'her':(a.honorific==='Mr.'?'his':'their');
  const when=whenPhrase(a);
  const out=[];

  // 1) Opener by category
  if(a.cat==='zone'){
    let s=subjectFull+' entered '+posses+(a.zoneAddr?' '+a.zoneAddr:'')+' exclusion zone'+(when?' '+when:'');
    if(a.zoneStatus==='remains'){s+=', and remains within the zone as of the time of this report';}
    else if(a.zoneStatus==='cleared'){s+=', and cleared the zone'+(a.zoneClearTime?' at '+militaryTime(a.zoneClearTime):'');}
    out.push(s+'.');
  }else if(a.cat==='arrest'){
    const ds=fmtDateShort(a.date);
    let s=subjectFull+' was taken into custody'+(a.arrestFac?' at '+a.arrestFac:'')+(ds?' on '+ds:'');
    if(a.arrestStatus==='remains'){s+=', and remains incarcerated as of the time of this report';}
    else if(a.arrestStatus==='released'){s+=', and was released'+(a.arrestRelDate?' on '+fmtDateShort(a.arrestRelDate):'');}
    out.push(s+'.');
  }else if(a.cat==='cam'){
    let s=subjectFull+' had confirmed alcohol consumption readings on '+posses+' CAM device'+(a.camCons?' on '+a.camCons:'');
    if(a.camTamp)s+=', and tamper alerts with the presence of alcohol on '+a.camTamp;
    out.push(s+'.');
  }else{ // signal / tamper / other
    const art=/^[aeiou]/i.test(a.type)?'an':'a';
    let s=a.type==='Other'?subjectFull+' generated an alert':subjectFull+' generated '+art+' '+a.type+' alert';
    if(when)s+=' '+when;
    if(a.cat==='signal'&&a.sigCharge)s+=' due to failure to properly charge the GPS device';
    out.push(s+'.');
  }

  // 2) Last GPS location (device variant when it hasn't moved / tamper)
  if(a.cGps&&a.gpsAddr){
    if(a.cNoMove){
      out.push('The last GPS location of the device was '+a.gpsAddr+' and has remained at that location since the time of the alert.');
    }else{
      out.push('The last GPS location of the client was '+a.gpsAddr+(a.gpsExcl?", the client's excluded address":'')+'.');
    }
  }else if(a.cNoMove){
    out.push('The device has not moved since the time of the alert.');
  }

  // 3) Contact / response
  if(a.cNoNum){
    out.push(subj+' has not provided a contact number to '+AGENCY_CONFIG.orgName+'.');
  }
  if(a.cUnreach){
    let s=subj+' has been unreachable at '+posses+' listed number'+(a.unreachPhone?', '+a.unreachPhone:'');
    if(a.cAudio)s+=', and did not respond to the audio commands sent to '+posses+' device prior to it losing signal';
    out.push(s+'.');
  }else if(a.cAudio){
    out.push(subj+' did not respond to the audio commands sent to '+posses+' device prior to it losing signal.');
  }
  if(a.cVm){
    out.push('Voice messages have been left'+(a.vmPhone?' at '+a.vmPhone:'')+' instructing '+subj+' to contact '+AGENCY_CONFIG.orgName+' immediately.');
  }
  if(a.cLeave){
    let s=subj+' was contacted at the time of the original violation and instructed to leave the area.';
    if(a.leaveOutcome==='agreed-failed')s+=' '+subj+' agreed to do so, and failed to follow the direction.';
    else if(a.leaveOutcome==='refused')s+=' '+subj+' refused'+(a.leaveReason?' stating '+a.leaveReason:'')+'.';
    else if(a.leaveOutcome==='complied')s+=' '+subj+' complied and left the area.';
    out.push(s);
  }

  // 4) GPS places at excluded address
  if(a.cAtExcl)out.push('GPS places '+subj+' directly at the excluded address during the violation.');

  // 5) Status line — combine "remains unmonitored" + "not incarcerated"
  if(a.cUnmon&&a.cNotInc){
    out.push(subj+' remains unmonitored as of the time of this report and is not currently incarcerated.');
  }else if(a.cUnmon){
    out.push(subj+' remains unmonitored as of the time of this report.');
  }else if(a.cNotInc){
    out.push(subj+' is not currently incarcerated.');
  }

  // 6) Additional notes verbatim
  if(a.extra&&a.extra.trim())out.push(a.extra.trim());

  return out.join(' ');
}
function narrativeFor(a){return (a.reportNarrative&&a.reportNarrative.trim())?a.reportNarrative:draftAlertNarrative(a);}

// ── Court notification email (cover note + signature; PDF/screenshot attached manually) ──
function buildAlertEmailSubject(a){
  const name=a.clientName.includes(',')?a.clientName.split(',').reverse().map(s=>s.trim()).join(' '):a.clientName;
  return name+(a.caseNum?' '+a.caseNum:'');
}
function buildAlertEmailSummary(a){
  const HON=a.honorific?a.honorific+' ':'';
  const last=clientLastName(a);
  const subj=HON+last;
  const when=whenPhrase(a);
  // Present-tense cover summaries that mirror the agency's emails
  if(a.cat==='arrest'){
    if(a.arrestStatus==='released')return subj+' was released'+(a.arrestFac?' from '+a.arrestFac:'')+(a.arrestRelDate?' on '+fmtDateShort(a.arrestRelDate):'')+' but has not made contact with '+AGENCY_CONFIG.orgName+' and remains unmonitored.';
    return subj+' is currently incarcerated'+(a.arrestFac?' at '+a.arrestFac:'')+'.';
  }
  if(a.cat==='zone'){
    let s=subj+' entered '+(a.honorific==='Ms.'?'her':a.honorific==='Mr.'?'his':'their')+' exclusion zone'+(when?' '+when:'');
    if(a.zoneStatus==='remains')s+=' and remains within the zone as of this email';
    return s+'.';
  }
  if(a.cat==='cam')return 'See '+subj+'\u2019s CAM non-compliance report and violation, attached.';
  // signal / tamper / other — "currently in a X alert", optional last GPS
  let s=subj+' is currently in a '+a.type+' alert';
  if(a.cGps&&a.gpsAddr)s+=', last GPS location was '+(a.gpsExcl?'the client\u2019s excluded address ('+a.gpsAddr+')':a.gpsAddr);
  return s+'.';
}
function buildAlertEmailBody(a){
  const summary=buildAlertEmailSummary(a);
  let s=(/^See /.test(summary)?summary:'See attached, '+summary)+'\n\n';
  const author=getAuthorName();
  if(author)s+=author+'\n';
  s+=AGENCY_CONFIG.programUnit+'\n'+AGENCY_CONFIG.orgLegal;
  return s;
}

let currentOutputAlertId=null;
let narrativeEditedThisView=false;
function showAlertOutputs(id){
  const a=alerts.find(x=>x.id===id);if(!a)return;
  currentOutputAlertId=id;narrativeEditedThisView=false;
  document.getElementById('alert-outputs-title').textContent='Outputs — '+a.clientName+' · '+a.type+' · '+fmtAlertDT(a);
  document.getElementById('alert-author').value=getAuthorName();
  document.getElementById('alert-narrative-text').value=narrativeFor(a);
  document.getElementById('alert-narr-status').textContent=(a.reportNarrative&&a.reportNarrative.trim())?'Saved edited narrative':'';
  refreshNarrativeHeader();
  document.getElementById('alert-email-text').textContent='To: '+(a.notifyEmail||COURT_DISTRIBUTION)+'\n\nSubject: '+buildAlertEmailSubject(a)+'\n\n'+buildAlertEmailBody(a);
  const btn=document.getElementById('alert-email-launch');
  btn.onclick=()=>{launchMailto(a.notifyEmail||COURT_DISTRIBUTION,buildAlertEmailSubject(a),buildAlertEmailBody(a));};
  const mark=document.getElementById('alert-mark-court');
  if(mark){
    if(a.courtRequired&&!a.courtNotified){mark.style.display='block';mark.onclick=()=>toggleAlertStep(a.id,'court');}
    else mark.style.display='none';
  }
  const box=document.getElementById('alert-outputs');box.style.display='block';
  box.scrollIntoView({behavior:'smooth',block:'nearest'});
}
function refreshNarrativeHeader(){
  const author=document.getElementById('alert-author').value.trim();
  document.getElementById('alert-cms-header').textContent='CMS will stamp this entry: '+fmtDateNoLead(todayISO())+(author?'   '+author:'   (enter author above)');
}
function markNarrativeEdited(){
  narrativeEditedThisView=true;
  const a=alerts.find(x=>x.id===currentOutputAlertId);if(!a)return;
  a.reportNarrative=document.getElementById('alert-narrative-text').value;
  alertSave();
  document.getElementById('alert-narr-status').textContent='Saved';
}
async function redraftNarrative(btn){
  const a=alerts.find(x=>x.id===currentOutputAlertId);if(!a)return;
  if(a.reportNarrative&&a.reportNarrative.trim()&&!(await confirmDialog({title:'Replace with a fresh draft?',body:'Replace your edited narrative with a fresh draft from the fields?',confirmLabel:'Replace',cancelLabel:'Keep mine'})))return;
  a.reportNarrative='';alertSave();
  document.getElementById('alert-narrative-text').value=draftAlertNarrative(a);
  document.getElementById('alert-narr-status').textContent='Re-drafted';
}
function copyAlertNarrative(btn){
  const text=document.getElementById('alert-narrative-text').value;
  const done=()=>{const o=btn.textContent;btn.textContent='Copied!';setTimeout(()=>btn.textContent=o,2000);};
  if(navigator.clipboard)navigator.clipboard.writeText(text).then(done);
  else{const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();done();}
}
function copyAlertOutput(elId,btn){
  let text=document.getElementById(elId).textContent;
  if(elId==='alert-email-text')text=text.replace(/^To: .*\n\nSubject: .*\n\n/,'');
  const done=()=>{const o=btn.textContent;btn.textContent='Copied!';setTimeout(()=>btn.textContent=o,2000);};
  if(navigator.clipboard)navigator.clipboard.writeText(text).then(done);
  else{const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();done();}
}

// ── Alert list filtering ──
function alertsForCurrentFilter(){
  const month=document.getElementById('alert-month').value; // YYYY-MM
  const who=document.getElementById('alert-filter-client').value;
  return alerts.filter(a=>{
    if(month&&a.date.slice(0,7)!==month)return false;
    if(who&&a.clientName!==who)return false;
    if(alertFilter.openOnly&&!alertIsOpen(a))return false;
    return true;
  }).sort((a,b)=>(a.date+(a.time||'')).localeCompare(b.date+(b.time||'')));
}

// ── Alert log render ──
function renderAlerts(){
  populateAlertClients();
  const list=alertsForCurrentFilter().slice().reverse(); // newest first in log
  const countEl=document.getElementById('alert-count');
  const open=alerts.filter(alertIsOpen).length;
  countEl.textContent=list.length+' shown · '+alerts.length+' total'+(open?' · '+open+' need action':'');
  const el=document.getElementById('alert-list');
  if(!alerts.length){el.innerHTML='<div class="empty-state">No violations logged yet.<br><br><button class="btn primary" onclick="openAlertModal()">+ Log your first alert</button></div>';return;}
  if(!list.length){el.innerHTML='<div class="empty-state">No alerts match the current filters.</div>';return;}
  el.innerHTML=list.map(a=>{
    const wfChip=(done,lbl,dt,step)=>'<button class="filter-chip'+(done?' on':'')+'" style="padding:4px 11px;font-size:12px" data-aact="step-'+step+'" data-aid="'+esc(a.id)+'" title="Click to toggle">'+(done?'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> ':'')+lbl+(done&&dt?' '+fmtDate(dt):'')+'</button>';
    let wf='<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;align-items:center">';
    wf+=wfChip(a.arDone,'Action report in CMS',a.arDate,'ar');
    if(a.courtRequired)wf+=wfChip(a.courtNotified,'Court notified',a.courtNotifiedDate,'court');
    else wf+='<span style="font-size:12px;color:var(--muted)">Court notification not required</span>';
    wf+='</div>';
    return '<div class="alert-card disp-'+(alertIsOpen(a)?(a.disp==='escalated'?'escalated':'pending'):'resolved-contact')+'" data-alid="'+esc(a.id)+'">'+
      '<div class="im-card-header"><div><div class="im-card-name">'+esc(a.clientName)+(a.caseNum?' <span style="font-size:12px;color:var(--muted);font-weight:500">&middot; '+esc(a.caseNum)+'</span>':'')+'</div>'+
      '<div class="im-card-sub">'+esc(a.type)+' &nbsp;·&nbsp; '+fmtAlertDT(a)+'</div></div>'+
      '<span class="badge '+DISP_BADGE[a.disp]+'">'+esc(DISP_LABEL[a.disp])+'</span></div>'+
      (a.narrative?'<div class="im-card-notes"><strong>Narrative:</strong> '+esc(a.narrative)+'</div>':'')+
      (a.action?'<div class="im-card-notes" style="border-top:none;padding-top:2px;margin-top:2px"><strong>Action:</strong> '+esc(a.action)+'</div>':'')+
      wf+
      '<div class="im-card-actions"><button class="btn sm copy" data-aact="outputs" data-aid="'+esc(a.id)+'">Report + Email</button>'+
      '<button class="btn sm" data-aact="edit" data-aid="'+esc(a.id)+'">Edit</button>'+
      '<button class="btn sm danger" data-aact="delete" data-aid="'+esc(a.id)+'">Delete</button></div></div>';
  }).join('');
  el.onclick=function(e){
    const btn=e.target.closest('[data-aact]');if(!btn)return;
    const id=btn.dataset.aid,act=btn.dataset.aact;
    if(act==='outputs')showAlertOutputs(id);
    else if(act==='step-ar')toggleAlertStep(id,'ar');
    else if(act==='step-court')toggleAlertStep(id,'court');
    else if(act==='edit')openAlertModal(id);
    else if(act==='delete')deleteAlert(id);
  };
}

let calWeekOffset=0;
function calNav(dir){if(dir===0)calWeekOffset=0;else calWeekOffset+=dir;renderCalendar();}
function getMonday(offset){
  const d=new Date();const day=d.getDay();const diff=d.getDate()-day+(day===0?-6:1);
  const mon=new Date(d.setDate(diff+(offset*7)));mon.setHours(0,0,0,0);return mon;
}
function renderCalendar(){
  const mon=getMonday(calWeekOffset);
  const days=[];for(let i=0;i<7;i++){const d=new Date(mon);d.setDate(mon.getDate()+i);days.push(d);}
  const today=todayISO();
  const monthNames=['January','February','March','April','May','June','July','August','September','October','November','December'];
  const dayNames=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  const firstMonth=monthNames[days[0].getMonth()];const lastMonth=monthNames[days[6].getMonth()];
  const yr=days[0].getFullYear();
  document.getElementById('cal-title').textContent=firstMonth===(lastMonth)?firstMonth+' '+yr:firstMonth+' – '+lastMonth+' '+yr;
  const grid=document.getElementById('cal-grid');
  grid.innerHTML=days.map((d,i)=>{
    const iso=isoOf(d);
    const isToday=iso===today;const isPast=iso<today;
    const dayClients=scopedClients().filter(c=>c.reportDueDate===iso);
    const courtClients=scopedClients().filter(c=>c.courtDate===iso);
    const chips=[
      ...dayClients.slice().sort((a,b)=>{const pa=nextMethodForClient(a)==='in-person',pb=nextMethodForClient(b)==='in-person';if(pa!==pb)return pa?-1:1;return(a.reportTime||'99').localeCompare(b.reportTime||'99')||byName(a,b);}).map(c=>{const inP=nextMethodForClient(c)==='in-person';const t=inP&&/^\d{2}:\d{2}$/.test(c.reportTime||'')?fmtTime12(c.reportTime).replace(':00','').replace(' ','').toLowerCase()+' ':(inP?'':'&#9742; ');return '<span class="cal-chip '+(c.missedReport?'cal-chip-missed':'cal-chip-'+esc(c.sup))+'" data-jump="'+esc(c.id)+'" title="'+(c.missedReport?'MISSED — ':'')+(inP?'In person'+(c.reportTime?' '+esc(fmtTime12(c.reportTime)):''):'Call-in')+' — '+esc(buildSupLine(c))+'">'+t+esc(c.last)+', '+esc(c.first)+'</span>';}),
      ...courtClients.map(c=>'<span class="cal-chip cal-chip-court" data-jump="'+esc(c.id)+'" title="Court: '+esc(c.court||fmtDate(c.courtDate))+'">&#9878; '+esc(c.last)+'</span>')
    ];
    return '<div class="cal-day'+((i===5||i===6)?' weekend':'')+(isToday?' today':isPast?' past':'')+'"><div class="cal-day-header">'+dayNames[i]+'</div><div class="cal-day-num">'+d.getDate()+'</div>'+(chips.length?chips.join(''):'<div class="cal-empty">—</div>')+'</div>';
  }).join('');
  grid.onclick=function(e){const chip=e.target.closest('[data-jump]');if(chip)jumpToClient(chip.dataset.jump);};
}
// Task 6: deep-link from the Start of Day count strip into the Client Roster.
function sdOpenRoster(which){
  showPanel('roster');
  const s=document.getElementById('roster-search');if(s)s.value='';
  rosterFilter.q='';rosterFilter.sup=null;rosterFilter.flagged=false;rosterFilter.released=false;
  document.querySelectorAll('.filter-chip').forEach(ch=>ch.classList.remove('on'));
  if(which==='flagged'){rosterFilter.flagged=true;const ch=document.getElementById('chip-flagged');if(ch)ch.classList.add('on');}
  renderRoster();
}
function jumpToClient(id){
  showPanel('roster');
  document.getElementById('roster-search').value='';rosterFilter.q='';rosterFilter.sup=null;rosterFilter.flagged=false;rosterFilter.released=false;
  document.querySelectorAll('.filter-chip').forEach(ch=>ch.classList.remove('on'));
  renderRoster();
  setTimeout(()=>{const card=document.querySelector('#roster-list [data-cid="'+id+'"]');if(card){card.scrollIntoView({behavior:'smooth',block:'center'});card.style.boxShadow='0 0 0 3px var(--accent)';setTimeout(()=>card.style.boxShadow='',1600);}},100);
}

const DAILY_NONREP_OPEN_KEY='ptm_daily_nonrep_open_v1';
function renderDaily(){
  const today=todayISO();
  const todayLabel=new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'});
  document.getElementById('daily-date-label').textContent=todayLabel;
  const due=scopedClients().filter(c=>c.reportDueDate===today);
  // Track today's status per client in a daily log keyed by date
  if(!window.dailyStatus)window.dailyStatus={};
  const todayKey='daily_'+today;
  if(!window.dailyStatus[todayKey]){
    try{const s=LS.getItem(todayKey);if(s)window.dailyStatus[todayKey]=JSON.parse(s);else window.dailyStatus[todayKey]={};}catch(e){window.dailyStatus[todayKey]={};}
  }
  const status=window.dailyStatus[todayKey];
  // v2.7.1: quarantine — the main feed only shows people genuinely expected; flagged-missed
  // and re-engaging no-show initials collapse into their own group below (FTR unaffected).
  const expected=due.filter(c=>!isNonReporting(c));
  const nonrep=due.filter(isNonReporting);
  // Summary
  const reportedCount=expected.filter(c=>status[c.id]==='reported').length;
  const missedCount=expected.filter(c=>status[c.id]==='missed').length;
  const pendingCount=expected.length-reportedCount-missedCount;
  document.getElementById('daily-summary').innerHTML='<div class="daily-summary-title">'+expected.length+' client'+(expected.length===1?'':'s')+' expected today'+(nonrep.length?' <span style="color:var(--muted);font-weight:500">· '+nonrep.length+' non-reporting</span>':'')+'</div><div class="daily-summary-stats"><span class="daily-stat-reported"><strong>'+reportedCount+'</strong> reported</span><span class="daily-stat-pending"><strong>'+pendingCount+'</strong> pending</span><span class="daily-stat-missed"><strong>'+missedCount+'</strong> missed</span></div>';
  const list=document.getElementById('daily-list');
  if(!due.length){list.innerHTML='<div class="empty-state">No clients scheduled to report today.</div>';return;}
  // Split by reporting method: call-ins get their own roster, in-person go on the hour grid
  const callIns=expected.filter(c=>nextMethodForClient(c)!=='in-person').sort(byName);
  const inPerson=expected.filter(c=>nextMethodForClient(c)==='in-person');
  const rowFor=(c,timeLabel,extraBadge)=>{
    const stat=status[c.id];
    const rowCls=stat==='reported'?'reported':stat==='missed'?'missed':'';
    const mon=initialsOf(staffDisplayName(c.monitor))||initialsOf(tsIdentity().name);
    return '<div class="daily-row '+rowCls+'"><div><div class="daily-name">'
      +(timeLabel?'<span class="daily-time">'+esc(timeLabel)+'</span> ':'')
      +esc(c.last)+', '+esc(c.first)
      +(c.cmsId?' <span style="font-size:12px;color:var(--muted);font-weight:500">&middot; '+cmsIdLink(c.cmsId)+'</span>':'')
      +' '+supBadge(c.sup)+udsChip(c)+(extraBadge||'')
      +(mon?' <span class="mon-chip" title="Monitor">'+esc(mon)+'</span>':'')
      +'</div><div class="daily-meta">'
      +(c.phone?'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg> '+esc(c.phone)+'</span>':'')
      +'<span>'+esc(buildSupLine(c))+'</span></div></div><div class="daily-actions">'
      +(stat!=='reported'?'<button class="daily-check-btn" style="border-color:var(--accent-border);color:var(--accent-ink);background:var(--accent-soft)" data-action="routine" data-cid="'+esc(c.id)+'" title="Nothing beyond routine — generates the standard weekly note, copies it for CMS, and logs the report in one go">&#9889; Routine</button>':'')
      +'<button class="daily-check-btn reported-btn'+(stat==='reported'?' active-reported':'')+'" data-action="reported" data-cid="'+esc(c.id)+'"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Reported</button>'
      +'<button class="daily-check-btn missed-btn'+(stat==='missed'?' active-missed':'')+'" data-action="missed" data-cid="'+esc(c.id)+'"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> Missed</button></div></div>';
  };
  let h='';
  // ── Call-in roster ──
  h+='<div class="daily-section-title">&#9742; Call-in roster ('+callIns.length+')</div>';
  h+=callIns.length?callIns.map(c=>rowFor(c,'')).join(''):'<div class="empty-state" style="padding:16px;margin-bottom:8px">No call-ins scheduled today.</div>';
  // ── Hour-by-hour, in-person ──
  h+='<div class="daily-section-title" style="margin-top:18px">&#128337; In-person schedule ('+inPerson.length+')</div>';
  if(!inPerson.length){
    h+='<div class="empty-state" style="padding:16px">No in-person reports scheduled today.</div>';
  }else{
    const timed=inPerson.filter(c=>/^\d{2}:\d{2}$/.test(c.reportTime||''));
    const untimed=inPerson.filter(c=>!/^\d{2}:\d{2}$/.test(c.reportTime||'')).sort(byName);
    // Hour range: 8 AM–5 PM by default, expanded if anyone is scheduled outside it
    let startH=8,endH=17;
    timed.forEach(c=>{const hh=parseInt(c.reportTime.slice(0,2),10);if(hh<startH)startH=hh;if(hh>=endH)endH=hh+1;});
    for(let hh=startH;hh<endH;hh++){
      const slot=timed.filter(c=>parseInt(c.reportTime.slice(0,2),10)===hh).sort((a,b)=>a.reportTime.localeCompare(b.reportTime)||byName(a,b));
      const lbl=(hh%12||12)+' '+(hh>=12?'PM':'AM');
      h+='<div class="hour-block'+(slot.length?'':' empty')+'"><div class="hour-label">'+lbl+'</div><div class="hour-body">'
        +(slot.length?slot.map(c=>rowFor(c,fmtTime12(c.reportTime))).join(''):'<div class="hour-empty">&mdash;</div>')
        +'</div></div>';
    }
    if(untimed.length){
      h+='<div class="hour-block"><div class="hour-label" style="color:var(--amber-strong)">No time</div><div class="hour-body">'+untimed.map(c=>rowFor(c,'')).join('')+'</div></div>'
        +'<div style="font-size:12px;color:var(--muted);margin-top:4px">Set report times with Quick edit to place these on the schedule.</div>';
    }
  }
  // ── v2.7.1 Non-reporting group: due today, probably not coming. Collapsed so the feed
  // stays clean; same one-click actions so a surprise walk-in is handled in place.
  if(nonrep.length){
    const open=LS.getItem(DAILY_NONREP_OPEN_KEY)==='1';
    h+='<details id="daily-nonrep"'+(open?' open':'')+' style="margin-top:18px"><summary class="daily-section-title" style="cursor:pointer;list-style:none">&#9656; Non-reporting — re-engagement ('+nonrep.length+') <span style="font-weight:400;text-transform:none;letter-spacing:0;color:var(--muted)">— due today but not expected to show; FTR tracking unaffected</span></summary><div style="margin-top:8px">'
      +nonrep.slice().sort(byName).map(c=>{
        const badge=c.missedReport
          ?' <span class="badge badge-failed" title="Flagged for missed reporting — see Failure to Report">MISSED — '+weeksMissedFor(c)+'w</span>'
          :' <span class="badge badge-initial" title="No-showed their initial; court was notified — re-engagement date">NO-SHOW INITIAL</span>';
        return rowFor(c,'',badge);
      }).join('')
      +'</div></details>';
  }
  list.innerHTML=h;
  const nr=document.getElementById('daily-nonrep');
  if(nr)nr.addEventListener('toggle',()=>{try{LS.setItem(DAILY_NONREP_OPEN_KEY,nr.open?'1':'0');}catch(e){}});
  list.onclick=function(e){
    const btn=e.target.closest('[data-action]');if(!btn)return;
    dailyAction(btn.dataset.cid,btn.dataset.action);
  };
}

async function dailyAction(cid,action){
  if(action==='routine'){routineCheckIn(cid);return;}
  const c=clients.find(x=>x.id===cid);if(!c)return;
  const today=todayISO();
  const todayKey='daily_'+today;
  if(!window.dailyStatus)window.dailyStatus={};
  if(!window.dailyStatus[todayKey])window.dailyStatus[todayKey]={};
  const status=window.dailyStatus[todayKey];
  // Toggle: if already this status, clear it
  if(status[c.id]===action){
    delete status[c.id];
    LS.setItem(todayKey,JSON.stringify(status));
    if(action==='reported')repLogMark(c,false,'daily'); // retract the shared week-check entry too
    renderDaily();updateNavBadges();return;
  }
  if(action==='reported'&&c.uds){
    if(!(await confirmDialog({title:'\u26a0 UDS client \u2014 drug screen required',body:c.first+' '+c.last+' requires a urine drug screen at every report. Collect the drug screen before they leave.\n\nConfirm = screen collected (mark as reported).',confirmLabel:'Screen collected',cancelLabel:'Not yet'})))return;
  }
  status[c.id]=action;
  LS.setItem(todayKey,JSON.stringify(status));
  if(action==='reported'){
    // Advance schedule +7, toggle MED phase, clear missed flag
    const next=new Date(today+'T12:00:00');next.setDate(next.getDate()+7);
    const nextISO=isoOf(next);
    if(c.sup==='MED')c.medPhase=((c.medPhase||0)+1)%2;
    c.reportDueDate=nextISO;
    c.missedReport=false;
    c.reengage=undefined; // they actually reported — back to the normal feed
    c.missedNote='';
    c.missedSince=null;
    c.needsActionReport=undefined;c.actionReportSent=false;c.actionReportSentDate=null;c.courtNotified=false;c.courtNotifiedDate=null;
    c.nextReport=fmtDate(nextISO);
    save();
    syncFtrFromMissed(c);
    repLogMark(c,true,'daily'); // shared week-check log (front desk vs monitor reconciliation)
    toast(c.last+' \u2014 reported, next due '+fmtDate(nextISO));
  } else if(action==='missed'){
    if(!c.missedReport)c.missedSince=c.reportDueDate||today;
    c.missedReport=true;
    c.missedNote='Did not report on '+fmtDate(today);
    c.reportDueDate=nextMondayFrom(today);
    save();
    syncFtrFromMissed(c);
    toast(c.last+' \u2014 flagged missed, rescheduled for '+fmtDate(c.reportDueDate));
  }
  renderDaily();renderDash();
}

function checkAutoFlags(){
  const today=todayISO();let changed=false;
  clients.forEach(c=>{
    if(c.reportDueDate&&c.reportDueDate<today){
      if(!c.missedReport){
        c.missedSince=c.reportDueDate;
        c.missedReport=true;c.missedNote='Scheduled report date passed — not cleared';
      }
      c.reportDueDate=nextMondayFrom(today);
      changed=true;
      syncFtrFromMissed(c);
    }
  });
  if(changed)save();
  bridgeInitialFailuresToWeekly();
}
// v2.9.1 boot ordering: checkAutoFlags used to run in the init chain, BEFORE the first
// roster merge. A machine that had been off while a colleague logged a client's report
// would flag that client missed from its stale copy — and because the flag save stamps a
// fresh lastEditedAt, the stale-derived flag WON the LWW merge and propagated team-wide.
// Auto-flagging now waits until local data is as fresh as it's going to get: right after
// the initial merge on connected installs (tsAfterConnect), immediately on installs with
// no shared folder. A needs-gesture install waits for the reconnect click (which runs
// tsAfterConnect); flagging nothing until then is strictly safer than flagging from
// stale data.
let autoFlagsRan=false;
function runAutoFlagsOnce(){
  if(autoFlagsRan)return;
  autoFlagsRan=true;
  checkAutoFlags();
  refreshUI(); // flags may land after the first paint now — bring badges/panels up to date
}

function renderDash(){
  // Progress report reminder — a monthly cycle that repeats until the client is released.
  // Visible from 3 days before the cycle month ends through the 3rd of the month after, for
  // every client on the program longer than 5 days as of the cycle month's end.
  const prEl=document.getElementById('dash-pr-banner');
  if(prEl){
    const cyc=progressReportCycleFor(todayISO());
    const due=cyc.shouldShow?scopedClients().filter(c=>progressReportEligible(c,cyc.cycleMonthEnd)):[];
    if(due.length){
      const monthLabel=MONTH_NAMES[cyc.cycleMonthIdx]+' '+cyc.cycleYear;
      const dueLabel=fmtDate(isoOf(cyc.dueDate));
      const monthKey=cyc.cycleYear+'-'+String(cyc.cycleMonthIdx+1).padStart(2,'0');
      const doneN=due.filter(c=>prIsDone(monthKey,c.id)).length;
      const remaining=due.length-doneN;
      prEl.innerHTML=remaining>0?'<div class="alert-row alert-report clickable" onclick="openProgressReportsForCycle()" style="margin-bottom:16px"><div><div class="alert-name">'+ICO_CLIP+' Progress reports \u2014 '+remaining+' of '+due.length+' still to do for '+monthLabel+'</div><div class="alert-detail">Due by '+dueLabel+'. Click to open the monthly checklist.</div></div></div>':'<div class="alert-row clickable" onclick="openProgressReportsForCycle()" style="margin-bottom:16px;background:var(--green-soft);border-color:var(--green-border);color:var(--green-ink)"><div><div class="alert-name">'+ICO_CLIP+' All '+due.length+' progress report'+(due.length===1?'':'s')+' done for '+monthLabel+' \u2713</div><div class="alert-detail">Nothing left this cycle.</div></div></div>';
    }else prEl.innerHTML='';
  }
  const missed=scopedClients().filter(c=>c.missedReport);
  const gps=scopedClients().filter(c=>c.em!=='NONE'&&c.em!=='CAM').length;
  const cam=scopedClients().filter(c=>c.em==='CAM'||c.em==='GPS_CAM').length;
  // v2.6.0: the tile strip is gone — Start of Day's stat strip is the one source of counts.
  void gps;void cam;
  const missedEl=document.getElementById('dash-missed');
  if(!missed.length){missedEl.innerHTML='<div style="font-size:13px;color:var(--muted);padding:.4rem 0">No clients currently flagged for missed reporting.</div>';}
  else{missedEl.innerHTML=missed.map(c=>'<div class="alert-row alert-missed clickable" onclick="jumpToClient(\''+esc(c.id)+'\')"><div><div class="alert-name">'+esc(c.last)+', '+esc(c.first)+'</div><div class="alert-detail">'+esc(buildSupLine(c))+(c.missedNote?' — '+esc(c.missedNote):'')+'</div></div><div style="display:flex;gap:7px;align-items:center">'+supBadge(c.sup)+' '+emBadge(c.em)+'</div></div>').join('');}
  const dueEl=document.getElementById('dash-due');
  const courtEl=document.getElementById('dash-court');
  if(!clients.length){dueEl.innerHTML='<div class="empty-state">No clients added yet.<br><br><button class="btn primary" onclick="openClientModal()">+ Add your first client</button><div style="margin-top:10px;font-size:12px;color:var(--muted)">Moving from another copy of this file? <a href="#" onclick="document.getElementById(\'importFile\').click();return false" style="color:var(--accent)">Import your backup</a> instead.</div></div>';courtEl.innerHTML='';updateNavBadges();return;}
  dueEl.innerHTML=scopedClients().filter(c=>(c.reportDueDate||c.nextReport)&&!isNonReporting(c)).sort((a,b)=>(a.reportDueDate||'9999').localeCompare(b.reportDueDate||'9999')).map(c=>{const dueLabel=c.reportDueDate?relDate(c.reportDueDate):esc(c.nextReport);return'<div class="alert-row alert-report clickable" onclick="jumpToClient(\''+esc(c.id)+'\')"><div><div class="alert-name">'+esc(c.last)+', '+esc(c.first)+'</div><div class="alert-detail">'+dueLabel+' &nbsp;·&nbsp; '+esc(c.phone||'no phone')+'</div></div><div style="display:flex;gap:7px">'+supBadge(c.sup)+' '+emBadge(c.em)+'</div></div>';}).join('')||'<div style="font-size:13px;color:var(--muted);padding:.4rem 0">No upcoming reports on record.</div>';
  courtEl.innerHTML=scopedClients().filter(c=>c.courtDate).sort((a,b)=>a.courtDate.localeCompare(b.courtDate)).map(c=>'<div class="alert-row alert-court clickable" onclick="jumpToClient(\''+esc(c.id)+'\')"><div><div class="alert-name">'+esc(c.last)+', '+esc(c.first)+'</div><div class="alert-detail">'+esc(c.court||fmtDate(c.courtDate))+' &nbsp;·&nbsp; '+relDate(c.courtDate)+'</div></div>'+supBadge(c.sup)+'</div>').join('')||'<div style="font-size:13px;color:var(--muted);padding:.4rem 0">No court dates on record.</div>';
  updateNavBadges();
}

let rosterFilter={q:'',sup:null,flagged:false,released:false,scope:'mine'};
// v1.8: "mine" = clients whose owning monitor matches my identity (monitor may hold a
// comma-separated list). With no identity set yet we hide nothing.
// v2.1: a monitor's day-to-day panels (Today's Roster, Dashboard, Calendar, Progress
// Reports, FTR, Start of Day, badges, notifications, snapshot stats) show THEIR caseload.
// Supervisors — and fresh profiles that haven't picked a name yet — see everything. The
// Client Roster keeps its explicit My caseload / All clients chip as the everything view,
// and the Ctrl+K palette and Front Desk always search the whole shared roster.
function scopedClients(){
  const id=tsIdentity();
  if(!id.name)return clients;
  if(id.role==='supervisor'){
    // v2.6.1 (ported from the Electron 2.4.1 fix): a supervisor who carries their own
    // caseload works it like any monitor — the day-to-day panels (Today's Roster,
    // Calendar, FTR, Progress Reports, badges, Start of Day lists) scope to THEIR
    // clients. A pure-admin supervisor with no clients assigned keeps the all-clients
    // view. Team oversight is unaffected: "Needs attention" (snapshots), the roster's
    // All-clients scope, and Team Sync are team-wide either way.
    const mine=clients.filter(clientIsMine);
    return mine.length?mine:clients;
  }
  return clients.filter(clientIsMine);
}
function clientIsMine(c){
  const me=syncNorm(tsIdentity().name);
  if(!me)return true;
  return String(c.monitor||'').split(',').some(p=>syncNorm(p)===me);
}
function toggleScope(btn){
  rosterFilter.scope=rosterFilter.scope==='mine'?'all':'mine';
  const mine=rosterFilter.scope==='mine';
  btn.classList.toggle('on',mine);
  btn.textContent=mine?'My caseload':'All clients';
  renderRoster();
}
// Owning-monitor line for a roster card — highlighted when the client isn't normally mine.
function rosterOwnerTag(c){
  const mine=clientIsMine(c);
  const who=c.monitor?esc(c.monitor):'Unassigned';
  return '<div style="font-size:12px;margin-top:5px;font-weight:600;color:'+(mine?'var(--muted)':'var(--amber-strong)')+'">'
    +(mine?'':'⚠ ')+'Monitor: '+who+(mine?'':' — not your client')+'</div>';
}
function clearRosterFilters(){
  const s=document.getElementById('roster-search');if(s)s.value='';
  rosterFilter.q='';rosterFilter.sup=null;rosterFilter.flagged=false;rosterFilter.monitor=''; // scope + released view are preserved
  document.querySelectorAll('.filter-chip[data-sup],#chip-flagged').forEach(ch=>ch.classList.remove('on'));
  renderRoster();
}
function toggleSupFilter(btn){
  const s=btn.dataset.sup;
  if(rosterFilter.sup===s){rosterFilter.sup=null;btn.classList.remove('on');}
  else{rosterFilter.sup=s;document.querySelectorAll('.filter-chip[data-sup]').forEach(ch=>ch.classList.toggle('on',ch===btn));}
  renderRoster();
}
function renderRoster(){
  const el=document.getElementById('roster-list');
  const countEl=document.getElementById('roster-count');
  // ── Released view ──
  if(rosterFilter.released){
    if(countEl)countEl.textContent=released.length+' released';
    if(!released.length){el.innerHTML='<div class="empty-state">No released clients.<br><br>When you release a client from the active roster they\'ll be archived here, and you can restore them anytime.</div>';return;}
    const q=rosterFilter.q.trim().toLowerCase();
    const shownR=released.filter(c=>{if(!q)return true;const hay=(c.first+' '+c.last+' '+(c.cmsId||'')+' '+(c.caseNum||'')).toLowerCase();const qd=digs(q);return hay.includes(q)||(qd.length>=3&&digs(c.phone).includes(qd));});
    if(!shownR.length){el.innerHTML='<div class="empty-state">No released clients match your search.</div>';return;}
    el.innerHTML=shownR.map(c=>{
      const rd=c.releasedDate?'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> Released: '+fmtDate(c.releasedDate)+'</span>':'';
      const reason=c.releaseReason?'<div class="missed-badge-row" style="background:var(--green-soft);border-color:var(--green-border);color:var(--green-strong)"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Reason: '+esc(c.releaseReason)+'</div>':'';
      const ph=c.phone?'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg> '+esc(c.phone)+'</span>':'';
      return '<div class="card" data-cid="'+esc(c.id)+'" style="opacity:.92"><div class="card-header"><div style="flex:1"><div class="client-name">'+esc(c.hon)+' '+esc(c.first)+' '+esc(c.last)+(c.cmsId?' <span style="font-size:12px;color:var(--muted);font-weight:500">&middot; '+cmsIdLink(c.cmsId)+'</span>':'')+(c.caseNum?' <span style="font-size:12px;color:var(--muted);font-weight:500">&middot; '+esc(c.caseNum)+'</span>':'')+'</div><div class="client-meta">'+supBadge(c.sup)+' '+emBadge(c.em)+udsChip(c)+(c.needsSetup?' <span class="badge badge-setup" title="Imported from CMS \u2014 open Edit to set supervision level, report schedule, and contact info">Needs setup</span>':'')+'</div><div class="client-detail">'+ph+rd+'</div>'+reason+'</div><div class="card-actions"><button class="btn sm release" data-action="restore" data-cid="'+esc(c.id)+'">&#8617; Restore to roster</button><button class="btn sm danger" data-action="purge" data-cid="'+esc(c.id)+'">Remove permanently</button></div></div></div>';
    }).join('');
    el.onclick=function(e){
      const btn=e.target.closest('[data-action]');if(!btn)return;
      const action=btn.dataset.action;
      if(action==='restore')restoreReleased(btn.dataset.cid);
      else if(action==='purge')purgeReleased(btn.dataset.cid);
    };
    return;
  }
  // ── Active roster ──
  if(!clients.length){el.innerHTML='<div class="empty-state">No clients yet.<br><br><button class="btn primary" onclick="openClientModal()">+ Add your first client</button><div style="margin-top:10px;font-size:12px;color:var(--muted)">Moving from another copy of this file? <a href="#" onclick="document.getElementById(\'importFile\').click();return false" style="color:var(--accent)">Import your backup</a> instead.</div></div>';if(countEl)countEl.textContent='';return;}
  const q=rosterFilter.q.trim().toLowerCase();
  const idUnset=tsIdentity().role!=='supervisor'&&!tsIdentity().name; // fresh profile — 'mine' is meaningless until they pick a name
  const shown=clients.filter(c=>{
    if(rosterFilter.scope==='mine'&&!idUnset&&!clientIsMine(c))return false;
    if(rosterFilter.sup&&c.sup!==rosterFilter.sup)return false;
    if(rosterFilter.flagged&&!c.missedReport)return false;
    if(rosterFilter.monitor){const cm=String(c.monitor||'');if(rosterFilter.monitor==='__none__'){if(cm.trim())return false;}else if(syncNorm(cm).indexOf(syncNorm(rosterFilter.monitor))<0)return false;}
    if(q){const hay=(c.first+' '+c.last+' '+(c.cmsId||'')+' '+(c.caseNum||'')).toLowerCase();const qd=digs(q);if(!hay.includes(q)&&!(qd.length>=3&&digs(c.phone).includes(qd)))return false;}
    return true;
  });
  if(countEl)countEl.textContent=(rosterFilter.scope==='all')
    ? shown.length+' of '+clients.length+' (all staff)'
    : shown.length+(shown.length===1?' client':' clients')+' — your caseload';
  const nudge=idUnset&&rosterFilter.scope==='mine'?'<div class="sd-banner amber" style="margin-bottom:12px"><span><strong>Pick your name in Team Sync</strong> so the app knows which clients are yours \u2014 showing the whole team until then.</span><button class="btn sm" onclick="showPanel(\'teamsync\')">Open Team Sync</button></div>':'';
  if(!shown.length){el.innerHTML=nudge+'<div class="empty-state">No clients match the current filters.'+(rosterFilter.scope==='mine'?'<br><br>You may be covering someone else — switch <strong>My caseload</strong> to <strong>All clients</strong> to see the whole team.':'')+'<br><br><button class="btn" onclick="clearRosterFilters()">Clear filters</button></div>';return;}
  el.innerHTML=nudge+shown.map(c=>{
    const due=c.reportDueDate?'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> Due: '+relDate(c.reportDueDate)+'</span>':c.nextReport?'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> Report: '+esc(c.nextReport)+'</span>':'';
    const crt=c.court?'<span>&#9878; Court: '+esc(c.court)+'</span>':'';
    const ph=c.phone?'<span><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg> '+esc(c.phone)+'</span>':'';
    const addr=c.address?'<span>&#127968; '+esc(c.address)+'</span>':'';
    const missed=c.missedReport?'<div class="missed-badge-row"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> Flagged: missed reporting'+(c.missedNote?' — '+esc(c.missedNote):'')+'</div>':'';
    const openV=clientOpenViolations(c);
    const violBadge=openV.length?'<div class="missed-badge-row" style="cursor:pointer" onclick="jumpToClientAlerts(\''+esc(c.id)+'\')" title="Click to review in Alert Processing"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> '+openV.length+' violation'+(openV.length>1?'s':'')+' not yet discussed with client</div>':'';
    return '<div class="card" data-cid="'+esc(c.id)+'"><div class="card-header"><div style="flex:1"><div class="client-name">'+esc(c.hon)+' '+esc(c.first)+' '+esc(c.last)+(c.cmsId?' <span style="font-size:12px;color:var(--muted);font-weight:500">&middot; '+cmsIdLink(c.cmsId)+'</span>':'')+(c.caseNum?' <span style="font-size:12px;color:var(--muted);font-weight:500">&middot; '+esc(c.caseNum)+'</span>':'')+'</div><div class="client-meta">'+supBadge(c.sup)+' '+emBadge(c.em)+udsChip(c)+(c.initialPending?' <span class="badge badge-initial" title="Scheduled for initial appointment \u2014 has not yet reported">INITIAL</span>':'')+(c.needsSetup?' <span class="badge badge-setup" title="Imported from CMS \u2014 open Edit to set supervision level, report schedule, and contact info">Needs setup</span>':'')+'</div><div class="client-detail">'+ph+addr+due+crt+'</div><div style="font-size:12px;color:var(--muted);margin-top:5px">'+esc(buildSupLine(c))+'</div>'+rosterOwnerTag(c)+missed+violBadge+'</div><div class="card-actions"><button class="missed-toggle'+(c.missedReport?' active':'')+'" data-action="missed" data-cid="'+esc(c.id)+'">'+(c.missedReport?'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Missed':'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> Flag missed')+'</button><button class="btn sm" data-action="violation" data-cid="'+esc(c.id)+'">+ Violation</button><button class="btn sm" data-action="note" data-cid="'+esc(c.id)+'">Generate note</button><button class="btn sm primary" data-action="quick" data-cid="'+esc(c.id)+'">Quick edit</button><button class="btn sm" data-action="edit" data-cid="'+esc(c.id)+'">Edit</button><button class="btn sm release" data-action="release" data-cid="'+esc(c.id)+'">Release</button><button class="btn sm danger" data-action="delete" data-cid="'+esc(c.id)+'">Delete</button></div></div>'+(c.needsSetup?fsStripHTML(c):'')+'</div>';
  }).join('');
  rosterLastShown=shown.map(c=>c.id);
  rosterSupervisorTools(shown);
  shown.filter(c=>c.needsSetup).forEach(c=>populateStaffSelect('fs-mon-'+c.id,c.monitor||''));
  el.onclick=function(e){
    const btn=e.target.closest('[data-action]');if(!btn)return;
    const c=clients.find(x=>x.id===btn.dataset.cid);if(!c)return;
    const action=btn.dataset.action;
    if(action==='missed')toggleMissed(c.id);
    else if(action==='note')rosterGenerateNote(c.id);
    else if(action==='quick')openQuickEdit(c.id);
    else if(action==='edit')openClientModal(c.id);
    else if(action==='release')releaseClient(c.id);
    else if(action==='delete')deleteClient(c.id);
    else if(action==='violation')openAlertModal(null,c.id);
    else if(action==='finish-setup')finishSetup(c.id);
  };
}
// ── v2.6.0 "finish setup": the three human decisions an CMS-imported client needs,
// inline on the card — the 25-field modal stays for everything else.
function fsStripHTML(c){
  const id=esc(c.id);
  const t=(c.reportTime&&/^\d{2}:\d{2}$/.test(c.reportTime))?c.reportTime:'';
  return '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;background:var(--amber-soft);border:1px solid var(--amber-border);border-radius:9px;padding:9px 12px;margin-top:9px">'
    +'<div class="form-group" style="margin:0"><label>Level</label><select id="fs-sup-'+id+'"><option'+(c.sup==='MIN'?' selected':'')+'>MIN</option><option'+(c.sup==='MED'?' selected':'')+'>MED</option><option'+(c.sup==='MAX'?' selected':'')+'>MAX</option></select></div>'
    +'<div class="form-group" style="margin:0;min-width:150px"><label>Monitor</label><select id="fs-mon-'+id+'"></select></div>'
    +'<div class="form-group" style="margin:0"><label>Report due</label><input type="date" id="fs-due-'+id+'" value="'+esc(c.reportDueDate||'')+'"></div>'
    +'<div class="form-group" style="margin:0"><label>Time <span style="font-weight:400;text-transform:none">(in-person)</span></label><input type="time" id="fs-time-'+id+'" step="900" value="'+esc(t)+'"></div>'
    +'<div class="form-group" style="margin:0"><label>UDS</label><select id="fs-uds-'+id+'"><option value="">Not required</option><option value="1"'+(c.uds?' selected':'')+'>Required</option></select></div>'
    +'<button class="btn sm primary" data-action="finish-setup" data-cid="'+id+'">Done</button>'
    +'</div>';
}
function finishSetup(cid){
  const c=clients.find(x=>x.id===cid);if(!c)return;
  const sup=gv('fs-sup-'+cid),mon=gv('fs-mon-'+cid),due=gv('fs-due-'+cid),time=gv('fs-time-'+cid),uds=gv('fs-uds-'+cid);
  if(sup)c.sup=sup;
  c.monitor=mon;
  if(due){c.reportDueDate=due;c.nextReport=fmtDate(due)+' ('+(time?'in-person':'via phone')+')';}
  c.reportTime=time||'';
  c.uds=uds?1:'';
  c.needsSetup=false;
  save();renderRoster();
  toast((c.last||'Client')+' — setup complete');
}
// ── v2.6.0 supervisor roster tools: monitor filter + bulk reassignment of the shown set ──
let rosterLastShown=[];
function rosterSupervisorTools(shown){
  const sup=tsIdentity().role==='supervisor';
  const mf=document.getElementById('mon-filter');
  const bar=document.getElementById('reassign-bar');
  if(mf){
    mf.style.display=sup?'':'none';
    if(sup){
      const cur=rosterFilter.monitor||'';
      const names=[...new Set(clients.map(c=>String(c.monitor||'').trim()).filter(Boolean))].sort();
      mf.innerHTML='<option value="">Monitor: any</option>'
        +names.map(n=>'<option value="'+esc(n)+'"'+(n===cur?' selected':'')+'>'+esc(n)+'</option>').join('')
        +'<option value="__none__"'+(cur==='__none__'?' selected':'')+'>Monitor: unassigned</option>';
    }
  }
  if(bar){
    const show=sup&&!rosterFilter.released&&shown.length>0;
    bar.style.display=show?'':'none';
    if(show){
      const cnt=document.getElementById('reassign-count');if(cnt)cnt.textContent=shown.length;
      populateStaffSelect('reassign-to',gv('reassign-to'));
    }
  }
}
async function reassignShown(){
  const to=gv('reassign-to');
  if(!to){notify('Pick a staff member to reassign to.');return;}
  const ids=rosterLastShown.slice();
  if(!ids.length){notify('No clients shown.');return;}
  if(!(await confirmDialog({title:'Reassign '+ids.length+' client(s)?',body:'Set the monitor on all '+ids.length+' currently shown client(s) to '+to+'.\n\nTheir apps pick the change up from the shared roster automatically.',confirmLabel:'Reassign'})))return;
  let n=0;ids.forEach(id=>{const c=clients.find(x=>x.id===id);if(c&&c.monitor!==to){c.monitor=to;n++;}});
  save();renderRoster();
  toast(n+' client'+(n===1?'':'s')+' reassigned to '+to);
}
function toggleReleasedView(btn){
  rosterFilter.released=!rosterFilter.released;
  btn.classList.toggle('on',rosterFilter.released);
  // Released view ignores sup/flagged filters — clear those chips for clarity
  if(rosterFilter.released){rosterFilter.sup=null;rosterFilter.flagged=false;document.querySelectorAll('.filter-chip[data-sup],#chip-flagged').forEach(ch=>ch.classList.remove('on'));}
  renderRoster();
}
async function releaseClient(id){
  const idx=clients.findIndex(c=>c.id===id);if(idx<0)return;
  const c=clients[idx];
  const reason=await promptDialog({title:'Release '+c.first+' '+c.last+'?',body:'Remove from the active roster. Optional — reason / disposition (e.g. case closed, transferred, bond revoked). Leave blank to skip.',confirmLabel:'Release',placeholder:'Reason / disposition (optional)'});
  if(reason===null)return; // Cancel = abort release
  const item=rosterStamp({...c,releasedDate:todayISO(),releaseReason:(reason&&reason.trim())?reason.trim():'',statusAt:new Date().toISOString()});
  clients.splice(idx,1);
  released.unshift(item);
  save();saveReleased();renderRoster();renderDash();populateNoteClients();updateNavBadges(); // save() schedules the shared-roster write, which now carries this record as a 'released' tombstone
  toastUndo(item.last+', '+item.first+' released',{kind:'release',idx,relId:item.id});
}
function restoreReleased(id){
  const idx=released.findIndex(c=>c.id===id);if(idx<0)return;
  const item=released[idx];
  const c={...item};delete c.releasedDate;delete c.releaseReason;
  c.statusAt=new Date().toISOString();rosterStamp(c); // restore outranks the earlier release in the status contest
  released.splice(idx,1);
  clients.push(c);
  save();saveReleased();renderRoster();renderDash();populateNoteClients();updateNavBadges();
  toast(item.last+', '+item.first+' restored to active roster');
}
async function purgeReleased(id){
  const idx=released.findIndex(c=>c.id===id);if(idx<0)return;
  const item=released[idx];
  if(!(await confirmDialog({title:'Permanently remove '+item.first+' '+item.last+'?',body:'Remove '+item.first+' '+item.last+' from the released archive. This cannot be undone.',confirmLabel:'Remove permanently',danger:true})))return;
  released.splice(idx,1);
  graveyard.push(graveTomb(item)); // tombstone so the removal propagates instead of resurrecting from another machine
  saveReleased();saveGraveyard();rosterScheduleWrite();renderRoster();
  toast(item.last+', '+item.first+' permanently removed');
}
async function toggleMissed(id){
  const c=clients.find(x=>x.id===id);if(!c)return;
  if(c.missedReport){c.missedReport=false;c.reengage=undefined;c.missedNote='';c.missedSince=null;c.needsActionReport=undefined;c.actionReportSent=false;c.actionReportSentDate=null;c.courtNotified=false;c.courtNotifiedDate=null;toast(c.last+' — missed reporting flag cleared');}
  else{const note=await promptDialog({title:'Flag '+c.first+' '+c.last+' — missed reporting',body:'Optional: add a note about the missed reporting. Leave blank to skip.',confirmLabel:'Flag missed',placeholder:'Note (optional)'});c.missedSince=c.reportDueDate||todayISO();c.missedReport=true;c.missedNote=(note&&note.trim())?note.trim():'';c.reportDueDate=nextMondayFrom(todayISO());toast(c.last+' — flagged missed, rescheduled for '+fmtDate(c.reportDueDate));}
  save();syncFtrFromMissed(c);renderRoster();renderDash();
}
async function deleteClient(id){
  const idx=clients.findIndex(c=>c.id===id);if(idx<0)return;
  const item=clients[idx];
  if(!(await confirmDialog({title:'Delete '+item.first+' '+item.last+'?',body:'Delete is for records added by mistake. If they are leaving the program, use Release instead so the record is archived.',confirmLabel:'Delete',danger:true})))return;
  clients.splice(idx,1);
  graveyard.push(graveTomb(item)); // tombstone so the delete propagates across the team
  save();saveGraveyard();renderRoster();renderDash();populateNoteClients();updateNavBadges();
  toastUndo(item.last+', '+item.first+' deleted',{kind:'client',idx,item});
}

function fmtCourtText(dateISO, room, method){
  if(!dateISO)return'';
  let s=fmtDate(dateISO);
  if(room)s+=' @ '+room;
  if(method&&method!=='TBD')s+=' ('+method+')';
  return s;
}
function fmtReportText(dateISO, time){
  if(!dateISO)return'';
  let s=fmtDate(dateISO);
  if(time)s+=' '+fmtTime12(time);
  return s;
}
function updateNextReportText(){
  // Mirror report-due into the hidden nextReport field used by note gen
  const date=document.getElementById('m-report-due')?.value||'';
  const time=document.getElementById('m-report-time')?.value||'';
  // stored on save — no live field needed, just used on saveClient
}
function updateCourtText(){
  // same — computed on save
}
function nextMethodForClient(c){
  // v2.7.0: a CAM bracelet needs its weekly download — in person every week,
  // whatever the supervision level (MIN/MED phone rotations don't apply).
  if(c.em==='CAM'||c.em==='GPS_CAM')return'in-person';
  if(c.sup==='MIN')return'via phone';
  if(c.sup==='MAX')return'in-person';
  // MED alternates: medPhase 0=in-person, 1=phone
  return(c.medPhase||0)===0?'in-person':'via phone';
}
// v2.11.0: which note type fits this client — initial until they've completed their
// first meeting, then the weekly variant their EM type calls for.
function noteTypeForClient(c){
  return c.initialPending?'initial':c.em==='GPS_RESTRICT'?'restricted':(c.em==='CAM'||c.em==='GPS_CAM')?'cam':'weekly';
}
// v2.11.0: roster-card shortcut — land on Generate Note pre-filled for this client.
// Unlike routineCheckIn this generates/logs NOTHING; the user drives the form.
function rosterGenerateNote(cid){
  const c=clients.find(x=>x.id===cid);if(!c)return;
  const type=noteTypeForClient(c);
  showPanel('notes');
  populateNoteClients();
  sv('note-client',c.id);onNoteClientChange();
  sv('note-type',type);onNoteTypeChange();
  const pre=type==='initial'?'i':type==='weekly'?'w':type==='restricted'?'r':'s';
  const dateEl=document.getElementById(pre+'-date');
  if(dateEl&&!dateEl.value)sv(pre+'-date',todayISO());
}
function openClientModal(id){
  editingId=id||null;
  clearFieldInvalid('m-first');clearFieldInvalid('m-last');
  const sc=document.querySelector('#client-modal .modal-scroll');if(sc)sc.scrollTop=0;
  intakeResetModal(); // leaving intake-scheduling mode if it was on
  const m=id?clients.find(c=>c.id===id):null;
  document.getElementById('modal-title').textContent=id?'Edit Client':'Add Client';
  const f=(fid,val)=>{const el=document.getElementById(fid);if(el)el.value=val||'';};
  f('m-hon',m?.hon||'Mr.');f('m-first',m?.first);f('m-last',m?.last);
  f('m-gender',m?.gender||'M');f('m-sup',m?.sup||'MIN');f('m-em',m?.em||'GPS_OPEN');
  f('m-cms',m?.cmsId);f('m-case',m?.caseNum);
  f('m-install-date',m?.installDate);
  f('m-conditions',m?.conditions);f('m-excl',m?.excl);
  f('m-address',m?.address);f('m-phone',m?.phone);f('m-employment',m?.employment);
  f('m-next-report',m?.nextReport);f('m-report-due',m?.reportDueDate||'');f('m-report-time',m?.reportTime||'');
  f('m-court-date',m?.courtDate||'');f('m-court-room',m?.courtRoom||'');f('m-court-method',m?.courtMethod||'in person');
  populateStaffSelect('m-monitor',m?.monitor||'');f('m-officer',m?.officer||'');f('m-judge',m?.judge||'');
  f('m-nocontact',m?.nocontact);f('m-uds',m?.uds?'1':'');
  // v1.8 coverage cue: make it obvious when you're editing a client that isn't normally yours
  const ownerBanner=document.getElementById('m-owner-banner');
  if(ownerBanner){
    if(m&&!clientIsMine(m)){ownerBanner.style.display='';ownerBanner.innerHTML='⚠ Normally '+esc(m.monitor||'another monitor')+'’s client — you’re editing it for coverage. Your changes are saved to the shared roster and logged under your name.';}
    else ownerBanner.style.display='none';
  }
  // Log report section — only show when editing existing client
  const lrSection=document.getElementById('log-report-section');
  if(m){
    lrSection.style.display='block';
    const method=nextMethodForClient(m);
    f('lr-type',method);
    f('lr-date',todayISO());
    // Pre-fill next due as current due +7, or today+7 if not set
    const base=m.reportDueDate||todayISO();
    const next=new Date(base+'T12:00:00');next.setDate(next.getDate()+7);
    f('lr-next-due',isoOf(next));
    const badge=document.getElementById('lr-method-badge');
    badge.className='next-method-badge'+(method==='in-person'?' in-person':'');
    badge.textContent=method==='in-person'?'In-person':'Via phone';
  } else {
    lrSection.style.display='none';
  }
  document.getElementById('client-modal').classList.add('open');
  markModalOpened('client-modal');
  setTimeout(()=>document.getElementById('m-first')?.focus(),60);
}
function closeModal(){document.getElementById('client-modal').classList.remove('open');delete MODAL_SNAPSHOTS['client-modal'];intakeResetModal();}

// ── v1.7 Schedule-an-initial: the SAME full client modal (no reduced form), plus intake
// date + conductor. Saves a structured intake into the supervisor's cumulative list; the
// next broadcast publish carries it to the team.
let intakeMode=false,intakeEditIid=null;
function intakeResetModal(){
  intakeMode=false;intakeEditIid=null;
  const cm=document.getElementById('client-modal');if(cm)cm.classList.remove('intake-mode');
  const ex=document.getElementById('intake-extra');if(ex)ex.style.display='none';
  const btn=document.querySelector('#client-modal .btn.primary');
  if(btn){btn.textContent='Save client';btn.onclick=saveClient;}
}
function intakeSupChanged(){
  if(!intakeMode)return;
  const badge=document.getElementById('intake-phone-roster-badge');
  if(badge){badge.textContent='FOR '+phoneCaseloadFirstName().toUpperCase()+' — conductor does the intake; client calls in to '+phoneCaseloadOwnerName()+' afterward';badge.style.display=gv('m-sup')==='MIN'?'':'none';}
}
function openIntakeModal(iid){
  const it=iid?supIntakes().find(x=>x.iid===iid):null;
  openClientModal(); // full reset of the shared form
  intakeMode=true;intakeEditIid=it?it.iid:null;
  // v2.11.0: hide the fields supSaveIntake discards (report due/time, UDS, monitor,
  // employment, no-contact) — intake mode shows exactly what gets saved
  document.getElementById('client-modal').classList.add('intake-mode');
  document.getElementById('modal-title').textContent=it?'Edit scheduled initial':'Schedule an initial';
  if(it&&it.rec){
    const r=it.rec,f=(fid,val)=>{const el=document.getElementById(fid);if(el)el.value=val||'';};
    f('m-hon',r.gender==='F'?'Ms.':'Mr.');f('m-first',r.first);f('m-last',r.last);
    f('m-gender',r.gender==='F'?'F':'M');f('m-sup',r.sup||'MIN');f('m-em',r.em||'GPS_OPEN');
    f('m-cms',r.cmsId);f('m-case',r.caseNum);f('m-install-date',r.installDate);
    f('m-conditions',r.conditions);f('m-excl',r.excl);f('m-address',r.address);f('m-phone',r.phone);
    f('m-court-date',r.courtDate);f('m-court-room',r.courtRoom);f('m-officer',r.officer);f('m-judge',r.judge);
  }
  document.getElementById('intake-extra').style.display='';
  sv('in-date',it?it.date:todayISO());
  const sel=document.getElementById('in-conductor');
  const list=staffList().filter(s=>s!=='Myself');
  sel.innerHTML='<option value="">-- select staff --</option>'+list.map(s=>'<option value="'+esc(s)+'">'+esc(s)+'</option>').join('');
  if(it)sel.value=it.conductor;
  const btn=document.querySelector('#client-modal .btn.primary');
  btn.textContent=it?'Update intake':'Stage intake';btn.onclick=supSaveIntake;
  intakeSupChanged();
  markModalOpened('client-modal');
}
function supSaveIntake(){
  const g=id=>gv(id);
  if(!validateClientNames())return;
  const date=g('in-date');
  if(!isValidISODate(date)){notify('Enter a valid intake date.');document.getElementById('in-date').focus();return;}
  const conductor=g('in-conductor');
  if(!conductor){notify('Pick who is conducting this intake.');document.getElementById('in-conductor').focus();return;}
  // Same rec shape as a client record
  const rec={first:g('m-first'),last:g('m-last'),gender:g('m-gender'),sup:g('m-sup'),em:g('m-em'),
    cmsId:g('m-cms'),caseNum:g('m-case'),installDate:g('m-install-date'),phone:g('m-phone'),
    address:g('m-address'),conditions:g('m-conditions'),excl:g('m-excl'),
    courtDate:g('m-court-date'),courtRoom:g('m-court-room'),
    court:fmtCourtText(g('m-court-date'),g('m-court-room'),g('m-court-method')||'in person'),
    officer:g('m-officer'),judge:g('m-judge')};
  const forPhoneOwner=rec.sup==='MIN';
  const list=supIntakes();
  let it=intakeEditIid?list.find(x=>x.iid===intakeEditIid):null;
  if(it){
    it.date=date;it.conductor=conductor;it.forPhoneOwner=forPhoneOwner;it.rec=rec; // iid & createdTs untouched
  }else{
    it={iid:uid(),date,conductor,forPhoneOwner,status:'pending',createdTs:new Date().toISOString(),staged:true,rec};
    list.push(it);
  }
  const wasEdit=!!intakeEditIid;
  supIntakesSave(list);
  // v2.6.2 (folded into 2.7.0 from the live hotfix): pre-add the client to the active
  // roster so they appear immediately with an INITIAL badge; "Start intake" (or the
  // failed-initial bridge) activates them with a real report schedule later.
  const intakeMonitor=forPhoneOwner?phoneCaseloadOwnerName():conductor;
  let rosterClient=clients.find(x=>
    (rec.cmsId&&String(x.cmsId||'').trim()===String(rec.cmsId).trim())||
    (rec.caseNum&&String(x.caseNum||'').trim()===String(rec.caseNum).trim())||
    (syncNorm(x.last)===syncNorm(rec.last)&&syncNorm(x.first)===syncNorm(rec.first)));
  if(rosterClient){
    if(rosterClient.initialPending){
      rosterClient.first=String(rec.first||'');rosterClient.last=String(rec.last||'');
      rosterClient.sup=['MIN','MED','MAX'].includes(rec.sup)?rec.sup:rosterClient.sup;
      rosterClient.em=['GPS_OPEN','GPS_RESTRICT','CAM','GPS_CAM','NONE'].includes(rec.em)?rec.em:rosterClient.em;
      rosterClient.cmsId=String(rec.cmsId||'');rosterClient.caseNum=String(rec.caseNum||'');
      rosterClient.monitor=intakeMonitor;rosterClient.iid=it.iid;
      rosterClient.installDate=isValidISODate(rec.installDate)?rec.installDate:'';
      rosterClient.address=String(rec.address||'');rosterClient.phone=String(rec.phone||'');
      rosterClient.officer=String(rec.officer||'');rosterClient.judge=String(rec.judge||'');
      rosterClient.conditions=String(rec.conditions||'');rosterClient.excl=String(rec.excl||'');
      rosterClient.courtDate=isValidISODate(rec.courtDate)?rec.courtDate:'';
      rosterClient.courtRoom=String(rec.courtRoom||'');rosterClient.court=String(rec.court||'');
      save();
    }
  }else{
    clients.push({id:uid(),hon:rec.gender==='F'?'Ms.':'Mr.',first:String(rec.first||''),last:String(rec.last||''),
      gender:rec.gender==='F'?'F':'M',sup:['MIN','MED','MAX'].includes(rec.sup)?rec.sup:'MIN',
      em:['GPS_OPEN','GPS_RESTRICT','CAM','GPS_CAM','NONE'].includes(rec.em)?rec.em:'GPS_OPEN',
      cmsId:String(rec.cmsId||''),caseNum:String(rec.caseNum||''),
      installDate:isValidISODate(rec.installDate)?rec.installDate:'',
      conditions:String(rec.conditions||''),excl:String(rec.excl||''),
      address:String(rec.address||''),phone:String(rec.phone||''),employment:'',
      nextReport:'',reportDueDate:'',reportTime:'',
      courtDate:isValidISODate(rec.courtDate)?rec.courtDate:'',courtRoom:String(rec.courtRoom||''),
      courtMethod:'in person',court:String(rec.court||''),
      nocontact:'',monitor:intakeMonitor,officer:String(rec.officer||''),judge:String(rec.judge||''),
      missedReport:false,missedNote:'',missedSince:null,medPhase:0,
      initialPending:true,iid:it.iid});
    save();
  }
  closeModal();
  renderTeamSyncIfActive();
  if(document.getElementById('panel-startday').classList.contains('active'))renderStartDay();
  toast((rec.last||rec.first)+' — intake '+(wasEdit?'updated':'staged')+(forPhoneOwner?' (for '+phoneCaseloadFirstName()+')':'')+' · publish to send');
}
async function supCancelIntake(iid){
  const list=supIntakes();const it=list.find(x=>x.iid===iid);if(!it)return;
  if(!(await confirmDialog({title:'Cancel this intake?',body:'Cancel the intake for '+(it.rec&&it.rec.last||'this client')+'. Monitors will see it cancelled after your next publish.',confirmLabel:'Cancel intake',cancelLabel:'Keep it',danger:true})))return;
  it.status='cancelled';
  supIntakesSave(list);
  // v2.6.2: a cancelled intake takes its pre-added INITIAL roster stub with it
  const ci=clients.findIndex(x=>x.initialPending&&x.iid===iid);
  if(ci>=0){clients.splice(ci,1);save();}
  renderTeamSyncIfActive();
  toast('Intake cancelled — publish to send');
}
function supRemoveIntake(iid){
  const list=supIntakes();const i=list.findIndex(x=>x.iid===iid);if(i<0)return;
  list.splice(i,1);
  supIntakesSave(list);
  // v2.6.2: removing a staged intake also removes its pre-added INITIAL roster stub
  const ci=clients.findIndex(x=>x.initialPending&&x.iid===iid);
  if(ci>=0){clients.splice(ci,1);save();}
  renderTeamSyncIfActive();
  toast('Staged intake removed');
}
// (v2.7.0) phoneRosterUpsertFromIntake retired — pending MIN intakes render straight from
// the broadcast on the Minimum Clients panel; the client joins the shared roster when the
// intake is conducted (sdStartIntake).
// ── Morning violations composer (supervisor) ──
function supAddViolation(){
  const name=gv('ts-vio-name'),text=gv('ts-vio-text');
  if(!name&&!text){notify('Enter a client name and what happened.');return;}
  const list=supViolations();
  // Route to the client's monitor when the typed name matches a roster record.
  const m=clients.find(c=>rosterNorm((c.last||'')+' '+(c.first||''))===rosterNorm(name)||rosterNorm((c.first||'')+' '+(c.last||''))===rosterNorm(name));
  list.push({vid:uid(),ts:new Date().toISOString(),clientName:name,text,forStaff:(m&&m.monitor)||''});
  supViolationsSave(list); // auto-publishes
  sv('ts-vio-name','');sv('ts-vio-text','');
  renderTeamSyncIfActive();
  toast('Violation added — publishing to the team');
}
// ── v2.6.0 tech-email triage: paste violation emails, match names against the shared roster ──
let triageHits=[];
function supTriageScan(){
  const raw=gv('ts-triage');
  const status=document.getElementById('ts-triage-status');
  const out=document.getElementById('ts-triage-results');
  if(!raw){if(status)status.textContent='Paste the email text first.';return;}
  // Strip parenthetical tags like "(PRETRIAL CLE)" before normalizing — tech emails
  // write names as "LAST (PRETRIAL CLE), FIRST" and the tag breaks contiguous matching.
  const norm=' '+rosterNorm(raw.replace(/\([^)]*\)/g,' '))+' ';
  const lines=raw.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  triageHits=[];
  clients.forEach(c=>{
    const n1=rosterNorm((c.first||'')+' '+(c.last||'')),n2=rosterNorm((c.last||'')+' '+(c.first||''));
    if(!n1.trim())return;
    if(norm.indexOf(' '+n1+' ')>=0||norm.indexOf(' '+n2+' ')>=0){
      const ln=(c.last||'').toLowerCase();
      const line=lines.find(l=>ln&&l.toLowerCase().indexOf(ln)>=0)||'';
      triageHits.push({cid:c.id,name:(c.last||'')+', '+(c.first||''),monitor:c.monitor||'',snippet:line.slice(0,160)});
    }
  });
  if(status)status.textContent=triageHits.length
    ?triageHits.length+' client name'+(triageHits.length>1?'s':'')+' matched. Anything about a client NOT listed here won’t go out — add it manually below.'
    :'No roster names found in that text — check spelling or add manually below.';
  if(out)out.innerHTML=triageHits.map((h,i)=>'<div class="sync-row"><label style="display:flex;gap:8px;align-items:flex-start;flex:1;cursor:pointer"><input type="checkbox" id="tri-'+i+'" checked style="margin-top:3px;width:15px;height:15px">'
    +'<span style="flex:1"><span class="sync-row-name">'+esc(h.name)+'</span> <span style="font-size:12px;color:var(--muted)">→ '+(h.monitor?esc(staffDisplayName(h.monitor)):'<span style="color:var(--amber-strong)">no monitor — visible to everyone</span>')+'</span>'
    +(h.snippet?'<div class="sync-row-sub">'+esc(h.snippet)+'</div>':'')+'</span></label></div>').join('')
    +(triageHits.length?'<div style="margin-top:8px"><button class="btn primary sm" onclick="supTriageAdd()">Add selected → morning violations</button></div>':'');
}
function supTriageAdd(){
  const list=supViolations();let n=0;
  triageHits.forEach((h,i)=>{
    const cb=document.getElementById('tri-'+i);if(!cb||!cb.checked)return;
    list.push({vid:uid(),ts:new Date().toISOString(),clientName:h.name,text:h.snippet||'See tech violation email',forStaff:h.monitor||''});
    n++;
  });
  if(!n){notify('Nothing selected.');return;}
  supViolationsSave(list); // auto-publishes
  sv('ts-triage','');triageHits=[];
  renderTeamSyncIfActive();
  toast(n+' violation'+(n>1?'s':'')+' added — publishing to the team');
}
function supRemoveViolation(vid){
  const list=supViolations();const i=list.findIndex(x=>x.vid===vid);if(i<0)return;
  list.splice(i,1);
  supViolationsSave(list);
  renderTeamSyncIfActive();
}

function openQuickEdit(id){
  const c=clients.find(x=>x.id===id);if(!c)return;
  quickEditId=id;
  document.getElementById('qe-title').textContent='Quick edit — '+c.first+' '+c.last;
  const f=(fid,val)=>{const el=document.getElementById(fid);if(el)el.value=val||'';};
  f('qe-address',c.address);f('qe-phone',c.phone);
  f('qe-report-due',c.reportDueDate||'');f('qe-report-time',c.reportTime||'');
  f('qe-court-date',c.courtDate||'');f('qe-court-room',c.courtRoom||'');
  f('qe-court-method',c.courtMethod||'in person');
  document.getElementById('quick-edit-modal').classList.add('open');
  markModalOpened('quick-edit-modal');
  setTimeout(()=>document.getElementById('qe-address')?.focus(),60);
}
function closeQuickEdit(){document.getElementById('quick-edit-modal').classList.remove('open');delete MODAL_SNAPSHOTS['quick-edit-modal'];quickEditId=null;}
function saveQuickEdit(){
  const c=clients.find(x=>x.id===quickEditId);if(!c){closeQuickEdit();return;}
  const g=id=>document.getElementById(id).value.trim();
  const newDue=g('qe-report-due');
  const newTime=g('qe-report-time');
  const dueChanged=newDue&&newDue!==(c.reportDueDate||'');
  c.address=g('qe-address');
  c.phone=g('qe-phone');
  c.reportDueDate=newDue;
  c.reportTime=newTime;
  c.nextReport=fmtReportText(newDue,newTime);
  c.courtDate=g('qe-court-date');
  c.courtRoom=g('qe-court-room');
  c.courtMethod=g('qe-court-method')||'in person';
  c.court=fmtCourtText(c.courtDate,c.courtRoom,c.courtMethod);
  // If the next report date moved into the future, clear any stale missed-report flag
  if(dueChanged&&newDue>todayISO()&&c.missedReport){c.missedReport=false;c.reengage=undefined;c.missedNote='';c.missedSince=null;c.needsActionReport=undefined;c.actionReportSent=false;c.actionReportSentDate=null;c.courtNotified=false;c.courtNotifiedDate=null;}
  save();syncFtrFromMissed(c);closeQuickEdit();renderRoster();renderDash();populateNoteClients();updateNavBadges();
  if(document.getElementById('panel-calendar').classList.contains('active'))renderCalendar();
  toast(c.last+', '+c.first+' updated');
}

// ── Inline field validation (Task 3) — replaces alert() for required-field nags ──
function clearFieldInvalid(id){const el=document.getElementById(id);if(!el)return;el.classList.remove('invalid');const m=document.getElementById(id+'-err');if(m)m.remove();}
function markFieldInvalid(id,message){const el=document.getElementById(id);if(!el)return;el.classList.add('invalid');let m=document.getElementById(id+'-err');if(!m){m=document.createElement('div');m.id=id+'-err';m.className='field-err';el.insertAdjacentElement('afterend',m);}m.textContent=message;}
function validateClientNames(){
  let firstBad=null;
  [['m-first','First name is required'],['m-last','Last name is required']].forEach(function(p){
    if(!gv(p[0]).trim()){markFieldInvalid(p[0],p[1]);if(!firstBad)firstBad=p[0];}else{clearFieldInvalid(p[0]);}
  });
  if(firstBad){const el=document.getElementById(firstBad);try{el.scrollIntoView({block:'center',behavior:'smooth'});}catch(e){}el.focus();return false;}
  return true;
}
async function saveClient(){
  const g=id=>document.getElementById(id).value.trim();
  if(!validateClientNames())return;
  const existing=editingId?clients.find(c=>c.id===editingId):null;
  const newDueDate=g('m-report-due');
  const reportTime=g('m-report-time');
  const courtDate=g('m-court-date');
  const courtRoom=g('m-court-room');
  const courtMethod=g('m-court-method')||'in person';
  const dueDateChanged=newDueDate&&newDueDate!==(existing?.reportDueDate||'');
  const autoClearMissed=dueDateChanged&&newDueDate>todayISO();
  // Build display strings
  const nextReportText=fmtReportText(newDueDate,reportTime);
  const courtText=fmtCourtText(courtDate,courtRoom,courtMethod);
  // v2.11.0: spread-preserve non-form state (initialPending/iid, reengage, statusAt, edit
  // stamps, future fields). The old full rebuild silently dropped anything not enumerated —
  // editing a pending-initial client stripped its INITIAL flag, and the bumped lastEditedAt
  // made the stripped record win LWW sync on every teammate's machine.
  const client={...(existing||{}),id:editingId||uid(),hon:g('m-hon'),first:g('m-first'),last:g('m-last'),gender:g('m-gender'),sup:g('m-sup'),em:g('m-em'),cmsId:g('m-cms'),caseNum:g('m-case'),installDate:g('m-install-date'),conditions:g('m-conditions'),excl:g('m-excl'),address:g('m-address'),phone:g('m-phone'),employment:g('m-employment'),nextReport:nextReportText,reportDueDate:newDueDate,reportTime,courtDate,courtRoom,courtMethod,court:courtText,nocontact:g('m-nocontact'),uds:g('m-uds')==='1',monitor:g('m-monitor'),officer:g('m-officer'),judge:g('m-judge'),missedReport:autoClearMissed?false:(existing?.missedReport||false),missedNote:autoClearMissed?'':(existing?.missedNote||''),missedSince:autoClearMissed?null:(existing?.missedSince||null),medPhase:existing?.medPhase||0,needsActionReport:autoClearMissed?undefined:existing?.needsActionReport,actionReportSent:autoClearMissed?false:(existing?.actionReportSent||false),actionReportSentDate:autoClearMissed?null:(existing?.actionReportSentDate||null),courtNotified:autoClearMissed?false:(existing?.courtNotified||false),courtNotifiedDate:autoClearMissed?null:(existing?.courtNotifiedDate||null),ftr:existing?.ftr,ftrEdited:existing?.ftrEdited||false,ftrNarrative:existing?.ftrNarrative||'',reengage:autoClearMissed?undefined:existing?.reengage,needsSetup:false};
  if(!editingId){
    const dupe=clients.find(x=>(client.caseNum&&x.caseNum===client.caseNum)||(client.cmsId&&x.cmsId===client.cmsId));
    if(dupe){
      const field=(dupe.caseNum&&dupe.caseNum===client.caseNum)?'case number':'CMS ID';
      if(!(await confirmDialog({title:'Possible duplicate',body:'A client already exists with this '+field+' — '+dupe.first+' '+dupe.last+'. Add '+client.first+' '+client.last+' as a separate client anyway?',confirmLabel:'Add anyway',cancelLabel:'Cancel'})))return;
    }
  }
  if(editingId){const i=clients.findIndex(c=>c.id===editingId);if(i>=0)clients[i]=client;}
  else clients.push(client);
  save();syncFtrFromMissed(client);closeModal();renderRoster();populateNoteClients();renderDash();
}

function logReport(){
  const c=editingId?clients.find(x=>x.id===editingId):null;
  if(!c){notify('No client selected.');return;}
  const nextDue=document.getElementById('lr-next-due').value;
  const meetingType=document.getElementById('lr-type').value;
  if(!nextDue){notify('Please set the next due date.');return;}
  // Advance medPhase for MED clients
  if(c.sup==='MED')c.medPhase=((c.medPhase||0)+1)%2;
  c.reportDueDate=nextDue;
  c.missedReport=false;
  c.reengage=undefined; // they actually reported — back to the normal feed
  c.missedNote='';
  c.missedSince=null;
  c.needsActionReport=undefined;c.actionReportSent=false;c.actionReportSentDate=null;c.courtNotified=false;c.courtNotifiedDate=null;
  // Update the free-text next report field to match
  const nextDueFmt=fmtDate(nextDue);
  const methodLabel=meetingType==='via phone'?'via phone':'in-person';
  c.nextReport=nextDueFmt+' ('+methodLabel+')';
  save();syncFtrFromMissed(c);
  toast(c.last+' — report logged, next due '+nextDueFmt);
  closeModal();renderRoster();renderDash();
  if(document.getElementById('panel-calendar').classList.contains('active'))renderCalendar();
}

// v1.7: a for-owner intake is noted against the broadcast rec directly \u2014 it is NOT on my
// roster. This shim gives the note flow a client-shaped view of that rec.
function intakeRecClient(r){
  return{id:'__intake__',hon:r.gender==='F'?'Ms.':'Mr.',first:String(r.first||''),last:String(r.last||''),
    gender:r.gender==='F'?'F':'M',sup:['MIN','MED','MAX'].includes(r.sup)?r.sup:'MIN',
    em:['GPS_OPEN','GPS_RESTRICT','CAM','GPS_CAM','NONE'].includes(r.em)?r.em:'NONE',
    cmsId:String(r.cmsId||''),caseNum:String(r.caseNum||''),installDate:isValidISODate(r.installDate)?r.installDate:'',
    conditions:String(r.conditions||''),excl:String(r.excl||''),address:String(r.address||''),phone:String(r.phone||''),employment:'',
    nextReport:'',reportDueDate:'',reportTime:'',courtDate:isValidISODate(r.courtDate)?r.courtDate:'',courtRoom:String(r.courtRoom||''),courtMethod:'in person',court:String(r.court||''),
    nocontact:'',uds:false,monitor:phoneCaseloadOwnerName(),officer:String(r.officer||''),judge:String(r.judge||''),missedReport:false,medPhase:0};
}
function noteClientLookup(cid){
  if(cid==='__intake__')return noteIntakeRec?intakeRecClient(noteIntakeRec):null;
  return clients.find(x=>x.id===cid);
}
// ── Violation follow-up, surfaced during check-in note generation ──
// A violation the SUPERVISOR logged (for a staff client) only exists locally as a
// broadcast entry until a monitor actually acts on it — clicking into the outcome or the
// "Discussed" checkbox is the explicit click that imports a local, editable copy (same
// principle as "Start intake": nothing crosses into local data without a deliberate act).
function ensureLocalAlertCopy(id){
  let a=alerts.find(x=>x.id===id);
  if(a)return a;
  const src=bcCaseAlerts().find(x=>x.id===id);
  if(!src)return null;
  a={...src,clientId:null};
  alerts.unshift(a);
  return a;
}
// Live-saves as you type (guarded by refreshUI's typing check, same idiom as the FTR
// narrative textareas), so nothing is lost switching panels mid-entry.
function alertSaveOutcome(id,val){
  const a=ensureLocalAlertCopy(id);if(!a)return;
  a.discussedOutcome=val;
  alertSave();
}
function alertSetDiscussed(id,checked,cbEl){
  const a=ensureLocalAlertCopy(id);if(!a)return;
  const outcomeEl=cbEl.closest('.viol-row')?.querySelector('textarea');
  const outcomeText=outcomeEl?outcomeEl.value.trim():'';
  if(checked&&!outcomeText){toast('Describe the outcome before marking this discussed.');cbEl.checked=false;return;}
  if(outcomeEl)a.discussedOutcome=outcomeEl.value;
  a.discussed=checked;
  a.discussedDate=checked?todayISO():null;
  alertSave();
  renderViolationFollowup(noteClientLookup(gv('note-client')));
  if(document.getElementById('panel-roster').classList.contains('active'))renderRoster();
  updateNavBadges();
}
function renderViolationFollowup(c){
  const wrap=document.getElementById('violation-followup');if(!wrap)return;
  const open=c?clientOpenViolations(c):[];
  if(!open.length){wrap.style.display='none';wrap.innerHTML='';return;}
  wrap.style.display='block';
  wrap.innerHTML='<div class="viol-card"><div style="font-weight:700;color:var(--amber-ink);margin-bottom:2px"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> '+open.length+' violation'+(open.length>1?'s':'')+' since last check-in</div>'
    +'<div style="font-size:12px;color:var(--amber-ink);margin-bottom:10px">Record the outcome of discussing each with the client below — this note can’t be copied and the schedule won’t advance until all are resolved.</div>'
    +open.map(a=>{
      const id=esc(a.id);
      const label=a.type||a.typeOther||ALERT_CAT_BEHAVIOR[a.cat]||'Violation';
      const snippet=narrativeFor(a);
      return '<div class="viol-row"><div style="font-size:13px;font-weight:600;color:var(--ink)">'+esc(label)+' — '+esc(fmtDate(a.date))+'</div>'
        +'<div style="font-size:12px;color:var(--muted);margin:2px 0 8px">'+esc(snippet.length>180?snippet.slice(0,180)+'…':snippet)+'</div>'
        +'<textarea placeholder="What happened when you discussed this with the client…" oninput="alertSaveOutcome(\''+id+'\',this.value)">'+esc(a.discussedOutcome||'')+'</textarea>'
        +'<label style="display:flex;align-items:center;gap:7px;margin-top:7px;font-size:12px;color:var(--muted-2);cursor:pointer"><input type="checkbox" '+(a.discussed?'checked':'')+' onchange="alertSetDiscussed(\''+id+'\',this.checked,this)" style="width:15px;height:15px"> Discussed with client this visit</label>'
        +'</div>';
    }).join('')
    +'</div>';
}
function populateNoteClients(){
  const sel=document.getElementById('note-client');const cur=sel.value;
  let opts='<option value="">-- Select client --</option>';
  if(noteIntakeRec)opts+='<option value="__intake__">'+esc((noteIntakeRec.last||'')+', '+(noteIntakeRec.first||''))+' \u2014 FOR '+esc(phoneCaseloadFirstName().toUpperCase())+' intake (not on your roster)</option>';
  const opt=c=>'<option value="'+esc(c.id)+'">'+esc(c.last)+', '+esc(c.first)+' ('+esc(c.sup)+')'+(c.cmsId?' \u2014 CMS '+esc(c.cmsId):'')+'</option>';
  const mineC=scopedClients(),mineIds=new Set(mineC.map(c=>c.id)),othersC=clients.filter(c=>!mineIds.has(c.id));
  if(othersC.length){opts+='<optgroup label="My caseload">'+mineC.map(opt).join('')+'</optgroup><optgroup label="Other monitors\u2019 clients (coverage)">'+othersC.map(opt).join('')+'</optgroup>';}
  else opts+=mineC.map(opt).join('');
  sel.innerHTML=opts;
  if(cur)sel.value=cur;onNoteClientChange();
}
function onNoteClientChange(){
  const cid=document.getElementById('note-client').value;
  const preview=document.getElementById('client-preview');
  const editBtn=document.getElementById('note-edit-contact');
  if(!cid){preview.style.display='none';if(editBtn)editBtn.style.display='none';renderViolationFollowup(null);return;}
  if(editBtn)editBtn.style.display=cid==='__intake__'?'none':'inline-flex';
  const c=noteClientLookup(cid);if(!c)return;
  renderViolationFollowup(c);
  preview.style.display='block';
  // Pre-fill the next-report method with the client's expected method (overridable)
  const expected=nextMethodForClient(c);
  const wm=document.getElementById('w-next-method');if(wm)wm.value=expected==='via phone'?'via phone':'in-person';
  const im=document.getElementById('i-next-method');if(im)im.value=expected==='via phone'?'via phone':'in-person';
  preview.innerHTML='<div class="client-preview"><div class="client-preview-name">'+esc(c.hon)+' '+esc(c.first)+' '+esc(c.last)+' &nbsp; '+supBadge(c.sup)+' '+emBadge(c.em)+'</div><div class="client-preview-grid">'+(c.cmsId?'<div class="client-preview-item"><strong>CMS:</strong> '+cmsIdLink(c.cmsId,c.cmsId)+'</div>':'')+(c.caseNum?'<div class="client-preview-item"><strong>Case #:</strong> '+esc(c.caseNum)+'</div>':'')+(c.phone?'<div class="client-preview-item"><strong>Phone:</strong> '+esc(c.phone)+'</div>':'')+(c.address?'<div class="client-preview-item"><strong>Address:</strong> '+esc(c.address)+'</div>':'')+(c.employment?'<div class="client-preview-item"><strong>Employment:</strong> '+esc(c.employment)+'</div>':'')+(c.reportDueDate?'<div class="client-preview-item"><strong>Next due:</strong> '+fmtDate(c.reportDueDate)+' ('+nextMethodForClient(c)+')</div>':c.nextReport?'<div class="client-preview-item"><strong>Next report:</strong> '+esc(c.nextReport)+'</div>':'')+(c.court?'<div class="client-preview-item"><strong>Court:</strong> '+esc(c.court)+'</div>':'')+'<div class="client-preview-item" style="grid-column:1/-1"><strong>Sup. line:</strong> '+esc(buildSupLine(c))+'</div>'+(c.nocontact?'<div class="client-preview-item" style="grid-column:1/-1"><strong>No contact:</strong> '+esc(c.nocontact)+'</div>':'')+'</div></div>';
}
function onNoteTypeChange(){const t=document.getElementById('note-type').value;['initial','weekly','restricted','cam'].forEach(k=>{document.getElementById('note-form-'+k).classList.toggle('show',k===t);});}
function v(id){const el=document.getElementById(id);return el?el.value.trim():'';}
// Date-field value formatted for note text (date inputs return ISO; convert to MM/DD/YYYY)
function vd(id){const s=v(id);return isValidISODate(s)?fmtDate(s):s;}

// ── v2.6.0 routine check-in fast path ──────────────────────────────────────────
// One click for the 80% case: everything defaulted, the note built by the SAME
// generator a hand-filled form uses (wording is byte-identical), copied for CMS,
// report logged and schedule advanced. The confirm dialog is the compliance gate:
// anything beyond routine must go through the full form instead.
async function routineCheckIn(cid){
  const c=clients.find(x=>x.id===cid);if(!c)return;
  // A pending-initial client has no routine to log — send them to the prefilled
  // initial note instead (the w/r/s prefix mapping below would corrupt an 'initial').
  if(c.initialPending){rosterGenerateNote(cid);return;}
  const ok=await confirmDialog({title:'Routine check-in — '+c.first+' '+c.last,
    body:'Writes the standard weekly note with every answer defaulted:\n• No police contact · no address or phone change · victim contact denied\n• GPS/CAM compliant · next report in 7 days\n\nIf ANYTHING was more than routine — police contact, new address, an alert, anything at all — cancel and use Generate Note instead.',
    confirmLabel:'Generate & log'});
  if(!ok)return;
  const type=noteTypeForClient(c);
  showPanel('notes');
  populateNoteClients();
  sv('note-client',c.id);onNoteClientChange();
  sv('note-type',type);onNoteTypeChange();
  const pre=type==='weekly'?'w':type==='restricted'?'r':'s';
  const today=todayISO();
  const m0=nextMethodForClient(c);
  sv(pre+'-date',today);
  sv(pre+'-method',m0==='in-person'?'in-person':'via phone');
  sv(pre+'-police','no');sv(pre+'-addr','no');sv(pre+'-phone','no');sv(pre+'-victim','denied');
  sv(pre+'-new-phone','');sv(pre+'-new-addr','');sv(pre+'-police-detail','');sv(pre+'-victim-detail','');
  const hasGPS=c.em==='GPS_OPEN'||c.em==='GPS_RESTRICT'||c.em==='GPS_CAM';
  const wkAgo=new Date(today+'T12:00:00');wkAgo.setDate(wkAgo.getDate()-7);
  const range=fmtDate(isoOf(wkAgo))+'–'+fmtDate(today);
  if(type==='weekly'){sv('w-em-period',hasGPS?range:'');sv('w-gps',hasGPS?'compliant':'na');sv('w-charge','');}
  if(type==='restricted'){sv('r-em-period',range);sv('r-gps','compliant');sv('r-unapp','0 Hours 0 Minutes');sv('r-charge','');}
  if(type==='cam'){sv('s-dl-period',range);sv('s-dl-result','clear');sv('s-alert-detail','');sv('s-gps-period',hasGPS?range:'');sv('s-gps',hasGPS?'compliant':'na');}
  sv(pre+'-court-date',isValidISODate(c.courtDate)?c.courtDate:'');
  sv(pre+'-court-room',c.courtRoom||'');
  sv(pre+'-court-method',c.courtMethod||'in person');
  const nd=new Date(today+'T12:00:00');nd.setDate(nd.getDate()+7);const nextISO=isoOf(nd);
  // CAM overrides the MED alternation — next week is in person again (weekly download).
  const nextMeth=(c.sup==='MED'&&!(c.em==='CAM'||c.em==='GPS_CAM'))?(m0==='in-person'?'via phone':'in-person'):m0;
  const timeTxt=(c.reportTime&&/^\d{2}:\d{2}$/.test(c.reportTime))?('at '+fmtTime12(c.reportTime)):'before 1500';
  if(type==='weekly'){sv('w-next-method',nextMeth);sv('w-next-date',nextISO);sv('w-next-time',timeTxt);sv('w-notes','');}
  if(type==='restricted'){sv('r-next-date',nextISO);sv('r-next-info',nextMeth+' '+timeTxt);sv('r-notes','');}
  if(type==='cam'){sv('s-next-date',nextISO);sv('s-next-info',nextMeth+' '+timeTxt);sv('s-notes','');}
  const dueBefore=c.reportDueDate;
  generateNote(); // builds the note AND advances the schedule (medPhase flip, next due, clears flags)
  const noteEl=document.getElementById('note-text');
  const noteText=noteEl?noteEl.textContent:'';
  try{if(navigator.clipboard&&noteText)await navigator.clipboard.writeText(noteText);}catch(e){}
  if(c.reportDueDate===dueBefore){ // generateNote refused to advance (e.g. open violation follow-up) — routine isn't appropriate
    showPanel('notes');
    notify('This client has an open follow-up item — finish it in Generate Note; not logged as routine.');
    return;
  }
  // generateNote already advanced the schedule — do NOT route through dailyAction('reported')
  // (that would advance a second time and flip medPhase back). Just record today's status.
  const tk='daily_'+todayISO();
  let st={};try{st=JSON.parse(LS.getItem(tk)||'{}');}catch(e){}
  st[c.id]='reported';LS.setItem(tk,JSON.stringify(st));
  if(window.dailyStatus)window.dailyStatus[tk]=st;
  updateNavBadges();
  if(c.uds)notify('Note logged — remember to collect '+c.first+'’s urine drug screen.');
  else toast('Routine note copied — paste into CMS. Report logged.');
}
function generateNote(){
  const cid=v('note-client');const type=v('note-type');
  if(!cid){notify('Please select a client.');return;}
  const c=noteClientLookup(cid);if(!c)return;
  const p=t=>pro(c.gender,t);
  // Apply any reported phone/address changes to the profile before building the note
  if(type!=='initial'){
    const pre2=type==='weekly'?'w':type==='restricted'?'r':'s';
    const np=v(pre2+'-new-phone'),na=v(pre2+'-new-addr');
    if(np)c.phone=np;
    if(na)c.address=na;
  }
  const fullName=c.hon+' '+c.first+' '+c.last;
  const supLine=buildSupLine(c);
  const hasGPS=c.em==='GPS_OPEN'||c.em==='GPS_RESTRICT'||c.em==='GPS_CAM';
  const hasCam=c.em==='CAM'||c.em==='GPS_CAM';
  let note='';
  if(type==='initial'){
    const date=vd('i-date'),method=v('i-method'),install=vd('i-install'),band=v('i-band');
    const nextReport=vd('i-next-report'),nextMethod=v('i-next-method'),nextTime=v('i-next-time');
    const courtDate=v('i-court-date'),courtRoom=v('i-court-room'),courtMethod=v('i-court-method');
    const court=fmtCourtText(courtDate,courtRoom,courtMethod);
    const extra=v('i-notes');
    const bandText=band==='fit'?'fit was appropriate (I could not remove the transmitter) and tamper pins were intact':band==='issue'?'fit issue noted — see additional notes':'';
    const emL={GPS_OPEN:'GPS (Open Schedule)',GPS_RESTRICT:'GPS (Restricted to Home)',GPS_CAM:'GPS (Open Schedule) and CAM'};
    const emCondText=emL[c.em]||'EM conditions as ordered';
    let conds=[];
    const schedText=hasCam?'weekly in-person (CAM device download required)':c.sup==='MIN'?'weekly via phone':c.sup==='MAX'?'weekly in-person':'weekly (alternating in-person and via phone)';
    conds.push('- '+p('ref')+' is scheduled to report '+schedText+'.');
    if(hasGPS)conds.push('- Adhere to '+emCondText+(c.excl?', Exclusion Zone: '+c.excl:'')+(bandText?'. I completed a band check; '+bandText+'.':'.'));
    if(hasCam)conds.push('- Adhere to CAM monitoring conditions as ordered.');
    if(c.nocontact)conds.push('- Is to have no contact with any alleged victim or potential witnesses in this case.');
    note=supLine+'\n\nCurrent address: '+(c.address||'[address]')+'\n\nCurrent phone: '+(c.phone||'[phone]')+(c.employment?'\n\nEmployment: '+c.employment:'')+'\n\n'+fullName+' reported '+reportedPhrase(method)+' for '+p('pos')+' initial pretrial meeting on '+(date||'[date]')+'. I reviewed with '+p('obj')+' the purpose of Pretrial Supervision. I told '+p('obj')+' the monitor\'s role and we talked about confidentiality. I told '+p('obj')+' that we would not have any conversations about the details of '+p('pos')+' case and '+p('sub')+' was advised to have any conversation about '+p('pos')+' case with '+p('pos')+' attorney.\n\nWe reviewed the Pretrial Supervision Conditions of Release as well as my Client Expectations.\n\n'+conds.join('\n')+'\n\nThe intake packet was reviewed and signed by staff and client. '+p('ref')+' signed the required paperwork and signed the necessary releases of information. Profile and demographic information was reviewed and updated. A client requirement sheet was completed and reviewed with '+p('obj')+', '+p('sub')+' received a copy.\n\n'+p('ref')+' will report next week '+reportedPhrase(nextMethod)+' on '+(nextReport||'[date]')+' '+(nextTime||'before 1500')+(court?', and '+p('pos')+' next court date is scheduled for '+court+'.':'.')+(hasGPS&&install?'\n\nNote: '+p('sub').charAt(0).toUpperCase()+p('sub').slice(1)+' was installed on GPS on '+install+'. '+p('ref')+' was advised to charge '+p('pos')+' transmitter daily for 2-3 hours directly into the wall-socket with no extension cord or power strips, to NOT charge while sleeping, to NOT submerge the transmitter in water and to avoid '+p('pos')+' exclusion zone by 600 feet while on approved travel.':'')+(extra?'\n\n'+extra:'');
  }else if(type==='weekly'){
    const date=vd('w-date'),method=v('w-method'),police=v('w-police'),addr=v('w-addr'),phone=v('w-phone'),victim=v('w-victim');
    const emPeriod=v('w-em-period'),gps=v('w-gps'),charge=v('w-charge');
    const courtDate=v('w-court-date'),courtRoom=v('w-court-room'),courtMethod=v('w-court-method');
    const court=fmtCourtText(courtDate,courtRoom,courtMethod);
    const nextDate=v('w-next-date'),nextTime=v('w-next-time'),extra=v('w-notes');
    const nextMethod=v('w-next-method')||nextMethodForClient(c);
    const policeDetail=v('w-police-detail'),victimDetail=v('w-victim-detail');
    const policeText=police==='yes'?('police contact'+(policeDetail?' ('+policeDetail+')':' (see notes)')):'no police contact';
    const addrText=addr==='yes'?'a change in address (see notes)':'no change in address';
    const phoneText=phone==='yes'?'a change in phone number (see notes)':'no change in phone number';
    const victimText=victim==='yes'?('contact with an alleged victim/potential witness'+(victimDetail?' ('+victimDetail+')':' (see notes)')):'no contact with any alleged victim/potential witnesses';
    let emLine='';if(hasGPS&&gps!=='na')emLine='\nEM reports were reviewed from '+(emPeriod||'[period]')+'; '+p('sub')+' has been '+(gps==='compliant'?'compliant with GPS':'non-compliant — see notes')+(charge?' ('+charge+')':'')+'.';
    const courtLine=court?'\n'+p('ref')+' was informed to appear in court on '+court+'.':'';
    const nextDateFmt=nextDate?fmtDate(nextDate):'[date]';
    note=supLine+'\n\nCurrent address: '+(c.address||'[address]')+'\n\nCurrent phone: '+(c.phone||'[phone]')+'\n\n'+fullName+' reported '+reportedPhrase(method)+' on '+(date||'[date]')+' for '+p('pos')+' weekly meeting. Client reported '+policeText+', '+addrText+', '+phoneText+' and reported '+victimText+'.'+emLine+courtLine+'\n\n'+p('ref')+' will report '+reportedPhrase(nextMethod)+' for '+p('pos')+' next weekly meeting on '+nextDateFmt+(nextTime?' '+nextTime:'')+'.'+(extra?'\n\nScheduled Events:\n'+extra:'');
  }else if(type==='restricted'){
    const date=vd('r-date'),method=v('r-method'),police=v('r-police'),addr=v('r-addr'),phone=v('r-phone'),victim=v('r-victim');
    const emPeriod=v('r-em-period'),gps=v('r-gps'),unapp=v('r-unapp')||'0 Hours 0 Minutes',charge=v('r-charge');
    const courtDate=v('r-court-date'),courtRoom=v('r-court-room'),courtMethod=v('r-court-method');
    const court=fmtCourtText(courtDate,courtRoom,courtMethod);
    const nextDate=v('r-next-date'),nextInfo=v('r-next-info'),extra=v('r-notes');
    const policeDetail=v('r-police-detail'),victimDetail=v('r-victim-detail');
    const policeText=police==='yes'?('police contact'+(policeDetail?' ('+policeDetail+')':' (see notes)')):'no police contact';
    const addrText=addr==='yes'?'a change in address (see notes)':'no change in address';
    const phoneText=phone==='yes'?'a change in phone number (see notes)':'no change in phone number';
    const victimText=victim==='yes'?('contact with an alleged victim/potential witness'+(victimDetail?' ('+victimDetail+')':' (see notes)')):'no contact with any alleged victim/potential witnesses';
    const courtLine=court?'\n'+p('ref')+' was informed to appear in court on '+court+'.':'';
    const nextDateFmt=nextDate?fmtDate(nextDate):'[date]';
    note=supLine+'\n\nCurrent address: '+(c.address||'[address]')+'\n\nCurrent phone: '+(c.phone||'[phone]')+'\n\n'+fullName+' reported '+reportedPhrase(method)+' on '+(date||'[date]')+' for '+p('pos')+' weekly meeting to confirm '+p('pos')+' status. Client reported '+policeText+', '+addrText+', '+phoneText+' and reported '+victimText+'.\n\nEM reports were reviewed from '+(emPeriod||'[period]')+'; '+p('sub')+' has been '+(gps==='compliant'?'compliant with GPS':'non-compliant — see notes')+(charge?' ('+charge+')':'')+'.'+courtLine+'\n\n'+p('ref')+' will report, '+(nextInfo||nextMethodForClient(c))+', for '+p('pos')+' next weekly meeting on '+nextDateFmt+'.\n\nTotal Unapproved & Unknown Time for Entire Placement = '+unapp+(extra?'\n\nScheduled Events:\n'+extra:'');
  }else if(type==='cam'){
    const date=vd('s-date'),method=v('s-method'),police=v('s-police'),addr=v('s-addr'),phone=v('s-phone'),victim=v('s-victim');
    const dlPeriod=v('s-dl-period'),dlResult=v('s-dl-result'),alertDetail=v('s-alert-detail');
    const gpsPeriod=v('s-gps-period'),gps=v('s-gps');
    const courtDate=v('s-court-date'),courtRoom=v('s-court-room'),courtMethod=v('s-court-method');
    const court=fmtCourtText(courtDate,courtRoom,courtMethod);
    const nextDate=v('s-next-date'),nextInfo=v('s-next-info'),extra=v('s-notes');
    const policeDetail=v('s-police-detail'),victimDetail=v('s-victim-detail');
    const policeText=police==='yes'?('police contact'+(policeDetail?' ('+policeDetail+')':' (see notes)')):'no police contact';
    const addrText=addr==='yes'?'a change in address (see notes)':'no change in address';
    const phoneText=phone==='yes'?'a change in phone number (see notes)':'no change in phone number';
    const victimText=victim==='yes'?('contact with an alleged victim/potential witness'+(victimDetail?' ('+victimDetail+')':' (see notes)')):'no contact with any alleged victim/potential witnesses';
    const camResult=dlResult==='alert'?'ALERT(S) NOTED — '+(alertDetail||'see notes'):'no alerts detected';
    const gpsLine=gpsPeriod&&gps!=='na'?'\nGPS EM reports reviewed from '+gpsPeriod+': '+p('sub')+' has been '+(gps==='compliant'?'compliant':'non-compliant — see notes')+'.':'';
    const courtLine=court?'\n'+p('ref')+' was informed to appear in court on '+court+'.':'';
    const nextDateFmt=nextDate?fmtDate(nextDate):'[date]';
    note=supLine+'\n\nCurrent address: '+(c.address||'[address]')+'\n\nCurrent phone: '+(c.phone||'[phone]')+'\n\n'+fullName+' reported '+reportedPhrase(method)+' on '+(date||'[date]')+' for '+p('pos')+' weekly meeting. Client reported '+policeText+', '+addrText+', '+phoneText+' and reported '+victimText+'.\n\nCAM download reviewed for '+(dlPeriod||'[period]')+': '+camResult+'.'+gpsLine+courtLine+'\n\n'+p('ref')+' will report '+(nextInfo||nextMethodForClient(c))+' for '+p('pos')+' next weekly meeting on '+nextDateFmt+'.'+(extra?'\n\n'+extra:'');
  }
  // Violation follow-up: fold in outcomes recorded for THIS visit (discussed today), so the
  // CMS note itself documents how each was addressed. Ones still unresolved stay out of
  // the note text — they show as a warning below and gate copy/schedule-advance instead.
  const nameKeyV=(c.last||'')+', '+(c.first||'');
  const resolvedTodayV=alerts.filter(a=>(a.clientId===c.id||a.clientName===nameKeyV)&&a.discussed&&a.discussedDate===todayISO()&&(a.discussedOutcome||'').trim());
  if(resolvedTodayV.length){
    note+='\n\n'+resolvedTodayV.map(a=>{
      const label=a.type||a.typeOther||ALERT_CAT_BEHAVIOR[a.cat]||'violation';
      return 'Regarding the '+label+' alert on '+fmtDateShort(a.date)+': '+a.discussedOutcome.trim().replace(/\.?\s*$/,'.');
    }).join('\n\n');
  }
  const openV=clientOpenViolations(c);
  document.getElementById('note-text').textContent=note.trim();
  // Placeholder + violation-followup checks — warn when unfilled fields leaked into the
  // note as [tokens], or an open violation still needs an outcome recorded.
  const phLeft=(note.match(/\[[^\]\n]+\]/g)||[]).filter((x,i,arr)=>arr.indexOf(x)===i);
  const phWarn=document.getElementById('note-placeholder-warn');
  if(phWarn){
    const warnMsgs=[];
    if(phLeft.length)warnMsgs.push('<strong>'+phLeft.length+' field'+(phLeft.length>1?'s':'')+' missing</strong> \u2014 this note still contains '+esc(phLeft.join(', '))+'. Fill the matching field'+(phLeft.length>1?'s':'')+' above and click Generate note again.');
    if(openV.length)warnMsgs.push('<strong>'+openV.length+' violation'+(openV.length>1?'s':'')+' unresolved</strong> \u2014 record the outcome and check "Discussed with client" below, then click Generate note again.');
    if(warnMsgs.length){phWarn.style.display='block';phWarn.innerHTML='<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> '+warnMsgs.join('<br>');}
    else phWarn.style.display='none';
  }
  document.getElementById('note-output').style.display='';
  document.getElementById('note-output').scrollIntoView({behavior:'smooth',block:'nearest'});
  // Show "Log as Reported" bar + CMS checklist only for initial intake notes
  const logBar=document.getElementById('log-reported-bar');
  if(logBar)logBar.style.display=(type==='initial')?'block':'none';
  if(type==='initial'){
    ['log-chk-em','log-chk-caseworker','log-chk-packet','log-chk-uds'].forEach(cid=>{const el=document.getElementById(cid);if(el)el.checked=false;});
    const udsRow=document.getElementById('log-chk-uds-row');
    if(udsRow)udsRow.style.display=(c&&c.uds)?'':'none';
    updateLogReportedGate();
  }

  maybeShowContactUpdate(c,type);

  // Auto-advance schedule for weekly check-ins (not initial intake) — held back if this
  // client still has an unresolved violation; the note text above already explains why.
  if(type!=='initial'&&openV.length){
    toast('Schedule not advanced — resolve '+openV.length+' violation follow-up item'+(openV.length>1?'s':'')+' below first.');
  }else if(type!=='initial'){
    let nextDate='';
    if(type==='weekly')nextDate=v('w-next-date');
    else if(type==='restricted')nextDate=v('r-next-date');
    else if(type==='cam')nextDate=v('s-next-date');
    if(nextDate){
      if(c.sup==='MED')c.medPhase=((c.medPhase||0)+1)%2;
      c.reportDueDate=nextDate;
      c.missedReport=false;
      c.reengage=undefined; // they actually reported — back to the normal feed
      c.missedNote='';
      c.missedSince=null;
      c.needsActionReport=undefined;c.actionReportSent=false;c.actionReportSentDate=null;c.courtNotified=false;c.courtNotifiedDate=null;
      c.nextReport=fmtDate(nextDate);
      save();syncFtrFromMissed(c);renderRoster();renderDash();
      repLogMark(c,true,'note'); // shared week-check log \u2014 a generated weekly note counts as reported
      if(document.getElementById('panel-calendar').classList.contains('active'))renderCalendar();
      toast(c.last+' \u2014 schedule advanced to '+fmtDate(nextDate));
    }
  }
}
async function copyNote(btn){
  const c=noteClientLookup(gv('note-client'));
  const openV=c?clientOpenViolations(c):[];
  if(openV.length){notify('Resolve the violation follow-up below — record an outcome and check "Discussed with client" for '+openV.length+' violation'+(openV.length>1?'s':'')+' — before copying this note.');return;}
  const noteText=document.getElementById('note-text').textContent;
  const phLeft=(noteText.match(/\[[^\]\n]+\]/g)||[]).filter((x,i,arr)=>arr.indexOf(x)===i);
  if(phLeft.length&&!(await confirmDialog({title:'Unfilled placeholders',body:'This note still contains '+phLeft.length+' unfilled placeholder'+(phLeft.length>1?'s':'')+': '+phLeft.join(', ')+'\n\nCopy anyway?',confirmLabel:'Copy anyway',cancelLabel:'Go back'})))return;
  navigator.clipboard.writeText(noteText).then(()=>{btn.textContent='Copied!';setTimeout(()=>btn.textContent='Copy to clipboard',2000);});
}
function clearNoteForm(){
  document.getElementById('note-output').style.display='none';
  const cu=document.getElementById('contact-update-output');if(cu)cu.style.display='none';
  document.querySelectorAll('#panel-notes input, #panel-notes textarea').forEach(el=>el.value='');
  document.querySelectorAll('#panel-notes select').forEach(el=>el.selectedIndex=0);
  LOG_REPORTED_CHECKLIST.forEach(cid=>{const el=document.getElementById(cid);if(el)el.checked=false;});
  updateLogReportedGate();
  noteIntakeRec=null;noteIntakeIid=null; // drop any half-run for-owner intake context
  populateNoteClients();
  onNoteClientChange();
  onNoteTypeChange();
}
function openQuickEditFromNote(){
  const id=document.getElementById('note-client').value;
  if(id)openQuickEdit(id);
}
function copyContactEmail(btn){
  const t=document.getElementById('cu-email-text').value;
  const done=()=>{const o=btn.textContent;btn.textContent='Copied!';setTimeout(()=>btn.textContent=o,2000);};
  if(navigator.clipboard)navigator.clipboard.writeText(t).then(done);
  else{const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();done();}
}
function openContactEmailOutlook(){
  const subj=document.getElementById('cu-subject').textContent;
  const body=document.getElementById('cu-email-text').value;
  launchMailto(EMAIL_TO,subj,body);
}
function maybeShowContactUpdate(c,type){
  const box=document.getElementById('contact-update-output');
  if(!box)return;
  if(type==='initial'){box.style.display='none';return;}
  const pre=type==='weekly'?'w':type==='restricted'?'r':'s';
  const g=id=>{const el=document.getElementById(id);return el?el.value.trim():'';};
  const police=g(pre+'-police')==='yes';
  const victim=g(pre+'-victim')==='yes';
  const addrChanged=g(pre+'-addr')==='yes';
  const phoneChanged=g(pre+'-phone')==='yes';
  const newPhone=g(pre+'-new-phone');
  const newAddr=g(pre+'-new-addr');
  const policeDetail=g(pre+'-police-detail');
  const victimDetail=g(pre+'-victim-detail');
  // Persist any reported profile updates to the client record
  let persisted=false;
  if(newPhone){c.phone=newPhone;persisted=true;}
  if(newAddr){c.address=newAddr;persisted=true;}
  if(persisted){save();renderRoster();renderDash();populateNoteClients();}
  const lines=[];
  if(newPhone)lines.push('- New phone number: '+newPhone+'.');
  else if(phoneChanged)lines.push('- Reported a change in phone number.');
  if(newAddr)lines.push('- New address: '+newAddr+'.');
  else if(addrChanged)lines.push('- Reported a change in address.');
  if(policeDetail)lines.push('- Police contact: '+policeDetail+'.');
  else if(police)lines.push('- Reported police contact.');
  if(victimDetail)lines.push('- Victim/witness contact: '+victimDetail+'.');
  else if(victim)lines.push('- Reported contact with an alleged victim or potential witness.');
  if(!lines.length){box.style.display='none';return;}
  const rawMeetingDate=g(pre+'-date');const meetingDate=isValidISODate(rawMeetingDate)?fmtDate(rawMeetingDate):(rawMeetingDate||fmtDate(todayISO()));
  const caseLabel=c.caseNum?' ('+c.caseNum+')':'';
  const full=(c.hon?c.hon+' ':'')+c.first+' '+c.last;
  const subject='Pretrial Update — '+c.last+', '+c.first+caseLabel+' — '+meetingDate;
  const body='Pretrial client '+full+caseLabel+' reported the following update(s) during '+pro(c.gender,'pos')+' supervision meeting on '+meetingDate+':\n\n'+lines.join('\n');
  document.getElementById('cu-subject').textContent=subject;
  document.getElementById('cu-email-text').value=body;
  box.style.display='block';
}
function clearPrForm(){
  document.getElementById('pr-client').selectedIndex=0;
  document.getElementById('pr-month').value='';
  document.getElementById('pr-status').selectedIndex=0;
  document.getElementById('pr-honorific').selectedIndex=0;
  document.getElementById('pr-entry').value='';
  document.getElementById('pr-fees').selectedIndex=0;
  document.getElementById('pr-phone').value=AGENCY_CONFIG.contactPhone;
  document.getElementById('pr-details').value='';
  document.getElementById('pr-details-wrap').style.display='none';
  document.getElementById('pr-output-card').style.display='none';
  document.getElementById('pr-summary-status').textContent='';
  prEdited=false;
  prStatusTouched=false;
  toast('Progress report form cleared');
}

// ── Initial Meeting Tracker ──
function initIM(){} // entry form removed — now handled via Generate Note + Meeting Roster

// ── Assign Modal (add client to roster as "failed" by default) ──
function openAssignModal(){
  document.getElementById('a-fn').value='';
  document.getElementById('a-ln').value='';
  document.getElementById('a-refId').value='';
  document.getElementById('a-case').value='';
  populateStaffSelect('a-monitor','');
  document.getElementById('a-officer').value='';
  document.getElementById('a-judge').value='';
  document.getElementById('a-suplvl').value='MIN';
  document.getElementById('a-uds').value='';
  document.getElementById('a-date').value=todayISO();
  document.getElementById('a-notes').value='';
  const saveBtn=document.querySelector('#assign-modal .btn.primary');
  saveBtn.textContent='Add to roster';saveBtn.onclick=saveAssignedClient;
  document.getElementById('assign-modal').classList.add('open');markModalOpened('assign-modal');
  setTimeout(()=>document.getElementById('a-fn')?.focus(),60);
}
function closeAssignModal(){document.getElementById('assign-modal').classList.remove('open');delete MODAL_SNAPSHOTS['assign-modal'];}
function saveAssignedClient(){
  const fn=document.getElementById('a-fn').value.trim();
  const ln=document.getElementById('a-ln').value.trim();
  if(!fn&&!ln){notify('Enter at least a first or last name.');return;}
  const aDate=document.getElementById('a-date').value;
  if(!isValidISODate(aDate)){notify('Enter a valid install date (YYYY-MM-DD) before saving.');document.getElementById('a-date').focus();return;}
  const client={
    id:Date.now(),
    date:aDate,
    installDate:aDate,
    fn,ln,
    refId:document.getElementById('a-refId').value.trim(),
    caseNum:document.getElementById('a-case').value.trim(),
    intake:aDate,
    next:'',type:'',
    monitor:document.getElementById('a-monitor').value.trim(),
    officer:document.getElementById('a-officer').value.trim(),
    judge:document.getElementById('a-judge').value.trim(),
    status:'failed',
    released:false,releasedDate:'',
    notes:document.getElementById('a-notes').value.trim(),
    obs:'',
    supLvl:document.getElementById('a-suplvl').value||'MIN',
    uds:document.getElementById('a-uds').value==='1'
  };
  imClients.push(client);
  imSave();renderIMRoster();resetPdfState();
  toast((fn||ln)+' added — will show as failed until initial note is generated');
  closeAssignModal();
}

// ── Log as Reported — called from Generate Note ──
const LOG_REPORTED_CHECKLIST=['log-chk-em','log-chk-caseworker','log-chk-packet','log-chk-uds'];
// v2.0: the UDS item only counts when its row is visible (i.e. the client requires drug screens)
function logReportedRequired(){
  return LOG_REPORTED_CHECKLIST.filter(cid=>{
    if(cid!=='log-chk-uds')return true;
    const row=document.getElementById('log-chk-uds-row');
    return row&&row.style.display!=='none';
  });
}
function updateLogReportedGate(){
  const allChecked=logReportedRequired().every(cid=>document.getElementById(cid)?.checked);
  const btn=document.getElementById('btn-log-reported');
  if(btn)btn.disabled=!allChecked;
  const msg=document.getElementById('log-reported-gate-msg');
  if(msg)msg.textContent=allChecked?'':'Check every step above to enable';
}
function logClientAsReported(){
  if(!logReportedRequired().every(cid=>document.getElementById(cid)?.checked)){notify('Please confirm every setup step above before logging this client as reported.');return;}
  const cid=document.getElementById('note-client').value;
  if(!cid){notify('No client selected.');return;}
  if(cid==='__intake__'){logIntakeAsReported();return;} // for-owner path — roster untouched
  const c=clients.find(x=>x.id===cid);if(!c)return;
  const openV=clientOpenViolations(c);
  if(openV.length){notify('Resolve the violation follow-up below — record an outcome and check "Discussed with client" for '+openV.length+' violation'+(openV.length>1?'s':'')+' — before logging this client as reported.');return;}
  const dateEl=document.getElementById('i-date');
  const date=(dateEl&&dateEl.value)||todayISO();
  const methodEl=document.getElementById('i-method');
  const method=(methodEl&&methodEl.value)||'in-person';
  const nextEl=document.getElementById('i-next-report');
  const nextDate=(nextEl&&nextEl.value)||'';
  const obs=document.getElementById('note-text').textContent||'';
  // Find in meeting roster by OHI or name
  let existing=null;
  if(c.cmsId)existing=imClients.find(x=>x.refId===c.cmsId);
  if(!existing)existing=imClients.find(x=>x.fn===c.first&&x.ln===c.last);
  if(existing){
    existing.status='reported';
    existing.installDate=existing.installDate||existing.date||date;
    existing.date=date;
    existing.type=method==='in-person'?'In Person':'Phone';
    existing.next=nextDate;
    existing.obs='';
    existing.released=false;existing.releasedDate='';
    existing.monitor=c.monitor||existing.monitor;
    existing.uds=!!c.uds;
    existing.officer=c.officer||existing.officer;
    existing.judge=c.judge||existing.judge;
    existing.supLvl=c.sup||existing.supLvl;
    autoCreateSupervisionClient(existing);
    toast(c.last+' — marked as reported');
  } else {
    const newRec={
      id:Date.now(),date,
      installDate:c.installDate||date,
      fn:c.first||'',ln:c.last||'',
      refId:c.cmsId||'',caseNum:c.caseNum||'',
      intake:date,next:nextDate,
      type:method==='in-person'?'In Person':'Phone',
      monitor:c.monitor||'',officer:c.officer||'',judge:c.judge||'',
      status:'reported',released:false,releasedDate:'',notes:'',obs:'',
      supLvl:c.sup||'MIN',uds:!!c.uds
    };
    imClients.push(newRec);
    autoCreateSupervisionClient(newRec);
    toast(c.last+' — logged as reported & supervision client created');
  }
  imSave();renderIMRoster();resetPdfState();
  intakeMarkDoneForClient(c); // v1.7: closes out any matching broadcast intake of mine
  const logBar=document.getElementById('log-reported-bar');
  if(logBar)logBar.style.display='none';
  LOG_REPORTED_CHECKLIST.forEach(cid=>{const el=document.getElementById(cid);if(el)el.checked=false;});
  updateLogReportedGate();
}

// v1.7 for-owner completion: flips the Meeting Roster entry to reported and marks the
// intake done — the conductor's caseload is never touched. The client shows "active" on
// the phone-caseload roster everywhere after the supervisor's snapshot merge + next publish.
function logIntakeAsReported(){
  const r=noteIntakeRec;
  if(!r){notify('No intake selected.');return;}
  const openV=clientOpenViolations({id:null,last:r.last,first:r.first});
  if(openV.length){notify('Resolve the violation follow-up below — record an outcome and check "Discussed with client" for '+openV.length+' violation'+(openV.length>1?'s':'')+' — before logging this intake as reported.');return;}
  const date=gv('i-date')||todayISO();
  const method=gv('i-method')||'in-person';
  const nextDate=gv('i-next-report')||'';
  let im=imClients.find(x=>(r.cmsId&&String(x.refId||'')===String(r.cmsId))||(syncNorm(x.fn)===syncNorm(r.first)&&syncNorm(x.ln)===syncNorm(r.last)));
  if(!im){
    im={id:Date.now(),date,installDate:(isValidISODate(r.installDate)?r.installDate:date),
      fn:String(r.first||''),ln:String(r.last||''),refId:String(r.cmsId||''),caseNum:String(r.caseNum||''),
      intake:date,next:'',type:'',monitor:phoneCaseloadOwnerName(),officer:String(r.officer||''),judge:String(r.judge||''),
      status:'failed',released:false,releasedDate:'',notes:'',obs:'',supLvl:['MIN','MED','MAX'].includes(r.sup)?r.sup:'MIN',forPhoneOwner:true};
    imClients.push(im);
  }
  im.status='reported';
  im.installDate=im.installDate||im.date||date;
  im.date=date;
  im.type=method==='in-person'?'In Person':'Phone';
  im.next=nextDate;
  im.obs='';im.released=false;im.releasedDate='';
  imSave();renderIMRoster();resetPdfState();
  if(noteIntakeIid)intakeMarkDone(noteIntakeIid);
  toast((im.ln||im.fn)+' — phone-caseload intake logged. Client calls in to '+phoneCaseloadOwnerName()+' from here on.');
  const logBar=document.getElementById('log-reported-bar');
  if(logBar)logBar.style.display='none';
  LOG_REPORTED_CHECKLIST.forEach(cid=>{const el=document.getElementById(cid);if(el)el.checked=false;});
  updateLogReportedGate();
  noteIntakeRec=null;noteIntakeIid=null;
  sv('note-client','');
  populateNoteClients();
}

function editIMClient(id){
  const c=imClients.find(x=>x.id===id);if(!c)return;
  document.getElementById('a-fn').value=c.fn||'';
  document.getElementById('a-ln').value=c.ln||'';
  document.getElementById('a-refId').value=c.refId||'';
  document.getElementById('a-case').value=c.caseNum||'';
  populateStaffSelect('a-monitor',c.monitor||'');
  document.getElementById('a-officer').value=c.officer||'';
  document.getElementById('a-judge').value=c.judge||'';
  document.getElementById('a-suplvl').value=c.supLvl||'MIN';
  document.getElementById('a-uds').value=c.uds?'1':'';
  document.getElementById('a-date').value=c.installDate||c.date||todayISO();
  document.getElementById('a-notes').value=c.notes||'';
  const saveBtn=document.querySelector('#assign-modal .btn.primary');
  saveBtn.textContent='Update client';
  saveBtn.onclick=function(){
    const eDate=document.getElementById('a-date').value;
    if(!isValidISODate(eDate)){notify('Enter a valid install date (YYYY-MM-DD) before saving.');document.getElementById('a-date').focus();return;}
    c.fn=document.getElementById('a-fn').value.trim();
    c.ln=document.getElementById('a-ln').value.trim();
    c.refId=document.getElementById('a-refId').value.trim();
    c.caseNum=document.getElementById('a-case').value.trim();
    c.monitor=document.getElementById('a-monitor').value.trim();
    c.officer=document.getElementById('a-officer').value.trim();
    c.judge=document.getElementById('a-judge').value.trim();
    c.supLvl=document.getElementById('a-suplvl').value||'MIN';
    c.uds=document.getElementById('a-uds').value==='1';
    c.installDate=eDate;c.intake=eDate;
    if(c.status!=='reported')c.date=eDate;
    c.notes=document.getElementById('a-notes').value.trim();
    // keep linked supervision client's install date in sync
    const link=clients.find(x=>(c.refId&&x.cmsId===c.refId)||(x.first===c.fn&&x.last===c.ln));
    if(link){link.installDate=eDate;link.uds=c.uds;save();}
    imSave();renderIMRoster();resetPdfState();
    toast('Client updated');closeAssignModal();
  };
  document.getElementById('assign-modal').classList.add('open');markModalOpened('assign-modal');
  setTimeout(()=>document.getElementById('a-fn')?.focus(),60);
}

function autoCreateSupervisionClient(im){
  // Skip if a supervision client with this CMS ID or name already exists
  // (v2.6.2: a matching pre-added INITIAL stub just sheds its pending flag)
  if(im.refId&&clients.some(c=>c.cmsId&&c.cmsId===im.refId)){
    const match=clients.find(c=>c.cmsId&&c.cmsId===im.refId);
    if(match&&match.initialPending){match.initialPending=false;match.iid=undefined;save();}
    toast('Supervision client already exists for CMS '+im.refId+' \u2014 not duplicated');
    return;
  }
  if(im.fn&&im.ln&&clients.some(c=>syncNorm(c.first)===syncNorm(im.fn)&&syncNorm(c.last)===syncNorm(im.ln))){
    const match=clients.find(c=>syncNorm(c.first)===syncNorm(im.fn)&&syncNorm(c.last)===syncNorm(im.ln));
    if(match&&match.initialPending){match.initialPending=false;match.iid=undefined;save();}
    toast('Supervision client already exists for '+(im.fn||'')+' '+(im.ln||'')+' \u2014 not duplicated');
    return;
  }
  // For MIN clients, override monitor to the configured phone-caseload owner.
  const monitor=im.supLvl==='MIN'?phoneCaseloadOwnerName():(im.monitor||'');
  // Calculate first report due date as 7 days from intake
  let firstDue='';
  if(im.next){firstDue=im.next;}
  else if(im.intake){const d=new Date(im.intake+'T12:00:00');d.setDate(d.getDate()+7);firstDue=isoOf(d);}
  const newClient={
    id:uid(),
    hon:'Mr.',
    first:im.fn||'',
    last:im.ln||'',
    gender:'M',
    sup:im.supLvl||'MIN',
    em:'NONE',
    uds:!!im.uds,
    cmsId:im.refId||'',
    caseNum:im.caseNum||'',
    installDate:im.installDate||im.date||'',
    conditions:'',
    excl:'',
    address:'',
    phone:'',
    employment:'',
    nextReport:firstDue?fmtDate(firstDue):'',
    reportDueDate:firstDue,
    reportTime:'',
    courtDate:'',
    courtRoom:'',
    courtMethod:'in person',
    court:'',
    nocontact:'',
    missedReport:false,
    missedNote:'',
    medPhase:0,
    monitor:monitor,
    officer:im.officer||'',
    judge:im.judge||''
  };
  clients.push(newClient);
  save();renderRoster();renderDash();populateNoteClients();
  const monitorMsg=im.supLvl==='MIN'?' \u2014 assigned to '+phoneCaseloadOwnerName():'';
  toast('Supervision client created for '+(im.fn||im.ln)+monitorMsg);
}
function deleteIMClient(id){const idx=imClients.findIndex(c=>c.id===id);if(idx<0)return;const item=imClients[idx];imClients.splice(idx,1);imSave();renderIMRoster();resetPdfState();updateNavBadges();toastUndo(item.ln+', '+item.fn+' removed',{kind:'im',idx,item});}
async function clearIMRoster(){
  const keep=imClients.filter(c=>c.status==='failed'&&!c.released);
  const removing=imClients.length-keep.length;
  if(!removing){if(!(await confirmDialog({title:'Clear the roster?',body:'No reported or released clients to clear. The roster only has active failed-to-report clients, which are kept so they can be flagged weekly. Clear them anyway?',confirmLabel:'Clear all',danger:true})))return;imClients=[];}
  else{if(!(await confirmDialog({title:'Clear '+removing+' record(s)?',body:'Clear '+removing+' reported/released client(s). '+keep.length+' active failed-to-report client(s) will stay on the roster for weekly follow-up.',confirmLabel:'Clear',danger:true})))return;imClients=keep;}
  imSave();renderIMRoster();resetPdfState();toast('Roster cleared');
}
function weeksOutstanding(c){
  const base=c.installDate||c.date;
  if(!isValidISODate(base))return 1;
  const d0=new Date(base+'T12:00:00'),now=new Date(todayISO()+'T12:00:00');
  return Math.max(1,Math.floor((now-d0)/(7*86400000))+1);
}
async function markIMReleased(id){
  const c=imClients.find(x=>x.id===id);if(!c)return;
  if(!(await confirmDialog({title:'Mark released?',body:'Mark '+(c.fn||'')+' '+(c.ln||'')+' as released? They will stop appearing as a weekly failed-to-report flag.',confirmLabel:'Mark released'})))return;
  c.released=true;c.releasedDate=todayISO();
  imSave();renderIMRoster();updateNavBadges();
  toast((c.ln||c.fn)+' — marked released');
}
// v2.8.1: compact one-line-per-client list — the metrics tiles and big cards are gone,
// the intake pipeline itself lives on Start of Day. Failures sort first.
function renderIMRoster(){
  const list=document.getElementById('im-roster-list');if(!list)return;
  const rep=imClients.filter(c=>c.status==='reported'&&!c.released&&!c.fromMissed);
  const fail=imClients.filter(c=>c.status==='failed'&&!c.released&&!c.fromMissed);
  if(!rep.length&&!fail.length){list.innerHTML='<div style="font-size:13px;color:var(--muted);padding:2px 0 6px">No initial meetings on the books. Intakes arrive via Start of Day — use "+ Manual initial entry" above only as a fallback.</div>';updateNavBadges();return;}
  const row=c=>{
    const wk=c.status==='failed'?weeksOutstanding(c):0;
    const installLbl=isValidISODate(c.installDate)?fmtDate(c.installDate):(isValidISODate(c.date)?fmtDate(c.date):'⚠ not set — click Edit');
    const notes=c.status==='reported'?c.obs:c.notes;
    return '<div class="sync-row" data-imcid="'+esc(c.id)+'"><div class="sync-row-main"><div class="sync-row-name">'+esc(c.fn)+' '+esc(c.ln)+' <span class="badge badge-'+c.status+'">'+(c.status==='reported'?'Reported':'Failed to report')+'</span>'+(wk>1?' <span class="badge" style="background:var(--amber-strong);color:var(--on-accent)">Week '+wk+'</span>':'')+udsChip(c)+'</div>'
      +'<div class="sync-row-sub">OHI '+esc(c.refId||'—')+' · '+esc(c.caseNum||'—')+' · installed '+installLbl+' · monitor '+esc(c.monitor||'—')+(c.status==='reported'&&c.next?' · next '+fmtDate(c.next):'')+'</div>'
      +(c.status==='failed'&&notes?'<div class="sync-row-sub" style="color:var(--amber-ink)">Attempts: '+esc(notes)+'</div>':'')+'</div>'
      +'<div style="display:flex;gap:6px;flex-shrink:0"><button class="btn sm" onclick="editIMClient('+c.id+')">Edit</button>'+(c.status==='failed'?'<button class="btn sm" onclick="markIMReleased('+c.id+')">Released</button>':'')+'<button class="btn sm danger" onclick="deleteIMClient('+c.id+')">Remove</button></div></div>';
  };
  list.innerHTML=[...fail,...rep].map(row).join('');
  updateNavBadges();
}
// ── v2.8.1 End of Day: before-you-leave report check ──
// Union of the schedule and today's status map — marking a client reported advances
// their due date past today, so the logged set has to come from the daily log.
function renderEndDayCheck(){
  const box=document.getElementById('endday-check');if(!box)return;
  const today=todayISO();
  let st={};try{st=JSON.parse(LS.getItem('daily_'+today)||'{}');}catch(e){}
  const sc=scopedClients();
  const reported=sc.filter(c=>st[c.id]==='reported');
  const missed=sc.filter(c=>st[c.id]==='missed');
  const unlogged=sc.filter(c=>c.reportDueDate===today&&!isNonReporting(c)&&!st[c.id]);
  let h='<div class="card"><div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin-bottom:8px">Before you leave — today’s report log</div>';
  h+='<div style="display:flex;gap:14px;flex-wrap:wrap;font-size:13px;margin-bottom:'+(unlogged.length?'10px':'2px')+'">'
    +'<span><strong style="color:var(--green-ink)">'+reported.length+'</strong> reported</span>'
    +'<span><strong style="color:var(--red-ink)">'+missed.length+'</strong> missed</span>'
    +'<span><strong style="color:'+(unlogged.length?'var(--amber-strong)':'var(--muted)')+'">'+unlogged.length+'</strong> not logged</span></div>';
  if(!unlogged.length){
    h+='<div style="font-size:13px;color:var(--green-ink)">Everything scheduled today is logged — you’re clear.</div>';
  }else{
    h+=unlogged.map(c=>{
      const m=nextMethodForClient(c);
      return '<div class="sync-row"><div class="sync-row-main"><div class="sync-row-name">'+esc(c.last)+', '+esc(c.first)+' '+supBadge(c.sup)+udsChip(c)+'</div>'
        +'<div class="sync-row-sub">'+m+(c.reportTime&&/^\d{2}:\d{2}$/.test(c.reportTime)?' · '+fmtTime12(c.reportTime):'')+(c.phone?' · '+esc(c.phone):'')+'</div></div>'
        +'<div style="display:flex;gap:6px;flex-shrink:0"><button class="btn sm primary" onclick="endDayAction(\''+esc(c.id)+'\',\'reported\')">Reported</button><button class="btn sm" onclick="endDayAction(\''+esc(c.id)+'\',\'missed\')">Missed</button></div></div>';
    }).join('');
    h+='<div style="font-size:12px;color:var(--muted);margin-top:6px">Same buttons as Today’s Roster — logging here advances the schedule and feeds the Friday week check.</div>';
  }
  h+='</div>';
  box.innerHTML=h;
}
async function endDayAction(cid,action){await dailyAction(cid,action);renderEndDayCheck();}

// ── Email / PDF ──
function buildTeamEmailBody(){
  const rep=imClients.filter(c=>c.status==='reported'&&!c.released&&!c.fromMissed);
  const fail=imClients.filter(c=>c.status==='failed'&&!c.released&&!c.fromMissed);
  const dates=[...new Set(imClients.map(c=>c.date).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')))].sort();
  const lbl=dates.length?dates.map(d=>{const[y,m,dy]=d.split('-');return m+'-'+dy;}).join(', '):fmtMonthDay(todayISO());
  let body='The following reported today, '+lbl+', for their initial meeting:\n\n';
  if(!rep.length)body+='(none)\n';else rep.forEach(c=>{body+=c.fn+' '+c.ln+' '+c.caseNum+'\n';});
  body+='\nThe following failed to report:\n\n';
  if(!fail.length)body+='(none)\n';else fail.forEach(c=>{body+=c.fn+' '+c.ln+' '+c.caseNum+'\n';});
  return body;
}
function buildSupervisorEmailBody(){
  const fail=imClients.filter(c=>c.status==='failed'&&!c.released&&!c.fromMissed);
  const dates=[...new Set(imClients.map(c=>c.date).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')))].sort();
  const lbl=dates.length?dates.map(d=>{const[y,m,dy]=d.split('-');return m+'-'+dy;}).join(', '):fmtMonthDay(todayISO());
  let body='Failed-to-report initial meetings — '+lbl+'\n\n';
  if(!fail.length){body+='No failures to report today.\n';return body;}
  fail.forEach((c,i)=>{
    body+=(i+1)+'. '+c.fn+' '+c.ln+'\n';
    body+='   CMS ID: '+(c.refId||'(not provided)')+'\n';
    body+='   Case #: '+(c.caseNum||'(not provided)')+'\n';
    body+='   Contact attempts / notes:\n';
    if(c.notes&&c.notes.trim()){
      // Indent each line of the notes
      c.notes.split('\n').forEach(line=>{body+='     '+line+'\n';});
    } else {
      body+='     (none recorded)\n';
    }
    body+='\n';
  });
  return body;
}
function buildEmailSubject(kind){
  const dates=[...new Set(imClients.map(c=>c.date))].sort();
  const lbl=dates.length?dates.map(d=>{const[y,m,dy]=d.split('-');return m+'-'+dy;}).join(', '):'';
  if(kind==='sup')return lbl?lbl+' Failed-to-Report Details':'Failed-to-Report Details';
  return lbl?lbl+' Initial Meetings':'Initial Meetings';
}
function buildEmailPreview(){
  const teamEl=document.getElementById('email-body-team');
  if(teamEl)teamEl.textContent=buildTeamEmailBody();
  const supEl=document.getElementById('email-body-sup');
  const supBlock=document.getElementById('supervisor-email-block');
  const failures=imClients.filter(c=>c.status==='failed'&&!c.released);
  if(failures.length>0){
    if(supBlock)supBlock.style.display='';
    if(supEl)supEl.textContent=buildSupervisorEmailBody();
  } else {
    if(supBlock)supBlock.style.display='none';
  }
}
function launchEmail(kind){
  if(kind==='sup')launchMailto(AGENCY_CONFIG.emReferralEmail,buildEmailSubject(kind),buildSupervisorEmailBody());
  else launchMailto(EMAIL_TO,buildEmailSubject(kind),buildTeamEmailBody());
}
function copyEmail(kind,btn){
  const elId=kind==='sup'?'email-body-sup':'email-body-team';
  const text=document.getElementById(elId).textContent;
  const done=()=>{btn.textContent='Copied!';setTimeout(()=>btn.textContent='Copy text',2000);};
  if(navigator.clipboard)navigator.clipboard.writeText(text).then(done);
  else{const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();done();}
}
function resetPdfState(){pdfDownloaded=false;document.getElementById('pdf-ready').classList.remove('show');}
function buildFilename(c){const fi=c.fn?c.fn.trim()[0].toUpperCase()+'.':'';const ln=c.ln?c.ln.trim():'Unknown';const oi=c.officer?c.officer.trim().split(/\s+/).map(w=>w[0].toUpperCase()).join(''):'';return[fi+' '+ln,oi].filter(Boolean).join(' ')+'.pdf';}
function wrapLines(text,maxChars){if(!text)return[];const words=text.split(/\s+/);const lines=[];let line='';words.forEach(w=>{if((line+' '+w).trim().length>maxChars){lines.push(line.trim());line=w;}else line=(line+' '+w).trim();});if(line)lines.push(line);return lines;}
function b64ToBytes(b64){const bin=atob(b64);const bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);return bytes;}
function downloadBlob(bytes,filename){const blob=new Blob([bytes],{type:'application/pdf'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},1000);}

const FORM_B64='JVBERi0xLjYNJeLjz9MNCjYzIDAgb2JqDTw8L0xpbmVhcml6ZWQgMS9MIDE0ODk0Ny9PIDY1L0UgMTQxNDE0L04gMS9UIDE0ODYyOC9IIFsgNjAzIDI0OF0+Pg1lbmRvYmoNICAgICAgICAgICAgICAgDQo5NyAwIG9iag08PC9EZWNvZGVQYXJtczw8L0NvbHVtbnMgNS9QcmVkaWN0b3IgMTI+Pi9GaWx0ZXIvRmxhdGVEZWNvZGUvSURbPEJGNzgxNEM2NTU3OEYzNDM4NTM4QkZGNDkzQzJDMkU4PjwyMjgxQ0EwQUVDRDUwNDRBODk0Q0YzOUQzMTMxREQ4Rj5dL0luZGV4WzYzIDc3XS9JbmZvIDYyIDAgUi9MZW5ndGggMTIyL1ByZXYgMTQ4NjI5L1Jvb3QgNjQgMCBSL1NpemUgMTQwL1R5cGUvWFJlZi9XWzEgMyAxXT4+c3RyZWFtDQpo3mJiZGAQYGBiYGB2BpEMS0EkIxOYPAcimQLB4lfA7BAwex9YFkLuRZBQ8d0Y4hCRXUiyu7CLu+aDSHYesEgUiEy8Bba3Caw+GEgy2t0EyxqDyGYbMPsdSHx+LZD8d+snAxPQRw/B6kH+GDHkfwYmthsAAQYA8Ggb+Q0KZW5kc3RyZWFtDWVuZG9iag1zdGFydHhyZWYNCjANCiUlRU9GDQogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIA0KMTM5IDAgb2JqDTw8L0MgMTc3L0ZpbHRlci9GbGF0ZURlY29kZS9JIDE5OS9MZW5ndGggMTU0L1MgNDcvViAxNDI+PnN0cmVhbQ0KaN5iYGBQYGBgZgACJpU8BlTACsQsDBwLYPyODiDByMCkDlII1MagCBYOZhBgWM9QzfCPoZGRkSEbCLOAMJshA0xnMKQjsKsM204G9sR2Rn0GBts2hgeNLxlnz9NinAFUBwVMDEwa2mBrGJhBtAgD6wIXI7/A5jvXdD0dzwQwgFzLpB0GUcKmDHcsGwOTUxZElNEYIMAAzNAcLg0KZW5kc3RyZWFtDWVuZG9iag02NCAwIG9iag08PC9BY3JvRm9ybSA5OCAwIFIvTGFuZyj+/wBFAE4ALQBVAFMpL01hcmtJbmZvPDwvTWFya2VkIHRydWU+Pi9NZXRhZGF0YSA0IDAgUi9QYWdlTGF5b3V0L09uZUNvbHVtbi9QYWdlcyA2MSAwIFIvU3RydWN0VHJlZVJvb3QgMTUgMCBSL1R5cGUvQ2F0YWxvZz4+DWVuZG9iag02NSAwIG9iag08PC9Bbm5vdHMgOTkgMCBSL0NvbnRlbnRzIDg2IDAgUi9Dcm9wQm94WzAuMCAwLjAgNjEyLjAgNzkyLjBdL01lZGlhQm94WzAuMCAwLjAgNjEyLjAgNzkyLjBdL1BhcmVudCA2MSAwIFIvUmVzb3VyY2VzPDwvRm9udDw8L0MyXzAgMTI1IDAgUi9DMl8xIDEzMCAwIFIvVFQwIDEzMiAwIFIvVFQxIDEzNCAwIFI+Pi9Qcm9jU2V0Wy9QREYvVGV4dF0+Pi9Sb3RhdGUgMC9TdHJ1Y3RQYXJlbnRzIDAvVGFicy9XL1R5cGUvUGFnZT4+DWVuZG9iag02NiAwIG9iag08PC9CQm94WzAuMCAwLjAgMTIuNzI3NiAxMy4xMzMyXS9Gb3JtVHlwZSAxL0xlbmd0aCAyOS9NYXRyaXhbMS4wIDAuMCAwLjAgMS4wIDAuMCAwLjBdL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERl0+Pi9TdWJ0eXBlL0Zvcm0vVHlwZS9YT2JqZWN0Pj5zdHJlYW0NCjEgZwowIDAgMTIuNzI3NiAxMy4xMzMyIHJlCmYKDQplbmRzdHJlYW0NZW5kb2JqDTY3IDAgb2JqDTw8L0JCb3hbMC4wIDAuMCAxMi43Mjc2IDEzLjEzMzJdL0ZpbHRlci9GbGF0ZURlY29kZS9Gb3JtVHlwZSAxL0xlbmd0aCAxMTMvTWF0cml4WzEuMCAwLjAgMC4wIDEuMCAwLjAgMC4wXS9SZXNvdXJjZXM8PC9Gb250PDwvWmFEYiAxMDEgMCBSPj4vUHJvY1NldFsvUERGL1RleHRdPj4vU3VidHlwZS9Gb3JtL1R5cGUvWE9iamVjdD4+c3RyZWFtDQpIiTyNMQrCUBBE+znFlNqsf3eTLGlD7GyEBSFdRBOwEPT+Rb4iMs1jHsMoVxQWqklYdFQXdTe+71jwgrKm/JT+1QXPuloxJA7TPF7ZSxNqzAUm3kZLF+9KMG/oRe1Dp+9PLXbNnvnAMXHGJsAAbA4Z5A0KZW5kc3RyZWFtDWVuZG9iag02OCAwIG9iag08PC9CQm94WzAuMCAwLjAgMTIuNzI3NiAxMy4xMzMyXS9Gb3JtVHlwZSAxL0xlbmd0aCAzNS9NYXRyaXhbMS4wIDAuMCAwLjAgMS4wIDAuMCAwLjBdL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERl0+Pi9TdWJ0eXBlL0Zvcm0vVHlwZS9YT2JqZWN0Pj5zdHJlYW0NCjAuNzUyOTMgZwowIDAgMTIuNzI3NiAxMy4xMzMyIHJlCmYKDQplbmRzdHJlYW0NZW5kb2JqDTY5IDAgb2JqDTw8L0JCb3hbMC4wIDAuMCAxMi43Mjc2IDEzLjEzMzJdL0ZpbHRlci9GbGF0ZURlY29kZS9Gb3JtVHlwZSAxL0xlbmd0aCAxMTYvTWF0cml4WzEuMCAwLjAgMC4wIDEuMCAwLjAgMC4wXS9SZXNvdXJjZXM8PC9Gb250PDwvWmFEYiAxMDEgMCBSPj4vUHJvY1NldFsvUERGL1RleHRdPj4vU3VidHlwZS9Gb3JtL1R5cGUvWE9iamVjdD4+c3RyZWFtDQpIiTyNuwoCQRRD+3xFSm2u97Gzl2kX7WyEAcFO0V2wEPT/C0cRSXPIIUQli9fgAqXSXNJzpIVYhPN1w4wnjD36U/ZXRzz6asHUsDmdtxdWGdKcbYZLlCwMiVGT7Yoq5h/af396sRrWbHfsGg54CzAACoobGw0KZW5kc3RyZWFtDWVuZG9iag03MCAwIG9iag08PC9CQm94WzAuMCAwLjAgMTk1LjIxOSAxNi44Njk5XS9Gb3JtVHlwZSAxL0xlbmd0aCAxMy9NYXRyaXhbMS4wIDAuMCAwLjAgMS4wIDAuMCAwLjBdL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERl0+Pi9TdWJ0eXBlL0Zvcm0vVHlwZS9YT2JqZWN0Pj5zdHJlYW0NCi9UeCBCTUMgCkVNQwoNCmVuZHN0cmVhbQ1lbmRvYmoNNzEgMCBvYmoNPDwvQkJveFswLjAgMC4wIDE3NS4xMjEgMTYuODY5OV0vRm9ybVR5cGUgMS9MZW5ndGggMTMvTWF0cml4WzEuMCAwLjAgMC4wIDEuMCAwLjAgMC4wXS9SZXNvdXJjZXM8PC9Qcm9jU2V0Wy9QREZdPj4vU3VidHlwZS9Gb3JtL1R5cGUvWE9iamVjdD4+c3RyZWFtDQovVHggQk1DIApFTUMKDQplbmRzdHJlYW0NZW5kb2JqDTcyIDAgb2JqDTw8L0JCb3hbMC4wIDAuMCAxODUuNDcgMTguMDg2NV0vRm9ybVR5cGUgMS9MZW5ndGggMTMvTWF0cml4WzEuMCAwLjAgMC4wIDEuMCAwLjAgMC4wXS9SZXNvdXJjZXM8PC9Qcm9jU2V0Wy9QREZdPj4vU3VidHlwZS9Gb3JtL1R5cGUvWE9iamVjdD4+c3RyZWFtDQovVHggQk1DIApFTUMKDQplbmRzdHJlYW0NZW5kb2JqDTczIDAgb2JqDTw8L0JCb3hbMC4wIDAuMCA4Mi41MDk5IDE0Ljg0Ml0vRm9ybVR5cGUgMS9MZW5ndGggMTMvTWF0cml4WzEuMCAwLjAgMC4wIDEuMCAwLjAgMC4wXS9SZXNvdXJjZXM8PC9Qcm9jU2V0Wy9QREZdPj4vU3VidHlwZS9Gb3JtL1R5cGUvWE9iamVjdD4+c3RyZWFtDQovVHggQk1DIApFTUMKDQplbmRzdHJlYW0NZW5kb2JqDTc0IDAgb2JqDTw8L0JCb3hbMC4wIDAuMCA4NC4xNzc3IDE1LjY1MzJdL0Zvcm1UeXBlIDEvTGVuZ3RoIDEzL01hdHJpeFsxLjAgMC4wIDAuMCAxLjAgMC4wIDAuMF0vUmVzb3VyY2VzPDwvUHJvY1NldFsvUERGXT4+L1N1YnR5cGUvRm9ybS9UeXBlL1hPYmplY3Q+PnN0cmVhbQ0KL1R4IEJNQyAKRU1DCg0KZW5kc3RyZWFtDWVuZG9iag03NSAwIG9iag08PC9CQm94WzAuMCAwLjAgMzc1Ljk2IDIwLjUyXS9Gb3JtVHlwZSAxL0xlbmd0aCAxMy9NYXRyaXhbMS4wIDAuMCAwLjAgMS4wIDAuMCAwLjBdL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERl0+Pi9TdWJ0eXBlL0Zvcm0vVHlwZS9YT2JqZWN0Pj5zdHJlYW0NCi9UeCBCTUMgCkVNQwoNCmVuZHN0cmVhbQ1lbmRvYmoNNzYgMCBvYmoNPDwvQkJveFswLjAgMC4wIDE1Ny4wOCAxNi40NjQzXS9Gb3JtVHlwZSAxL0xlbmd0aCAxMy9NYXRyaXhbMS4wIDAuMCAwLjAgMS4wIDAuMCAwLjBdL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERl0+Pi9TdWJ0eXBlL0Zvcm0vVHlwZS9YT2JqZWN0Pj5zdHJlYW0NCi9UeCBCTUMgCkVNQwoNCmVuZHN0cmVhbQ1lbmRvYmoNNzcgMCBvYmoNPDwvQkJveFswLjAgMC4wIDIwNC4zNiAxNy4yNzU1XS9Gb3JtVHlwZSAxL0xlbmd0aCAxMy9NYXRyaXhbMS4wIDAuMCAwLjAgMS4wIDAuMCAwLjBdL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERl0+Pi9TdWJ0eXBlL0Zvcm0vVHlwZS9YT2JqZWN0Pj5zdHJlYW0NCi9UeCBCTUMgCkVNQwoNCmVuZHN0cmVhbQ1lbmRvYmoNNzggMCBvYmoNPDwvQkJveFswLjAgMC4wIDUyNi42OCAxOS45Ml0vRm9ybVR5cGUgMS9MZW5ndGggMTMvTWF0cml4WzEuMCAwLjAgMC4wIDEuMCAwLjAgMC4wXS9SZXNvdXJjZXM8PC9Qcm9jU2V0Wy9QREZdPj4vU3VidHlwZS9Gb3JtL1R5cGUvWE9iamVjdD4+c3RyZWFtDQovVHggQk1DIApFTUMKDQplbmRzdHJlYW0NZW5kb2JqDTc5IDAgb2JqDTw8L0JCb3hbMC4wIDAuMCA1MjYuNjggMjAuNF0vRm9ybVR5cGUgMS9MZW5ndGggMTMvTWF0cml4WzEuMCAwLjAgMC4wIDEuMCAwLjAgMC4wXS9SZXNvdXJjZXM8PC9Qcm9jU2V0Wy9QREZdPj4vU3VidHlwZS9Gb3JtL1R5cGUvWE9iamVjdD4+c3RyZWFtDQovVHggQk1DIApFTUMKDQplbmRzdHJlYW0NZW5kb2JqDTgwIDAgb2JqDTw8L0JCb3hbMC4wIDAuMCA1MjYuNjggMjAuNTJdL0Zvcm1UeXBlIDEvTGVuZ3RoIDEzL01hdHJpeFsxLjAgMC4wIDAuMCAxLjAgMC4wIDAuMF0vUmVzb3VyY2VzPDwvUHJvY1NldFsvUERGXT4+L1N1YnR5cGUvRm9ybS9UeXBlL1hPYmplY3Q+PnN0cmVhbQ0KL1R4IEJNQyAKRU1DCg0KZW5kc3RyZWFtDWVuZG9iag04MSAwIG9iag08PC9CQm94WzAuMCAwLjAgNTI2LjY4IDIwLjRdL0Zvcm1UeXBlIDEvTGVuZ3RoIDEzL01hdHJpeFsxLjAgMC4wIDAuMCAxLjAgMC4wIDAuMF0vUmVzb3VyY2VzPDwvUHJvY1NldFsvUERGXT4+L1N1YnR5cGUvRm9ybS9UeXBlL1hPYmplY3Q+PnN0cmVhbQ0KL1R4IEJNQyAKRU1DCg0KZW5kc3RyZWFtDWVuZG9iag04MiAwIG9iag08PC9CQm94WzAuMCAwLjAgNTI2LjY4IDIwLjUyXS9Gb3JtVHlwZSAxL0xlbmd0aCAxMy9NYXRyaXhbMS4wIDAuMCAwLjAgMS4wIDAuMCAwLjBdL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERl0+Pi9TdWJ0eXBlL0Zvcm0vVHlwZS9YT2JqZWN0Pj5zdHJlYW0NCi9UeCBCTUMgCkVNQwoNCmVuZHN0cmVhbQ1lbmRvYmoNODMgMCBvYmoNPDwvQkJveFswLjAgMC4wIDUyNi42OCAyMC40XS9Gb3JtVHlwZSAxL0xlbmd0aCAxMy9NYXRyaXhbMS4wIDAuMCAwLjAgMS4wIDAuMCAwLjBdL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERl0+Pi9TdWJ0eXBlL0Zvcm0vVHlwZS9YT2JqZWN0Pj5zdHJlYW0NCi9UeCBCTUMgCkVNQwoNCmVuZHN0cmVhbQ1lbmRvYmoNODQgMCBvYmoNPDwvQkJveFswLjAgMC4wIDUyNi42OCAyMC41Ml0vRm9ybVR5cGUgMS9MZW5ndGggMTMvTWF0cml4WzEuMCAwLjAgMC4wIDEuMCAwLjAgMC4wXS9SZXNvdXJjZXM8PC9Qcm9jU2V0Wy9QREZdPj4vU3VidHlwZS9Gb3JtL1R5cGUvWE9iamVjdD4+c3RyZWFtDQovVHggQk1DIApFTUMKDQplbmRzdHJlYW0NZW5kb2JqDTg1IDAgb2JqDTw8L0ZpbHRlci9GbGF0ZURlY29kZS9GaXJzdCAzNzQvTGVuZ3RoIDE3Njc2L04gNDEvVHlwZS9PYmpTdG0+PnN0cmVhbQ0KaN7Um2uPXDd2rv9KfbQRuHvzTgIDA7IVz+gE1hi2Js6ZQn1oWz2extHFkHqS8b/Pet5FVpVaLcvKJBHOh9qbxUVy87q4Lu8afbftxtjFknZh23Y5BnuHXU28464O3mnXe7d33gUKha3sQgrk1F0oKVqi7ULr9tj6Lm6ZStZoTJ0au5iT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dGggNDExOC9TdWJ0eXBlL1hNTC9UeXBlL01ldGFkYXRhPj5zdHJlYW0NCjw/eHBhY2tldCBiZWdpbj0i77u/IiBpZD0iVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkIj8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0iYWRvYmU6bnM6bWV0YS8iIHg6eG1wdGs9IkFkb2JlIFhNUCBDb3JlIDUuNi1jMDE4IDkxLjk4YzJmOTYsIDIwMjEvMDYvMTUtMjA6Mzk6MzIgICAgICAgICI+CiAgIDxyZGY6UkRGIHhtbG5zOnJkZj0iaHR0cDovL3d3dy53My5vcmcvMTk5OS8wMi8yMi1yZGYtc3ludGF4LW5zIyI+CiAgICAgIDxyZGY6RGVzY3JpcHRpb24gcmRmOmFib3V0PSIiCiAgICAgICAgICAgIHhtbG5zOnhtcD0iaHR0cDovL25zLmFkb2JlLmNvbS94YXAvMS4wLyIKICAgICAgICAgICAgeG1sbnM6eG1wTU09Imh0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC9tbS8iCiAgICAgICAgICAgIHhtbG5zOmRjPSJodHRwOi8vcHVybC5vcmcvZGMvZWxlbWVudHMvMS4xLyIKICAgICAgICAgICAgeG1sbnM6cGRmPSJodHRwOi8vbnMuYWRvYmUuY29tL3BkZi8xLjMvIgogICAgICAgICAgICB4bWxuczpwZGZ4PSJodHRwOi8vbnMuYWRvYmUuY29tL3BkZngvMS4zLyIKICAgICAgICAgICAgeG1sbnM6YWRob2N3Zj0iaHR0cDovL25zLmFkb2JlLmNvbS9BY3JvYmF0QWRob2NXb3JrZmxvdy8xLjAvIj4KICAgICAgICAgPHhtcDpNb2RpZnlEYXRlPjIwMjQtMDktMjZUMTY6MDI6NDYtMDQ6MDA8L3htcDpNb2RpZnlEYXRlPgogICAgICAgICA8eG1wOkNyZWF0ZURhdGU+MjAyNC0wOS0wNFQxMTo0MjoyMi0wNDowMDwveG1wOkNyZWF0ZURhdGU+CiAgICAgICAgIDx4bXA6TWV0YWRhdGFEYXRlPjIwMjQtMDktMjZUMTY6MDI6NDYtMDQ6MDA8L3htcDpNZXRhZGF0YURhdGU+CiAgICAgICAgIDx4bXA6Q3JlYXRvclRvb2w+QWNyb2JhdCBQREZNYWtlciAyMCBmb3IgV29yZDwveG1wOkNyZWF0b3JUb29sPgogICAgICAgICA8eG1wTU06RG9jdW1lbnRJRD51dWlkOjI2ZmFkYzQwLTU2NWQtNDY5Mi04NGU5LTg3ZTM1YTI4ZTBlNDwveG1wTU06RG9jdW1lbnRJRD4KICAgICAgICAgPHhtcE1NOkluc3RhbmNlSUQ+dXVpZDoxZjk3MzkzNy00MWMwLTQxNDYtYjk2Mi0zNGVkYmEwZWUwNTg8L3htcE1NOkluc3RhbmNlSUQ+CiAgICAgICAgIDx4bXBNTTpzdWJqZWN0PgogICAgICAgICAgICA8cmRmOlNlcT4KICAgICAgICAgICAgICAgPHJkZjpsaT4zPC9yZGY6bGk+CiAgICAgICAgICAgIDwvcmRmOlNlcT4KICAgICAgICAgPC94bXBNTTpzdWJqZWN0PgogICAgICAgICA8ZGM6Zm9ybWF0PmFwcGxpY2F0aW9uL3BkZjwvZGM6Zm9ybWF0PgogICAgICAgICA8ZGM6dGl0bGU+CiAgICAgICAgICAgIDxyZGY6QWx0PgogICAgICAgICAgICAgICA8cmRmOmxpIHhtbDpsYW5nPSJ4LWRlZmF1bHQiLz4KICAgICAgICAgICAgPC9yZGY6QWx0PgogICAgICAgICA8L2RjOnRpdGxlPgogICAgICAgICA8ZGM6ZGVzY3JpcHRpb24+CiAgICAgICAgICAgIDxyZGY6QWx0PgogICAgICAgICAgICAgICA8cmRmOmxpIHhtbDpsYW5nPSJ4LWRlZmF1bHQiLz4KICAgICAgICAgICAgPC9yZGY6QWx0PgogICAgICAgICA8L2RjOmRlc2NyaXB0aW9uPgogICAgICAgICA8ZGM6Y3JlYXRvcj4KICAgICAgICAgICAgPHJkZjpTZXE+CiAgICAgICAgICAgICAgIDxyZGY6bGk+QnJ1dHRvLCBEZWFuYTwvcmRmOmxpPgogICAgICAgICAgICA8L3JkZjpTZXE+CiAgICAgICAgIDwvZGM6Y3JlYXRvcj4KICAgICAgICAgPHBkZjpQcm9kdWNlcj5BZG9iZSBQREYgTGlicmFyeSAyMC41LjE5MTwvcGRmOlByb2R1Y2VyPgogICAgICAgICA8cGRmOktleXdvcmRzLz4KICAgICAgICAgPHBkZng6U291cmNlTW9kaWZpZWQ+RDoyMDI0MDkwNDE1NDIxMjwvcGRmeDpTb3VyY2VNb2RpZmllZD4KICAgICAgICAgPHBkZng6Q29tcGFueT5PcmlhbmEgSG91c2UsIEluYy48L3BkZng6Q29tcGFueT4KICAgICAgICAgPHBkZng6Q29tbWVudHMvPgogICAgICAgICA8YWRob2N3ZjpzdGF0ZT4xPC9hZGhvY3dmOnN0YXRlPgogICAgICAgICA8YWRob2N3Zjp2ZXJzaW9uPjEuMTwvYWRob2N3Zjp2ZXJzaW9uPgogICAgICA8L3JkZjpEZXNjcmlwdGlvbj4KICAgPC9yZGY6UkRGPgo8L3g6eG1wbWV0YT4KICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgIAo8P3hwYWNrZXQgZW5kPSJ3Ij8+DQplbmRzdHJlYW0NZW5kb2JqDTUgMCBvYmoNPDwvRmlsdGVyL0ZsYXRlRGVjb2RlL0ZpcnN0IDUvTGVuZ3RoIDUwL04gMS9UeXBlL09ialN0bT4+c3RyZWFtDQpo3jIzVDBQsLHRd84vzStRMNT3zkwpjjYzBQoGxeqHVBak6gckpqcW29kBBBgA6CYL5A0KZW5kc3RyZWFtDWVuZG9iag02IDAgb2JqDTw8L0ZpbHRlci9GbGF0ZURlY29kZS9GaXJzdCA1L0xlbmd0aCAyMTQvTiAxL1R5cGUvT2JqU3RtPj5zdHJlYW0NCmjeVI7RSgMxEEV/Zd6ahbqbhHShUgrVRRQtFiz4nE2mGLUZmSbI/r1TEdG3C/dyzu0taFituk0tL8TqimspNIcBffZNd03HI+ZyUt/xw+dJPXKSCm6pnnAOdzm00jH6kigPvqAaLq22Ti+1M8ZZay+0m2k9+1mJYxOYRl9gN9xs/RsyWA0HYngmjk13j9OnhLNyS/Ef0faml9D/EndMsQYUZKQRz0B4SCN7noTZLlqzNE33RJUDCisdEsa/9xbOGiuDOr5iKCLcp/KOqlmvvwQYACQoUsENCmVuZHN0cmVhbQ1lbmRvYmoNNyAwIG9iag08PC9EZWNvZGVQYXJtczw8L0NvbHVtbnMgNS9QcmVkaWN0b3IgMTI+Pi9GaWx0ZXIvRmxhdGVEZWNvZGUvSURbPEJGNzgxNEM2NTU3OEYzNDM4NTM4QkZGNDkzQzJDMkU4PjwyMjgxQ0EwQUVDRDUwNDRBODk0Q0YzOUQzMTMxREQ4Rj5dL0luZm8gNjIgMCBSL0xlbmd0aCA2NC9Sb290IDY0IDAgUi9TaXplIDYzL1R5cGUvWFJlZi9XWzEgMyAxXT4+c3RyZWFtDQpo3mJiAAEmRiaNNAYmBgbGvSCSWRtEsimDSIFksHgfmDQGqvy3JxfEBvIIk4y/iFU5ckimy+CQYQAIMABOPgeHDQplbmRzdHJlYW0NZW5kb2JqDXN0YXJ0eHJlZg0KMTE2DQolJUVPRg0K';

async function stampClient(c){
  const{PDFDocument}=PDFLib;
  const pdfDoc=await PDFDocument.load(b64ToBytes(FORM_B64));
  const form=pdfDoc.getForm();
  const reported=c.status==='reported';
  function setField(name,value){try{form.getTextField(name).setText(value||'');}catch(e){console.warn('Field not found:',name,e);}}
  function setCheck(name,checked){try{const cb=form.getCheckBox(name);if(checked)cb.check();else cb.uncheck();}catch(e){console.warn('Checkbox not found:',name,e);}}
  // Text fields — exact field IDs from the form
  setField('First Name',c.fn||'');
  setField('Last Name',c.ln||'');
  setField('Client OHI ID',c.refId||'');
  setField('Case Number',c.caseNum||'');
  setField('Actual Intake Date',c.intake&&c.intake.includes('-')?fmtDate(c.intake):(c.intake||''));
  setField('Next meeting date',c.next&&c.next.includes('-')?fmtDate(c.next):(c.next||''));
  // Notes — only address, phone, employment from supervision client. One line each.
  const supClient=clients.find(x=>(c.refId&&x.cmsId===c.refId)||(x.first===c.fn&&x.last===c.ln));
  setField('Assigned Supervision Monitor',c.monitor||supClient?.monitor||'');
  setField('Assigned Pretrial Officer',c.officer||supClient?.officer||'');
  setField('Judge',c.judge||supClient?.judge||'');
  const addrLine=supClient?.address?'Current address: '+supClient.address:'';
  const phoneLine=supClient?.phone?'Current phone: '+supClient.phone:'';
  const emplLine=supClient?.employment?'Employment: '+supClient.employment:'';
  const contactLines=[addrLine,phoneLine,emplLine].filter(Boolean);
  let noteLines;
  if(reported){
    noteLines=contactLines; // each contact line maps directly to one notes line
  }else{
    // Failed to report: notes section documents the failure + follow-up contact attempts
    const ftr=[];
    const schedDate=c.date&&c.date.includes('-')?fmtDate(c.date):(c.date||'');
    ftr.push('CLIENT FAILED TO REPORT for scheduled initial meeting'+(schedDate?' on '+schedDate:'')+'.');
    if(c.notes&&c.notes.trim()){
      wrapLines('Follow-up / contact attempts: '+c.notes.trim(),92).forEach(l=>ftr.push(l));
    }else{
      ftr.push('Follow-up / contact attempts: none documented.');
    }
    noteLines=ftr.slice(0,7); // form has 7 notes lines max
  }
  for(let i=1;i<=7;i++)setField('Initial Meeting Notes and Observations '+i,noteLines[i-1]||'');
  // Checkboxes: reported vs failed
  setCheck('Check Box1.0',reported);
  setCheck('Check Box1.1.0',!reported);
  // Meeting type checkboxes
  const inPerson=c.type==='In Person';
  const phone=c.type==='Phone';
  const virtually=c.type==='Virtually';
  setCheck('Check Box1.1.1.0',inPerson);
  setCheck('Check Box1.1.1.1.0',phone);
  setCheck('Check Box1.1.1.1.1',virtually);
  form.flatten();
  return await pdfDoc.save();
}

async function downloadPDFs(){
  if(!imClients.length){notify('No clients to generate forms for.');return;}
  if(typeof PDFLib==='undefined'){notify('PDF library not loaded. Check your internet connection.');return;}
  const btn=document.getElementById('btn-pdf');btn.textContent='Generating…';btn.disabled=true;
  try{
    const names=[];
    for(const c of imClients){
      const bytes=await stampClient(c);
      const fname=buildFilename(c);
      downloadBlob(bytes,fname);
      names.push(fname);
      await new Promise(r=>setTimeout(r,350));
    }
    pdfDownloaded=true;
    const summary=names.length===1?names[0]+' saved':names.length+' PDFs saved to Downloads';
    document.getElementById('pdf-filename').textContent=summary;
    document.getElementById('pdf-ready').classList.add('show');
    toast(names.length===1?'PDF saved — attach to email':names.length+' PDFs saved — attach to email');
  }catch(err){notify('Error generating PDF: '+err.message);console.error(err);}
  finally{btn.textContent='Download PDFs';btn.disabled=false;}
}


