// ═══════════ PUBLIC DEMO MODE ═══════════
// This module exists only in the public CaseBoard demo build. It does two things:
//
//   1. Swaps the shared-folder adapter (SyncFS) for a localStorage-backed mock,
//      so the whole team-sync layer — snapshots, roster exchange, pages, front
//      desk, automatic backups — runs inside one browser with no folder, no
//      network, and no server. The production build talks to a shared network
//      folder through this same adapter interface; the demo just gives it a
//      different backend. Nothing you do here leaves your browser.
//
//   2. Seeds a deterministic synthetic caseload on first visit: ~48 fictional
//      clients (names are deliberately not real), two fictional teammate
//      snapshots so the supervisor views have a team to oversee, a few open
//      alerts, and an End-of-Day roster. Seeded from a fixed PRNG so every
//      visitor sees the same believable day. Reset any time with the banner
//      button or ?reset=1.

/* ── 1. localStorage-backed SyncFS mock ── */
(function(){
  var FILES='demo_syncfs:';
  SyncFS.state='connected';
  SyncFS.mode=function(){return 'demo';};
  SyncFS.connected=function(){return true;};
  SyncFS.connect=async function(){SyncFS.state='connected';return true;};
  SyncFS.restore=async function(){SyncFS.state='connected';};
  SyncFS.reconnect=async function(){SyncFS.state='connected';return true;};
  SyncFS.read=async function(name){return LS.getItem(FILES+name);};
  SyncFS.write=async function(name,text){LS.setItem(FILES+name,String(text));};
  SyncFS.list=async function(){
    var out=[];
    try{for(var i=0;i<window.localStorage.length;i++){var k=window.localStorage.key(i);if(k&&k.indexOf(FILES)===0)out.push(k.slice(FILES.length));}}catch(e){}
    return out;
  };
  // Automatic backups store alongside the mock "folder" instead of a backups/ subdir.
  var BK='demo_syncfs_backups:';
  bkDirList=async function(){
    var out=[];
    try{for(var i=0;i<window.localStorage.length;i++){var k=window.localStorage.key(i);if(k&&k.indexOf(BK)===0)out.push(k.slice(BK.length));}}catch(e){}
    return out;
  };
  bkDirWrite=async function(name,payload){LS.setItem(BK+name,payload);};
  bkDirRead=async function(name){return LS.getItem(BK+name);};
  bkDirDelete=async function(name){LS.removeItem(BK+name);};
})();

