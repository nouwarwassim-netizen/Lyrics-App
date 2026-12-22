// Update the build number in the app, installer aliases and this worker together.
const BUILD='159';
const CACHE='lyrics-pwa-v'+BUILD;
const FILES=[
 './','./index.html','./install.html','./install-v52.html','./install-v53.html',
 './install-v54.html','./install-v63.html','./install-v64.html','./app.html',
 './manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png',
 './icon-maskable.png','./preview-lyrks.svg','./wordmark-dark.svg','./wordmark-light.svg',
 './brand-lockup-dark.svg','./brand-lockup-light.svg','./fonts/LeagueSpartan.ttf',
 './privacy.html','./terms.html','./update.html'
];
const urls=new Set(FILES.map(path=>new URL(path,self.registration.scope).href));
async function installBuild(){
 const cache=await caches.open(CACHE);
 try{
  // addAll is atomic. Reject a stale HTML response during a rolling deployment.
  await cache.addAll([...urls].map(url=>new Request(url,{cache:'reload'})));
  for(const url of urls){
   const response=await cache.match(url);
   if(!response?.ok)throw Error('Missing offline file');
   if(url.endsWith('/')||/\/(?:app|index|update|install(?:-v\d+)?)\.html$/.test(url)){
    const text=await response.text();
    if(!text.includes('<meta name="lyrks-build" content="'+BUILD+'">')||!text.includes('</html>'))throw Error('Incomplete Lyrks build')
   }
  }
 }catch(error){await caches.delete(CACHE);throw error}
}
// Worker activation may happen automatically when the PWA closes. The
// worker and the user-approved app version therefore have separate lifecycles.
const CHOICE_CACHE='lyrks-version-choice-v1';
const CHOICE_URL=new URL('./.lyrks-approved-build',self.registration.scope).href;
const APP_URL=new URL('app.html',self.registration.scope).href;
const currentBuild=Number(BUILD);
const cacheFor=n=>'lyrics-pwa-v'+n;
let choiceLane=Promise.resolve();
function serializeChoice(fn){const job=choiceLane.then(fn);choiceLane=job.catch(()=>{});return job}
async function savedChoice(){
 const state=await caches.open(CHOICE_CACHE),response=await state.match(CHOICE_URL);
 const n=response?Number(await response.text()):0;
 return Number.isSafeInteger(n)&&n>0?n:0
}
async function writeChoice(n){
 const state=await caches.open(CHOICE_CACHE);
 await state.put(CHOICE_URL,new Response(String(n)))
}
async function completeBuild(n){
 if(!Number.isSafeInteger(n)||n<=0||!(await caches.keys()).includes(cacheFor(n)))return false;
 const cache=await caches.open(cacheFor(n));
 for(const url of urls){
  const r=await cache.match(url);if(!r?.ok)return false;
  if(url===APP_URL&&!(await r.text()).includes('<meta name="lyrks-build" content="'+n+'">'))return false
 }
 return true
}
async function initializeChoice(){
 const existing=await savedChoice();if(existing)return existing;
 // Upgrade from versions without a choice record: keep the previous complete
 // offline build, rather than silently treating installation as approval.
 const versions=(await caches.keys()).filter(k=>/^lyrics-pwa-v\d+$/.test(k)).map(k=>Number(k.slice('lyrics-pwa-v'.length))).filter(n=>n<currentBuild).sort((a,b)=>b-a);
 let selected=currentBuild;
 for(const n of versions)if(await completeBuild(n)){selected=n;break}
 await writeChoice(selected);return selected
}
function selectedBuild(){return serializeChoice(initializeChoice)}
async function pruneBuilds(selected){
 const keys=await caches.keys();
 await Promise.all(keys.filter(k=>/^lyrics-pwa-v\d+$/.test(k)&&k!==cacheFor(selected)&&k!==CACHE).map(k=>caches.delete(k)))
}
async function approveBuild(target){
 return serializeChoice(async()=>{
  const old=await initializeChoice();
  if(target!==currentBuild||target<old||!await completeBuild(target))throw Error('Build not ready');
  await writeChoice(target);
  // The decision is durable before any reload. Keep the previous cache until
  // the next activation; live documents are not navigated or reloaded.
  return target
 })
}
self.addEventListener('install',event=>event.waitUntil(installBuild().then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 await serializeChoice(async()=>{const selected=await initializeChoice();await pruneBuilds(selected)});
 await self.clients.claim()
})()));
// A link opened outside the installed app may return to an existing app window.
// Never open an app tab or navigate another client (it may contain a draft).
async function focusLyrks(){
 const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 const app=new URL('app.html',self.registration.scope);
 const client=windows.find(c=>{
  const url=new URL(c.url);
  return url.origin===app.origin&&url.pathname===app.pathname&&c.frameType!=='nested'
 });
 if(!client)return 'closed';
 try{await client.focus();return 'focused'}catch{return 'tap'}
}
self.addEventListener('message',event=>{
 const port=event.ports?.[0];
 if(!port)return;
 if(event.data==='lyrks-build'){port.postMessage({build:BUILD});return}
 if(event.data?.type==='lyrks-approve-build'){
  if(!event.source?.url||!sameApp(event.source.url)){port.postMessage({approved:false});return}
  event.waitUntil(approveBuild(Number(event.data.build)).then(build=>port.postMessage({approved:true,build}),()=>port.postMessage({approved:false})));
  return
 }
 if(event.data!=='lyrks-return'||!event.source?.url)return;
 const from=new URL(event.source.url),page=new URL('update.html',self.registration.scope);
 if(from.origin!==page.origin||from.pathname!==page.pathname)return;
 event.waitUntil(focusLyrks().then(status=>port.postMessage({status}),()=>port.postMessage({status:'closed'})))
});
function sameApp(url){
 try{const u=new URL(url);return u.origin===new URL(APP_URL).origin&&u.pathname===new URL(APP_URL).pathname}catch{return false}
}
async function legacyApproval(event,request,selected){
 // v155–158 explicitly reloaded with lyrksUpdated after the Update now
 // button. Accept that old in-app transition once, not ordinary reopening.
 if(selected>=159||request.mode!=='navigate'||Number(new URL(request.url).searchParams.get('lyrksUpdated'))!==currentBuild)return selected;
 let fromApp=sameApp(request.referrer);
 if(!fromApp&&event.replacesClientId&&self.clients.get){
  const client=await self.clients.get(event.replacesClientId);fromApp=!!client&&sameApp(client.url)
 }
 if(!fromApp)return selected;
 return approveBuild(currentBuild)
}
// A partially evicted old cache cannot run offline. Offer a deliberate
// recovery update rather than forcing a version change or clearing song data.
function unavailablePage(){
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lyrks recovery</title><style>body{margin:0;background:#131416;color:#eee;font:16px system-ui;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box}main{max-width:420px}h1{color:#b8df0d}button{display:block;width:100%;margin:12px 0;padding:14px;border:1px solid #4b4e51;border-radius:10px;background:#25282c;color:#eee;font:600 16px system-ui}#approve{background:#b8df0d;color:#131416}</style><main><h1>Lyrks</h1><h2>Saved app version unavailable</h2><p>Your songbook has not been changed. You can retry, or choose the downloaded update.</p><button id="approve">Update to Lyrks v'+BUILD+'</button><button id="retry">Retry current version</button><p id="status" role="status"></p></main><script>const status=document.getElementById("status"),button=document.getElementById("approve");document.getElementById("retry").onclick=()=>location.replace("./app.html");button.onclick=()=>{button.disabled=true;status.textContent="Updating…";const channel=new MessageChannel(),timer=setTimeout(()=>{button.disabled=false;status.textContent="Update not completed. Try again."},5000);channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();if(e.data.approved)location.replace("./app.html?lyrksUpdated="+e.data.build);else{button.disabled=false;status.textContent="Update not completed. Try again."}};try{navigator.serviceWorker.controller.postMessage({type:"lyrks-approve-build",build:'+BUILD+'},[channel.port2])}catch{clearTimeout(timer);button.disabled=false;status.textContent="Update unavailable. Try again."}};</script></html>';
 return new Response(html,{status:200,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})
}
self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET')return;
 const url=new URL(request.url);url.search='';url.hash='';
 if(!urls.has(url.href))return;
 event.respondWith((async()=>{
  try{
   let selected=await selectedBuild();
   if(url.href===APP_URL)selected=await legacyApproval(event,request,selected);
   const cache=await caches.open(cacheFor(selected)),saved=await cache.match(url.href);
   if(saved?.ok)return saved;
   // Never silently replace a previously approved app with the candidate if
   // the browser has evicted part of the older cached release.
   if(selected!==currentBuild){
    if(request.mode==='navigate'&&url.href===APP_URL)return unavailablePage();
    return new Response('Saved app asset unavailable',{status:503})
   }
  }catch(error){
   return new Response('Lyrks could not open the selected offline version. Your songbook has not been modified.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})
  }
  // Fresh installation / latest approved build: only a cache miss falls back.
  return fetch(request)
 })())
});
