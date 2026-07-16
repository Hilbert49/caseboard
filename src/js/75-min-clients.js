// ═══════════ v2.7.0 MINIMUM CLIENTS — a live view over the shared roster ═══════════
// The old separate supervisor-authored phone-caseload list is retired: this panel now
// derives from the main roster (sup==='MIN'), so a MIN client appears here AND on the
// Client Roster, can be checked in at the front desk, and carries a real report schedule.
// Pending MIN intakes (from the broadcast) still show as "pending intake" rows.
function renderPhoneRoster(){
  const listEl=document.getElementById('phone-roster-list');if(!listEl)return;
  refreshPhoneCaseloadLabels();
  const roleLbl=document.getElementById('phone-roster-role-label');
  if(roleLbl)roleLbl.textContent='Derived from the shared roster — every MIN client, team-wide';
  const q=syncNorm(gv('phone-roster-search'));
  const match=c=>!q||syncNorm((c.last||'')+' '+(c.first||'')+' '+(c.cmsId||'')+' '+(c.caseNum||'')+' '+(c.phone||'')).includes(q);
  const bySort=(a,b)=>String(a.last||'').localeCompare(String(b.last||''))||String(a.first||'').localeCompare(String(b.first||''));
  const activeMin=clients.filter(c=>c.sup==='MIN').filter(match).sort(bySort);
  const releasedMin=released.filter(c=>c.sup==='MIN').filter(match).sort(bySort);
  const pendIntakes=bcIntakes().filter(it=>it.forPhoneOwner&&intakeEffStatus(it)==='pending').map(it=>it.rec||{}).filter(match);
  const count=document.getElementById('phone-roster-count');
  if(count)count.textContent=activeMin.length+' client'+(activeMin.length===1?'':'s')+(pendIntakes.length?' · '+pendIntakes.length+' pending intake':'')+(releasedMin.length?' · '+releasedMin.length+' released':'');
  const methodChip=c=>nextMethodForClient(c)==='in-person'
    ?'<span class="badge badge-cam" title="CAM device download — reports in person every week">in person weekly — CAM</span>'
    :'<span class="badge badge-forphone" title="Calls in to '+esc(phoneCaseloadFirstName())+' weekly">via phone</span>';
  const rowHTML=(c,rel)=>'<div class="sd-row"><div><div class="daily-name">'+esc((c.last||'')+', '+(c.first||''))+' '+(c.initialPending?'<span class="badge badge-initial" title="Staged for intake — activates when the initial is conducted">pending intake</span>':methodChip(c))+(rel?' <span class="badge badge-cancelled">released</span>':'')+'</div>'
    +'<div class="daily-meta">'+(c.cmsId?'<span>'+cmsIdLink(c.cmsId)+'</span>':'')+(c.caseNum?'<span>'+esc(c.caseNum)+'</span>':'')+(c.phone?'<span>&#9742; '+esc(c.phone)+'</span>':'')
    +(c.monitor?'<span>Monitor: '+esc(staffDisplayName(c.monitor))+'</span>':'')
    +(!rel&&c.reportDueDate?'<span>Due '+relDate(c.reportDueDate)+'</span>':'')+'</div></div>'
    +(rel?'':'<button class="btn sm" onclick="jumpToClient(\''+esc(c.id)+'\')">Open</button>')+'</div>';
  const pendHTML=r=>'<div class="sd-row"><div><div class="daily-name">'+esc((r.last||'')+', '+(r.first||''))+' <span class="badge badge-pend">pending intake</span></div>'
    +'<div class="daily-meta">'+(r.cmsId?'<span>'+cmsIdLink(r.cmsId)+'</span>':'')+(r.caseNum?'<span>'+esc(r.caseNum)+'</span>':'')+(r.phone?'<span>&#9742; '+esc(r.phone)+'</span>':'')+'<span>joins the roster when the intake is conducted</span></div></div></div>';
  let h='';
  if(!activeMin.length&&!releasedMin.length&&!pendIntakes.length){
    h='<div class="empty-state">'+(q?'No minimum clients match your search.':'No MIN-level clients on the shared roster yet. Set a client’s supervision level to MIN (or stage a MIN intake) and they appear here automatically.')+'</div>';
  }else{
    h=activeMin.map(c=>rowHTML(c,false)).join('')||(q&&!pendIntakes.length?'':'');
    if(pendIntakes.length)h+=pendIntakes.map(pendHTML).join('');
    if(!activeMin.length&&!pendIntakes.length&&q)h='<div class="empty-state" style="padding:16px">No active minimum clients match your search.</div>';
    if(releasedMin.length){
      h+='<details style="margin-top:12px"><summary style="cursor:pointer;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);padding:4px 0;list-style:none">&#9656; Released ('+releasedMin.length+')</summary><div style="margin-top:8px">'+releasedMin.map(c=>rowHTML(c,true)).join('')+'</div></details>';
    }
  }
  listEl.innerHTML=h;
}
// One-time migration (v2.7.0): fold the old separate phone-caseload list into the main
// roster as MIN clients assigned to the phone-caseload owner. Supervisor's machine only;
// the old localStorage list stays in place (dormant) as a safety net.
const MIN_MIGRATED_KEY='ptm_min_migrated_v1';
function minMigrateFromPhoneRoster(){
  try{
    if(LS.getItem(MIN_MIGRATED_KEY))return;
    if(tsIdentity().role!=='supervisor')return;
    const list=phoneRoster();
    if(!list.length){LS.setItem(MIN_MIGRATED_KEY,'1');return;}
    let added=0,releveled=0;
    list.filter(r=>r.status==='active').forEach(r=>{
      const probe={cmsId:r.cmsId,caseNum:r.caseNum,first:r.first,last:r.last};
      const c=clients.find(x=>rosterSamePerson(x,probe));
      if(c){if(c.sup!=='MIN'){c.sup='MIN';releveled++;}return;}
      if(released.find(x=>rosterSamePerson(x,probe)))return; // released on the main roster wins
      const dueISO=nextMondayFrom(todayISO());
      clients.push({id:uid(),hon:'Mr.',first:String(r.first||''),last:String(r.last||''),gender:'M',
        sup:'MIN',em:'NONE',cmsId:String(r.cmsId||''),caseNum:String(r.caseNum||''),
        installDate:isValidISODate(r.installDate)?r.installDate:'',conditions:'',excl:'',address:'',
        phone:String(r.phone||''),employment:'',nextReport:fmtDate(dueISO)+' (via phone)',reportDueDate:dueISO,
        reportTime:'',courtDate:'',courtRoom:'',courtMethod:'in person',court:'',nocontact:'',uds:false,
        monitor:phoneCaseloadOwnerName(),officer:'',judge:'',missedReport:false,missedNote:'',missedSince:null,
        medPhase:0,needsSetup:false});
      added++;
    });
    LS.setItem(MIN_MIGRATED_KEY,'1');
    if(added||releveled){
      save();
      toast('Minimum clients: '+added+' moved from the old phone-caseload list onto the shared roster'+(releveled?', '+releveled+' releveled to MIN':''));
    }
  }catch(e){console.warn('MIN migration failed:',e);}
}

