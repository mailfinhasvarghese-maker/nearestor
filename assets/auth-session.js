/* Nearestor: one authenticated account type per browser profile. */
(function(){
  const API="https://api.nearestor.com";
  const KEYS=["nattukaar_token","nearestor_delivery_token"];
  window.addEventListener("storage",event=>{
    if(KEYS.includes(event.key)&&event.oldValue&&event.newValue!==event.oldValue) location.reload();
  });
  window.nearestorClearBrowserSessions=async function(){
    const tokens=[...new Set(KEYS.map(key=>localStorage.getItem(key)).filter(Boolean))];
    await Promise.all(tokens.map(async token=>{
      try{await fetch(API+"/api/auth/logout",{method:"POST",headers:{Authorization:"Bearer "+token}});}catch(_){}
    }));
    KEYS.forEach(key=>localStorage.removeItem(key));
    try{sessionStorage.removeItem("nattukaar_admin_key");}catch(_){}
  };
})();