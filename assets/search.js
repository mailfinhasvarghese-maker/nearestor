/* Shared provider search matching: every meaningful word must start a word in the provider's details. */
(function(){
 const SKIP=new Set(['a','an','the','in','at','for','of','near','nearby','me','my','i','need','find','service','services','provider','providers']);
 const SAME={cab:['cab','taxi'],taxi:['taxi','cab'],plumber:['plumb'],plumbing:['plumb'],electrician:['electric'],electrical:['electric'],carpenter:['carpent'],carpentry:['carpent'],painting:['paint'],painter:['paint'],repairing:['repair'],auto:['auto'],driver:['driver','driving']};
 const singular=w=>w.length>3&&/[a-z]s$/.test(w)&&!w.endsWith('ss')?w.slice(0,-1):w;
 const esc=w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 window.nzSearchMatches=function(provider,query,categories){
  const q=String(query||'').toLowerCase().trim();
  if(!q)return true;
  const slugs=[provider.subcategorySlug,provider.sourceCategorySlug].filter(Boolean);
  const names=(categories||[]).filter(c=>slugs.includes(String(c.slug||'').toLowerCase())).flatMap(c=>[c.name,c.name_ml,c.name_hi]);
  const text=[provider.name,provider.category,provider.service,provider.location,provider.town,provider.desc,provider.tags,...names].filter(Boolean).join(' ').toLowerCase();
  const words=q.split(/[\s,/&·+()\-]+/).filter(w=>w&&!SKIP.has(w));
  if(!words.length)return text.includes(q);
  return words.every(word=>{const base=singular(word);return (SAME[base]||[base]).some(w=>/^[a-z0-9]/.test(w)?new RegExp('(^|[^a-z0-9])'+esc(w)).test(text):text.includes(w));});
 };
})();
