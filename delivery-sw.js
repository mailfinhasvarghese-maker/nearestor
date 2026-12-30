const CACHE="nearestor-app-shell-v4";
const SHELL=["/","/index.html","/categories.html","/account.html","/orders.html","/delivery-login.html","/delivery-partner-login.html","/delivery-account-switch.html","/delivery-partner.html","/delivery-person.html","/delivery-operations.html","/nearestor.webmanifest","/delivery-app.webmanifest","/assets/nearestor-logo.svg","/assets/site-header.js?v=10","/assets/site-header.css?v=15","/delivery-offline.html","/offline.html"];
const DELIVERY_PATH=/^\/delivery-(login|partner-login|account-switch|partner|person|operations|offline)\.html$/;
self.addEventListener("install",event=>{event.waitUntil(caches.open(CACHE).then(async cache=>{await Promise.allSettled(SHELL.map(async path=>{try{const response=await fetch(path,{cache:"reload"});if(response.ok)await cache.put(path,response);}catch(error){console.warn("Nearestor shell asset unavailable:",path);}}));}).then(()=>self.skipWaiting()));});
self.addEventListener("activate",event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("nearestor-")&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));});
self.addEventListener("fetch",event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=="GET"||url.origin!==self.location.origin||url.pathname.startsWith("/api/"))return;
 if(request.mode==="navigate"){
  event.respondWith(fetch(request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy));}return response;}).catch(async()=>{
   const cached=await caches.match(request);if(cached)return cached;
   if(DELIVERY_PATH.test(url.pathname))return (await caches.match("/delivery-offline.html"))||Response.error();
   return (await caches.match("/offline.html"))||(await caches.match("/"))||Response.error();
  }));return;
 }
 if(url.pathname.startsWith("/assets/")||url.pathname.endsWith(".webmanifest")){
  event.respondWith(caches.match(request).then(cached=>cached||fetch(request).then(response=>{if(response.ok)caches.open(CACHE).then(cache=>cache.put(request,response.clone()));return response;})));
 }
});