/* ── 2. seeded synthetic roster ── */
(function(){
  function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
  var rnd=mulberry32(20260716); // fixed seed — same roster for every visitor
  function pick(arr){return arr[Math.floor(rnd()*arr.length)];}
  function chance(p){return rnd()<p;}
  function localDay(off){var d=new Date(Date.now()+off*86400000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);}
  function usDay(off){var d=new Date(Date.now()+off*86400000);return (d.getMonth()+1)+'/'+d.getDate()+'/'+d.getFullYear();}
  function seedUid(i){return 'demo'+String(i).padStart(3,'0');}

  var FIRST=['Devon','Riley','Casey','Jordan','Alexis','Morgan','Quinn','Avery','Rowan','Skyler','Dana','Reese','Kendall','Harper','Emerson','Finley','Marcus','Elena','Terrence','Nadia','Victor','Simone','Andre','Paula'];
  // Surnames are deliberately synthetic — close enough to read naturally, odd enough
  // that nobody shares them. Never put a real client's name in this file.
  var LAST=['Sampleton','Mockbee','Testwick','Fauxberg','Nullford','Demozzi','Placemark','Stubfield','Loremton','Fictus','Exemplar','Mockler','Testa','Demoray','Fauxwell','Nulliby','Simulane','Draftman','Fillerton','Pseudon','Templer','Blankley','Provisio','Specimen'];
  var STREETS=['Main St','Sample Ave','Example Rd','Placeholder Blvd','Mockingbird Ln','Test Dr','Demo Ct','Filler Way'];
  var JOBS=['','','1st shift — warehouse','2nd shift — kitchen','part-time — retail','landscaping crew','3rd shift — plant','day labor — staffing agency'];
  var JUDGES=['Hon. J. Example','Hon. R. Placeholder','Hon. M. Specimen'];
  var MONITORS=['Alex Rivera','Jordan Lee','Sam Carter']; // Riley Nakamura carries the MIN/phone caseload
  var ROOMS=['12-A','13-D','15-B','9-C'];

  function makeClient(i){
    var sup=pick(['MIN','MED','MED','MAX','MAX']);
    var em=sup==='MIN'?pick(['NONE','NONE','CAM']):pick(['GPS_OPEN','GPS_OPEN','GPS_RESTRICT','CAM','GPS_CAM']);
    var gender=pick(['M','M','F','X']);
    var hon=gender==='M'?'Mr.':gender==='F'?'Ms.':'Mx.';
    var monitor=sup==='MIN'?'Riley Nakamura':MONITORS[i%MONITORS.length];
    var installOff=-(5+Math.floor(rnd()*120));
    var missed=chance(0.15);
    var missedOff=-(1+Math.floor(rnd()*14));
    var reportOff=missed?missedOff:Math.floor(rnd()*14)-2;
    var phone=chance(0.5)?'in-person':'via phone';
    var c={
      id:seedUid(i),
      first:FIRST[i%FIRST.length],last:LAST[(i*7+Math.floor(i/LAST.length))%LAST.length],
      hon:hon,gender:gender,sup:sup,em:em,
      cmsId:String(140000+i*37),caseNum:'2026 CR '+String(100+i).padStart(5,'0'),
      installDate:localDay(installOff),
      address:String(100+Math.floor(rnd()*880))+' '+pick(STREETS)+', Anytown OH',
      phone:'555-01'+String(10+Math.floor(rnd()*89)),
      employment:pick(JOBS),
      reportTime:chance(0.6)?pick(['09:00','10:30','13:00','15:00']):'',
      reportDueDate:localDay(reportOff),
      nextReport:usDay(reportOff)+' ('+phone+')',
      courtMethod:'in person',courtRoom:'',court:'',courtDate:null,
      conditions:chance(0.3)?pick(['No alcohol','Curfew 9pm','No contact with co-defendant','No alcohol; curfew 10pm']):'',
      excl:chance(0.1)?'123 Main St, Anytown OH (protected address)':'',
      nocontact:'',uds:chance(0.25),
      monitor:monitor,officer:'Officer Demo',judge:pick(JUDGES),
      missedReport:missed,missedSince:missed?localDay(missedOff):null,
      missedNote:missed?pick(['No show, phone rings out','Left VM twice, no callback','No show x2, phone disconnected','Missed download appointment']):'',
      needsSetup:!missed&&chance(0.06),
      medPhase:0,actionReportSent:false,actionReportSentDate:null,
      courtNotified:false,courtNotifiedDate:null,ftrEdited:false,ftrNarrative:''
    };
    if(chance(0.5)){
      var off=Math.floor(rnd()*28)+1;
      c.courtDate=localDay(off);c.courtRoom=pick(ROOMS);
      c.court=usDay(off)+' — Room '+c.courtRoom+' (in person)';
    }
    return c;
  }

  function seedAll(){
    var clients=[];for(var i=0;i<48;i++)clients.push(makeClient(i));
    localStorage.setItem('ptm_v3',JSON.stringify(clients));

    // End-of-Day roster: a handful of reported/failed entries for today
    var im=clients.slice(0,9).map(function(c,i){
      return{id:'demoim'+i,fn:c.first,ln:c.last,refId:c.cmsId,caseNum:c.caseNum,
        status:i<7?'reported':'failed',released:false,releasedDate:'',notes:'',obs:'',
        supLvl:c.sup,forPhoneOwner:c.sup==='MIN'};
    });
    localStorage.setItem('demo-initials-v2',JSON.stringify(im));

    // A few open alerts so Alerts + Start of Day have work to show
    var flagged=clients.filter(function(c){return c.missedReport;});
    var alerts=[
      {id:'demoal1',clientId:flagged[0]?flagged[0].id:clients[0].id,
       clientName:flagged[0]?(flagged[0].last+', '+flagged[0].first):(clients[0].last+', '+clients[0].first),
       refId:flagged[0]?flagged[0].cmsId:clients[0].cmsId,caseNum:flagged[0]?flagged[0].caseNum:clients[0].caseNum,
       cat:'cam',type:'CAM confirmed consumption',typeOther:'',date:localDay(0),time:'06:40',timephrase:'',
       disp:'pending',honorific:'',courtRequired:true,courtNotified:false,arDone:false,
       zoneAddr:'',zoneStatus:'',zoneClearTime:'',arrestFac:'',arrestStatus:'',arrestRelDate:''},
      {id:'demoal2',clientId:clients[3].id,clientName:clients[3].last+', '+clients[3].first,
       refId:clients[3].cmsId,caseNum:clients[3].caseNum,
       cat:'signal',type:'Loss of GPS signal',typeOther:'',date:localDay(-1),time:'22:15',timephrase:'overnight',
       disp:'pending',honorific:'',courtRequired:false,courtNotified:false,arDone:false,
       zoneAddr:'',zoneStatus:'',zoneClearTime:'',arrestFac:'',arrestStatus:'',arrestRelDate:''}
    ];
    localStorage.setItem('demo-alerts-v1',JSON.stringify(alerts));

    // Identity: supervisor view shows the whole app (their own caseload + team oversight)
    localStorage.setItem('ptm_sync_identity',JSON.stringify({name:'Alex Rivera',role:'supervisor'}));
    localStorage.setItem('ptm_firstrun_done_v1','1');
    localStorage.setItem('ptm_last_backup',localDay(0));

    // Two fictional teammate snapshots in the mock sync folder, so Team Sync's
    // "Who's current" table and Start of Day's team view have someone to show.
    ['Jordan Lee','Sam Carter'].forEach(function(name){
      var slug=name.toLowerCase().replace(/[^a-z0-9]+/g,'-');
      var mine=clients.filter(function(c){return c.monitor===name;});
      var missed=mine.filter(function(c){return c.missedReport;});
      var snap={type:'ptm_snapshot',version:1,app:APP_VERSION,role:'monitor',
        monitor:name,exported:new Date().toISOString(),rosterUpdatedAt:'',bulletinAcks:[],
        stats:{caseload:mine.length,missed:missed.length,needsSetup:mine.filter(function(c){return c.needsSetup;}).length,alertsOpen:0,prRemaining:0},
        flaggedFtr:missed.map(function(c){return{last:c.last,first:c.first,caseNum:c.caseNum,weeks:'1',needsAction:false};}),
        courtPending:[],intakesDone:[],intakesFtr:[],myAlerts:[]};
      localStorage.setItem('demo_syncfs:snapshot_'+slug+'.json',JSON.stringify(snap,null,1));
    });
  }

  window.demoReset=function(){
    try{localStorage.clear();sessionStorage.clear();}catch(e){}
    seedAll();
    location.replace(location.pathname); // drop ?reset=1 so reload doesn't loop
  };

  try{
    if(new URLSearchParams(location.search).get('reset')==='1'){window.demoReset();}
    else if(!localStorage.getItem('ptm_v3'))seedAll();
  }catch(e){}

  /* ── demo banner + first-visit hint ── */
  document.addEventListener('DOMContentLoaded',function(){
    if(!sessionStorage.getItem('demo_banner_hidden')){
      var b=document.createElement('div');
      b.id='demo-banner';
      b.innerHTML='<strong>Public demo.</strong> Every name and case here is fictional, and anything you add stays in your own browser — nothing is uploaded. Please don’t enter real client information.'
        +' <button data-act="reset" style="margin-left:10px;background:none;border:1px solid currentColor;border-radius:4px;color:inherit;cursor:pointer;padding:1px 8px">Reset demo data</button>'
        +' <button data-act="ok" style="margin-left:6px;background:#3b82f6;border:none;border-radius:4px;color:#fff;cursor:pointer;padding:2px 10px">Got it</button>';
      b.style.cssText='position:fixed;bottom:0;left:0;right:0;z-index:99999;background:#1e293b;color:#e2e8f0;font:13px/1.5 system-ui;padding:8px 16px;text-align:center;box-shadow:0 -2px 8px rgba(0,0,0,.3)';
      b.querySelector('[data-act=reset]').onclick=window.demoReset;
      b.querySelector('[data-act=ok]').onclick=function(){sessionStorage.setItem('demo_banner_hidden','1');b.remove();};
      document.body.appendChild(b);
    }
    if(!sessionStorage.getItem('demo_hint_seen')){
      sessionStorage.setItem('demo_hint_seen','1');
      var h=document.createElement('div');
      h.setAttribute('role','status');
      h.innerHTML='Try: <strong>Start of Day</strong> for the morning picture · open <strong>Client Roster</strong> and log a report · <strong>Team Sync</strong> to see the supervisor’s team view. <button style="margin-left:8px;background:none;border:1px solid currentColor;border-radius:4px;color:inherit;cursor:pointer;padding:0 8px">×</button>';
      h.style.cssText='position:fixed;top:10px;right:10px;max-width:360px;z-index:99998;background:#0f2f24;color:#c9f0dd;font:13px/1.5 system-ui;padding:10px 12px;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.35)';
      h.querySelector('button').onclick=function(){h.remove();};
      document.body.appendChild(h);
    }
  });
})();
