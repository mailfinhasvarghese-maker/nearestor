(function(){
  const API='https://api.nearestor.com';
  window.NearestorAddressMap={mount:function(o){
    const el=id=>document.getElementById(id),mapEl=el(o.mapId);if(!mapEl||!window.L)return null;
    const initial=Number.isFinite(o.lat)&&Number.isFinite(o.lng),center=initial?[o.lat,o.lng]:[10.15,76.35];
    const map=L.map(mapEl,{scrollWheelZoom:false}).setView(center,initial?16:9);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
    let marker=null,timer=null,controller=null;
    const latInput=el(o.latInputId),lngInput=el(o.lngInputId),search=el(o.searchId),box=el(o.suggestionsId),status=el(o.statusId);
    function setPoint(lat,lng,label){lat=Number(lat);lng=Number(lng);if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return;latInput.value=lat.toFixed(7);lngInput.value=lng.toFixed(7);if(marker)marker.setLatLng([lat,lng]);else marker=L.marker([lat,lng],{draggable:true}).addTo(map);marker.off('dragend').on('dragend',e=>{const p=e.target.getLatLng();setPoint(p.lat,p.lng,'Pin adjusted');});map.setView([lat,lng],Math.max(map.getZoom(),15));if(label&&label!=='Map pin selected')search.value=label;status.textContent='Location selected · '+lat.toFixed(5)+', '+lng.toFixed(5);}
    if(initial)setPoint(o.lat,o.lng,'');
    map.on('click',e=>setPoint(e.latlng.lat,e.latlng.lng,'Map pin selected'));
    search.addEventListener('input',()=>{clearTimeout(timer);if(controller)controller.abort();const q=search.value.trim();if(q.length<3){box.style.display='none';return;}timer=setTimeout(async()=>{controller=new AbortController();try{const r=await fetch(API+'/api/delivery/geocode?q='+encodeURIComponent(q),{signal:controller.signal});const d=await r.json();if(!r.ok)throw Error(d.error||'Search unavailable');box.innerHTML='';(d.features||[]).forEach(p=>{const b=document.createElement('button');b.type='button';b.textContent=p.label;b.onclick=()=>{setPoint(p.lat,p.lng,p.label);box.style.display='none';};box.appendChild(b);});if(!box.children.length){const b=document.createElement('button');b.type='button';b.textContent='No results. Tap the map to choose a pin.';box.appendChild(b);}box.style.display='block';}catch(e){if(e.name!=='AbortError'){box.innerHTML='';const b=document.createElement('button');b.type='button';b.textContent='Address search unavailable. You can still tap the map.';box.appendChild(b);box.style.display='block';}}},400);});
    el(o.locateId).addEventListener('click',()=>{if(!navigator.geolocation){status.textContent='Location is not supported by this browser.';return;}status.textContent='Finding your current location…';navigator.geolocation.getCurrentPosition(p=>setPoint(p.coords.latitude,p.coords.longitude,'Current location'),e=>{status.textContent=e.code===1?'Location permission was denied. Search or tap the map instead.':'Could not get your location. Search or tap the map instead.';},{enableHighAccuracy:true,timeout:15000,maximumAge:30000});});
    setTimeout(()=>map.invalidateSize(),100);
    return {destroy:function(){clearTimeout(timer);if(controller)controller.abort();map.remove();}};
  }};
})();
