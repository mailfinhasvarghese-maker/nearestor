/* Nearestor shared header, footer and language. The only copy: edit here, not in pages.
   Load it without defer, exactly where the header should appear. */
(function(){
 const HEADER="<header class=\"nav\">\n  <div class=\"wrap nav-inner\">\n    <a class=\"brand\" href=\"/\" aria-label=\"Nearestor — Services Nearby, Always\">\n      <svg class=\"brand-mark\" viewBox=\"0 0 40 40\" role=\"img\" aria-label=\"Nearestor\"><path d=\"M20 3.5c-8 0-14.5 6.4-14.5 14.3C5.5 28.4 20 37 20 37s14.5-8.6 14.5-19.2C34.5 9.9 28 3.5 20 3.5Z\" fill=\"#20B486\"/><path d=\"M13 25V14h3.1l7.8 7.2V14H27v11h-3.1l-7.8-7.2V25Z\" fill=\"#fff\"/></svg>\n      <span class=\"brand-wordmark\">Nearestor</span>\n    </a>\n    <button class=\"btn outline search-locally-btn\" id=\"searchLocallyBtn\" type=\"button\" aria-label=\"Search locally\" title=\"Search locally\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z\"></path><circle cx=\"12\" cy=\"10\" r=\"2.5\"></circle></svg><span>Search Locally</span></button>\n    <div class=\"header-search-wrap\">\n      <form class=\"header-search\" id=\"headerSearchForm\" role=\"search\" aria-label=\"Search Nearestor services\">\n        <svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"10.8\" cy=\"10.8\" r=\"7\"></circle><path d=\"m16 16 5 5\"></path></svg>\n        <span class=\"header-search-input-wrap\"><input id=\"headerSearchInput\" type=\"search\" placeholder=\"Search services or providers\" aria-label=\"Search services, providers or locations\" autocomplete=\"off\"><span class=\"rotating-search-placeholder\" id=\"rotatingSearchPlaceholder\" aria-hidden=\"true\"></span></span>\n        <button class=\"voice-search-toggle\" id=\"voiceSearchToggle\" type=\"button\" aria-label=\"Search by voice\" title=\"Search by voice\" aria-pressed=\"false\" onclick=\"if(window.startVoiceSearch){startVoiceSearch();}return false;\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"9\" y=\"2\" width=\"6\" height=\"12\" rx=\"3\"></rect><path d=\"M5 10a7 7 0 0 0 14 0M12 17v5m-4 0h8\"></path></svg></button>\n        <button class=\"advanced-search-toggle\" id=\"advancedSearchToggle\" type=\"button\" aria-label=\"Advanced search\" title=\"Advanced search\" aria-expanded=\"false\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 7h9M17 7h3M4 17h3M11 17h9\"></path><circle cx=\"15\" cy=\"7\" r=\"2\"></circle><circle cx=\"9\" cy=\"17\" r=\"2\"></circle></svg></button>\n      </form>\n      <div id=\"headerSearchSuggestions\" role=\"listbox\" class=\"header-search-suggestions\"></div>\n    </div>\n    <nav class=\"links\" aria-label=\"Language and account\">\n      <button class=\"auth-open-btn\" id=\"authOpen\" type=\"button\" aria-label=\"Login\" title=\"Login\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" focusable=\"false\"><circle cx=\"12\" cy=\"8\" r=\"4\"></circle><path d=\"M4 21a8 8 0 0 1 16 0\"></path></svg><span id=\"authButtonLabel\">Login</span></button>\n          <div class=\"guest-language-control\" id=\"guestLanguageControl\">\n        <button type=\"button\" id=\"guestLanguageButton\" aria-label=\"Change language\" title=\"Change language\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"9\"></circle><path d=\"M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18\"></path></svg><span id=\"nzLangLabel\">EN</span></button>\n        <div class=\"guest-language-menu\" id=\"guestLanguageMenu\" hidden><button type=\"button\" data-lang=\"en\" data-guest-language=\"en\">English</button><button type=\"button\" data-lang=\"ml\" data-guest-language=\"ml\">മലയാളം</button><button type=\"button\" data-lang=\"hi\" data-guest-language=\"hi\">हिन्दी</button></div>\n      </div>\n    </nav>\n  </div>\n</header>";
 const FOOTER="<footer class=\"footer nz-footer\">\n  <div class=\"wrap footer-inner\">\n    <a class=\"brand\" href=\"/\" aria-label=\"Nearestor — Services Nearby, Always\"><svg class=\"brand-mark\" viewBox=\"0 0 40 40\" role=\"img\" aria-label=\"Nearestor\"><path d=\"M20 3.5c-8 0-14.5 6.4-14.5 14.3C5.5 28.4 20 37 20 37s14.5-8.6 14.5-19.2C34.5 9.9 28 3.5 20 3.5Z\" fill=\"#20B486\"/><path d=\"M13 25V14h3.1l7.8 7.2V14H27v11h-3.1l-7.8-7.2V25Z\" fill=\"#fff\"/></svg><span class=\"brand-wordmark\">Nearestor</span></a>\n    <span data-nz=\"designed\">Designed for Kerala</span>\n    <span>© <span class=\"nz-year\"></span> Nearestor</span>\n  </div>\n</footer>";
 const BOTTOM="<nav class=\"nz-bottom\" aria-label=\"Main mobile navigation\">\n <a href=\"/\" data-nz-nav=\"home\" aria-label=\"Home\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z\"/></svg><span data-nz=\"home\">Home</span></a>\n <a href=\"/categories.html\" data-nz-nav=\"categories\" aria-label=\"Categories\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/></svg><span data-nz=\"categories\">Categories</span></a>\n <a href=\"/account.html\" data-nz-nav=\"account\" aria-label=\"Account\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"8\" r=\"4\"/><path d=\"M4 21a8 8 0 0 1 16 0\"/></svg><span data-nz=\"account\">Account</span></a>\n <a href=\"/orders.html\" data-nz-nav=\"orders\" aria-label=\"Orders\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M6 3h12v18l-6-3-6 3z\"/><path d=\"M9 8h6M9 12h6\"/></svg><span data-nz=\"orders\">Orders</span></a>\n</nav>";
 const TEXT={
  en:{login:'Login',account:'Account',local:'Search Locally',search:'Search services or providers',designed:'Designed for Kerala',home:'Home',categories:'Categories',orders:'Orders'},
  ml:{login:'ലോഗിൻ',account:'അക്കൗണ്ട്',local:'സമീപത്ത് തിരയുക',search:'സേവനങ്ങൾ തിരയുക',designed:'കേരളത്തിനായി രൂപകൽപ്പന ചെയ്തത്',home:'ഹോം',categories:'വിഭാഗങ്ങൾ',orders:'ഓർഡറുകൾ'},
  hi:{login:'लॉगिन',account:'अकाउंट',local:'आस-पास खोजें',search:'सेवाएँ खोजें',designed:'केरल के लिए बनाया गया',home:'होम',categories:'श्रेणियाँ',orders:'ऑर्डर'}
 };
 const LABEL={en:'EN',ml:'മലയാളം',hi:'हिन्दी'};
 const get=(store,key)=>{try{return window[store].getItem(key);}catch(e){return null;}};
 const set=(store,key,value)=>{try{window[store].setItem(key,value);}catch(e){}};
 const token=get('localStorage','nattukaar_token');
 const chosen=get('localStorage','nearestor-language-choice');
 const remember=l=>{set('localStorage','nearestor-language',l);set('sessionStorage','nattukaar-guest-language',l);};
 let language=chosen||get('sessionStorage','nattukaar-guest-language')||get('localStorage','nearestor-language')||'en';
 if(!token&&!chosen&&language==='en'&&get('localStorage','nearestor-region')==='Kerala')language='ml';
 if(!TEXT[language])language='en';
 if(!token)remember(language);

 document.currentScript.insertAdjacentHTML('beforebegin',HEADER);
 const header=document.querySelector('header.nav');
 const legacy=['/','/index.html','/category.html'].includes(location.pathname);

 function paint(){
  const current=document.documentElement.getAttribute('data-language')||language;
  const t=TEXT[current]||TEXT.en;
  const write=(node,value)=>{if(node&&node.textContent!==value)node.textContent=value;};
  write(document.getElementById('nzLangLabel'),LABEL[current]||'EN');
  if(!legacy){
   write(document.getElementById('authButtonLabel'),token?t.account:t.login);
  }
  write(header.querySelector('#searchLocallyBtn span'),t.local);
  const input=header.querySelector('#headerSearchInput');if(input)input.placeholder=t.search;
  document.querySelectorAll('[data-nz]').forEach(node=>write(node,t[node.dataset.nz]));
 }

 function finish(){
  document.body.insertAdjacentHTML('beforeend',FOOTER+BOTTOM);
  document.body.classList.add('nz-shell');
  document.querySelectorAll('.nz-year').forEach(n=>n.textContent=new Date().getFullYear());
  const path=location.pathname.replace(/\.html$/,'');
  const active=({'/':'home','/index':'home','/categories':'categories','/category':'categories','/account':'account','/orders':'orders'})[path];
  document.querySelectorAll('[data-nz-nav]').forEach(a=>a.classList.toggle('active',a.dataset.nzNav===active));
  paint();
  new MutationObserver(paint).observe(document.documentElement,{attributes:true,attributeFilter:['data-language']});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',finish);else finish();

 const sync=()=>{if(window.scrollY>80)header.classList.add('is-scrolled');else if(window.scrollY<10)header.classList.remove('is-scrolled');};
 sync();window.addEventListener('scroll',sync,{passive:true});
 if(token)header.classList.add('is-authenticated');

 const button=header.querySelector('#guestLanguageButton'),menu=header.querySelector('#guestLanguageMenu');
 button.addEventListener('click',()=>{menu.hidden=!menu.hidden;});
 document.addEventListener('click',event=>{if(!header.querySelector('#guestLanguageControl').contains(event.target))menu.hidden=true;});
 menu.querySelectorAll('[data-lang]').forEach(item=>item.addEventListener('click',async()=>{
  let picked=item.dataset.lang;
  item.disabled=true;
  try{
   if(token){
    const response=await fetch('https://api.nearestor.com/api/account/language',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({language:picked})});
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Could not save language');
    picked=data.language||picked;
   }
   set('localStorage','nearestor-language-choice',picked);remember(picked);location.reload();
  }catch(error){alert(error.message);item.disabled=false;}
 }));

 /* Kerala visitors who have not picked a language get Malayalam. */
 async function detectRegion(){
  if(token||chosen||get('localStorage','nearestor-region'))return;
  let region='';
  try{
   const permission=navigator.permissions&&await navigator.permissions.query({name:'geolocation'});
   if(permission&&permission.state==='granted'){
    const position=await new Promise((ok,no)=>navigator.geolocation.getCurrentPosition(ok,no,{timeout:8000,maximumAge:300000}));
    const response=await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=5&accept-language=en&lat='+position.coords.latitude+'&lon='+position.coords.longitude);
    region=(await response.json()).address?.state||'';
   }
  }catch(e){}
  if(!region){try{const response=await fetch('https://api.nearestor.com/api/geo');if(response.ok)region=(await response.json()).region||'';}catch(e){}}
  if(!region)return;
  set('localStorage','nearestor-region',region);
  if(region==='Kerala'&&language==='en'){remember('ml');location.reload();}
 }
 detectRegion();

 if(!legacy){
  header.querySelector('#headerSearchForm').addEventListener('submit',event=>{
   event.preventDefault();
   const query=header.querySelector('#headerSearchInput').value.trim();
   if(query)location.href='/category.html?query='+encodeURIComponent(query);
  });
  header.querySelector('#searchLocallyBtn').addEventListener('click',()=>{location.href='/categories.html?nearby=1';});
  header.querySelector('#authOpen').addEventListener('click',()=>{location.href=token?'/account.html':'/?return_to='+encodeURIComponent(location.pathname+location.search);});
 }
})();
