// Update the build number in the app, installer aliases and this worker together.
const BUILD='144';
const CACHE='lyrics-pwa-v'+BUILD;
const FILES=[
 './','./index.html','./install.html','./install-v52.html','./install-v53.html',
 './install-v54.html','./install-v63.html','./install-v64.html','./app.html',
 './manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png',
 './icon-maskable.png','./preview-lyrks.svg','./wordmark-dark.svg','./wordmark-light.svg',
 './brand-lockup-dark.svg','./brand-lockup-light.svg','./fonts/LeagueSpartan.ttf',
 './privacy.html','./terms.html'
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
   if(url.endsWith('/')||/\/(?:app|index|install(?:-v\d+)?)\.html$/.test(url)){
    const text=await response.text();
    if(!text.includes('<meta name="lyrks-build" content="'+BUILD+'">')||!text.includes('</html>'))throw Error('Incomplete Lyrks build')
   }
  }
 }catch(error){await caches.delete(CACHE);throw error}
}
// Allow connected sessions to finish with their current version before activation.
self.addEventListener('install',event=>event.waitUntil(installBuild()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(key=>/^lyrics-pwa-v\d+$/.test(key)&&key!==CACHE).map(key=>caches.delete(key)));
 await self.clients.claim()
})()));
// A network-only update page can verify this worker even while an older
// cache controls the running app. This check never interrupts a session.
self.addEventListener('message',event=>{
 if(event.data==='lyrks-build')event.ports?.[0]?.postMessage({build:BUILD})
});
self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET')return;
 const url=new URL(request.url);url.search='';url.hash='';
 if(!urls.has(url.href))return;
 event.respondWith((async()=>{
  try{
   const saved=await (await caches.open(CACHE)).match(url.href);
   if(saved?.ok)return saved
  }catch{}
  // Only a cache miss (for example after device eviction) needs the network.
  return fetch(request)
 })())
});
