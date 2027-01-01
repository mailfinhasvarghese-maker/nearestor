const CACHE="nearestor-app-shell-v6";
const SHELL=["/","/index.html","/categories.html","/account.html","/orders.html","/delivery-login.html","/delivery-partner-login.html","/delivery-account-switch.html","/delivery-partner.html","/delivery-person.html","/delivery-operations.html","/nearestor.webmanifest","/delivery-app.webmanifest","/assets/nearestor-logo.svg","/assets/site-header.js?v=12","/assets/site-header.css?v=17","/delivery-offline.html","/offline.html"];
const DELIVERY_PATH=/^\/delivery-(login|partner-login|account-switch|partner|person|operations|offline)\.html$/;
self.addEventListener("install",event=>{event.waitUntil(caches.open(CACHE).then(async cache=>{await Promise.allSettled(SHELL.map(async path=>{try{const response=await fetch(path,{cache:"reload"});if(response.ok)await cache.put(path,response);}catch(error){console.warn("Nearestor shell asset unavailable:",path);}}));}).then(()=>self.skipWaiting()));});
self.addEventListener("activate",event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("nearestor-")&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));});

self.addEventListener("push",event=>{
 event.waitUntil((async()=>{
  let data={};try{data=event.data?event.data.json():{};}catch(_){}
  await self.registration.showNotification(data.title||"Nearestor",{
   body:data.body||"You have a new update. Open Nearestor to view it.",
   icon:"/assets/nearestor-pwa-icon.svg",badge:"/assets/nearestor-pwa-icon.svg",
   tag:data.tag||"nearestor-update",renotify:true,data:{url:data.url||"/"}
  });
 })());
});
self.addEventListener("notificationclick",event=>{
 event.notification.close();
 const target=new URL(event.notification.data?.url||"/",self.location.origin).href;
 event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
  for(const client of list){if(new URL(client.url).origin===self.location.origin){return client.focus().then(()=>client.navigate(target));}}
  return clients.openWindow(target);
 }));
});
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
