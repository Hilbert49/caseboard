// ── Init ──
sdInitSignin(); // read the previous sign-in stamp BEFORE anything overwrites it
load();initIM();alertLoad();prDoneLoad();renderBackupStatus(); // weekly-download fallback backup moved to ptmEnhanceInit — it must run AFTER the folder restore settles; checkAutoFlags moved to tsInit/tsAfterConnect (v2.9.1) — it must run AFTER the initial roster merge
minMigrateFromPhoneRoster(); // v2.7.0 one-time: old phone-caseload list → MIN clients on the shared roster
applyRoleGating(); // v2.7.0: reception machines boot straight into the Front Desk screen
if(tsIdentity().role==='reception')showPanel('frontdesk');
bulletinCheck(); // v2.7.0: unacknowledged must-ack banners (from the cached broadcast) block at boot
const now=new Date();
document.getElementById('sidebar-date').textContent=now.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'});
document.getElementById('app-ver-label').textContent='v'+APP_VERSION;
applyDensity();
applyTheme();
applyAgencyConfig();
applyNavShortcutTitles();
document.getElementById('alert-month').value=todayISO().slice(0,7);
renderStartDay();renderDash();populateNoteClients();renderIMRoster();updateNavBadges();renderSyncLastLabel();
tsInit();
ptmEnhanceInit();
