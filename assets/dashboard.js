/* Dashboard presentation for store, provider and delivery workspaces.
   Look only: existing controls are moved, never replaced, so their behaviour is unchanged. */
(function(){
 const page=document.body.dataset.dash;
 if(!page)return;
 const $=id=>document.getElementById(id),q=(s,r=document)=>r.querySelector(s),all=(s,r=document)=>[...r.querySelectorAll(s)];
 const make=(tag,cls,html)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(html)el.innerHTML=html;return el;};
 const icon=d=>'<svg class="nzd-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
 const ICONS={
  profile:'M3 10l2-6h14l2 6M5 10v10h14V10M3 10h18M10 20v-5h4v5',company:'M4 21V5l8-3 8 3v16M9 9h1m4 0h1M9 13h1m4 0h1M10 21v-4h4v4',
  catalogue:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',orders:'M6 7h12l1 14H5zM9 9V6a3 3 0 0 1 6 0v3',
  reviews:'m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',premium:'m3 7 4 4 5-7 5 7 4-4-2 12H5z',
  coverage:'M12 21s7-6.2 7-12A7 7 0 0 0 5 9c0 5.800 7 12 7 12zM12 11.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',hours:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  pricing:'M6 4h12M6 8h12M9 4c7 0 7 9 0 9H7l8 8',parcels:'m12 3 9 5v8l-9 5-9-5V8zM3 8l9 5 9-5M12 13v8',
  policies:'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7',team:'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-7 7-7s7 3 7 7M16 4a4 4 0 0 1 0 7M18 14c2.500 1 4 3.500 4 7',
  payouts:'M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'
 };
 const tabIcons=(buttons,key)=>buttons.forEach(b=>{const name=b.dataset[key];if(ICONS[name])b.insertAdjacentHTML('afterbegin',icon(ICONS[name]));});
 function hero(before,eyebrow,title,lines,actions){
  const marker=document.createComment('');before.parentNode.insertBefore(marker,before);
  const box=make('section','nzd-hero'),text=make('div','nzd-hero-text'),row=make('div','nzd-hero-actions');
  text.append(make('span','nzd-eyebrow',eyebrow),title,...lines);
  actions.filter(Boolean).forEach(a=>row.appendChild(a));
  box.append(text,row);marker.replaceWith(box);return box;
 }
 /* Each heading and what follows it becomes its own card. */
 function cards(section){
  let card=null;
  [...section.childNodes].forEach(node=>{
   if(node.nodeName==='HR'){node.remove();card=null;return;}
   if(node.nodeName==='H2'||!card){card=make('div','nzd-card');section.insertBefore(card,node);}
   card.appendChild(node);
  });
  section.classList.add('nzd-stack');
 }
 /* Show readable words instead of stored codes such as awaiting_shop_confirmation. */
 const WORDS={cod:'Cash on delivery',upi:'UPI',cod_selected:'cash on delivery chosen',delivery_person:'delivery person',cod_collected:'cash collected',not_selected:'not selected',pickup_completed:'picked up'};
 function readable(root){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node;
  while((node=walker.nextNode())){
   if(node.parentElement.closest('option,textarea,input'))continue;
   const next=node.nodeValue.replace(/(?<![@.\w])[a-z]+(?:_[a-z]+)+(?![@\w])|^cod(?= ·)|(?<=(?:Payment: |Collection |by |· ))(?:cod|upi|pending|collected|delivered|cash)\b/g,code=>WORDS[code]||code.replace(/_/g,' '));
   if(next!==node.nodeValue)node.nodeValue=next;
  }
 }
 function watch(el,fn){
  if(!el)return;
  const run=()=>{observer.disconnect();fn(el);observer.observe(el,{childList:true,subtree:true,characterData:true});};
  const observer=new MutationObserver(run);run();
 }

 if(page==='store'){
  const name=$('storeName'),state=$('storeState'),catalogue=q('main>.row a');
  const oldRow=name.closest('.row');
  if(catalogue)catalogue.classList.add('nzd-btn');
  hero(oldRow,'STORE WORKSPACE',name,[state],[catalogue,q('header.top a[href="/account-switch.html"]')]);
  oldRow.remove();
  tabIcons(all('.tabs [data-tab]'),'tab');
  ['profile','catalogue','orders'].forEach(id=>cards($(id)));
  watch($('ordersList'),el=>{readable(el);all('article>.row:first-child>span',el).forEach(s=>{s.classList.add('nzd-pill');s.dataset.state=s.textContent.trim().replace(/ /g,'_');});});
  watch($('storeSettlementList'),readable);
  /* Orders is the opening tab, so load its list straight away. */
  q('.tabs [data-tab="orders"]').click();
 }

 if(page==='partner'){
  const box=q('#workspace>.hero'),title=$('companyHeading'),line=$('welcomeLine');
  hero(box,'DELIVERY PARTNER',title,[line],[q('header a[href="/delivery-operations.html"]'),q('header a[href="/account-switch.html"]')]);
  box.remove();
  tabIcons(all('.tabs [data-tab]'),'tab');
  watch($('pricingRows'),el=>all('tbody tr',el).forEach(tr=>[...tr.cells].forEach((cell,i)=>{const head=all('thead th',el)[i];cell.dataset.label=head?head.textContent:'';})));
  watch($('settlementList'),readable);
  watch($('teamList'),readable);
  /* Keep the chosen section visible in the scrolling tab row on phones. */
  all('.tabs [data-tab]').forEach(b=>b.addEventListener('click',()=>b.scrollIntoView({inline:'center',block:'nearest'})));
 }

 if(page==='person'){
  const app=$('app'),heading=$('heading'),note=heading.nextElementSibling;
  hero(heading,'DELIVERY PERSON',heading,[note],[q('header a[href="/account-switch.html"]')]);
  const summary=make('div','nzd-summary'),availability=q('.availability',app),rating=$('ratingSummary');
  availability.before(summary);summary.append(availability,rating);rating.removeAttribute('style');
  /* Earnings opens and closes its own panel, so it stays a separate button rather than a tab. */
  const earnings=$('settlementsTab'),panel=$('settlementsPanel');
  earnings.parentElement.classList.add('nzd-toggle');
  new MutationObserver(()=>earnings.classList.toggle('active',!panel.hidden)).observe(panel,{attributes:true,attributeFilter:['hidden']});
  for(const [id,text] of [['dateFrom','From date'],['dateTo','To date']]){const input=$(id),label=make('label','nzd-date');input.before(label);label.append(text,input);}
  availability.querySelector('#availabilityBtn').classList.add('nzd-primary');
  watch($('resultCount'),el=>{if(el.textContent.includes('deliveryies'))el.textContent=el.textContent.replace('deliveryies','deliveries');});
  watch($('list'),el=>all('article',el).forEach(card=>{
   const line=q('.line',card);if(!line)return;
   line.classList.add('nzd-route');
   const status=q('.status',card);if(status)status.dataset.state=status.textContent.trim().replace(/ /g,'_');
   all('b',line).forEach(b=>{if(b.textContent!=='REQUESTED')return;const value=b.nextSibling,when=value&&new Date(value.nodeValue.trim().replace(' ','T')+'Z');if(when&&!isNaN(when))value.nodeValue=when.toLocaleString('en-IN',{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});});
   all('a[href]',card).forEach(a=>a.classList.add('nzd-btn'));
  }));
  watch($('personSettlementList'),readable);
 }

 if(page==='provider'){
  const welcome=q('.welcome'),title=$('greeting'),sub=q('.sub',welcome);
  const refresh=$('refreshBtn'),message=$('refreshMessage');
  hero(welcome,'PROVIDER WORKSPACE',title,[sub],[$('jumpBookings'),refresh,q('header a[href="/account-switch.html"]'),message]);
  welcome.remove();
  const stats=q('.stats'),availability=$('availabilityPanel'),tabs=q('.dashboard-tabs');
  if(stats&&availability){availability.before(stats);}
  const tabNames=['parcels','orders','hours','reviews'];
  if(tabs)all('[data-dashboard-tab]',tabs).forEach((b,i)=>{if(tabNames[i])b.insertAdjacentHTML('afterbegin',icon(ICONS[tabNames[i]]));});
  const settings=q('[data-provider-nav="accounts"]')||q('.provider-bottom-nav button:last-child');
  if(tabs&&settings){
   const button=make('button','nzd-settings-tab','Settings');button.type='button';
   button.insertAdjacentHTML('afterbegin',icon(ICONS.company));
   button.addEventListener('click',()=>{settings.click();window.scrollTo({top:0,behavior:'smooth'});});
   tabs.appendChild(button);
  }
 }
})();
