/* ── v2.3.0 PWA runtime: registration, update flow, install prompt ──
 * The hosted build ships this HTML alongside manifest.webmanifest + sw.js.
 * Opened via file:// (USB-stick fallback) or in a browser without service
 * workers, every branch below no-ops silently. */
(function(){
  'use strict';
  var swReg=null;

  function pwaUpdateReady(reg){
    if(document.getElementById('pwa-update-bar'))return;
    var bar=document.createElement('div');
    bar.id='pwa-update-bar';
    bar.setAttribute('role','status');
    bar.setAttribute('aria-live','polite');
    bar.style.cssText='position:fixed;bottom:14px;left:50%;transform:translateX(-50%);z-index:9000;'
      +'background:var(--sb-bg);color:var(--border-2);font-size:13px;padding:10px 16px;border-radius:8px;'
      +'box-shadow:0 4px 16px rgba(0,0,0,.35);display:flex;gap:12px;align-items:center';
    bar.innerHTML='<span>Update ready — reload to apply.</span>'
      +'<button id="pwa-update-reload" style="background:var(--accent);border:none;color:var(--on-accent);padding:4px 12px;'
      +'border-radius:6px;cursor:pointer;font-size:13px">Reload</button>'
      +'<button id="pwa-update-later" style="background:none;border:1px solid var(--muted-2);color:inherit;'
      +'padding:4px 10px;border-radius:6px;cursor:pointer;font-size:13px">Later</button>';
    document.body.appendChild(bar);
    document.getElementById('pwa-update-later').onclick=function(){bar.remove();};
    document.getElementById('pwa-update-reload').onclick=function(){
      if(reg.waiting){
        // Reload only once the new worker actually takes control.
        navigator.serviceWorker.addEventListener('controllerchange',function(){location.reload();},{once:true});
        reg.waiting.postMessage('SKIP_WAITING');
      }else{location.reload();}
    };
  }

  function watchForUpdate(reg){
    if(reg.waiting&&navigator.serviceWorker.controller){pwaUpdateReady(reg);return;}
    reg.addEventListener('updatefound',function(){
      var nw=reg.installing;
      if(!nw)return;
      nw.addEventListener('statechange',function(){
        if(nw.state==='installed'&&navigator.serviceWorker.controller)pwaUpdateReady(reg);
      });
    });
  }

  // ── v2.11.1: staff-login banner. The worker serves the cached shell when the
  // host answers 401 (basic auth, no cached credentials) and tells us why; we
  // surface a deliberate Sign-in affordance instead of a mystery white page.
  // The reload is user-initiated, so the browser's password dialog appears at a
  // calm moment — and if it misbehaves, the worker's cache fallback catches it.
  function pwaAuthBanner(){
    if(document.getElementById('pwa-auth-bar'))return;
    var bar=document.createElement('div');
    bar.id='pwa-auth-bar';
    bar.setAttribute('role','status');
    bar.setAttribute('aria-live','polite');
    bar.style.cssText='position:fixed;bottom:64px;left:50%;transform:translateX(-50%);z-index:9000;'
      +'background:var(--amber-soft);color:var(--amber-ink);border:1px solid var(--amber-border);font-size:13px;'
      +'font-weight:600;padding:10px 16px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.25);'
      +'display:flex;gap:12px;align-items:center;max-width:calc(100% - 32px)';
    bar.innerHTML='<span>Running from the saved copy — Staff login needed to fetch updates.</span>'
      +'<button id="pwa-auth-signin" style="background:var(--accent);border:none;color:var(--on-accent);padding:4px 12px;'
      +'border-radius:6px;cursor:pointer;font-size:13px;font-weight:600">Sign in</button>'
      +'<button id="pwa-auth-later" aria-label="Dismiss" style="background:none;border:none;color:inherit;'
      +'font-size:16px;cursor:pointer;padding:0 2px">×</button>';
    document.body.appendChild(bar);
    document.getElementById('pwa-auth-signin').onclick=function(){location.reload();};
    document.getElementById('pwa-auth-later').onclick=function(){bar.remove();};
  }

  if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1')){
    navigator.serviceWorker.addEventListener('message',function(ev){
      var d=ev.data;
      if(d&&d.type==='ptm-auth-needed')pwaAuthBanner();
      else if(d&&d.type==='ptm-auth-ok'){var b=document.getElementById('pwa-auth-bar');if(b)b.remove();}
    });
    window.addEventListener('load',function(){
      navigator.serviceWorker.register('sw.js?v='+encodeURIComponent(APP_VERSION))
        .then(function(reg){swReg=reg;watchForUpdate(reg);})
        .catch(function(){/* SW is progressive enhancement; the app runs fine without it */});
      // Boot race: a 401 broadcast may predate our listener — ask the worker directly.
      if(navigator.serviceWorker.controller)navigator.serviceWorker.controller.postMessage('AUTH_STATUS?');
    });
  }

  // Install affordance: Chrome/Edge fire beforeinstallprompt when installable.
  var deferredInstall=null;
  window.addEventListener('beforeinstallprompt',function(e){
    e.preventDefault();
    deferredInstall=e;
    var btn=document.getElementById('pwa-install-btn');
    if(btn)btn.style.display='';
  });
  window.addEventListener('appinstalled',function(){
    deferredInstall=null;
    var btn=document.getElementById('pwa-install-btn');
    if(btn)btn.style.display='none';
    if(typeof toast==='function')toast('Installed — PTM now opens in its own window.');
  });
  window.pwaInstall=function(){
    if(!deferredInstall)return;
    deferredInstall.prompt();
    deferredInstall.userChoice.then(function(){deferredInstall=null;});
  };
})();
