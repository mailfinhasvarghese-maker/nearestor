/* Touch screens: one finger scrolls the page, two fingers move and zoom the map. Load right after Leaflet. */
(function(){
 if(!window.L||!window.matchMedia||!window.matchMedia('(pointer: coarse)').matches)return;
 const TEXT={en:'Use two fingers to move the map',ml:'മാപ്പ് നീക്കാൻ രണ്ട് വിരലുകൾ ഉപയോഗിക്കുക',hi:'नक्शा खिसकाने के लिए दो उंगलियाँ इस्तेमाल करें'};
 L.Map.mergeOptions({dragging:false,touchZoom:true});
 L.Map.addInitHook(function(){
  const box=this.getContainer(),hint=document.createElement('div');
  hint.className='nz-map-hint';hint.setAttribute('aria-hidden','true');
  hint.style.cssText='position:absolute;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:20px;text-align:center;background:rgba(16,43,77,.55);color:#fff;font:700 15px/1.4 system-ui,sans-serif;pointer-events:none;opacity:0;transition:opacity .2s';
  box.appendChild(hint);
  let start=null,timer=0;
  const hide=()=>{clearTimeout(timer);hint.style.opacity='0';};
  box.addEventListener('touchstart',e=>{if(e.touches.length===1)start={x:e.touches[0].clientX,y:e.touches[0].clientY};else{start=null;hide();}},{passive:true});
  box.addEventListener('touchmove',e=>{
   if(!start||e.touches.length!==1||Math.hypot(e.touches[0].clientX-start.x,e.touches[0].clientY-start.y)<12)return;
   hint.textContent=TEXT[document.documentElement.getAttribute('data-language')||document.documentElement.lang]||TEXT.en;
   hint.style.opacity='1';clearTimeout(timer);timer=setTimeout(hide,1200);
  },{passive:true});
 });
})();
