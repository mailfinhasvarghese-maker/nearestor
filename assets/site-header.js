(function(){
 const header=document.querySelector('.nav');
 if(!header)return;
 const sync=()=>header.classList.toggle('is-scrolled',window.scrollY>40);
 sync();
 window.addEventListener('scroll',sync,{passive:true});
 try{if(localStorage.getItem('nattukaar_token'))header.classList.add('is-authenticated');}catch(e){}
 const isLegacySearchPage=['/','/index.html','/category.html'].includes(location.pathname);
 const searchForm=header.querySelector('#headerSearchForm');
 if(!isLegacySearchPage&&searchForm&&!searchForm.dataset.bound){
  searchForm.dataset.bound='1';
  searchForm.addEventListener('submit',event=>{
   event.preventDefault();
   const input=searchForm.querySelector('input[type="search"]');
   const query=input?.value.trim();
   if(query)location.href='/category.html?query='+encodeURIComponent(query);
  });
 }
 if(!isLegacySearchPage)header.querySelector('#searchLocallyBtn')?.addEventListener('click',()=>{location.href='/category.html?nearby=1';});
 const languageButton=header.querySelector('#guestLanguageButton');
 const languageLabel=header.querySelector('#guestLanguageLabel');
 try{const currentLanguage=localStorage.getItem('nearestor-language')||'en';if(languageLabel)languageLabel.textContent=currentLanguage.toUpperCase();}catch(e){}
 const languageMenu=header.querySelector('#guestLanguageMenu');
 languageButton?.addEventListener('click',()=>{if(languageMenu)languageMenu.hidden=!languageMenu.hidden;});
 if(location.pathname!=='/categories.html'){
  header.querySelectorAll('.guest-language-menu [data-lang]').forEach(button=>button.addEventListener('click',async()=>{
   const language=button.dataset.lang;
   const token=localStorage.getItem('nattukaar_token');
   button.disabled=true;
   try{
    if(token){
     const response=await fetch('https://api.nearestor.com/api/account/language',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({language})});
     const data=await response.json();
     if(!response.ok)throw new Error(data.error||'Could not save language');
     localStorage.setItem('nearestor-language',data.language||language);
     sessionStorage.setItem('nattukaar-guest-language',data.language||language);
    }else{
     sessionStorage.setItem('nattukaar-guest-language',language);
     localStorage.setItem('nearestor-language',language);
    }
    location.reload();
   }catch(error){alert(error.message);}
   finally{button.disabled=false;}
  }));
 }
 if(!['/','/index.html','/category.html'].includes(location.pathname)){
  header.querySelector('#authOpen')?.addEventListener('click',()=>{
   location.href='/?return_to='+encodeURIComponent(location.pathname+location.search);
  });
 }
})();