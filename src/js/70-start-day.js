// ═══════════ v1.7 START OF DAY — the shift-shaped landing screen ═══════════
// v2.6.0: supervisor home = management by exception. Everything here is computed from
// snapshots the monitors' apps already send — an empty list means the morning is done.
function sdSupervisorExceptions(){
  const items=[];
  const snapBy={};tsTeam.forEach(s=>{snapBy[syncNorm(s.monitor||'')]=s;});
  const cyc=progressReportCycleFor(todayISO());
  // Skip the supervisor's own name — their caseload is local (scoped panels cover it),
  // and supervisors don't write snapshots, so they'd always false-flag as "no snapshot".
  staffList().filter(s=>s&&s!=='Myself'&&syncNorm(s)!==syncNorm(tsIdentity().name)).forEach(name=>{
    const s=snapBy[syncNorm(name)];
    if(!s){items.push({sev:'amber',txt:name+' — no snapshot yet (never connected, or not using the app)'});return;}
    const age=tsAgeDays(s.exported);
    if(age!=null&&age>2)items.push({sev:'amber',txt:name+' — app last used '+age+' days ago'});
    const st=s.stats||{};
    if(st.missed)items.push({sev:'red',txt:name+' — '+st.missed+' client'+(st.missed>1?'s':'')+' flagged for missed reporting'});
    (Array.isArray(s.flaggedFtr)?s.flaggedFtr:[]).filter(f=>f&&(f.weeks|0)>=2&&f.needsAction).forEach(f=>items.push({sev:'red',txt:name+' — action report due: '+(f.last||'')+', '+(f.first||'')+' ('+(f.weeks|0)+' wks missing)'}));
    (Array.isArray(s.courtPending)?s.courtPending:[]).forEach(a=>items.push({sev:'red',txt:name+' — court notification pending: '+(a.clientName||'')+(a.type?' ('+a.type+')':'')}));
    if(cyc.shouldShow&&st.prRemaining)items.push({sev:'amber',txt:name+' — '+st.prRemaining+' progress report'+(st.prRemaining>1?'s':'')+' outstanding'});
  });
  const today=todayISO();
  supIntakes().filter(it=>it.status==='pending'&&it.date&&it.date<today).forEach(it=>{const r=it.rec||{};items.push({sev:'red',txt:'Intake overdue — '+(r.last||'')+', '+(r.first||'')+' ('+it.conductor+', was '+fmtDate(it.date)+')'});});
  // v2.7.0: machines running an old app or old client data (only count ones seen recently —
  // the "app last used Nd ago" line above already covers dead machines).
  {
    let staleN=0;
    tsTeam.forEach(s=>{
      const t=Date.parse(s.exported||'');
      if(isNaN(t)||Date.now()-t>24*3600000)return;
      if(!tsCurrency(s).ok)staleN++;
    });
    if(staleN)items.push({sev:'amber',txt:staleN+' machine'+(staleN>1?'s':'')+' running an old app version or old client data — see Team Sync → Who’s current'});
  }
  let h='<div class="alert-section-title" style="margin-top:6px">Needs attention — team</div>';
  if(!items.length)return h+'<div class="empty-state" style="padding:16px;margin-bottom:14px;border-style:solid;background:var(--green-soft);border-color:var(--green-border);color:var(--green-ink)">All clear — nothing needs you this morning.</div>';
  items.sort((a,b)=>(a.sev==='red'?0:1)-(b.sev==='red'?0:1));
  h+=items.map(x=>'<div class="alert-row '+(x.sev==='red'?'alert-missed':'alert-report')+'"><div class="alert-name">'+esc(x.txt)+'</div></div>').join('');
  return h+'<div style="height:8px"></div>';
}
// v2.6.0: browser notification the moment a broadcast carries a violation routed to me.
function vioNotifyCheck(){
  try{
    if(tsIdentity().role==='supervisor')return; // supervisor authored them
    const my=syncNorm(tsIdentity().name);if(!my)return;
    const seen=new Set(JSON.parse(LS.getItem('ptm_vio_notified')||'[]'));
    const mine=bcViolations().filter(v=>v&&v.vid&&v.forStaff&&syncNorm(v.forStaff)===my&&!seen.has(String(v.vid)));
    if(!mine.length)return;
    mine.forEach(v=>seen.add(String(v.vid)));
    LS.setItem('ptm_vio_notified',JSON.stringify([...seen].slice(-200)));
    if(typeof Notification==='undefined')return;
    const fire=()=>{try{const n=new Notification('PTM — violation on your caseload',{body:mine.map(v=>v.clientName||'client').join(', ')});n.onclick=()=>{window.focus();showPanel('startday');};}catch(e){}};
    if(Notification.permission==='granted')fire();
    else if(Notification.permission!=='denied')Notification.requestPermission().then(p=>{if(p==='granted')fire();});
  }catch(e){}
}
// One-click folder re-grant from the Start of Day banner (the button click IS the
// user gesture requestPermission() needs).
async function sdReconnect(btn){
  if(btn)btn.disabled=true;
  let ok=false;
  try{ok=await SyncFS.reconnect();}catch(e){}
  if(btn)btn.disabled=false;
  if(ok){await tsAfterConnect();toast('Shared folder reconnected');}
  refreshUI();
}
let PTM_PREV_SIGNIN='';
function sdInitSignin(){
  PTM_PREV_SIGNIN=LS.getItem(SIGNIN_KEY)||'';
  // Sign-out stamp piggybacks on the same visibility events the auto-backup uses
  const mark=()=>{try{LS.setItem(SIGNIN_KEY,new Date().toISOString());}catch(e){}};
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')mark();});
  window.addEventListener('pagehide',mark);
}
function sdAcked(){try{const v=JSON.parse(LS.getItem(SD_ACK_KEY)||'null');if(Array.isArray(v))return new Set(v.map(String));}catch(e){}return new Set();}
function sdAck(id){const s=sdAcked();s.add(id);LS.setItem(SD_ACK_KEY,JSON.stringify([...s]));renderStartDay();updateNavBadges();}
function sdAckPrune(){ // drop acknowledgements + local completions for items that left the broadcast
  const iids=new Set(bcIntakes().map(it=>it.iid));
  const s=sdAcked();
  if(s.size){
    const valid=new Set();
    bcViolations().forEach(v=>valid.add('v:'+v.vid));
    iids.forEach(i=>valid.add('i:'+i));
    const kept=[...s].filter(x=>valid.has(x));
    if(kept.length!==s.size)LS.setItem(SD_ACK_KEY,JSON.stringify(kept));
  }
  const m=intakeLocal();
  const stale=Object.keys(m).filter(k=>!iids.has(k));
  if(stale.length){stale.forEach(k=>delete m[k]);intakeLocalSave(m);}
}
function sdNewItems(){ // broadcast items newer than my last sign-in, not yet acknowledged
  const acked=sdAcked(),prev=PTM_PREV_SIGNIN;
  // v2.7.0: the front page only surfaces the last 2 days — it gets busy fast. Older items
  // still live in Alert Processing / the broadcast; this is display-only.
  const vioCut=new Date(Date.now()-2*86400000).toISOString();
  const vio=bcViolations().filter(v=>String(v.ts||'')>prev&&String(v.ts||'')>=vioCut&&!acked.has('v:'+v.vid));
  const my=syncNorm(tsIdentity().name);
  const ints=tsMatchingEnabled()?bcIntakes().filter(it=>String(it.createdTs||'')>prev&&syncNorm(it.conductor)===my&&intakeEffStatus(it)==='pending'&&!acked.has('i:'+it.iid)):[];
  return{vio,ints};
}
function renderStartDay(){
  const root=document.getElementById('sd-root');if(!root)return;
  const lbl=document.getElementById('sd-date-label');
  if(lbl)lbl.textContent=new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'});
  const id=tsIdentity();
  const idState=tsIdentityState();
  const my=syncNorm(id.name);
  const today=todayISO();
  let h='';
  // Task 6: caseload-count strip — same numbers as the Dashboard tiles, each deep-links.
  {
    const sc=scopedClients();
    const nMissed=sc.filter(c=>c.missedReport).length;
    const nGps=sc.filter(c=>c.em!=='NONE'&&c.em!=='CAM').length;
    const nCam=sc.filter(c=>c.em==='CAM'||c.em==='GPS_CAM').length;
    const mineLbl=(id.role==='supervisor'&&sc.length===clients.length)?'Total clients':'My clients';
    h+='<div class="sd-stat-strip">'
      +'<button class="sd-stat" onclick="sdOpenRoster(\'all\')"><div class="sd-stat-n">'+sc.length+'</div><div class="sd-stat-l">'+mineLbl+'</div></button>'
      +'<button class="sd-stat'+(nMissed?' alert':'')+'" onclick="sdOpenRoster(\'flagged\')"><div class="sd-stat-n">'+nMissed+'</div><div class="sd-stat-l">Missed reporting</div></button>'
      +'<button class="sd-stat" onclick="sdOpenRoster(\'all\')"><div class="sd-stat-n">'+nGps+'</div><div class="sd-stat-l">GPS active</div></button>'
      +'<button class="sd-stat" onclick="sdOpenRoster(\'all\')"><div class="sd-stat-n">'+nCam+'</div><div class="sd-stat-l">CAM active</div></button>'
      +'</div>';
  }
  if(id.role==='supervisor')h+=sdSupervisorExceptions();
  // v2.5.1: after a browser restart the FS-API folder needs one click to re-grant.
  // Surface that HERE (the screen everyone opens first) instead of only in Team Sync,
  // so nobody works half a day on a stale broadcast with check-ins never arriving.
  if(SyncFS.state==='needs-gesture'){
    h+='<div class="sd-banner amber"><span><strong>Shared folder remembered</strong> — one click brings back team sync, front-desk check-ins, and auto-backups.</span><button class="btn primary sm" onclick="sdReconnect(this)">Reconnect</button></div>';
  }
  if(idState==='invalid'){
    h+='<div class="sd-banner block">Your name is no longer on the staff list — re-select it in <a href="#" onclick="showPanel(\'teamsync\');return false" style="color:inherit;text-decoration:underline">Team Sync</a>. Assignments and intakes won’t match until you do.</div>';
  }else if(idState==='unset'&&!firstRunDone()){
    h+='<div class="sd-banner amber"><span>Welcome! Connect the shared folder, then pick your name from the list — your assigned initials will land here every morning.</span><button class="btn primary sm" onclick="showPanel(\'teamsync\')">Set me up →</button></div>';
  }
  // Rhythm banners: Friday FTR court notification; monthly progress-report window
  if(new Date().getDay()===5){
    h+='<div class="sd-banner amber"><span><strong>It’s Friday</strong> — send this week’s consolidated FTR court notification.</span><button class="btn sm" onclick="showPanel(\'ftr\')">Open FTR panel</button></div>';
    if(tsIdentity().role==='supervisor')h+='<div class="sd-banner amber"><span><strong>End of week</strong> — run the week check: front-desk check-ins vs monitor-logged reports.</span><button class="btn sm" onclick="showPanel(\'teamsync\')">Open Team Sync</button></div>';
  }
  const cyc=progressReportCycleFor(today);
  if(cyc.shouldShow){
    const monthKey=cyc.cycleYear+'-'+String(cyc.cycleMonthIdx+1).padStart(2,'0');
    const due=scopedClients().filter(c=>progressReportEligible(c,cyc.cycleMonthEnd));
    const remaining=due.filter(c=>!prIsDone(monthKey,c.id)).length;
    if(remaining>0)h+='<div class="sd-banner amber"><span><strong>'+remaining+' progress report'+(remaining===1?'':'s')+' remaining</strong> for '+MONTH_NAMES[cyc.cycleMonthIdx]+' — due by '+fmtDate(isoOf(cyc.dueDate))+'.</span><button class="btn sm" onclick="openProgressReportsForCycle()">Open checklist</button></div>';
  }
  // 1 — Since your last sign-in
  const nw=sdNewItems();
  h+='<div class="alert-section-title" style="margin-top:6px">Since your last sign-in'+(PTM_PREV_SIGNIN?' <span style="font-weight:400;text-transform:none;color:var(--muted)">('+esc(fmtDate(isoOf(new Date(PTM_PREV_SIGNIN))))+')</span>':'')+'</div>';
  if(!nw.vio.length&&!nw.ints.length){
    h+='<div class="empty-state" style="padding:18px;margin-bottom:14px">Nothing new since your last shift.</div>';
  }else{
    const vioMine=v=>!!(v.forStaff&&syncNorm(v.forStaff)===my);
    nw.vio.sort((a,b)=>(vioMine(b)?1:0)-(vioMine(a)?1:0));
    h+=nw.vio.map(v=>'<div class="sd-new-card"><div><div class="sd-new-name">&#9888; Violation — '+esc(v.clientName||'(no name)')+(vioMine(v)?' <span class="badge badge-yours">YOUR CLIENT</span>':'')+'</div><div class="sd-new-sub">'+esc(v.text||'')+'</div><div class="sd-new-sub">'+esc(isoDayOfTs(v.ts))+' · supervisor broadcast</div></div><button class="btn sm" onclick="sdAck(\'v:'+esc(v.vid)+'\')">Acknowledge</button></div>').join('');
    h+=nw.ints.map(it=>{const r=it.rec||{};return '<div class="sd-new-card"><div><div class="sd-new-name">New intake assigned to you — '+esc((r.last||'')+', '+(r.first||''))+'</div><div class="sd-new-sub">'+esc(fmtDate(it.date))+(it.forPhoneOwner?' · for '+esc(phoneCaseloadFirstName())+' (MIN)':'')+'</div></div><button class="btn sm" onclick="sdAck(\'i:'+esc(it.iid)+'\')">Acknowledge</button></div>';}).join('');
  }
  // 1b — Recent violations: team-wide status board, mine first & highlighted. "Resolved" =
  // action report done and court notified (if required) and client contact isn't still
  // pending — whether that was done by this monitor, the supervisor, or anyone else.
  // v2.7.0: front page shows only the last 2 days (it gets busy fast); everything older —
  // including still-open alerts — stays tracked in Alert Processing.
  const alertCutISO=isoOf(addDays(new Date(),-2));
  const keptAlerts=bcCaseAlerts().filter(caseAlertKeep);
  const recentAlerts=keptAlerts.filter(a=>String(a.date||'')>=alertCutISO).sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0,15);
  const olderAlertN=keptAlerts.length-keptAlerts.filter(a=>String(a.date||'')>=alertCutISO).length;
  h+='<div class="alert-section-title" style="margin-top:16px">Recent violations <span style="font-weight:400;text-transform:none;letter-spacing:0;color:var(--muted)">— last 2 days</span></div>';
  if(!recentAlerts.length){
    h+='<div class="empty-state" style="padding:18px;margin-bottom:14px">No violations in the last 2 days.'+(olderAlertN?' '+olderAlertN+' older item'+(olderAlertN>1?'s':'')+' in <a href="#" onclick="showPanel(\'alerts\');return false" style="color:var(--accent)">Alert Processing</a>.':'')+'</div>';
  }else{
    const isMineAlert=a=>idState==='ok'&&syncNorm(a.forStaff)===my;
    const row=a=>{
      const resolved=!alertNeedsResolution(a);
      const statusBadge=resolved?'<span class="badge badge-done">Resolved</span>':'<span class="badge badge-failed">Needs resolution</span>';
      const reasons=resolved?'':alertNeedsReasons(a).join(', ');
      const label=a.type||a.typeOther||ALERT_CAT_BEHAVIOR[a.cat]||'Violation';
      const mine=isMineAlert(a);
      return '<div class="sd-row '+(mine?'sd-mine':'sd-others')+'"><div><div class="daily-name">'+esc(a.clientName||'(no name)')+' '+statusBadge+'</div>'
        +'<div class="daily-meta"><span>'+esc(label)+' · '+esc(fmtDate(a.date))+'</span>'+(a.forStaff?'<span>Monitor: '+esc(a.forStaff)+'</span>':'')+(a.caseNum?'<span>'+esc(a.caseNum)+'</span>':'')+'</div>'
        +(reasons?'<div style="font-size:12px;color:var(--amber-ink);margin-top:3px">Needs: '+esc(reasons)+'</div>':'')
        +'</div></div>';
    };
    const mineA=recentAlerts.filter(isMineAlert),othersA=recentAlerts.filter(a=>!isMineAlert(a));
    h+=mineA.map(row).join('')+othersA.map(row).join('');
    if(olderAlertN)h+='<div style="font-size:12px;color:var(--muted);margin:4px 0 10px">'+olderAlertN+' older item'+(olderAlertN>1?'s':'')+' not shown — open ones are still tracked in <a href="#" onclick="showPanel(\'alerts\');return false" style="color:var(--accent)">Alert Processing</a>.</div>';
  }
  // 2 — Today's initials — team-wide, mine first & highlighted
  const teamToday=bcIntakes().filter(it=>it.date===today&&intakeEffStatus(it)==='pending');
  const isMine=it=>idState==='ok'&&syncNorm(it.conductor)===my;
  const mineToday=teamToday.filter(isMine),othersToday=teamToday.filter(it=>!isMine(it));
  h+='<div class="alert-section-title" style="margin-top:16px">Today’s initials — team</div>';
  if(!teamToday.length){
    h+='<div class="empty-state" style="padding:18px;margin-bottom:14px">No initials scheduled today'+(bcCache()?'':' — connect the shared folder in Team Sync to see the team board')+'.</div>';
  }else{
    const row=(it,mine)=>{const r=it.rec||{};
      const badge=it.forPhoneOwner?'<span class="badge badge-forphone" title="you conduct the intake; client calls in to '+esc(phoneCaseloadOwnerName())+' afterward">FOR '+esc(phoneCaseloadFirstName().toUpperCase())+' — MIN</span>':(mine?'<span class="badge badge-yours" title="client joins your caseload after intake">YOURS</span>':'');
      const sub=mine?(it.forPhoneOwner?'<div style="font-size:12px;color:var(--green-ink);margin-top:3px">You conduct the intake; the client calls in to '+esc(phoneCaseloadOwnerName())+' afterward — never touches your caseload.</div>':'<div style="font-size:12px;color:var(--info-ink);margin-top:3px">This client joins YOUR caseload after the intake.</div>'):'';
      return '<div class="sd-row '+(mine?'sd-mine':'sd-others')+'"><div><div class="daily-name">'+esc((r.last||'')+', '+(r.first||''))+' '+badge+'</div><div class="daily-meta"><span>Conductor: '+esc(it.conductor)+'</span>'+(r.sup?'<span>'+esc(r.sup)+' PTS</span>':'')+(r.caseNum?'<span>'+esc(r.caseNum)+'</span>':'')+'</div>'+sub+'</div>'+(mine?'<button class="btn primary sm" onclick="sdStartIntake(\''+esc(it.iid)+'\')">Start intake</button>':'')+'</div>';};
    h+=mineToday.map(it=>row(it,true)).join('')+othersToday.map(it=>row(it,false)).join('');
  }
  // 3 — Your day: my pending intakes today + roster clients due to report today
  // (v2.7.1: non-reporting clients are quarantined to Today's Roster's collapsed group)
  h+='<div class="alert-section-title" style="margin-top:16px">Your day</div>';
  const dueAll=scopedClients().filter(c=>c.reportDueDate===today);
  const due=dueAll.filter(c=>!isNonReporting(c));
  const nonrepN=dueAll.length-due.length;
  let dstatus={};try{dstatus=JSON.parse(LS.getItem('daily_'+today)||'{}');}catch(e){}
  const items=[];
  mineToday.forEach(it=>{const r=it.rec||{};
    items.push({time:'',html:'<div class="sd-row sd-mine"><div><div class="daily-name">Intake — '+esc((r.last||'')+', '+(r.first||''))+' '+(it.forPhoneOwner?'<span class="badge badge-forphone">FOR '+esc(phoneCaseloadFirstName().toUpperCase())+' — MIN</span>':'<span class="badge badge-yours">YOURS</span>')+'</div><div class="daily-meta"><span class="daily-method-badge in-person">in-person</span></div></div><button class="btn primary sm" onclick="sdStartIntake(\''+esc(it.iid)+'\')">Start intake</button></div>'});});
  due.forEach(c=>{const m=nextMethodForClient(c);const st=dstatus[c.id];
    const timed=/^\d{2}:\d{2}$/.test(c.reportTime||'');
    items.push({time:timed?c.reportTime:'',html:'<div class="sd-row"'+(st==='reported'?' style="background:var(--green-soft);border-color:var(--green-border)"':st==='missed'?' style="background:var(--red-soft);border-color:var(--red-border)"':'')+'><div><div class="daily-name">'+(timed?'<span class="daily-time">'+esc(fmtTime12(c.reportTime))+'</span> ':'')+esc(c.last)+', '+esc(c.first)+' '+supBadge(c.sup)+'</div><div class="daily-meta"><span class="daily-method-badge '+(m==='in-person'?'in-person':'')+'">'+m+'</span>'+(c.phone?'<span>'+esc(c.phone)+'</span>':'')+(st?'<span>'+(st==='reported'?'✓ reported':'⚠ missed')+'</span>':'')+'</div></div><button class="btn sm" onclick="jumpToClient(\''+esc(c.id)+'\')">Open</button></div>'});});
  items.sort((a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99'));
  if(!items.length)h+='<div class="empty-state" style="padding:18px">Nothing scheduled for you today — no intakes to conduct and no clients due to report.</div>';
  else h+=items.map(x=>x.html).join('')+'<div style="font-size:12px;color:var(--muted);margin-top:4px">Check clients off on <a href="#" onclick="showPanel(\'daily\');return false" style="color:var(--accent)">Today’s Roster</a> as they report.</div>';
  if(nonrepN)h+='<div style="font-size:12px;color:var(--muted);margin-top:6px">'+nonrepN+' non-reporting client'+(nonrepN>1?'s':'')+' also due today — see <a href="#" onclick="showPanel(\'daily\');return false" style="color:var(--accent)">Today’s Roster ▸ Non-reporting</a>.</div>';
  root.innerHTML=h;
}
// ── "Start intake" — THE click that moves broadcast data into local rosters ──
let noteIntakeRec=null,noteIntakeIid=null;
function sdStartIntake(iid){
  const it=bcIntakes().find(x=>x.iid===iid);if(!it)return;
  if(intakeEffStatus(it)!=='pending'){toast('This intake is already '+intakeEffStatus(it));renderStartDay();return;}
  if(!tsMatchingEnabled()||syncNorm(it.conductor)!==syncNorm(tsIdentity().name)){toast('This intake is assigned to '+it.conductor);return;}
  const r=it.rec||{};
  if(it.forPhoneOwner){
    // v2.7.0: the client joins the SHARED roster as a MIN client assigned to the
    // phone-caseload owner — real roster record (front desk, schedule, Minimum Clients
    // panel), not the conductor's caseload.
    let c=clients.find(x=>(r.cmsId&&String(x.cmsId||'').trim()===String(r.cmsId).trim())||(r.caseNum&&String(x.caseNum||'').trim()===String(r.caseNum).trim())||(syncNorm(x.last)===syncNorm(r.last)&&syncNorm(x.first)===syncNorm(r.first)));
    if(!c){
      const due=new Date((isValidISODate(it.date)?it.date:todayISO())+'T12:00:00');due.setDate(due.getDate()+7);
      const dueISO=isoOf(due);
      c={id:uid(),hon:r.gender==='F'?'Ms.':'Mr.',first:String(r.first||''),last:String(r.last||''),
        gender:r.gender==='F'?'F':'M',sup:'MIN',
        em:['GPS_OPEN','GPS_RESTRICT','CAM','GPS_CAM','NONE'].includes(r.em)?r.em:'NONE',
        cmsId:String(r.cmsId||''),caseNum:String(r.caseNum||''),installDate:isValidISODate(r.installDate)?r.installDate:'',
        conditions:String(r.conditions||''),excl:String(r.excl||''),address:String(r.address||''),phone:String(r.phone||''),employment:'',
        nextReport:fmtDate(dueISO),reportDueDate:dueISO,reportTime:'',courtDate:isValidISODate(r.courtDate)?r.courtDate:'',courtRoom:String(r.courtRoom||''),courtMethod:'in person',court:String(r.court||''),
        nocontact:'',monitor:phoneCaseloadOwnerName(),officer:String(r.officer||''),judge:String(r.judge||''),
        missedReport:false,missedNote:'',missedSince:null,medPhase:0,needsSetup:false};
      clients.push(c);save();
    }else if(c.initialPending){
      // v2.6.2 pre-added stub → activate as the owner's minimum client
      const due=new Date((isValidISODate(it.date)?it.date:todayISO())+'T12:00:00');due.setDate(due.getDate()+7);
      const dueISO=isoOf(due);
      c.initialPending=false;c.iid=undefined;
      c.monitor=phoneCaseloadOwnerName();
      c.reportDueDate=dueISO;c.nextReport=fmtDate(dueISO);
      c.needsSetup=false;
      save();
    }
    // The Meeting-Roster (im-) ride stays, so end-of-day PDFs/emails include this intake
    // exactly like any other.
    let im=imClients.find(x=>(r.cmsId&&String(x.refId||'')===String(r.cmsId))||(syncNorm(x.fn)===syncNorm(r.first)&&syncNorm(x.ln)===syncNorm(r.last)));
    if(!im){
      im={id:Date.now(),date:it.date||todayISO(),installDate:(isValidISODate(r.installDate)?r.installDate:it.date)||todayISO(),
        fn:String(r.first||''),ln:String(r.last||''),refId:String(r.cmsId||''),caseNum:String(r.caseNum||''),
        intake:it.date,next:'',type:'',monitor:phoneCaseloadOwnerName(),officer:String(r.officer||''),judge:String(r.judge||''),
        status:'failed',released:false,releasedDate:'',notes:'',obs:'',supLvl:['MIN','MED','MAX'].includes(r.sup)?r.sup:'MIN',forPhoneOwner:true};
      imClients.push(im);imSave();resetPdfState();
    }
    noteIntakeRec=r;noteIntakeIid=iid;
    showPanel('notes');
    sv('note-type','initial');onNoteTypeChange();
    populateNoteClients();
    sv('note-client','__intake__');onNoteClientChange();
    sv('i-date',todayISO());
    if(isValidISODate(r.installDate))sv('i-install',r.installDate);
    toast('For-'+phoneCaseloadFirstName()+' intake — generate the note, then Log as Reported. '+(r.last||'Client')+' joins the shared roster as '+phoneCaseloadFirstName()+'’s minimum client, not yours.');
  }else{
    // Assigned to me: the client joins MY caseload — same mapping as pushed clients, zero retyping
    let c=clients.find(x=>(r.cmsId&&String(x.cmsId||'').trim()===String(r.cmsId).trim())||(r.caseNum&&String(x.caseNum||'').trim()===String(r.caseNum).trim())||(syncNorm(x.last)===syncNorm(r.last)&&syncNorm(x.first)===syncNorm(r.first)));
    if(!c){
      const complete=!!(r.phone&&r.address&&isValidISODate(r.installDate));
      const due=new Date((isValidISODate(it.date)?it.date:todayISO())+'T12:00:00');due.setDate(due.getDate()+7);
      const dueISO=isoOf(due);
      c={id:uid(),hon:r.gender==='F'?'Ms.':'Mr.',first:String(r.first||''),last:String(r.last||''),
        gender:r.gender==='F'?'F':'M',sup:['MIN','MED','MAX'].includes(r.sup)?r.sup:'MIN',
        em:['GPS_OPEN','GPS_RESTRICT','CAM','GPS_CAM','NONE'].includes(r.em)?r.em:'GPS_OPEN',
        cmsId:String(r.cmsId||''),caseNum:String(r.caseNum||''),installDate:isValidISODate(r.installDate)?r.installDate:'',
        conditions:String(r.conditions||''),excl:String(r.excl||''),address:String(r.address||''),phone:String(r.phone||''),employment:'',
        nextReport:fmtDate(dueISO),reportDueDate:dueISO,reportTime:'',courtDate:isValidISODate(r.courtDate)?r.courtDate:'',courtRoom:String(r.courtRoom||''),courtMethod:'in person',court:String(r.court||''),
        nocontact:'',monitor:tsIdentity().name,officer:String(r.officer||''),judge:String(r.judge||''),
        missedReport:false,missedNote:'',missedSince:null,medPhase:0,needsSetup:!complete};
      clients.push(c);save();
      toast(c.last+', '+c.first+' added to your roster'+(complete?'':' — tagged Needs setup'));
    }else if(c.initialPending){
      // v2.6.2 pre-added stub → activate on MY caseload with a real report schedule
      const complete=!!(r.phone&&r.address&&isValidISODate(r.installDate));
      const due=new Date((isValidISODate(it.date)?it.date:todayISO())+'T12:00:00');due.setDate(due.getDate()+7);
      const dueISO=isoOf(due);
      c.initialPending=false;c.iid=undefined;
      c.monitor=tsIdentity().name;
      c.reportDueDate=dueISO;c.nextReport=fmtDate(dueISO);
      c.needsSetup=!complete;
      save();
      toast(c.last+', '+c.first+' — intake started');
    }
    noteIntakeRec=null;noteIntakeIid=null;
    showPanel('notes');
    sv('note-type','initial');onNoteTypeChange();
    populateNoteClients();
    sv('note-client',c.id);onNoteClientChange();
    sv('i-date',todayISO());
    if(isValidISODate(r.installDate))sv('i-install',r.installDate);
  }
}

