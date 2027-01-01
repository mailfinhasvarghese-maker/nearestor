/* Nearestor shared header, footer and language. The only copy: edit here, not in pages.
   Load it without defer, exactly where the header should appear. */
(function(){
 /* Provider, store, delivery and admin pages ask for the slim header with data-workspace:
    logo, notifications, language, account and logout. Customer pages get the full header. */
 const workspace=document.currentScript.dataset.workspace||'';

 const HEADER="<header class=\"nav\">\n  <div class=\"wrap nav-inner\">\n    <a class=\"brand\" href=\"/\" aria-label=\"Nearestor — Services Nearby, Always\">\n      <svg class=\"brand-mark\" viewBox=\"0 0 40 40\" role=\"img\" aria-label=\"Nearestor\"><path d=\"M20 3.5c-8 0-14.5 6.4-14.5 14.3C5.5 28.4 20 37 20 37s14.5-8.6 14.5-19.2C34.5 9.9 28 3.5 20 3.5Z\" fill=\"#20B486\"/><path d=\"M13 25V14h3.1l7.8 7.2V14H27v11h-3.1l-7.8-7.2V25Z\" fill=\"#fff\"/></svg>\n      <span class=\"brand-wordmark\">Nearestor</span>\n    </a>\n    <button class=\"btn outline search-locally-btn\" id=\"searchLocallyBtn\" type=\"button\" aria-label=\"Search locally\" title=\"Search locally\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z\"></path><circle cx=\"12\" cy=\"10\" r=\"2.5\"></circle></svg><span>Search Locally</span></button>\n    <div class=\"header-search-wrap\">\n      <form class=\"header-search\" id=\"headerSearchForm\" role=\"search\" aria-label=\"Search Nearestor services\">\n        <svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"10.8\" cy=\"10.8\" r=\"7\"></circle><path d=\"m16 16 5 5\"></path></svg>\n        <span class=\"header-search-input-wrap\"><input id=\"headerSearchInput\" type=\"search\" placeholder=\"Search services or providers\" aria-label=\"Search services, providers or locations\" autocomplete=\"off\"><span class=\"rotating-search-placeholder\" id=\"rotatingSearchPlaceholder\" aria-hidden=\"true\"></span></span>\n        <button class=\"voice-search-toggle\" id=\"voiceSearchToggle\" type=\"button\" aria-label=\"Search by voice\" title=\"Search by voice\" aria-pressed=\"false\" onclick=\"if(window.startVoiceSearch){startVoiceSearch();}return false;\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"9\" y=\"2\" width=\"6\" height=\"12\" rx=\"3\"></rect><path d=\"M5 10a7 7 0 0 0 14 0M12 17v5m-4 0h8\"></path></svg></button>\n        <button class=\"advanced-search-toggle\" id=\"advancedSearchToggle\" type=\"button\" aria-label=\"Advanced search\" title=\"Advanced search\" aria-expanded=\"false\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 7h9M17 7h3M4 17h3M11 17h9\"></path><circle cx=\"15\" cy=\"7\" r=\"2\"></circle><circle cx=\"9\" cy=\"17\" r=\"2\"></circle></svg></button>\n      </form>\n      <div id=\"headerSearchSuggestions\" role=\"listbox\" class=\"header-search-suggestions\"></div>\n    </div>\n    <nav class=\"links\" aria-label=\"Language and account\">\n      <div class=\"nz-notify\"><button type=\"button\" id=\"nzBell\" aria-label=\"Notifications\" aria-expanded=\"false\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9\"/><path d=\"M10 21h4\"/></svg><b id=\"nzBadge\" hidden></b></button><div id=\"nzPanel\" hidden></div></div><button class=\"auth-open-btn\" id=\"authOpen\" type=\"button\" aria-label=\"Login\" title=\"Login\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" focusable=\"false\"><circle cx=\"12\" cy=\"8\" r=\"4\"></circle><path d=\"M4 21a8 8 0 0 1 16 0\"></path></svg><span id=\"authButtonLabel\">Login</span></button>\n          <div class=\"guest-language-control\" id=\"guestLanguageControl\">\n        <button type=\"button\" id=\"guestLanguageButton\" aria-label=\"Change language\" title=\"Change language\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"9\"></circle><path d=\"M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18\"></path></svg><span id=\"nzLangLabel\">EN</span></button>\n        <div class=\"guest-language-menu\" id=\"guestLanguageMenu\" hidden><button type=\"button\" data-lang=\"en\" data-guest-language=\"en\">English</button><button type=\"button\" data-lang=\"ml\" data-guest-language=\"ml\">മലയാളം</button><button type=\"button\" data-lang=\"hi\" data-guest-language=\"hi\">हिन्दी</button></div>\n      </div>\n    </nav>\n  </div>\n</header>";
 const FOOTER="<footer class=\"footer nz-footer\">\n  <div class=\"wrap footer-inner\">\n    <a class=\"brand\" href=\"/\" aria-label=\"Nearestor — Services Nearby, Always\"><svg class=\"brand-mark\" viewBox=\"0 0 40 40\" role=\"img\" aria-label=\"Nearestor\"><path d=\"M20 3.5c-8 0-14.5 6.4-14.5 14.3C5.5 28.4 20 37 20 37s14.5-8.6 14.5-19.2C34.5 9.9 28 3.5 20 3.5Z\" fill=\"#20B486\"/><path d=\"M13 25V14h3.1l7.8 7.2V14H27v11h-3.1l-7.8-7.2V25Z\" fill=\"#fff\"/></svg><span class=\"brand-wordmark\">Nearestor</span></a>\n    <span data-nz=\"designed\">Designed for Kerala</span>\n    <span>© <span class=\"nz-year\"></span> Nearestor</span>\n    <span class=\"nz-legal\"><a href=\"/legal.html\">Terms &amp; Policies</a> · <a href=\"mailto:legal@nearestor.com\">Legal contact</a></span>\n  </div>\n</footer>";
 const BOTTOM="<nav class=\"nz-bottom\" aria-label=\"Main mobile navigation\">\n <a href=\"/\" data-nz-nav=\"home\" aria-label=\"Home\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z\"/></svg><span data-nz=\"home\">Home</span></a>\n <a href=\"/categories.html\" data-nz-nav=\"categories\" aria-label=\"Categories\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/></svg><span data-nz=\"categories\">Categories</span></a>\n <a href=\"/account.html\" data-nz-nav=\"account\" aria-label=\"Account\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"8\" r=\"4\"/><path d=\"M4 21a8 8 0 0 1 16 0\"/></svg><span data-nz=\"account\">Account</span></a>\n <a href=\"/orders.html\" data-nz-nav=\"orders\" aria-label=\"Orders\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M6 3h12v18l-6-3-6 3z\"/><path d=\"M9 8h6M9 12h6\"/></svg><span data-nz=\"orders\">Orders</span></a>\n</nav>";
 const TEXT={
  en:{logout:'Logout',login:'Login',account:'Account',local:'Search Locally',search:'Search services or providers',designed:'Designed for Kerala',home:'Home',categories:'Categories',orders:'Orders',myOrders:'My Orders'},
  ml:{logout:'ലോഗൗട്ട്',myOrders:'എന്റെ ഓർഡറുകൾ',login:'ലോഗിൻ',account:'അക്കൗണ്ട്',local:'സമീപത്ത് തിരയുക',search:'സേവനങ്ങൾ തിരയുക',designed:'കേരളത്തിനായി രൂപകൽപ്പന ചെയ്തത്',home:'ഹോം',categories:'വിഭാഗങ്ങൾ',orders:'ഓർഡറുകൾ'},
  hi:{logout:'लॉगआउट',myOrders:'मेरे ऑर्डर',login:'लॉगिन',account:'अकाउंट',local:'आस-पास खोजें',search:'सेवाएँ खोजें',designed:'केरल के लिए बनाया गया',home:'होम',categories:'श्रेणियाँ',orders:'ऑर्डर'}
 };
 const LABEL={en:'EN',ml:'മലയാളം',hi:'हिन्दी'};
 const get=(store,key)=>{try{return window[store].getItem(key);}catch(e){return null;}};
 const set=(store,key,value)=>{try{window[store].setItem(key,value);}catch(e){}};
 const token=get('localStorage','nattukaar_token')||get('localStorage','nearestor_delivery_token');
 const chosen=get('localStorage','nearestor-language-choice');
 const remember=l=>{set('localStorage','nearestor-language',l);set('sessionStorage','nattukaar-guest-language',l);};
 let language=chosen||get('sessionStorage','nattukaar-guest-language')||get('localStorage','nearestor-language')||'en';
 if(!token&&!chosen&&language==='en'&&get('localStorage','nearestor-region')==='Kerala')language='ml';
 if(!TEXT[language])language='en';
 if(!token)remember(language);

 document.currentScript.insertAdjacentHTML('beforebegin',HEADER);
 const header=document.querySelector('header.nav');
 /* Cross-device bottom install invitation. Show after four seconds on mobile even
    when beforeinstallprompt is unavailable; use the native prompt when supported. */
 let nearestorInstallPrompt=null,installPromptTimer=null;
 const isIOS=/iphone|ipad|ipod/i.test(navigator.userAgent);
 const isMobile=/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)||matchMedia('(max-width: 900px)').matches;
 if(!document.querySelector('link[rel="manifest"]')){const manifest=document.createElement('link');manifest.rel='manifest';manifest.href='/nearestor.webmanifest';document.head.appendChild(manifest);}
 function isNearestorInstalled(){return window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;}
 function closeInstallPrompt(){const panel=document.getElementById('nzPwaPrompt');if(panel)panel.remove();set('localStorage','nearestor-app-prompt-closed',String(Date.now()));}
 function showInstallPrompt(){
  if(!isMobile||isNearestorInstalled()||document.getElementById('nzPwaPrompt'))return;
  /* Closing hides it for an hour, not for as long as the browser tab stays open. */
  if(Date.now()-Number(get('localStorage','nearestor-app-prompt-closed')||0)<3600000)return;
  const panel=document.createElement('aside');panel.id='nzPwaPrompt';panel.className='nz-pwa-prompt';panel.setAttribute('role','dialog');panel.setAttribute('aria-label','Install Nearestor');
  panel.innerHTML='<button class="nz-pwa-close" type="button" aria-label="Close install prompt">&times;</button><div class="nz-pwa-copy"><span class="nz-pwa-mark">N</span><div><strong>Get the Nearestor app</strong><small>Install for quicker access from your home screen.</small></div></div><button class="nz-pwa-action" type="button">Install</button>';
  document.body.appendChild(panel);
  panel.querySelector('.nz-pwa-close').addEventListener('click',closeInstallPrompt);
  panel.querySelector('.nz-pwa-action').addEventListener('click',async()=>{
   if(nearestorInstallPrompt){const prompt=nearestorInstallPrompt;nearestorInstallPrompt=null;await prompt.prompt();const choice=await prompt.userChoice;if(choice&&choice.outcome==='accepted')closeInstallPrompt();return;}
   if(isIOS){alert('To add Nearestor to your home screen, tap Share in Safari and choose “Add to Home Screen”.');return;}
   /* Some Android browsers never offer the one-tap install, so show the manual steps. */
   alert(/; wv\)|FBAN|FBAV|Instagram|WhatsApp|Line\//i.test(navigator.userAgent)
    ?'Open nearestor.com in Chrome, then tap the menu (⋮) and choose “Add to Home screen”.'
    :'Open your browser menu (⋮ or ☰) and choose “Install app” or “Add to Home screen”.');
  });
 }
 window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();nearestorInstallPrompt=event;});
 window.addEventListener('appinstalled',()=>{nearestorInstallPrompt=null;const panel=document.getElementById('nzPwaPrompt');if(panel)panel.remove();});
 if(isMobile&&!isNearestorInstalled())installPromptTimer=setTimeout(showInstallPrompt,4000);
 if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('/delivery-sw.js').catch(error=>console.warn('Nearestor offline support unavailable:',error)));}
 const legacy=!workspace&&['/','/index.html','/category.html'].includes(location.pathname);

 function paint(){
  const current=document.documentElement.getAttribute('data-language')||language;
  const t=TEXT[current]||TEXT.en;
  const write=(node,value)=>{if(node&&node.textContent!==value)node.textContent=value;};
  write(document.getElementById('nzLangLabel'),LABEL[current]||'EN');
  if(!legacy){
   write(document.getElementById('authButtonLabel'),token||workspace?t.account:t.login);
  }
  write(header.querySelector('#searchLocallyBtn span'),t.local);
  write(header.querySelector('#nzLogout span'),t.logout);
  const input=header.querySelector('#headerSearchInput');if(input)input.placeholder=t.search;
  document.querySelectorAll('[data-nz]').forEach(node=>write(node,t[node.dataset.nz]));
 }

 function finish(){
  document.body.insertAdjacentHTML('beforeend',workspace?FOOTER:FOOTER+BOTTOM);
  document.body.classList.add(workspace?'nzw':'nz-shell');
  if(workspace)tidyWorkspace();
  document.querySelectorAll('.nz-year').forEach(n=>n.textContent=new Date().getFullYear());
  const path=location.pathname.replace(/\.html$/,'');
  const active=({'/':'home','/index':'home','/categories':'categories','/category':'categories','/account':'account','/orders':'orders'})[path];
  document.querySelectorAll('[data-nz-nav]').forEach(a=>a.classList.toggle('active',a.dataset.nzNav===active));
  paint();
  new MutationObserver(paint).observe(document.documentElement,{attributes:true,attributeFilter:['data-language']});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',finish);else finish();

 const sync=()=>{if(window.scrollY>80)header.classList.add('is-scrolled');else if(window.scrollY<10)header.classList.remove('is-scrolled');};
 if(!workspace){sync();window.addEventListener('scroll',sync,{passive:true});}
 if(token&&!workspace)header.classList.add('is-authenticated');

 function setUpWorkspace(){
  header.classList.add('nzw-head');
  header.querySelector('.header-search-wrap').remove();
  header.querySelector('#searchLocallyBtn').remove();
  header.querySelector('.links').insertAdjacentHTML('beforeend','<button type="button" id="nzLogout" title="Logout"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4M16 17l5-5-5-5M21 12H9"/></svg><span>Logout</span></button>');
  const account=header.querySelector('#authOpen'),logout=header.querySelector('#nzLogout'),notify=header.querySelector('.nz-notify');
  account.title=account.ariaLabel='Account';
  account.addEventListener('click',()=>{
   const profile=document.querySelector('[data-provider-nav="accounts"]');
   if(profile)profile.click();else location.href='/account.html';
  });
  logout.addEventListener('click',async()=>{
   /* Use the page's own sign-out where it has one, so it behaves exactly as before. */
   const own=document.querySelector('#signout,#signOut,#logout,#logoutBtn');
   if(own){own.click();return;}
   logout.disabled=true;
   const keys=['nattukaar_token','nearestor_delivery_token'];
   await Promise.all([...new Set(keys.map(key=>get('localStorage',key)).filter(Boolean))].map(session=>fetch('https://api.nearestor.com/api/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+session}}).catch(()=>{})));
   keys.forEach(key=>{try{localStorage.removeItem(key);}catch(e){}});
   location.href=({store:'/store/login/',delivery:'/delivery-login.html',provider:'/provider/login/'})[workspace]||'/';
  });
  const signedIn=()=>{const on=!!(get('localStorage','nattukaar_token')||get('localStorage','nearestor_delivery_token'));[account,logout,notify].forEach(node=>{if(node.hidden===on)node.hidden=!on;});};
  signedIn();setInterval(signedIn,1000);
 }
 /* The page's own top bar keeps its other buttons, as a toolbar under the header. */
 function tidyWorkspace(){
  const bar=document.querySelector('body>header:not(.nav)');
  if(!bar)return;
  bar.classList.add('nzw-tools');
  bar.querySelectorAll('.brand,.portal-brand,.site-brand-inner,#signout,#signOut,#logout,#logoutBtn,a.back[href="/"],a[href="/store/login/"]').forEach(node=>node.classList.add('nzw-gone'));
  const useful=[...bar.querySelectorAll('a,button,select,#who')].some(node=>!node.closest('.nzw-gone'));
  if(!useful)bar.classList.add('nzw-gone');
 }

 /* Desktop header links: the same places the bottom bar offers on phones and tablets. */
 const deskLink=(href,key,icon)=>'<a class="nz-desk" href="'+href+'"><svg viewBox="0 0 24 24" aria-hidden="true">'+icon+'</svg><span data-nz="'+key+'">'+TEXT.en[key]+'</span></a>';
 if(!workspace)header.querySelector('#authOpen').insertAdjacentHTML('beforebegin',
  deskLink('/categories.html','categories','<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>')+
  deskLink('/orders.html','myOrders','<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>')+
  (token?deskLink('/account.html','account','<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'):''));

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

 if(workspace)setUpWorkspace();
 else if(!legacy){
  header.querySelector('#headerSearchForm').addEventListener('submit',event=>{
   event.preventDefault();
   const query=header.querySelector('#headerSearchInput').value.trim();
   if(query)location.href='/category.html?query='+encodeURIComponent(query);
  });
  header.querySelector('#searchLocallyBtn').addEventListener('click',()=>{location.href='/categories.html?nearby=1';});
  header.querySelector('#authOpen').addEventListener('click',()=>{location.href=token?'/account.html':'/?return_to='+encodeURIComponent(location.pathname+location.search);});
 }

 /* Notification bell. Marketplace and delivery sign-ins are separate, so read both. */
 const API='https://api.nearestor.com';
 const bell=header.querySelector('#nzBell'),panel=header.querySelector('#nzPanel'),badge=header.querySelector('#nzBadge');
 const NOTES={
  en:{title:'Notifications',empty:'No notifications yet.',signin:'Sign in to see your notifications.',failed:'Could not load notifications.',
   booking_new:'New booking request',booking_status:'Booking',booking_quote:'You received a price quote',booking_counter:'The customer sent a counter offer',lead_new:'New service request near you',lead_response:'A provider replied to your request',lead_selected:'A customer selected you',review_pending:'A review is waiting for approval',review_decided:'Your review',review_published:'You have a new review',review_reply:'The provider replied to your review',provider_pending:'A new provider is waiting for approval',provider_status:'Your provider profile',driver_submitted:'Driver documents are waiting for review',driver_status:'Your driver verification',delivery_new:'New delivery request',delivery_status:'Delivery',delivery_assigned:'A delivery was assigned to you',offer_missed:'Delivery offer',partner_status:'Your delivery partner account',team_added:'You were added to a delivery team',store_stock_arranged:'A shop has arranged your unavailable stock',store_stock_customer_response:'Customer responded to stock arrangement',store_stock_reminder:'Stock arrangement reminder: due tomorrow'},
  ml:{title:'അറിയിപ്പുകൾ',empty:'അറിയിപ്പുകൾ ഒന്നുമില്ല.',signin:'അറിയിപ്പുകൾ കാണാൻ ലോഗിൻ ചെയ്യുക.',failed:'അറിയിപ്പുകൾ ലഭ്യമായില്ല.',
   booking_new:'പുതിയ ബുക്കിംഗ് അഭ്യർത്ഥന',booking_status:'ബുക്കിംഗ്',booking_quote:'നിങ്ങൾക്ക് ഒരു നിരക്ക് ലഭിച്ചു',booking_counter:'ഉപഭോക്താവ് മറ്റൊരു നിരക്ക് നിർദ്ദേശിച്ചു',lead_new:'സമീപത്ത് പുതിയ സേവന അഭ്യർത്ഥന',lead_response:'ഒരു സേവനദാതാവ് മറുപടി നൽകി',lead_selected:'ഒരു ഉപഭോക്താവ് നിങ്ങളെ തിരഞ്ഞെടുത്തു',review_pending:'ഒരു റിവ്യൂ അംഗീകാരത്തിനായി കാത്തിരിക്കുന്നു',review_decided:'നിങ്ങളുടെ റിവ്യൂ',review_published:'നിങ്ങൾക്ക് പുതിയ റിവ്യൂ ലഭിച്ചു',review_reply:'നിങ്ങളുടെ റിവ്യൂവിന് മറുപടി ലഭിച്ചു',provider_pending:'പുതിയ സേവനദാതാവ് അംഗീകാരത്തിനായി കാത്തിരിക്കുന്നു',provider_status:'നിങ്ങളുടെ പ്രൊഫൈൽ',driver_submitted:'ഡ്രൈവർ രേഖകൾ പരിശോധിക്കാനുണ്ട്',driver_status:'നിങ്ങളുടെ ഡ്രൈവർ പരിശോധന',delivery_new:'പുതിയ ഡെലിവറി അഭ്യർത്ഥന',delivery_status:'ഡെലിവറി',delivery_assigned:'ഒരു ഡെലിവറി നിങ്ങളെ ഏൽപ്പിച്ചു',offer_missed:'ഡെലിവറി ഓഫർ',partner_status:'നിങ്ങളുടെ ഡെലിവറി പങ്കാളി അക്കൗണ്ട്',team_added:'നിങ്ങളെ ഒരു ഡെലിവറി ടീമിൽ ചേർത്തു',store_stock_arranged:'കട നിങ്ങളുടെ ഉൽപ്പന്നത്തിന്റെ സ്റ്റോക്ക് ക്രമീകരിക്കുന്നു',store_stock_customer_response:'സ്റ്റോക്ക് ക്രമീകരണത്തിന് ഉപഭോക്താവ് മറുപടി നൽകി',store_stock_reminder:'സ്റ്റോക്ക് ക്രമീകരണ ഓർമ്മപ്പെടുത്തൽ: നാളെ പ്രതീക്ഷിക്കുന്നു'},
  hi:{title:'सूचनाएँ',empty:'अभी कोई सूचना नहीं।',signin:'सूचनाएँ देखने के लिए लॉगिन करें।',failed:'सूचनाएँ लोड नहीं हुईं।',
   booking_new:'नई बुकिंग का अनुरोध',booking_status:'बुकिंग',booking_quote:'आपको कीमत का प्रस्ताव मिला',booking_counter:'ग्राहक ने दूसरी कीमत भेजी',lead_new:'आपके पास नया सेवा अनुरोध',lead_response:'एक प्रदाता ने जवाब दिया',lead_selected:'एक ग्राहक ने आपको चुना',review_pending:'एक रिव्यू मंज़ूरी के लिए बाकी है',review_decided:'आपका रिव्यू',review_published:'आपको नया रिव्यू मिला',review_reply:'आपके रिव्यू का जवाब आया',provider_pending:'नया प्रदाता मंज़ूरी के लिए बाकी है',provider_status:'आपकी प्रोफ़ाइल',driver_submitted:'ड्राइवर दस्तावेज़ जाँच के लिए बाकी हैं',driver_status:'आपका ड्राइवर सत्यापन',delivery_new:'नया डिलीवरी अनुरोध',delivery_status:'डिलीवरी',delivery_assigned:'आपको एक डिलीवरी सौंपी गई',offer_missed:'डिलीवरी ऑफ़र',partner_status:'आपका डिलीवरी पार्टनर खाता',team_added:'आपको डिलीवरी टीम में जोड़ा गया',store_stock_arranged:'दुकान आपके उत्पाद का स्टॉक मँगवा रही है',store_stock_customer_response:'ग्राहक ने स्टॉक व्यवस्था पर जवाब दिया',store_stock_reminder:'स्टॉक व्यवस्था की याद: कल अपेक्षित है'}
 };
 const words=()=>NOTES[document.documentElement.getAttribute('data-language')||language]||NOTES.en;
 const sessions=()=>[...new Set([get('localStorage','nattukaar_token'),get('localStorage','nearestor_delivery_token')].filter(Boolean))];
 let items=[],state='ok';
 function render(){
  const t=words(),unread=items.filter(n=>!n.read_at).length;
  badge.hidden=!unread;badge.textContent=unread>9?'9+':String(unread);
  bell.setAttribute('aria-label',t.title+(unread?' ('+unread+')':''));
  if(panel.hidden)return;
  panel.replaceChildren();
  const add=(tag,text,cls)=>{const node=document.createElement(tag);node.textContent=text;if(cls)node.className=cls;panel.appendChild(node);return node;};
  add('strong',t.title);
  const pushControl=add('button',(typeof Notification!=='undefined'&&Notification.permission==='granted')?'Enable notifications on this device':'Turn on phone notifications','nz-push-enable');
  pushControl.type='button';pushControl.style.cssText='display:block;width:100%;margin:10px 0;padding:10px;border:1px solid #20b486;border-radius:10px;background:#e8f6f1;color:#173c69;font-weight:700;cursor:pointer';
  pushControl.addEventListener('click',async()=>{
   pushControl.disabled=true;pushControl.textContent='Enabling…';
   try{
    if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))throw new Error('Push notifications are not supported by this browser.');
    const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();
    if(permission!=='granted')throw new Error('Notification permission was not granted.');
    const session=sessions()[0];if(!session)throw new Error('Please sign in first.');
    const keyResponse=await fetch(API+'/api/push/public-key',{headers:{Authorization:'Bearer '+session}});
    const keyData=await keyResponse.json();if(!keyResponse.ok)throw new Error(keyData.error||'Push setup is not available yet.');
    const keyText=keyData.public_key.replace(/-/g,'+').replace(/_/g,'/');
    const key=Uint8Array.from(atob(keyText+'='.repeat((4-keyText.length%4)%4)),c=>c.charCodeAt(0));
    const registration=await navigator.serviceWorker.ready;
    let subscription=await registration.pushManager.getSubscription();
    if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
    const saved=await fetch(API+'/api/push/subscribe',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session},body:JSON.stringify({subscription:subscription.toJSON()})});
    const savedData=await saved.json();if(!saved.ok)throw new Error(savedData.error||'Could not save this device.');
    pushControl.textContent='Notifications enabled on this device';
   }catch(error){pushControl.disabled=false;pushControl.textContent='Turn on phone notifications';alert(error.message);}
  });

  if(!sessions().length){add('p',t.signin);return;}
  if(!items.length){add('p',state==='failed'?t.failed:t.empty);return;}
  items.forEach(n=>{
   const link=add('a','',n.read_at?'':'unread');link.href=n.link;
   const line=document.createElement('span');
   line.textContent=(t[n.kind]||t.title)+(n.ref_id&&!['team_added','provider_status','partner_status','driver_status'].includes(n.kind)?' #'+n.ref_id:'')+(n.status?' · '+String(n.status).replace(/_/g,' '):'');
   const when=document.createElement('small');when.textContent=new Date(n.created_at.replace(' ','T')+'Z').toLocaleString();
   link.append(line,when);
  });
 }
 async function refresh(){
  const found=new Map();let failed=false;
  await Promise.all(sessions().map(async session=>{
   try{
    const response=await fetch(API+'/api/notifications',{headers:{Authorization:'Bearer '+session},cache:'no-store'});
    if(response.status===401)return;
    if(!response.ok)throw new Error();
    ((await response.json()).notifications||[]).forEach(n=>found.set(n.id,{...n,session}));
   }catch(e){failed=true;}
  }));
  if(failed&&!found.size){state='failed';render();return;}
  state='ok';items=[...found.values()].sort((a,b)=>b.id-a.id).slice(0,30);render();
 }
 async function markRead(){
  const newest=new Map();
  items.filter(n=>!n.read_at).forEach(n=>newest.set(n.session,Math.max(n.id,newest.get(n.session)||0)));
  await Promise.all([...newest].map(([session,up_to])=>fetch(API+'/api/notifications/read',{method:'POST',keepalive:true,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session},body:JSON.stringify({up_to})}).catch(()=>{})));
 }
 function close(){panel.hidden=true;bell.setAttribute('aria-expanded','false');}
 bell.addEventListener('click',async()=>{
  if(!panel.hidden){close();return;}
  menu.hidden=true;panel.hidden=false;bell.setAttribute('aria-expanded','true');render();
  await refresh();await markRead();
  items.forEach(n=>{n.read_at=n.read_at||'now';});
  const count=badge;count.hidden=true;
 });
 document.addEventListener('click',event=>{if(!event.target.closest('.nz-notify'))close();});
 document.addEventListener('keydown',event=>{if(event.key==='Escape')close();});
 header.querySelector('#guestLanguageButton').addEventListener('click',close);
 refresh();
 setInterval(()=>{if(!document.hidden&&panel.hidden)refresh();},30000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
})();
