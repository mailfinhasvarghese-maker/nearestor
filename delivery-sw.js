const CACHE="nearestor-delivery-shell-v69";
const SHELL=["/delivery-login.html","/delivery-partner-login.html","/delivery-account-switch.html","/delivery-partner.html","/delivery-person.html","/delivery-operations.html","/delivery-offline.html","/delivery-app.webmanifest","/assets/nearestor-logo.svg","/assets/site-header.js?v=10","/assets/site-header.css?v=15"];
self.addEventListener("install",event=>{event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting()));});
self.addEventListener("activate",event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("nearestor-delivery-")&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));});
self.addEventListener("fetch",event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=="GET"||url.origin!==self.location.origin||url.pathname.startsWith("/api/"))return;
 // The worker has root scope because delivery pages currently live at the site root.
 // Keep its navigation handling strictly limited to delivery pages so it cannot
 // serve a delivery offline screen for marketplace pages when the network is down.
 if(!/^\/delivery-(login|partner-login|account-switch|partner|person|operations|offline)\.html$/.test(url.pathname))return;
 if(request.mode==="navigate"){
  event.respondWith(fetch(request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy));}return response;}).catch(async()=>await caches.match(request)||await caches.match("/delivery-offline.html")));
 }
});
