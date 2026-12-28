/* Approved shops: shared listing, category matching and cards. */
(function(){
 const API='https://api.nearestor.com';
 const SHOP_SLUGS={'shops-restaurants':null,'grocery-stores':['grocery-supermarket'],'supermarkets':['grocery-supermarket'],'restaurants':['restaurant-cafe'],'cafes':['restaurant-cafe'],'bakeries':['bakery-sweets'],'other-shops':false};
 const OWN_SECTION=['grocery-supermarket','restaurant-cafe','bakery-sweets'];
 const TYPES={
  'grocery-supermarket':['Grocery & Supermarket','പലചരക്ക് & സൂപ്പർമാർക്കറ്റ്','किराना और सुपरमार्केट'],
  'restaurant-cafe':['Restaurant & Cafe','റെസ്റ്റോറന്റ് & കഫേ','रेस्टोरेंट और कैफ़े'],
  'bakery-sweets':['Bakery & Sweets','ബേക്കറി & മധുരം','बेकरी और मिठाई'],
  'fruits-vegetables':['Fruits & Vegetables','പഴങ്ങളും പച്ചക്കറികളും','फल और सब्ज़ी'],
  'meat-fish':['Meat & Fish','ഇറച്ചി & മീൻ','मांस और मछली'],
  'pharmacy-medical':['Pharmacy & Medical','ഫാർമസി & മെഡിക്കൽ','फार्मेसी और मेडिकल'],
  'fashion-clothing':['Fashion & Clothing','വസ്ത്രങ്ങൾ','फ़ैशन और कपड़े'],
  'electronics-mobile':['Electronics & Mobile','ഇലക്ട്രോണിക്സ് & മൊബൈൽ','इलेक्ट्रॉनिक्स और मोबाइल'],
  'home-furniture':['Home & Furniture','വീട്ടുപകരണങ്ങൾ & ഫർണിച്ചർ','घर और फर्नीचर'],
  'hardware-building':['Hardware & Building Materials','ഹാർഡ്‌വെയർ & നിർമ്മാണ സാമഗ്രികൾ','हार्डवेयर और निर्माण सामग्री'],
  'beauty-personal-care':['Beauty & Personal Care','ബ്യൂട്ടി & പേഴ്സണൽ കെയർ','ब्यूटी और पर्सनल केयर'],
  'stationery-books':['Stationery & Books','സ്റ്റേഷനറി & പുസ്തകങ്ങൾ','स्टेशनरी और किताबें'],
  'agriculture-garden':['Agriculture & Garden','കൃഷി & ഗാർഡൻ','कृषि और बगीचा'],
  'automobile-spares':['Automobile & Spare Parts','വാഹന സ്പെയർ പാർട്സ്','ऑटोमोबाइल और स्पेयर पार्ट्स'],
  'other':['Shop','കട','दुकान']
 };
 const lang=()=>document.documentElement.getAttribute('data-language')||(()=>{try{return localStorage.getItem('nearestor-language')||'en'}catch(e){return 'en'}})();
 const tx=(en,ml,hi)=>lang()==='ml'?ml:lang()==='hi'?hi:en;
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const typeName=s=>tx(...(TYPES[s.business_category]||TYPES.other));
 const url=s=>'/stores/?store_id='+encodeURIComponent(s.id);
 let list=[],pending=null;
 function load(){
  return pending||(pending=fetch(API+'/api/stores',{cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||'Could not load shops');list=Array.isArray(d.stores)?d.stores:[];return list;}).catch(e=>{pending=null;throw e;}));
 }
 /* Shop category asked for by the page address, or '' when it is not a shop page. */
 function pageSlug(){
  const p=new URLSearchParams(location.search);
  return [p.get('subcategory'),p.get('category')].find(v=>v&&Object.prototype.hasOwnProperty.call(SHOP_SLUGS,v))||'';
 }
 function inCategory(s,slug){
  const types=SHOP_SLUGS[slug];
  if(types===false)return !OWN_SECTION.includes(s.business_category);
  return !types||types.includes(s.business_category);
 }
 function matches(s,query){
  if(!query)return true;
  const provider={name:s.store_name,category:(TYPES[s.business_category]||TYPES.other).join(' '),location:s.district,town:s.town,desc:s.address,tags:'shop store'};
  return window.nzSearchMatches?window.nzSearchMatches(provider,query,[]):Object.values(provider).join(' ').toLowerCase().includes(String(query).toLowerCase());
 }
 function filter(o){
  o=o||{};
  const place=String(o.location||'').toLowerCase();
  return list.filter(s=>(!o.slug||inCategory(s,o.slug))&&(!place||place==='all'||[s.town,s.district,s.address].join(' ').toLowerCase().includes(place))&&matches(s,o.query));
 }
 function card(s){
  return '<article class="store-discovery-card"><span class="store-type">'+esc(typeName(s))+'</span><h3>'+esc(s.store_name||tx('Local shop','പ്രാദേശിക കട','स्थानीय दुकान'))+'</h3><p>'+esc([s.town,s.district].filter(Boolean).join(', '))+'</p>'+(s.address?'<p>'+esc(s.address)+'</p>':'')+'<a class="store-card-link" href="'+url(s)+'">'+tx('View shop','കട കാണുക','दुकान देखें')+'</a></article>';
 }
 window.nzStores={load,filter,card,inCategory,pageSlug,tx};
})();
