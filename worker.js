

const encoder = new TextEncoder();
function tokenText(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return tokenText(bytes);
}

function pushB64(bytes){let raw="";for(const b of bytes)raw+=String.fromCharCode(b);return btoa(raw).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/g,"");}
function pushJson(value){return pushB64(encoder.encode(JSON.stringify(value)));}
function pushDecode(value){const s=String(value).replace(/-/g,"+").replace(/_/g,"/");const raw=atob(s+"=".repeat((4-s.length%4)%4));return Uint8Array.from(raw,c=>c.charCodeAt(0));}
async function pushVapidAuth(endpoint,env){
 const publicKey=String(env.VAPID_PUBLIC_KEY||""),privateKey=String(env.VAPID_PRIVATE_KEY||"");
 if(!publicKey||!privateKey)throw new Error("VAPID credentials missing");
 const raw=pushDecode(publicKey),jwk={kty:"EC",crv:"P-256",x:pushB64(raw.slice(1,33)),y:pushB64(raw.slice(33,65)),d:privateKey,ext:true,key_ops:["sign"]};
 const key=await crypto.subtle.importKey("jwk",jwk,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
 const input=pushJson({typ:"JWT",alg:"ES256"})+"."+pushJson({aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+43200,sub:"mailto:legal@nearestor.com"});
 const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,encoder.encode(input));
 return "vapid t="+input+"."+pushB64(new Uint8Array(sig))+", k="+publicKey;
}
async function dispatchPendingPushNotifications(env){
 if(!env.VAPID_PUBLIC_KEY||!env.VAPID_PRIVATE_KEY)return;
 const rows=await env.DB.prepare("SELECT n.id,s.id AS subscription_id,s.endpoint FROM notifications n JOIN push_subscriptions s ON s.account_id=n.account_id WHERE n.push_sent_at IS NULL ORDER BY n.id,s.id LIMIT 200").all();
 const sent=new Set(),failed=new Set(),expired=new Set();
 for(const row of rows.results||[]){
  try{const response=await fetch(row.endpoint,{method:"POST",headers:{Authorization:await pushVapidAuth(row.endpoint,env),TTL:"60",Urgency:"high","Content-Length":"0"}});
   if(response.status===404||response.status===410){expired.add(row.subscription_id);continue;}
   if(!response.ok)throw new Error("Push service HTTP "+response.status);sent.add(row.id);
  }catch(error){failed.add(row.id);console.warn("Web Push failed",row.id,String(error?.message||error).slice(0,140));}
 }
 for(const id of expired)await env.DB.prepare("DELETE FROM push_subscriptions WHERE id=?").bind(id).run();
 for(const id of sent)if(!failed.has(id))await env.DB.prepare("UPDATE notifications SET push_sent_at=CURRENT_TIMESTAMP WHERE id=? AND push_sent_at IS NULL").bind(id).run();
}

async function hashText(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return tokenText(new Uint8Array(digest));
}
// Constant-time check of the admin API key. Both sides are hashed first so the
// compared values always have equal length and the timing reveals nothing.
async function isAdminKey(request, env) {
  if (!env.ADMIN_API_KEY) return false;
  const [given, expected] = await Promise.all([
    hashText(request.headers.get("Authorization") || ""),
    hashText("Bearer " + env.ADMIN_API_KEY)
  ]);
  return crypto.subtle.timingSafeEqual(encoder.encode(given), encoder.encode(expected));
}
// Secret used to hash/encrypt delivery OTPs. Prefer a dedicated DELIVERY_OTP_SECRET
// so rotating ADMIN_API_KEY does not invalidate in-flight OTPs; fall back to the
// admin key so existing deployments keep working until the new secret is set.
function otpSecret(env) {
  return String(env.DELIVERY_OTP_SECRET || env.ADMIN_API_KEY || "");
}
async function derivePassword(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2",salt:encoder.encode(salt),iterations:100000,hash:"SHA-256"},key,256);
  return tokenText(new Uint8Array(bits));
}
async function geoapifyRequest(env, endpoint, params) {
  if (!env.GEOAPIFY_API_KEY) {
    const error = new Error("Delivery maps are not configured. The site administrator must add the GEOAPIFY_API_KEY secret to the Cloudflare Worker.");
    error.status = 503;
    throw error;
  }
  const query = new URLSearchParams({ ...params, apiKey: env.GEOAPIFY_API_KEY });
  let response;
  try {
    response = await fetch("https://api.geoapify.com" + endpoint + "?" + query.toString());
  } catch (cause) {
    console.error("Geoapify network request failed", { service: endpoint, message: String(cause?.message || cause).slice(0,160) });
    const error = new Error("The location service could not be reached. Please try again or select the point on the map.");
    error.status = 503;
    throw error;
  }
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch (_) {}
  if (!response.ok) {
    console.error("Geoapify API returned an error", { service: endpoint, status: response.status, response: raw.slice(0,240) });
    let message = "The location service is temporarily unavailable. Please try again or select the point on the map.";
    if (response.status === 401 || response.status === 403) {
      message = "Geoapify rejected its API key. The site administrator must check the GEOAPIFY_API_KEY secret in Cloudflare.";
    } else if (response.status === 429) {
      message = "The Geoapify request limit has been reached. Please wait and try again.";
    }
    const error = new Error(message);
    error.status = response.status === 429 ? 429 : response.status >= 500 ? 503 : response.status;
    throw error;
  }
  return data;
}
async function getDeliveryRoute(env, pickup, dropoff) {
  const data = await geoapifyRequest(env, "/v1/routing", {
    waypoints: pickup.lat + "," + pickup.lng + "|" + dropoff.lat + "," + dropoff.lng,
    mode: "drive",
    format: "geojson",
    units: "metric"
  });
  const feature = data.features?.[0], props = feature?.properties;
  if (!props || !Number.isFinite(Number(props.distance)) || !Number.isFinite(Number(props.time))) {
    throw new Error("A drivable route could not be found between these locations.");
  }
  let coords = feature.geometry?.coordinates || [];
  if (coords.length && Array.isArray(coords[0]?.[0])) coords = coords.flat();
  const step = Math.max(1, Math.ceil(coords.length / 180));
  return {
    distance_km: Number(props.distance) / 1000,
    duration_minutes: Number(props.time) / 60,
    route: coords.filter((_, i) => i % step === 0 || i === coords.length - 1)
      .filter(point => Array.isArray(point) && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])))
      .map(([lng, lat]) => [lat, lng])
  };
}

function deliveryDistanceKm(aLat,aLng,bLat,bLng){
  const rad=n=>n*Math.PI/180, dLat=rad(bLat-aLat),dLng=rad(bLng-aLng);
  const h=Math.sin(dLat/2)**2+Math.cos(rad(aLat))*Math.cos(rad(bLat))*Math.sin(dLng/2)**2;
  return 6371*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));
}
async function autoAssignDelivery(env,partnerId,requestId,actorId){
  const dispatchSetting=await env.DB.prepare("SELECT enabled FROM delivery_partner_dispatch_settings WHERE partner_id=?").bind(partnerId).first();
  if(dispatchSetting && Number(dispatchSetting.enabled)!==1)return {assigned:false,reason:"automatic_dispatch_disabled"};
  const requestRow=await env.DB.prepare("SELECT id,status,pickup_lat,pickup_lng FROM delivery_requests WHERE id=? AND partner_id=?").bind(requestId,partnerId).first();
  if(!requestRow||requestRow.status!=="accepted")return {assigned:false,reason:"request_not_ready"};
  const existing=await env.DB.prepare("SELECT delivery_person_account_id FROM delivery_request_assignments WHERE request_id=?").bind(requestId).first();
  if(existing)return {assigned:true,account_id:existing.delivery_person_account_id,already_assigned:true};
  const people=await env.DB.prepare("SELECT u.account_id,a.display_name,dp.phone,pr.latitude,pr.longitude,COALESCE(rt.avg_rating,4.0) AS avg_rating,COALESCE(rt.rating_count,0) AS rating_count FROM delivery_partner_users u JOIN user_accounts a ON a.id=u.account_id JOIN delivery_person_profiles dp ON dp.partner_id=u.partner_id AND dp.account_id=u.account_id JOIN delivery_person_presence pr ON pr.partner_id=u.partner_id AND pr.account_id=u.account_id LEFT JOIN (SELECT partner_id,delivery_person_account_id,AVG(rating) AS avg_rating,COUNT(*) AS rating_count FROM delivery_person_ratings GROUP BY partner_id,delivery_person_account_id) rt ON rt.partner_id=u.partner_id AND rt.delivery_person_account_id=u.account_id WHERE u.partner_id=? AND u.role='delivery_person' AND u.status='active' AND dp.active=1 AND pr.available=1 AND pr.updated_at>=datetime('now','-15 minutes') AND NOT EXISTS (SELECT 1 FROM delivery_request_assignments x JOIN delivery_requests xr ON xr.id=x.request_id WHERE x.partner_id=u.partner_id AND x.delivery_person_account_id=u.account_id AND xr.status IN ('accepted','pickup_completed','out_for_delivery')) AND NOT EXISTS (SELECT 1 FROM delivery_dispatch_attempts at WHERE at.request_id=? AND at.delivery_person_account_id=u.account_id)").bind(partnerId,requestId).all();
  const ranked=(people.results||[]).map(p=>{
    const distance=deliveryDistanceKm(Number(p.latitude),Number(p.longitude),Number(requestRow.pickup_lat),Number(requestRow.pickup_lng));
    const rating=Math.max(1,Math.min(5,Number(p.avg_rating)||4));
    const ratingScore=rating/5;
    const proximityScore=Math.exp(-distance/8);
    return {...p,distance_km:distance,score:ratingScore*0.6+proximityScore*0.4};
  }).sort((a,b)=>b.score-a.score||a.distance_km-b.distance_km);
  for(const person of ranked){
    const insert=await env.DB.prepare("INSERT INTO delivery_request_assignments (request_id,partner_id,delivery_person_account_id,assigned_by_account_id) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM delivery_request_assignments WHERE request_id=?) AND NOT EXISTS (SELECT 1 FROM delivery_request_assignments x JOIN delivery_requests xr ON xr.id=x.request_id WHERE x.partner_id=? AND x.delivery_person_account_id=? AND xr.status IN ('accepted','pickup_completed','out_for_delivery')) ON CONFLICT(request_id) DO NOTHING").bind(requestId,partnerId,person.account_id,actorId,requestId,partnerId,person.account_id).run();
    if(!insert.meta.changes)continue;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO delivery_dispatch_attempts (request_id,partner_id,delivery_person_account_id,status,offered_at) VALUES (?,?,?,'offered',CURRENT_TIMESTAMP)").bind(requestId,partnerId,person.account_id),
      env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,'auto_assigned',?)").bind(requestId,partnerId,actorId,JSON.stringify({delivery_person_account_id:person.account_id,distance_km:Number(person.distance_km.toFixed(2)),rating:Number(person.avg_rating)||4,rating_count:Number(person.rating_count)||0,score:Number(person.score.toFixed(4))}))
    ]);
    await env.DB.prepare("UPDATE delivery_settlements SET delivery_person_account_id=?,updated_at=CURRENT_TIMESTAMP WHERE delivery_request_id=? AND partner_id=?").bind(person.account_id,requestId,partnerId).run();
    return {assigned:true,account_id:person.account_id,name:person.display_name,distance_km:Number(person.distance_km.toFixed(2)),rating:Number(person.avg_rating)||4,rating_count:Number(person.rating_count)||0};
  }
  return {assigned:false,reason:"no_available_people"};
}
async function expireDeliveryOffers(env,partnerId,actorId){
  const expired=await env.DB.prepare("SELECT a.request_id,a.delivery_person_account_id FROM delivery_request_assignments a JOIN delivery_dispatch_attempts t ON t.request_id=a.request_id AND t.delivery_person_account_id=a.delivery_person_account_id WHERE a.partner_id=? AND t.status='offered' AND t.offered_at<=datetime('now','-2 minutes')").bind(partnerId).all();
  for(const row of expired.results||[]){
    await env.DB.batch([
      env.DB.prepare("UPDATE delivery_dispatch_attempts SET status='expired',responded_at=CURRENT_TIMESTAMP WHERE request_id=? AND delivery_person_account_id=? AND status='offered'").bind(row.request_id,row.delivery_person_account_id),
      env.DB.prepare("DELETE FROM delivery_request_assignments WHERE request_id=? AND delivery_person_account_id=? AND EXISTS (SELECT 1 FROM delivery_dispatch_attempts WHERE request_id=? AND delivery_person_account_id=? AND status='expired')").bind(row.request_id,row.delivery_person_account_id,row.request_id,row.delivery_person_account_id),
      env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) SELECT ?,?,?,'offer_expired',? WHERE EXISTS (SELECT 1 FROM delivery_dispatch_attempts WHERE request_id=? AND delivery_person_account_id=? AND status='expired')").bind(row.request_id,partnerId,actorId,String(row.delivery_person_account_id),row.request_id,row.delivery_person_account_id)
    ]);
    await autoAssignDelivery(env,partnerId,row.request_id,actorId);
  }
}

const DEFAULT_ACCEPTED_PARCEL_CATEGORIES=["food","groceries","bakery","electronics","documents","clothing","stationery","flowers","gifts","hardware","household items","beauty","pet supplies","other"];

async function calculateDeliveryQuotes(env, body, options={}) {
  const pickup={lat:Number(body.pickup_lat),lng:Number(body.pickup_lng)}, dropoff={lat:Number(body.dropoff_lat),lng:Number(body.dropoff_lng)};
  const pickupResolved=options.trustPickupPanchayatId?null:await resolveStoreOrderPanchayat(env,pickup.lat,pickup.lng);
  const dropoffResolved=(options.trustPickupPanchayatId||options.pickupAreaOnly)?null:await resolveStoreOrderPanchayat(env,dropoff.lat,dropoff.lng);
  const pickupPanchayat=options.trustPickupPanchayatId?Number.parseInt(body.pickup_panchayat_id,10):Number(pickupResolved?.id);
  const dropoffPanchayat=(options.trustPickupPanchayatId||options.pickupAreaOnly)?null:Number(dropoffResolved?.id);
  const weight=Number(body.weight_kg), category=String(body.category||"").trim().slice(0,60), fragile=body.fragile===true;
  const valid=[pickup.lat,pickup.lng,dropoff.lat,dropoff.lng].every(Number.isFinite)&&Math.abs(pickup.lat)<=90&&Math.abs(dropoff.lat)<=90&&Math.abs(pickup.lng)<=180&&Math.abs(dropoff.lng)<=180;
  if(!valid||!Number.isInteger(pickupPanchayat)||pickupPanchayat<1||(!options.pickupAreaOnly&&!Number.isInteger(dropoffPanchayat))||(!options.pickupAreaOnly&&dropoffPanchayat<1)||!Number.isFinite(weight)||weight<=0||weight>100||!category) throw new Error("Pickup location or parcel details are invalid. Please choose a valid pickup location and parcel details.");
  const pa=await env.DB.prepare("SELECT id FROM delivery_panchayats WHERE id=? AND active=1").bind(pickupPanchayat).first();
  const da=options.pickupAreaOnly?null:await env.DB.prepare("SELECT id FROM delivery_panchayats WHERE id=? AND active=1").bind(dropoffPanchayat).first();
  if(!pa||(!options.pickupAreaOnly&&!da))throw new Error("Choose an active pickup Panchayat and, where required, destination Panchayat.");
  const route=await getDeliveryRoute(env,pickup,dropoff);
  // Partner ownership is determined only by the pickup local body.
  // The destination local body is still validated and stored for routing/analytics,
  // but it must not exclude the pickup area's delivery partner.
  const partnerSql="SELECT DISTINCT p.id,p.company_name,p.phone FROM delivery_partners p JOIN delivery_partner_service_areas a ON a.partner_id=p.id AND a.panchayat_id=? AND a.active=1 WHERE p.status='active' ORDER BY p.company_name";
  const partners=await env.DB.prepare(partnerSql).bind(pickupPanchayat).all();
  const offers=[], rejected={weight:0,fragile:0,category:0,hours:0,pricing:0};
  const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date()), part=k=>parts.find(x=>x.type===k)?.value;
  const day=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].indexOf(part("weekday")), minutes=Number(part("hour"))*60+Number(part("minute"));
  for(const partner of partners.results||[]){
    const [bands,rules,hours,policies]=await Promise.all([
      env.DB.prepare("SELECT min_distance_km,max_distance_km,base_fee_inr,included_weight_kg,extra_per_kg_inr FROM delivery_partner_pricing WHERE partner_id=? AND active=1 ORDER BY min_distance_km").bind(partner.id).all(),
      env.DB.prepare("SELECT max_weight_kg,accepted_categories_json,accepts_fragile FROM delivery_partner_parcel_rules WHERE partner_id=?").bind(partner.id).first(),
      env.DB.prepare("SELECT opens_at,closes_at,is_closed FROM delivery_partner_hours WHERE partner_id=? AND weekday=?").bind(partner.id,day).first(),
      env.DB.prepare("SELECT cancellation_fee_requested,cancellation_fee_accepted,cancellation_fee_assigned,cancellation_fee_picked_up,cancellation_fee_out_for_delivery,terms_text FROM delivery_partner_policies WHERE partner_id=?").bind(partner.id).first()
    ]);
    if(rules?.max_weight_kg&&weight>Number(rules.max_weight_kg)){rejected.weight++;continue;}
    if(fragile&&rules&&!Number(rules.accepts_fragile)){rejected.fragile++;continue;}
    if(!options.skipCategoryFilter){const normalizedCategory=category.trim().toLowerCase();let accepted=DEFAULT_ACCEPTED_PARCEL_CATEGORIES;if(normalizedCategory==="pharmacy"){let configured=[];try{configured=JSON.parse(rules?.accepted_categories_json||"[]");}catch{}accepted=configured.includes("pharmacy")?["pharmacy"]:[];}if(!accepted.includes(normalizedCategory)){rejected.category++;continue;}}
    if(hours&&(Number(hours.is_closed)||!hours.opens_at||!hours.closes_at||minutes<Number(hours.opens_at.slice(0,2))*60+Number(hours.opens_at.slice(3,5))||minutes>Number(hours.closes_at.slice(0,2))*60+Number(hours.closes_at.slice(3,5)))){rejected.hours++;continue;}
    const band=(bands.results||[]).find(b=>route.distance_km>=Number(b.min_distance_km)&&route.distance_km<=Number(b.max_distance_km));
    if(!band){rejected.pricing++;continue;}
    const price=Math.round((Number(band.base_fee_inr)+Math.max(0,weight-Number(band.included_weight_kg))*Number(band.extra_per_kg_inr))*100)/100;
    offers.push({partner_id:partner.id,company_name:partner.company_name,price_inr:price,distance_km:Number(route.distance_km.toFixed(2)),duration_minutes:Math.round(route.duration_minutes),terms_text:policies?.terms_text||"",cancellation_fees:{requested:Number(policies?.cancellation_fee_requested||0),accepted:Number(policies?.cancellation_fee_accepted||0),assigned:Number(policies?.cancellation_fee_assigned||0),picked_up:Number(policies?.cancellation_fee_picked_up||0),out_for_delivery:Number(policies?.cancellation_fee_out_for_delivery||0)}});
  }
  offers.sort((a,b)=>a.price_inr-b.price_inr);
  let availability_message="";
  if(!offers.length){
    if(!(partners.results||[]).length) availability_message="No active delivery partner is assigned to the pickup Panchayat. Ask Nearestor support to check the partner's activation and pickup-area assignment.";
    else {
      const reasons=[];
      if(rejected.pricing)reasons.push("no active pricing band covers this road distance");
      if(rejected.hours)reasons.push("outside the partner's operating hours");
      if(rejected.weight)reasons.push("parcel exceeds the partner's weight limit");
      if(rejected.fragile)reasons.push("fragile parcels are not accepted");
      if(rejected.category)reasons.push("parcel category is not accepted");
      availability_message=reasons.length?"An assigned partner was found, but no quote is available because "+reasons.join("; ")+". Review the partner's settings or adjust the parcel details.":"No partner could provide a quote for this request. Please review the partner configuration.";
    }
  }
  return {route,offers,availability_message,pickup_panchayat_id:pickupPanchayat,dropoff_panchayat_id:dropoffPanchayat,weight_kg:weight,category,fragile};
}

function pointInRing(point,ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const xi=Number(ring[i]?.[0]),yi=Number(ring[i]?.[1]),xj=Number(ring[j]?.[0]),yj=Number(ring[j]?.[1]);
    if(![xi,yi,xj,yj].every(Number.isFinite))continue;
    const intersects=((yi>point.lat)!==(yj>point.lat))&&(point.lng<(xj-xi)*(point.lat-yi)/(yj-yi)+xi);
    if(intersects)inside=!inside;
  }
  return inside;
}
function pointInPolygon(point,polygon){
  if(!Array.isArray(polygon)||!polygon.length||!pointInRing(point,polygon[0]))return false;
  for(let i=1;i<polygon.length;i++)if(pointInRing(point,polygon[i]))return false;
  return true;
}
function geometryContainsPoint(point,geometry){
  if(!geometry||!Array.isArray(geometry.coordinates))return false;
  if(geometry.type==="Polygon")return pointInPolygon(point,geometry.coordinates);
  if(geometry.type==="MultiPolygon")return geometry.coordinates.some(polygon=>pointInPolygon(point,polygon));
  return false;
}
async function resolveStoreOrderPanchayat(env,latitude,longitude){
  const point={lat:Number(latitude),lng:Number(longitude)};
  if(!Number.isFinite(point.lat)||!Number.isFinite(point.lng)||Math.abs(point.lat)>90||Math.abs(point.lng)>180)return null;
  const rows=await env.DB.prepare("SELECT p.id,p.panchayat_name,p.district,b.geometry_json FROM delivery_panchayat_boundaries b JOIN delivery_panchayats p ON p.id=b.panchayat_id WHERE b.verified=1 AND p.active=1").all();
  const matches=[];
  for(const row of rows.results||[]){
    try{if(geometryContainsPoint(point,JSON.parse(row.geometry_json)))matches.push(row);}catch(error){console.error("Invalid verified Panchayat boundary",{panchayat_id:row.id});}
  }
  // Overlapping verified boundaries are ambiguous; never guess a local body.
  return matches.length===1?matches[0]:null;
}
async function createAutomaticStoreOrderDelivery(env,orderId,actorId){
  try{
    const order=await env.DB.prepare("SELECT o.id,o.store_id,o.customer_account_id,o.customer_name,o.customer_phone,o.status,o.agreed_product_total_inr,o.product_payment_method,o.product_payment_status,o.delivery_address_text,o.delivery_latitude,o.delivery_longitude,o.delivery_request_id,s.store_name,s.phone AS store_phone,s.address AS store_address,s.town AS store_town,s.district AS store_district,s.panchayat_id AS store_panchayat_id,s.latitude AS store_latitude,s.longitude AS store_longitude,s.cod_collection_mode FROM store_order_intents o JOIN store_profiles s ON s.id=o.store_id WHERE o.id=? AND s.status='active'").bind(orderId).first();
    if(!order||order.status!=="ready_for_pickup")return {created:false,reason:"order_not_ready"};
    if(order.delivery_request_id)return {created:true,request_id:order.delivery_request_id,already_created:true};
    if(order.product_payment_method!=="cod"||order.product_payment_status!=="cod_selected"||!["delivery_person","shop_direct"].includes(order.cod_collection_mode))return {created:false,reason:"cod_collection_not_configured"};
    if(!Number.isFinite(Number(order.agreed_product_total_inr))||Number(order.agreed_product_total_inr)<0)return {created:false,reason:"product_total_missing"};
    // Older store orders may have a complete textual destination but no saved GPS coordinates.
    // Resolve it server-side and persist the coordinates for reliable delivery routing.
    if(order.delivery_latitude==null||order.delivery_longitude==null||!Number.isFinite(Number(order.delivery_latitude))||!Number.isFinite(Number(order.delivery_longitude))){
      const address=String(order.delivery_address_text||"").trim();
      if(address.length<8)return {created:false,reason:"customer_delivery_address_incomplete"};
      try{
        const geo=await geoapifyRequest(env,"/v1/geocode/search",{text:address+", Kerala, India",limit:"1",filter:"countrycode:in",format:"json"});
        const place=(geo.results||[])[0];
        if(!place||!Number.isFinite(Number(place.lat))||!Number.isFinite(Number(place.lon)))return {created:false,reason:"customer_delivery_address_not_found"};
        const lat=Number(place.lat),lng=Number(place.lon);
        await env.DB.prepare("UPDATE store_order_intents SET delivery_latitude=?,delivery_longitude=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND delivery_latitude IS NULL AND delivery_longitude IS NULL").bind(lat,lng,orderId).run();
        order.delivery_latitude=lat;order.delivery_longitude=lng;
      }catch(error){
        console.error("Store order destination geocoding failed",{order_id:orderId,message:String(error?.message||error).slice(0,180)});
        return {created:false,reason:"customer_delivery_geocoding_failed"};
      }
    }
    if(order.store_latitude==null||order.store_longitude==null||![order.store_latitude,order.store_longitude,order.delivery_latitude,order.delivery_longitude].every(v=>Number.isFinite(Number(v))))return {created:false,reason:"shop_location_coordinates_missing"};
    const pickup=order.store_panchayat_id?await env.DB.prepare("SELECT id,panchayat_name FROM delivery_panchayats WHERE id=? AND active=1").bind(order.store_panchayat_id).first():null;
    if(!pickup)return {created:false,reason:"store_panchayat_not_selected"};
    // The legacy delivery_requests schema requires a destination Panchayat ID.
    // Resolve it when a verified boundary exists; otherwise use the pickup ID only
    // as a non-null compatibility value. Partner eligibility remains pickup-only.
    const destinationPanchayat=await resolveStoreOrderPanchayat(env,Number(order.delivery_latitude),Number(order.delivery_longitude));
    const storedDropoffPanchayatId=Number(destinationPanchayat?.id||pickup.id);
    // Store-order delivery uses the store's registered pickup Panchayat only.
    // Customer coordinates are used for route distance and delivery navigation, not Panchayat eligibility.
    const body={pickup_lat:Number(order.store_latitude),pickup_lng:Number(order.store_longitude),dropoff_lat:Number(order.delivery_latitude),dropoff_lng:Number(order.delivery_longitude),pickup_panchayat_id:Number(pickup.id),weight_kg:1,category:"Other",fragile:false};
    // Only delivery partners actively assigned to the store's pickup Panchayat may receive this order.
    // The customer's destination Panchayat is recorded, but partner eligibility is based only on the store's pickup Panchayat.
    const assignedPartners=await env.DB.prepare("SELECT DISTINCT partner_id FROM delivery_partner_service_areas WHERE panchayat_id=? AND active=1").bind(Number(pickup.id)).all();
    const assignedPartnerIds=new Set((assignedPartners.results||[]).map(row=>Number(row.partner_id)));
    if(!assignedPartnerIds.size)return {created:false,reason:"no_partner_assigned_to_store_panchayat"};
    const quote=await calculateDeliveryQuotes(env,body,{trustPickupPanchayatId:true,pickupAreaOnly:true});
    const eligibleOffers=(quote.offers||[]).filter(offer=>assignedPartnerIds.has(Number(offer.partner_id)));
    if(!eligibleOffers.length){const partnerRows=await env.DB.prepare("SELECT p.id,p.company_name,p.status,a.active AS area_active FROM delivery_partners p LEFT JOIN delivery_partner_service_areas a ON a.partner_id=p.id AND a.panchayat_id=? WHERE p.id IN ("+(Array.from(assignedPartnerIds).map(()=>"?").join(","))+")").bind(Number(pickup.id),...Array.from(assignedPartnerIds)).all();return {created:false,reason:"no_eligible_partner_quote: store pickup Panchayat "+String(pickup.panchayat_name||"unknown")+" (ID "+Number(pickup.id)+"); "+String(quote.availability_message||"No eligible quote returned")+". Assigned partner status: "+(partnerRows.results||[]).map(p=>String(p.company_name)+"="+String(p.status)+", service area active="+String(p.area_active)).join("; ")};}
    for(const offer of eligibleOffers){
      // The full delivery fee belongs to the delivery partner. Partner-to-driver commission is deferred and must not block booking.
      const result=await env.DB.prepare("INSERT INTO delivery_requests (customer_account_id,partner_id,pickup_address,pickup_lat,pickup_lng,pickup_panchayat_id,dropoff_address,dropoff_lat,dropoff_lng,dropoff_panchayat_id,sender_name,sender_phone,recipient_name,recipient_phone,parcel_category,weight_kg,fragile,road_distance_km,estimated_minutes,quoted_fee_inr) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM store_order_intents WHERE id=? AND status='ready_for_pickup' AND delivery_request_id IS NULL)").bind(order.customer_account_id,offer.partner_id,[order.store_name,order.store_address,order.store_town,order.store_district].filter(Boolean).join(", "),Number(order.store_latitude),Number(order.store_longitude),pickup.id,order.delivery_address_text,Number(order.delivery_latitude),Number(order.delivery_longitude),storedDropoffPanchayatId,order.store_name,order.store_phone||"",order.customer_name,order.customer_phone,"Other",1,0,quote.route.distance_km,Math.round(quote.route.duration_minutes),offer.price_inr,orderId).run();
      if(!result.meta?.changes)continue;
      const requestId=result.meta.last_row_id,personPayout=0;
      await env.DB.prepare("INSERT INTO delivery_settlements (delivery_request_id,store_order_id,store_id,partner_id,product_total_inr,product_payment_method,product_payment_status,delivery_fee_inr,delivery_charge_payer,delivery_person_payout_inr,delivery_partner_due_inr,cod_collection_mode) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(requestId,order.id,order.store_id,offer.partner_id,Number(order.agreed_product_total_inr),"cod","cod_selected",offer.price_inr,"customer",personPayout,Number(offer.price_inr),order.cod_collection_mode).run();
      await env.DB.prepare("UPDATE store_order_intents SET delivery_request_id=?,delivery_charge_payer='customer',delivery_fee_inr=?,status='delivery_booked',updated_at=CURRENT_TIMESTAMP WHERE id=? AND delivery_request_id IS NULL AND status='ready_for_pickup'").bind(requestId,offer.price_inr,orderId).run();
      const setting=await env.DB.prepare("SELECT enabled FROM delivery_partner_dispatch_settings WHERE partner_id=?").bind(offer.partner_id).first();
      let dispatch=null,status="requested";
      if(setting&&Number(setting.enabled)===1){
        const accepted=await env.DB.prepare("UPDATE delivery_requests SET status='accepted',updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND status='requested'").bind(requestId,offer.partner_id).run();
        if(accepted.meta?.changes){status="accepted";await env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,'accepted',?)").bind(requestId,offer.partner_id,actorId,"Automatically accepted for a ready store order.").run();dispatch=await autoAssignDelivery(env,offer.partner_id,requestId,actorId);}
      }
      await env.DB.prepare("INSERT INTO notifications(account_id,kind,ref_id,status,link) VALUES (?,'store_delivery_created',?,'pending','/my-deliveries.html')").bind(order.customer_account_id,requestId).run();
      return {created:true,request_id:requestId,partner:offer.company_name,fee_inr:offer.price_inr,status,dispatch};
    }
    return {created:false,reason:"partner_payout_not_configured"};
  }catch(error){const diagnostic=String(error?.message||error||"Unknown error").replace(/[\\r\\n]+/g," ").slice(0,220);console.error("Automatic store delivery creation failed",{order_id:orderId,message:diagnostic});return {created:false,reason:"automatic_delivery_unavailable",diagnostic};}
}

const LEGAL_POLICY_VERSION = "2026-12-28";
function requiredLegalPolicies(role, extras=[]) {
  const rolePolicy = role === "provider" ? "provider" : role === "delivery_partner" ? "delivery_partner" : role === "delivery_person" ? "delivery_person" : "customer";
  return [...new Set(["terms","privacy",rolePolicy,...extras])];
}
function missingSubmittedLegalPolicies(role, submitted, extras=[]) {
  const accepted = new Set(Array.isArray(submitted) ? submitted.map(x=>String(x)) : []);
  return requiredLegalPolicies(role,extras).filter(key=>!accepted.has(key));
}
async function legalAcceptanceStorageReady(db) {
  try { await db.prepare("SELECT 1 FROM legal_acceptances LIMIT 1").first(); return true; }
  catch (_) { return false; }
}
async function missingRecordedLegalPolicies(db, accountId, role, extras=[]) {
  let rows;
  try { rows=await db.prepare("SELECT policy_key FROM legal_acceptances WHERE account_id=? AND policy_version=?").bind(accountId,LEGAL_POLICY_VERSION).all(); }
  catch (_) { return []; } // Keep existing accounts and delivery workspaces available until the additive migration is applied.
  const accepted=new Set((rows.results||[]).map(row=>row.policy_key));
  return requiredLegalPolicies(role,extras).filter(key=>!accepted.has(key));
}
async function saveLegalAcceptances(db, accountId, role, submitted, request, extras=[]) {
  if(missingSubmittedLegalPolicies(role,submitted,extras).length)throw new Error("Please accept the Terms, Privacy Policy and applicable role agreement before continuing.");
  const ip=String(request.headers.get("CF-Connecting-IP")||"").slice(0,100)||null;
  const ua=String(request.headers.get("User-Agent")||"").slice(0,500)||null;
  await db.batch(requiredLegalPolicies(role,extras).map(key=>db.prepare("INSERT INTO legal_acceptances (account_id,policy_key,policy_version,account_role,ip_address,user_agent) VALUES (?,?,?,?,?,?) ON CONFLICT(account_id,policy_key,policy_version) DO NOTHING").bind(accountId,key,LEGAL_POLICY_VERSION,role,ip,ua)));
}

async function getAccount(request, db) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const tokenHash = await hashText(token);
  const account = await db.prepare("SELECT a.id,a.email,a.display_name,a.language,CASE WHEN sa.is_main_admin=1 THEN 'admin' WHEN sa.account_id IS NOT NULL THEN 'staff' ELSE a.role END AS role,a.provider_id,sa.job_role_id,COALESCE(jr.name,CASE WHEN sa.is_main_admin=1 THEN 'Main Admin' END) AS job_title,COALESCE(jr.permissions_json,CASE WHEN sa.is_main_admin=1 THEN '[' || char(34) || '*' || char(34) || ']' ELSE '[]' END),COALESCE(sa.is_main_admin,0) AS is_main_admin FROM user_sessions s JOIN user_accounts a ON a.id=s.account_id LEFT JOIN staff_access sa ON sa.account_id=a.id LEFT JOIN job_roles jr ON jr.id=sa.job_role_id WHERE s.token_hash=? AND s.expires_at>datetime('now')").bind(tokenHash).first();
  if (account) await db.prepare("UPDATE user_sessions SET expires_at=datetime('now','+30 days') WHERE token_hash=? AND expires_at<datetime('now','+29 days')").bind(tokenHash).run();
  return account;
}

function indiaDateOnly(){
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const value=type=>parts.find(part=>part.type===type)?.value||"";
  return value("year")+"-"+value("month")+"-"+value("day");
}
function isValidDateOnly(value){
  const text=String(value||"");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return false;
  const date=new Date(text+"T00:00:00.000Z");
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===text;
}
function driverDocumentExpiryIssues(type,personal,vehicle,documents){
  const today=indiaDateOnly(),issues=[];
  const check=(value,label,required=true)=>{
    if(!value){if(required)issues.push(label+" expiry date is missing.");return;}
    if(!isValidDateOnly(value)){issues.push(label+" expiry date is invalid.");return;}
    if(String(value)<today)issues.push(label+" has expired.");
  };
  check(personal.licence_expiry,"Driving licence");
  if(type!=="hire_a_driver"){
    check(vehicle.rc_expiry,"Vehicle RC");
    check(vehicle.insurance_expiry,"Vehicle insurance");
    check(vehicle.permit_expiry,"Vehicle permit");
    if(documents?.fitness_document?.object_key&&!vehicle.fitness_expiry)issues.push("Fitness certificate expiry date is missing.");
    else if(vehicle.fitness_expiry)check(vehicle.fitness_expiry,"Fitness certificate",false);
  }
  return issues;
}
async function providerDriverVerificationRequired(account, db) {
  const category=await db.prepare("SELECT c.slug AS category_slug,sc.slug AS subcategory_slug,c.name AS category_name,sc.name AS subcategory_name FROM providers p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN categories sc ON sc.id=p.subcategory_id WHERE p.id=?").bind(account.provider_id).first();
  const serviceLabels=[category?.category_slug,category?.subcategory_slug,category?.category_name,category?.subcategory_name].map(value=>String(value||"").toLowerCase()).join(" ");
  const isDriverCategory=/taxi|auto|rickshaw|driver|chauffeur|three[- ]wheeler/.test(serviceLabels);
  const application=await db.prepare("SELECT status,service_type,personal_json,vehicle_json,documents_json FROM provider_driver_onboarding WHERE provider_id=?").bind(account.provider_id).first();
  // An existing driver-onboarding record always remains subject to verification,
  // even if an administrator later renames or recategorises the provider listing.
  if(!isDriverCategory&&!application)return false;
  if(application?.status!=="verified")return true;
  let personal={},vehicle={},documents={};
  try{personal=JSON.parse(application.personal_json||"{}");vehicle=JSON.parse(application.vehicle_json||"{}");documents=JSON.parse(application.documents_json||"{}");}catch(e){return true;}
  const required=application.service_type==="hire_a_driver"?["profile_photo","identity_document","licence_document"]:["profile_photo","identity_document","licence_document","rc_document","insurance_document","permit_document"];
  if(required.some(key=>!documents[key]?.object_key))return true;
  if(driverDocumentExpiryIssues(application.service_type,personal,vehicle,documents).length)return true;
  return false;
}

async function getDeliveryMembership(request, db) {
  const account = await getAccount(request, db);
  if (!account) return { error: "Please sign in.", status: 401 };
  const membership = await db.prepare("SELECT u.partner_id,u.account_id,u.role,u.status,p.company_name,p.status AS partner_status FROM delivery_partner_users u JOIN delivery_partners p ON p.id=u.partner_id WHERE u.account_id=? AND u.status='active' LIMIT 1").bind(account.id).first();
  if (!membership) return { error: "This account is not assigned to a delivery partner.", status: 403 };
  if (membership.partner_status !== "active") return { error: "This delivery partner account is not active.", status: 403 };
  const legalRole=membership.role==="delivery_person"?"delivery_person":"delivery_partner";
  const missing=await missingRecordedLegalPolicies(db,account.id,legalRole);
  if(missing.length)return {error:"Please accept the current Nearestor Delivery policies before using this workspace.",status:428,legal_acceptance_required:true,legal_role:legalRole,required_policies:requiredLegalPolicies(legalRole)};
  return { account, membership };
}
async function issueSession(accountId, db) {
  const token = randomToken();
  await db.prepare("INSERT INTO user_sessions (account_id,token_hash,expires_at) VALUES (?,?,datetime('now','+30 days'))").bind(accountId,await hashText(token)).run();
  if (Math.random() < 0.02) { try { await purgeExpired(db); } catch (e) {} }
  return token;
}
async function purgeExpired(db) {
  await db.prepare("DELETE FROM user_sessions WHERE expires_at<=datetime('now')").run();
  await db.prepare("DELETE FROM rate_limits WHERE window_start<?").bind(Math.floor(Date.now()/1000)-86400).run();
}
// Simple fixed-window limiter backed by D1. Returns true when the caller should be blocked.
async function rateLimited(db, key, limit, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare("SELECT window_start,count FROM rate_limits WHERE key=?").bind(key).first();
  if (!row || now - Number(row.window_start) >= windowSeconds) {
    await db.prepare("INSERT INTO rate_limits (key,window_start,count) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET window_start=excluded.window_start,count=1").bind(key, now).run();
    return false;
  }
  if (Number(row.count) >= limit) return true;
  await db.prepare("UPDATE rate_limits SET count=count+1 WHERE key=?").bind(key).run();
  return false;
}


async function verifySocialIdentity(provider, idToken, env) {
  if (!idToken || idToken.length > 12000) throw new Error("A valid sign-in token is required.");
  if (provider === "google") {
    if (!env.GOOGLE_CLIENT_ID) throw new Error("Google sign-in is not configured yet.");
    const response = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken));
    if (!response.ok) throw new Error("Google could not verify this sign-in. Please try again.");
    const claims = await response.json();
    if (claims.aud !== env.GOOGLE_CLIENT_ID || !["accounts.google.com","https://accounts.google.com"].includes(claims.iss) || Number(claims.exp) <= Math.floor(Date.now()/1000) || claims.email_verified !== "true" || !claims.sub || !claims.email) throw new Error("Google account verification failed.");
    return {subject:String(claims.sub),email:String(claims.email).trim().toLowerCase(),name:String(claims.name||"").trim().slice(0,100)};
  }
  if (provider === "apple") {
    if (!env.APPLE_CLIENT_ID) throw new Error("Apple sign-in is not configured yet.");
    const parts=idToken.split(".");
    if(parts.length!==3) throw new Error("Invalid Apple sign-in token.");
    const header=JSON.parse(atob(parts[0].replace(/-/g,"+").replace(/_/g,"/")));
    const claims=JSON.parse(atob(parts[1].replace(/-/g,"+").replace(/_/g,"/")));
    if(header.alg!=="ES256" || !header.kid || claims.iss!=="https://appleid.apple.com" || claims.aud!==env.APPLE_CLIENT_ID || Number(claims.exp)<=Math.floor(Date.now()/1000) || !claims.sub || claims.email_verified!==true && claims.email_verified!=="true" || !claims.email) throw new Error("Apple account verification failed.");
    const keyResponse=await fetch("https://appleid.apple.com/auth/keys");
    if(!keyResponse.ok) throw new Error("Apple verification is temporarily unavailable.");
    const keys=await keyResponse.json(), jwk=(keys.keys||[]).find(k=>k.kid===header.kid && k.kty==="EC" && k.crv==="P-256");
    if(!jwk) throw new Error("Apple signing key was not recognized.");
    const key=await crypto.subtle.importKey("jwk",jwk,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    const signature=Uint8Array.from(atob(parts[2].replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
    const valid=await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,signature,encoder.encode(parts[0]+"."+parts[1]));
    if(!valid) throw new Error("Apple token signature is invalid.");
    return {subject:String(claims.sub),email:String(claims.email).trim().toLowerCase(),name:""};
  }
  throw new Error("Unsupported sign-in provider.");
}

async function socialSignIn(provider, idToken, db, env, legalAcceptance, request) {
  const identity=await verifySocialIdentity(provider,idToken,env);
  let account=await db.prepare("SELECT account_id FROM auth_identities WHERE provider=? AND provider_subject=?").bind(provider,identity.subject).first();
  let accountId=account?.account_id;
  if(!accountId){
    const existing=await db.prepare("SELECT id FROM user_accounts WHERE email=?").bind(identity.email).first();
    if(existing){
      accountId=existing.id; // Provider-verified email is required before linking.
      // Email/password sign-up never verifies the address, so someone else may have registered
      // this email first. If the account has no linked sign-in provider yet, the provider-verified
      // owner is claiming it now: retire the old password and sessions so a pre-registered
      // attacker loses access. The owner keeps access through the linked provider.
      const alreadyLinked=await db.prepare("SELECT 1 AS linked FROM auth_identities WHERE account_id=? LIMIT 1").bind(accountId).first();
      if(!alreadyLinked){
        const resetSalt=randomToken(), resetDigest=await derivePassword(randomToken(),resetSalt);
        await db.prepare("UPDATE user_accounts SET password_salt=?,password_hash=? WHERE id=?").bind(resetSalt,resetDigest,accountId).run();
        await db.prepare("DELETE FROM user_sessions WHERE account_id=?").bind(accountId).run();
      }
    } else {
      if(!(await legalAcceptanceStorageReady(db)))throw new Error("Legal consent storage is not yet configured. Please try again shortly.");
      const salt=randomToken(), digest=await derivePassword(randomToken(),salt);
      const name=identity.name || identity.email.split("@")[0].slice(0,100) || "Nearestor user";
      const inserted=await db.prepare("INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role,language) VALUES (?,?,?,?,'customer','en')").bind(identity.email,name,salt,digest).run();
      accountId=inserted.meta.last_row_id;
    }
    await db.prepare("INSERT INTO auth_identities (account_id,provider,provider_subject,email) VALUES (?,?,?,?)").bind(accountId,provider,identity.subject,identity.email).run();
  }
  const profile=await db.prepare("SELECT id,email,display_name,language,role,provider_id FROM user_accounts WHERE id=?").bind(accountId).first();
  const legalRole=profile?.role==="provider"?"provider":"customer";
  if((await missingRecordedLegalPolicies(db,accountId,legalRole)).length)await saveLegalAcceptances(db,accountId,legalRole,legalAcceptance?.policies,request);
  const token=await issueSession(accountId,db);
  return {token,account:{id:profile.id,email:profile.email,display_name:profile.display_name,language:profile.language||"en",role:profile.role,provider_id:profile.provider_id}};
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    const origin = request.headers.get("Origin");
    // Keep the production domains explicitly allowed even if a dashboard variable
    // is accidentally removed during configuration changes. ALLOWED_ORIGINS remains
    // available for additional trusted origins without being required for production.
    const productionOrigins = ["https://nearestor.com", "https://www.nearestor.com"];
    const configuredOrigins = String(env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
    const allowedOrigins = new Set(["https://kerala-marketplace.pages.dev", ...productionOrigins, ...configuredOrigins]);
    // Allow Cloudflare Pages branch-preview deployments for this project as well as the production site.
    const isAllowedOrigin = Boolean(origin && (allowedOrigins.has(origin) || /^https:\/\/[a-z0-9-]+\.kerala-marketplace\.pages\.dev$/i.test(origin)));
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";

    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin",
      ...(isAllowedOrigin
        ? { "Access-Control-Allow-Origin": origin }
        : {})
    };

    const respond = (data, status = 200) =>
      new Response(JSON.stringify(data), { status, headers });

    // Enforce verification at the API boundary. Locked providers may only use onboarding
    // and the read-only profile lookup needed to identify their service category.
    if(path.startsWith("/api/provider/") && path!=="/api/provider/driver-onboarding" && !(path==="/api/provider/profile"&&request.method==="GET")){
      const providerAccount=await getAccount(request,env.DB);
      if(providerAccount?.role==="provider"&&providerAccount.provider_id&&await providerDriverVerificationRequired(providerAccount,env.DB)){
        return respond({error:"Provider verification required. Upload your face photo and required documents, submit your application, and wait for admin approval.",code:"PROVIDER_VERIFICATION_REQUIRED"},403);
      }
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (!env.DB) {
      return respond(
        { error: "Database binding DB is not configured." },
        500
      );
    }

    try {
      // The database schema is managed only by D1 migrations (see migrations/README.md).
      // The Worker never creates or alters tables while serving requests.
      // Protected schema inspection for safe, non-destructive upgrades.
      if (path === "/api/admin/schema" && request.method === "GET") {
        if (!env.ADMIN_API_KEY) {
          return respond({ error: "Admin authentication is not configured." }, 503);
        }
        if (!(await isAdminKey(request, env))) {
          return respond({ error: "Unauthorized." }, 401);
        }
        const tables = ["providers", "categories", "booking_requests", "customer_reviews", "user_accounts", "user_sessions"];
        const schema = {};
        for (const table of tables) {
          const exists = await env.DB.prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
          ).bind(table).first();
          schema[table] = exists
            ? (await env.DB.prepare("PRAGMA table_info(" + table + ")").all()).results
            : [];
        }
        return respond({ schema });
      }

      // Database health check
      if (path === "/api/health" && request.method === "GET") {
        await env.DB.prepare("SELECT 1").first();

        return respond({
          ok: true,
          message: "Nearestor database connected."
        });
      }

      if (path === "/api/auth/oauth/google" && request.method === "POST" || path === "/api/auth/oauth/apple" && request.method === "POST") {
        if (await rateLimited(env.DB, "oauth:" + ip, 30, 900)) return respond({error:"Too many sign-in attempts. Please try again shortly."},429);
        const provider=path.endsWith("/google")?"google":"apple";
        const body=await request.json();
        try {
          const result=await socialSignIn(provider,String(body.id_token||""),env.DB,env,body.legal_acceptance,request);
          return respond({ok:true,...result});
        } catch(error) {
          return respond({error:error.message||"Social sign-in failed."},401);
        }
      }

      if (path === "/api/auth/register" && request.method === "POST") {
        if (await rateLimited(env.DB, "register:" + ip, 10, 3600)) return respond({error:"Too many sign-up attempts. Please try again later."},429);
        const body = await request.json();
        if(!(await legalAcceptanceStorageReady(env.DB)))return respond({error:"Legal consent storage is not yet configured. Please try again shortly."},503);
        if(missingSubmittedLegalPolicies("customer",body.legal_acceptance?.policies).length)return respond({error:"Please accept the Terms & Conditions, Privacy Policy and Customer Policy before creating your account."},400);
        const email = String(body.email || "").trim().toLowerCase();
        const displayName = String(body.display_name || "").trim().slice(0,100);
        const password = String(body.password || "");
        const language = ["en","ml","hi"].includes(String(body.language||"")) ? String(body.language) : "en";
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !displayName || password.length < 10 || password.length > 200) return respond({error:"Enter a valid email, your name, choose a language, and use a password of at least 10 characters."},400);
        if (await env.DB.prepare("SELECT id FROM user_accounts WHERE email=?").bind(email).first()) return respond({error:"An account with this email already exists. Please sign in."},409);
        const salt = randomToken();
        const passwordDigest = await derivePassword(password,salt);
        const result = await env.DB.prepare("INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role,language) VALUES (?,?,?,?,'customer',?)").bind(email,displayName,salt,passwordDigest,language).run();
        await saveLegalAcceptances(env.DB,result.meta.last_row_id,"customer",body.legal_acceptance?.policies,request);
        const token = await issueSession(result.meta.last_row_id,env.DB);
        return respond({ok:true,token,account:{id:result.meta.last_row_id,email,display_name:displayName,role:"customer",language}},201);
      }
      if (path === "/api/auth/login" && request.method === "POST") {
        if (await rateLimited(env.DB, "login-ip:" + ip, 40, 900)) return respond({error:"Too many sign-in attempts. Please try again in a few minutes."},429);
        const body = await request.json();
        const email = String(body.email||"").trim().toLowerCase();
        const password = String(body.password||"");
        if (await rateLimited(env.DB, "login:" + ip + ":" + email, 8, 900)) return respond({error:"Too many sign-in attempts. Please try again in a few minutes."},429);
        const account = await env.DB.prepare("SELECT a.id,a.email,a.display_name,a.language,a.password_salt,a.password_hash,CASE WHEN sa.is_main_admin=1 THEN 'admin' WHEN sa.account_id IS NOT NULL THEN 'staff' ELSE a.role END AS role,a.provider_id,sa.job_role_id,COALESCE(jr.name,CASE WHEN sa.is_main_admin=1 THEN 'Main Admin' END) AS job_title,COALESCE(jr.permissions_json,CASE WHEN sa.is_main_admin=1 THEN '[\"*\"]' ELSE '[]' END) AS permissions_json,COALESCE(sa.is_main_admin,0) AS is_main_admin FROM user_accounts a LEFT JOIN staff_access sa ON sa.account_id=a.id LEFT JOIN job_roles jr ON jr.id=sa.job_role_id WHERE a.email=?").bind(email).first();
        const loginDigest = await derivePassword(password, account ? account.password_salt : "no-such-account-salt");
        if (!account || loginDigest !== account.password_hash) return respond({error:"Email or password is incorrect."},401);
        const token = await issueSession(account.id,env.DB);
        return respond({ok:true,token,account:{id:account.id,email:account.email,display_name:account.display_name,language:account.language||'en',role:account.role,provider_id:account.provider_id,job_role_id:account.job_role_id||null,job_title:account.job_title||null,permissions_json:account.permissions_json||"[]",is_main_admin:Number(account.is_main_admin||0)===1}});
      }
      if (path === "/api/delivery/auth/login" && request.method === "POST") {
        if (await rateLimited(env.DB,"delivery-login-ip:"+ip,30,900)) return respond({error:"Too many delivery sign-in attempts. Please try again shortly."},429);
        const body=await request.json(),email=String(body.email||"").trim().toLowerCase(),password=String(body.password||"");
        if(await rateLimited(env.DB,"delivery-login:"+ip+":"+email,8,900))return respond({error:"Too many sign-in attempts. Please try again shortly."},429);
        const account=await env.DB.prepare("SELECT id,email,display_name,password_salt,password_hash FROM user_accounts WHERE email=?").bind(email).first();
        const digest=await derivePassword(password,account?account.password_salt:"no-such-account-salt");
        if(!account||digest!==account.password_hash)return respond({error:"Email or password is incorrect."},401);
        const access=await env.DB.prepare("SELECT u.role,p.company_name FROM delivery_partner_users u JOIN delivery_partners p ON p.id=u.partner_id WHERE u.account_id=? AND u.status='active' AND p.status='active' LIMIT 1").bind(account.id).first();
        if(!access)return respond({error:"This account does not have an active Nearestor Delivery profile."},403);
        const token=await issueSession(account.id,env.DB);
        return respond({ok:true,token,account:{id:account.id,email:account.email,display_name:account.display_name,role:access.role,company_name:access.company_name},ecosystem:"delivery"});
      }
      if (path === "/api/auth/password-reset/request" && request.method === "POST") {
        if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) return respond({error:"Password recovery is not configured yet. Please contact Nearestor support."},503);
        if (await rateLimited(env.DB,"password-reset-ip:"+ip,8,3600)) return respond({error:"Too many requests. Please wait before trying again."},429);
        const body=await request.json(), email=String(body.email||"").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return respond({message:"If an account matches that email, password reset instructions will be sent."});
        if (await rateLimited(env.DB,"password-reset-email:"+email,3,3600)) return respond({message:"If an account matches that email, password reset instructions will be sent."});
        await env.DB.prepare("DELETE FROM password_reset_tokens WHERE expires_at<=datetime('now')").run();
        const account=await env.DB.prepare("SELECT id,email,display_name FROM user_accounts WHERE email=?").bind(email).first();
        if (account && env.RESEND_API_KEY && env.RESEND_FROM_EMAIL) {
          const token=randomToken(), tokenHash=await hashText(token);
          await env.DB.prepare("DELETE FROM password_reset_tokens WHERE account_id=?").bind(account.id).run();
          await env.DB.prepare("INSERT INTO password_reset_tokens (account_id,token_hash,expires_at) VALUES (?,?,datetime('now','+30 minutes'))").bind(account.id,tokenHash).run();
          const ecosystem=body.ecosystem==="delivery"?"delivery":"marketplace";
          const resetUrl="https://nearestor.com/reset-password.html?token="+encodeURIComponent(token)+"&ecosystem="+ecosystem;
          const safeName=String(account.display_name||"there").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
          const mail=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({from:env.RESEND_FROM_EMAIL,to:[account.email],subject:"Reset your Nearestor password",html:"<div style='font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#19324d'><h2 style='color:#173C69'>Reset your Nearestor password</h2><p>Hello "+safeName+",</p><p>We received a request to reset your password. Use the secure link below. It expires in 30 minutes and can be used once.</p><p><a href='"+resetUrl+"' style='display:inline-block;background:#173C69;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none'>Reset password</a></p><p>If you did not request this, you can ignore this email.</p></div>"})});
          if(!mail.ok){const detail=(await mail.text()).slice(0,300);console.error("Password reset email failed",mail.status,detail);await env.DB.prepare("DELETE FROM password_reset_tokens WHERE account_id=?").bind(account.id).run();}
        }
        return respond({message:"If an account matches that email, password reset instructions will be sent."});
      }
      if (path === "/api/auth/password-reset/complete" && request.method === "POST") {
        if (await rateLimited(env.DB,"password-reset-complete:"+ip,10,3600)) return respond({error:"Too many attempts. Please wait before trying again."},429);
        const body=await request.json(), token=String(body.token||""), password=String(body.password||"");
        if(token.length<30||token.length>200||password.length<10||password.length>200)return respond({error:"Use a valid reset link and a password of at least 10 characters."},400);
        const reset=await env.DB.prepare("DELETE FROM password_reset_tokens WHERE token_hash=? AND expires_at>datetime('now') RETURNING account_id").bind(await hashText(token)).first();
        if(!reset)return respond({error:"This password reset link is invalid or has expired. Request a new one."},400);
        const salt=randomToken(), digest=await derivePassword(password,salt);
        await env.DB.prepare("UPDATE user_accounts SET password_salt=?,password_hash=? WHERE id=?").bind(salt,digest,reset.account_id).run();
        await env.DB.prepare("DELETE FROM password_reset_tokens WHERE account_id=?").bind(reset.account_id).run();
        await env.DB.prepare("DELETE FROM user_sessions WHERE account_id=?").bind(reset.account_id).run();
        const session=await issueSession(reset.account_id,env.DB);
        const profile=await env.DB.prepare("SELECT id,email,display_name,language,role,provider_id FROM user_accounts WHERE id=?").bind(reset.account_id).first();
        return respond({ok:true,message:"Password updated. You are now signed in.",token:session,account:profile});
      }
      if (path === "/api/auth/me" && request.method === "GET") {
        const account = await getAccount(request,env.DB);
        return account ? respond({account}) : respond({error:"Please sign in."},401);
      }
      if (path === "/api/legal/accept" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in before accepting Nearestor policies."},401);
        const body=await request.json();
        const memberships=await env.DB.prepare("SELECT u.role FROM delivery_partner_users u JOIN delivery_partners p ON p.id=u.partner_id WHERE u.account_id=? AND u.status='active' AND p.status='active' ORDER BY u.partner_id").bind(account.id).all();
        const requestedRole=String(body.role||"");
        const hasDeliveryRole=(memberships.results||[]).some(row=>requestedRole==="delivery_person"?row.role==="delivery_person":requestedRole==="delivery_partner"?row.role!=="delivery_person":false);
        const role=hasDeliveryRole?requestedRole:(memberships.results?.[0]?.role==="delivery_person"?"delivery_person":memberships.results?.length?"delivery_partner":account.provider_id?"provider":"customer");
        if(missingSubmittedLegalPolicies(role,body.policies).length)return respond({error:"Please select every required policy acceptance before continuing."},400);
        await saveLegalAcceptances(env.DB,account.id,role,body.policies,request);
        return respond({ok:true,role,policy_version:LEGAL_POLICY_VERSION,message:"Your legal policy acceptance has been recorded."});
      }
      if (path === "/api/account/profiles" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const profiles=[];
        if(account.role==="customer")profiles.push({type:"customer",label:"Customer",url:"/index.html"});
        if(account.provider_id)profiles.push({type:"provider",label:"Service Provider",url:"/provider/"});
        const shops=await env.DB.prepare("SELECT id,store_name,status FROM store_profiles WHERE account_id=? ORDER BY id").bind(account.id).all();
        for(const shop of shops.results||[])profiles.push({type:"shop_owner",label:"Shop Owner · "+shop.store_name,url:"/store-dashboard.html",store_id:shop.id,status:shop.status});
        const memberships=await env.DB.prepare("SELECT u.partner_id,u.role,p.company_name FROM delivery_partner_users u JOIN delivery_partners p ON p.id=u.partner_id WHERE u.account_id=? AND u.status='active' AND p.status='active' ORDER BY p.company_name").bind(account.id).all();
        let pendingLegalRole=null;
        for(const membership of memberships.results||[]){
          if(membership.role==="delivery_person"){
            profiles.push({type:"delivery_person",label:"Delivery Person · "+membership.company_name,url:"/delivery-person.html",partner_id:membership.partner_id});
            if(!pendingLegalRole&&(await missingRecordedLegalPolicies(env.DB,account.id,"delivery_person")).length)pendingLegalRole="delivery_person";
          } else if(["owner","manager"].includes(membership.role)){
            profiles.push({type:"delivery_partner",label:"Delivery Partner · "+membership.company_name,url:"/delivery-partner.html",partner_id:membership.partner_id});
            if(!pendingLegalRole&&(await missingRecordedLegalPolicies(env.DB,account.id,"delivery_partner")).length)pendingLegalRole="delivery_partner";
          } else if(membership.role==="dispatcher"){
            profiles.push({type:"delivery_operations",label:"Delivery Operations · "+membership.company_name,url:"/delivery-operations.html",partner_id:membership.partner_id});
            if(!pendingLegalRole&&(await missingRecordedLegalPolicies(env.DB,account.id,"delivery_partner")).length)pendingLegalRole="delivery_partner";
          }
        }
        if(account.role==="admin"||account.role==="staff")profiles.push({type:"admin",label:"Administration",url:"/admin-dashboard.html"});
        return respond({ecosystem:"unified",profiles,profile_count:profiles.length,show_switch:profiles.length>1,active_role:account.role,account:{email:account.email,display_name:account.display_name},legal_acceptance_required:!!pendingLegalRole,legal_role:pendingLegalRole,required_policies:pendingLegalRole?requiredLegalPolicies(pendingLegalRole):[] ,policy_version:LEGAL_POLICY_VERSION});
      }
      if (path === "/api/delivery/account/profiles" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in to Delivery."},401);
        const memberships=await env.DB.prepare("SELECT u.partner_id,u.role,p.company_name FROM delivery_partner_users u JOIN delivery_partners p ON p.id=u.partner_id WHERE u.account_id=? AND u.status='active' AND p.status='active' ORDER BY p.company_name").bind(account.id).all();
        const profiles=[];
        for(const membership of memberships.results||[]){
          if(membership.role==="delivery_person")profiles.push({type:"delivery_person",label:"Delivery Person · "+membership.company_name,url:"/delivery-person.html",partner_id:membership.partner_id});
          else if(["owner","manager"].includes(membership.role)){
            profiles.push({type:"delivery_partner",label:"Delivery Partner · "+membership.company_name,url:"/delivery-partner.html",partner_id:membership.partner_id});
            profiles.push({type:"delivery_operations",label:"Delivery Operations · "+membership.company_name,url:"/delivery-operations.html",partner_id:membership.partner_id});
          } else if(membership.role==="dispatcher")profiles.push({type:"delivery_operations",label:"Delivery Operations · "+membership.company_name,url:"/delivery-operations.html",partner_id:membership.partner_id});
        }
        if(!profiles.length)return respond({error:"This account has no active delivery access."},403);
        let pendingLegalRole=null;
        for(const membership of memberships.results||[]){
          const role=membership.role==="delivery_person"?"delivery_person":"delivery_partner";
          if((await missingRecordedLegalPolicies(env.DB,account.id,role)).length){pendingLegalRole=role;break;}
        }
        if(pendingLegalRole)return respond({ecosystem:"delivery",profiles,account:{email:account.email,display_name:account.display_name},legal_acceptance_required:true,legal_role:pendingLegalRole,required_policies:requiredLegalPolicies(pendingLegalRole),policy_version:LEGAL_POLICY_VERSION});
        return respond({ecosystem:"delivery",profiles,account:{email:account.email,display_name:account.display_name},legal_acceptance_required:false});
      }
      if (path === "/api/account/profile" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const profile=await env.DB.prepare("SELECT id,email,display_name,phone,language,role,provider_id FROM user_accounts WHERE id=?").bind(account.id).first();
        return respond({profile});
      }
      if (path === "/api/account/profile" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const body=await request.json(), name=String(body.display_name||"").trim().slice(0,100), phone=String(body.phone||"").trim().slice(0,40);
        if(!name||!phone)return respond({error:"Name and contact number are required."},400);
        if(!/^[+0-9() .-]{7,40}$/.test(phone))return respond({error:"Enter a valid contact number."},400);
        await env.DB.prepare("UPDATE user_accounts SET display_name=?,phone=? WHERE id=?").bind(name,phone,account.id).run();
        return respond({ok:true,message:"Profile updated.",profile:{display_name:name,phone}});
      }
      if (path === "/api/account/addresses" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const rows=await env.DB.prepare("SELECT id,label,recipient_name,phone,address_line,building,floor,unit,locality,landmark,latitude,longitude,is_default FROM customer_addresses WHERE account_id=? ORDER BY is_default DESC,id DESC").bind(account.id).all();
        return respond({addresses:rows.results||[]});
      }
      if (path === "/api/account/addresses" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const body=await request.json(), action=String(body.action||"save");
        if(action==="delete"){
          const id=Number(body.id);
          if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid address."},400);
          await env.DB.prepare("DELETE FROM customer_addresses WHERE id=? AND account_id=?").bind(id,account.id).run();
          return respond({ok:true,message:"Address deleted."});
        }
        if(action==="default"){
          const id=Number(body.id);
          if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid address."},400);
          const row=await env.DB.prepare("SELECT id FROM customer_addresses WHERE id=? AND account_id=?").bind(id,account.id).first();
          if(!row)return respond({error:"Saved address not found."},404);
          await env.DB.batch([
            env.DB.prepare("UPDATE customer_addresses SET is_default=0 WHERE account_id=?").bind(account.id),
            env.DB.prepare("UPDATE customer_addresses SET is_default=1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND account_id=?").bind(id,account.id)
          ]);
          return respond({ok:true,message:"Default address updated."});
        }
        const id=body.id?Number(body.id):null, label=String(body.label||"Home").trim().slice(0,40)||"Home",
          name=String(body.recipient_name||"").trim().slice(0,100), phone=String(body.phone||"").trim().slice(0,40),
          address=String(body.address_line||"").trim().slice(0,300), building=String(body.building||"").trim().slice(0,120),
          floor=String(body.floor||"").trim().slice(0,40), unit=String(body.unit||"").trim().slice(0,40),
          locality=String(body.locality||"").trim().slice(0,160), landmark=String(body.landmark||"").trim().slice(0,160),
          lat=body.latitude===""||body.latitude==null?null:Number(body.latitude), lng=body.longitude===""||body.longitude==null?null:Number(body.longitude);
        if(!name||!phone||!address||!locality||!/^[+0-9() .-]{7,40}$/.test(phone))return respond({error:"Name, valid phone, address and locality are required."},400);
        if((lat!==null&&(!Number.isFinite(lat)||lat < -90||lat > 90))||(lng!==null&&(!Number.isFinite(lng)||lng < -180||lng > 180)))return respond({error:"Map coordinates are invalid."},400);
        if(id){
          const updated=await env.DB.prepare("UPDATE customer_addresses SET label=?,recipient_name=?,phone=?,address_line=?,building=?,floor=?,unit=?,locality=?,landmark=?,latitude=?,longitude=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND account_id=?").bind(label,name,phone,address,building||null,floor||null,unit||null,locality,landmark||null,lat,lng,id,account.id).run();
          if(!updated.meta?.changes)return respond({error:"Saved address not found."},404);
          if(body.is_default){
            await env.DB.batch([
              env.DB.prepare("UPDATE customer_addresses SET is_default=0 WHERE account_id=?").bind(account.id),
              env.DB.prepare("UPDATE customer_addresses SET is_default=1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND account_id=?").bind(id,account.id)
            ]);
          }
          return respond({ok:true,id,message:"Address updated."});
        }
        const count=await env.DB.prepare("SELECT COUNT(*) AS total FROM customer_addresses WHERE account_id=?").bind(account.id).first();
        if(Number(count?.total||0)>=20)return respond({error:"You can save up to 20 addresses."},400);
        const makeDefault=!!body.is_default||Number(count?.total||0)===0;
        if(makeDefault)await env.DB.prepare("UPDATE customer_addresses SET is_default=0 WHERE account_id=?").bind(account.id).run();
        const inserted=await env.DB.prepare("INSERT INTO customer_addresses (account_id,label,recipient_name,phone,address_line,building,floor,unit,locality,landmark,latitude,longitude,is_default) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(account.id,label,name,phone,address,building||null,floor||null,unit||null,locality,landmark||null,lat,lng,makeDefault?1:0).run();
        return respond({ok:true,id:inserted.meta.last_row_id,message:"Address saved."},201);
      }
      if (path === "/api/account/email-change/request" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        if(!env.RESEND_API_KEY||!env.RESEND_FROM_EMAIL)return respond({error:"Email verification is not configured. Contact Nearestor support."},503);
        const body=await request.json(), email=String(body.email||"").trim().toLowerCase();
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return respond({error:"Enter a valid email address."},400);
        if(email===account.email.toLowerCase())return respond({ok:true,message:"This is already your account email."});
        if(await env.DB.prepare("SELECT id FROM user_accounts WHERE email=? AND id<>?").bind(email,account.id).first())return respond({error:"That email is already linked to another account."},409);
        const raw=randomToken(), tokenHash=await hashText(raw);
        await env.DB.prepare("DELETE FROM account_email_change_tokens WHERE account_id=?").bind(account.id).run();
        await env.DB.prepare("INSERT INTO account_email_change_tokens (account_id,new_email,token_hash,expires_at) VALUES (?,?,?,datetime('now','+30 minutes'))").bind(account.id,email,tokenHash).run();
        const url="https://nearestor.com/account.html?verify_email="+encodeURIComponent(raw);
        const mail=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({from:env.RESEND_FROM_EMAIL,to:[email],subject:"Verify your new Nearestor email",html:"<div style='font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#19324d'><h2>Verify your new Nearestor email</h2><p>Use this link to confirm the email address for your account. It expires in 30 minutes.</p><p><a href='"+url+"' style='display:inline-block;padding:12px 18px;background:#173C69;color:#fff;text-decoration:none;border-radius:8px'>Verify email address</a></p><p>If you did not request this change, ignore this message.</p></div>"})});
        if(!mail.ok)return respond({error:"Could not send the verification email. Try again later."},502);
        return respond({ok:true,message:"Verification link sent to your new email address."});
      }
      if (path === "/api/account/email-change/verify" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const body=await request.json(), hash=await hashText(String(body.token||""));
        const pending=await env.DB.prepare("SELECT id,new_email FROM account_email_change_tokens WHERE account_id=? AND token_hash=? AND expires_at>datetime('now')").bind(account.id,hash).first();
        if(!pending)return respond({error:"This verification link is invalid or expired. Request a new one."},400);
        try{await env.DB.prepare("UPDATE user_accounts SET email=? WHERE id=?").bind(pending.new_email,account.id).run();}
        catch(_){return respond({error:"That email is already linked to another account."},409);}
        await env.DB.prepare("DELETE FROM account_email_change_tokens WHERE account_id=?").bind(account.id).run();
        return respond({ok:true,email:pending.new_email,message:"Email address updated."});
      }
      if (path === "/api/account/language" && request.method === "POST") {
        const account = await getAccount(request,env.DB);
        if (!account) return respond({error:"Please sign in."},401);
        const body = await request.json();
        const language = String(body.language||"").trim().toLowerCase();
        if (!["en","ml","hi"].includes(language)) return respond({error:"Choose English, Malayalam or Hindi."},400);
        await env.DB.prepare("UPDATE user_accounts SET language=? WHERE id=?").bind(language,account.id).run();
        return respond({ok:true,language,message:"Language preference updated."});
      }
      if (path === "/api/auth/logout" && request.method === "POST") {
        const auth = request.headers.get("Authorization")||"";
        const token = auth.startsWith("Bearer ")?auth.slice(7).trim():"";
        if(token) await env.DB.prepare("DELETE FROM user_sessions WHERE token_hash=?").bind(await hashText(token)).run();
        return respond({ok:true,message:"Signed out."});
      }
      if (path === "/api/customer/bookings" && request.method === "GET") {
        const account = await getAccount(request,env.DB);
        if(!account || !["customer","provider"].includes(account.role)) return respond({error:"Sign in with a customer account."},401);
        const result = await env.DB.prepare("SELECT b.id,b.provider_id,p.business_name,b.service_date,b.service_location,b.details,b.status,b.created_at,b.provider_quote,b.provider_quote_note,b.customer_counter_offer,b.customer_counter_note,CASE WHEN r.id IS NULL THEN 0 ELSE 1 END AS has_review FROM booking_requests b JOIN providers p ON p.id=b.provider_id LEFT JOIN customer_reviews r ON r.booking_request_id=b.id WHERE b.customer_account_id=? ORDER BY b.created_at DESC LIMIT 200").bind(account.id).all();
        return respond({bookings:result.results||[]});
      }

      // Transport driver onboarding is separate from delivery partner/person membership.
      if (path === "/api/provider/driver-onboarding" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account||account.role!=="provider"||!account.provider_id)return respond({error:"Sign in with a provider account."},401);
        const row=await env.DB.prepare("SELECT service_type,personal_json,vehicle_json,documents_json,status,review_note,submitted_at,verified_at,updated_at FROM provider_driver_onboarding WHERE provider_id=?").bind(account.provider_id).first();
        if(!row)return respond({application:null,requires_verification:true,expiry_issues:[]});
        let personal={},vehicle={},documents={};try{personal=JSON.parse(row.personal_json||"{}");vehicle=JSON.parse(row.vehicle_json||"{}");documents=JSON.parse(row.documents_json||"{}");}catch(e){}
        const expiryIssues=driverDocumentExpiryIssues(row.service_type,personal,vehicle,documents);
        const requiresVerification=await providerDriverVerificationRequired(account,env.DB);
        return respond({application:{...row,personal,vehicle,documents,expiry_issues:expiryIssues},requires_verification:requiresVerification,expiry_issues:expiryIssues});
      }
      if (path === "/api/provider/driver-onboarding" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account||account.role!=="provider"||!account.provider_id)return respond({error:"Sign in with a provider account."},401);
        const body=await request.json(),type=String(body.service_type||"");
        if(!["taxi_driver","auto_rickshaw_driver","hire_a_driver"].includes(type))return respond({error:"Choose a valid driver service."},400);
        const p=body.personal||{},v=body.vehicle||{},required=["full_name","mobile","email","date_of_birth","address","experience_years","languages","licence_number","licence_expiry"];
        for(const key of required)if(!String(p[key]||"").trim())return respond({error:"Complete all required personal and licence details."},400);
        if(!/^\S+@\S+\.\S+$/.test(String(p.email)))return respond({error:"Enter a valid email address."},400);
        if(type!=="hire_a_driver")for(const key of ["vehicle_type","registration_number","make_model","vehicle_year","rc_expiry","insurance_expiry","permit_expiry"])if(!String(v[key]||"").trim())return respond({error:"Complete all required vehicle and document expiry details."},400);
        if(body.document_consent!==true)return respond({error:"Please read and accept the document upload consent before uploading documents."},400);
        const current=await env.DB.prepare("SELECT service_type,personal_json,vehicle_json,documents_json,status FROM provider_driver_onboarding WHERE provider_id=?").bind(account.provider_id).first();
        let previousPersonal={},previousVehicle={},previousDocs={};try{previousPersonal=JSON.parse(current?.personal_json||"{}");previousVehicle=JSON.parse(current?.vehicle_json||"{}");previousDocs=JSON.parse(current?.documents_json||"{}");}catch(e){}
        if(current&&["submitted","under_review"].includes(current.status))return respond({error:"Your application is already submitted and cannot be edited while it is being reviewed."},409);
        const incoming=body.documents||{};
        const previousMandatory=current?.service_type==="hire_a_driver"?["profile_photo","identity_document","licence_document"]:["profile_photo","identity_document","licence_document","rc_document","insurance_document","permit_document"];
        const previousDocumentsMissing=previousMandatory.some(key=>!previousDocs[key]?.object_key);
        if(current?.status==="verified"&&!previousDocumentsMissing&&!driverDocumentExpiryIssues(current.service_type,previousPersonal,previousVehicle,previousDocs).length)return respond({error:"Your verified documents are still valid. You do not need to resubmit them yet."},409);
        const mandatory=type==="hire_a_driver"?["profile_photo","identity_document","licence_document"]:["profile_photo","identity_document","licence_document","rc_document","insurance_document","permit_document"];
        for(const key of mandatory)if(!incoming[key]?.data_url)return respond({error:"Please capture a new face photo and upload every required current document before resubmitting."},400);
        const expiryIssues=driverDocumentExpiryIssues(type,p,v,{fitness_document:incoming.fitness_document||previousDocs.fitness_document});
        if(expiryIssues.length)return respond({error:"Correct the document expiry details before submitting: "+expiryIssues.join(" ")},400);
        if(incoming.fitness_document&&!String(v.fitness_expiry||"").trim())return respond({error:"Enter the fitness certificate expiry date when uploading that document."},400);
        let docs={};try{docs=JSON.parse(current?.documents_json||"{}");}catch(e){}
        const consentText="I consent to Nearestor collecting, securely storing and reviewing my live face photo, identity proof, driving licence and applicable vehicle documents for driver verification and service eligibility. I confirm the documents I submit are mine and the information is accurate. I understand my driver access will be paused when a required document expires and will return only after I submit renewed documents and Nearestor approves them.";
        docs.document_consent={accepted:true,accepted_at:new Date().toISOString(),version:"driver-document-consent-v1",consent_text:consentText,provider_id:account.provider_id,accepted_by_account_id:account.id,provider_name:String(p.full_name||account.display_name||"").slice(0,160),provider_email:String(p.email||account.email||"").slice(0,200)};
        for(const [key,item] of Object.entries(incoming)){
          if(!["profile_photo","identity_document","licence_document","rc_document","insurance_document","permit_document","fitness_document"].includes(key))continue;
          const match=String(item?.data_url||"").match(/^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/i);
          if(!match)return respond({error:"A document has an unsupported file type."},400);
          if(key==="profile_photo"&&!match[1].toLowerCase().startsWith("image/"))return respond({error:"Upload your face photo as a JPG, PNG or WebP image, not a PDF."},400);
          const binary=atob(match[2]);if(binary.length>2*1024*1024)return respond({error:"Each document must be 2 MB or smaller."},400);
          if(!env.IMAGES)return respond({error:"Document storage is not configured."},503);
          const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
          const ext=match[1]==="application/pdf"?"pdf":match[1].split("/")[1];
          const keyPath="driver-documents/"+account.provider_id+"/"+key+"-"+crypto.randomUUID()+"."+ext;
          await env.IMAGES.put(keyPath,bytes,{httpMetadata:{contentType:match[1]}});
          docs[key]={name:String(item.name||key).slice(0,160),object_key:keyPath,content_type:match[1],uploaded_at:new Date().toISOString()};
        }
        for(const key of mandatory)if(!docs[key])return respond({error:"Upload all required verification documents before submitting."},400);
        const status=body.submit===true?"submitted":"draft";
        await env.DB.prepare("INSERT INTO provider_driver_onboarding(provider_id,service_type,personal_json,vehicle_json,documents_json,status,submitted_at,updated_at) VALUES(?,?,?,?,?,?,CASE WHEN ?='submitted' THEN CURRENT_TIMESTAMP ELSE NULL END,CURRENT_TIMESTAMP) ON CONFLICT(provider_id) DO UPDATE SET service_type=excluded.service_type,personal_json=excluded.personal_json,vehicle_json=excluded.vehicle_json,documents_json=excluded.documents_json,status=excluded.status,submitted_at=excluded.submitted_at,updated_at=CURRENT_TIMESTAMP").bind(account.provider_id,type,JSON.stringify(p),JSON.stringify(type==="hire_a_driver"?{}:v),JSON.stringify(docs),status,status).run();
        return respond({ok:true,status,message:status==="submitted"?"Application submitted. Your dashboard will unlock after Nearestor verification.":"Draft saved."});
      }

      // Provider-owned profile: retrieve and edit public business details and map pin.
      if (path === "/api/provider/profile" && request.method === "GET") {
        const account = await getAccount(request, env.DB);
        if (!account || account.role !== "provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        const profile = await env.DB.prepare(
          "SELECT p.id,p.business_name,p.contact_name,p.phone,p.email,p.district,p.town,p.address,p.description,p.years_experience,p.latitude,p.longitude,p.status,c.name AS category_name,c.slug AS category_slug,sc.name AS subcategory_name,sc.slug AS subcategory_slug FROM providers p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN categories sc ON sc.id=p.subcategory_id WHERE p.id=?"
        ).bind(account.provider_id).first();
        if (!profile) return respond({error:"Provider profile not found."},404);
        return respond({profile});
      }

      if (path === "/api/provider/profile" && request.method === "POST") {
        const account = await getAccount(request, env.DB);
        if (!account || account.role !== "provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        const body = await request.json();
        const businessName = String(body.business_name||"").trim().slice(0,160);
        const contactName = String(body.contact_name||"").trim().slice(0,100);
        const phone = String(body.phone||"").trim().slice(0,60);
        const email = String(body.email||"").trim().toLowerCase().slice(0,200);
        const district = String(body.district||"").trim().slice(0,100);
        const town = String(body.town||"").trim().slice(0,120);
        const address = String(body.address||"").trim().slice(0,300);
        const description = String(body.description||"").trim().slice(0,2000);
        const years = Number.parseInt(body.years_experience,10);
        const lat = body.latitude === "" || body.latitude === null || body.latitude === undefined ? null : Number(body.latitude);
        const lng = body.longitude === "" || body.longitude === null || body.longitude === undefined ? null : Number(body.longitude);
        if (!businessName || !contactName || !phone || !district) return respond({error:"Business name, contact name, phone and district are required."},400);
        if ((lat !== null && (!Number.isFinite(lat)||lat < -90||lat > 90)) || (lng !== null && (!Number.isFinite(lng)||lng < -180||lng > 180)) || ((lat === null) !== (lng === null))) return respond({error:"Choose a valid map location, or clear both coordinates."},400);
        let categoryId = null, subcategoryId = null;
        const category = String(body.category||"").trim();
        const aliases = {"taxi":"taxi-transportation","rentals":"item-equipment-rentals","workers":"labour-skilled-workers","home services":"home-business-services"};
        const categoryValue = aliases[category.toLowerCase()] || category;
        if (categoryValue) {
          const row = await env.DB.prepare("SELECT id,parent_id FROM categories WHERE active=1 AND LOWER(slug)=LOWER(?) OR active=1 AND LOWER(name)=LOWER(?) LIMIT 1").bind(categoryValue,categoryValue).first();
          if (row && !row.parent_id) categoryId = row.id;
        }
        if(!categoryId)return respond({error:"Choose a valid active main service category."},400);const subValue=String(body.subcategory||"").trim();const childCount=await env.DB.prepare("SELECT COUNT(*) AS total FROM categories WHERE parent_id=? AND active=1").bind(categoryId).first();if(Number(childCount?.total||0)>0&&!subValue)return respond({error:"Choose a service subcategory."},400);if(subValue){const sub=await env.DB.prepare("SELECT id,parent_id FROM categories WHERE active=1 AND (LOWER(slug)=LOWER(?) OR LOWER(name)=LOWER(?)) LIMIT 1").bind(subValue,subValue).first();if(!sub||Number(sub.parent_id)!==Number(categoryId))return respond({error:"Choose a subcategory that belongs to the selected main category."},400);subcategoryId=sub.id;}
        const current = await env.DB.prepare("SELECT status FROM providers WHERE id=?").bind(account.provider_id).first();
        if (!current) return respond({error:"Provider profile not found."},404);
        await env.DB.prepare(
          "UPDATE providers SET business_name=?,contact_name=?,phone=?,email=?,district=?,town=?,address=?,description=?,years_experience=?,category_id=?,subcategory_id=?,latitude=?,longitude=? WHERE id=?"
        ).bind(businessName,contactName,phone,email||null,district,town||null,address||null,description||null,Number.isFinite(years)?Math.max(0,Math.min(80,years)):0,categoryId,subcategoryId,lat,lng,account.provider_id).run();
        return respond({ok:true,message:"Provider profile saved. Public map and search details are updated.",status:current.status});
      }

      if (path === "/api/provider/images" && request.method === "GET") {
        const account = await getAccount(request, env.DB);
        if (!account || account.role !== "provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        const rows = await env.DB.prepare("SELECT id, object_key, content_type, created_at FROM provider_images WHERE provider_id=? ORDER BY id").bind(account.provider_id).all();
        const images = [];
        for (const row of (rows.results||[])) {
          const object = await env.IMAGES?.get(row.object_key);
          if (!object) { images.push({id:row.id,url:"/api/provider-image?id="+row.id,created_at:row.created_at,available:false}); continue; }
          const bytes = new Uint8Array(await object.arrayBuffer());
          let binary = "";
          for (let i=0;i<bytes.length;i++) binary += String.fromCharCode(bytes[i]);
          images.push({id:row.id,url:"/api/provider-image?id="+row.id,data_url:"data:"+(row.content_type||"image/jpeg")+";base64,"+btoa(binary),created_at:row.created_at,available:true});
        }
        return respond({images});
      }

      if (path === "/api/provider/images" && request.method === "POST") {
        const account = await getAccount(request, env.DB);
        if (!account || account.role !== "provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if (!env.IMAGES) return respond({error:"Image storage is not configured. Please contact support."},503);
        const body = await request.json();
        const images = Array.isArray(body.images) ? body.images : [];
        const existingRows = await env.DB.prepare("SELECT id, object_key FROM provider_images WHERE provider_id=? ORDER BY id").bind(account.provider_id).all();
        const existing = existingRows.results || [];
        if (existing.length + images.length > 5) return respond({error:"You already have " + existing.length + " photo(s). You can add " + Math.max(0,5-existing.length) + " more. Delete a photo first if you want to replace it."},400);
        const prepared = [];
        for (const item of images) {
          const value = String(item && item.data_url || "");
          const match = value.match(/^data:image\/(?:jpeg|jpg|png|webp|gif|bmp|avif);base64,([A-Za-z0-9+/=]+)$/i);
          if (!match) return respond({error:"Each photo must be an image converted to JPEG before upload."},400);
          const binary = atob(match[1]);
          if (binary.length > 200 * 1024) return respond({error:"Each compressed photo must be 200 KB or smaller."},400);
          const bytes = new Uint8Array(binary.length);
          for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
          prepared.push(bytes);
        }
        const saved = [];
        for (const bytes of prepared) {
          const key = "providers/" + account.provider_id + "/" + crypto.randomUUID() + ".jpg";
          await env.IMAGES.put(key, bytes, {httpMetadata:{contentType:"image/jpeg"}});
          const row = await env.DB.prepare("INSERT INTO provider_images (provider_id,object_key,content_type) VALUES (?,?,'image/jpeg')").bind(account.provider_id,key).run();
          saved.push({id:row.meta.last_row_id,url:"/api/provider-image?id="+row.meta.last_row_id});
        }
        return respond({ok:true,message:"Photo(s) added successfully.",images:saved});
      }

      if (path === "/api/provider/images" && request.method === "DELETE") {
        const account = await getAccount(request, env.DB);
        if (!account || account.role !== "provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if (!env.IMAGES) return respond({error:"Image storage is not configured. Please contact support."},503);
        const imageId = Number.parseInt(url.searchParams.get("id"),10);
        if (!Number.isInteger(imageId) || imageId < 1) return respond({error:"Choose a valid photo to delete."},400);
        const image = await env.DB.prepare("SELECT id,object_key FROM provider_images WHERE id=? AND provider_id=?").bind(imageId,account.provider_id).first();
        if (!image) return respond({error:"Photo not found for this account."},404);
        await env.IMAGES.delete(image.object_key);
        await env.DB.prepare("DELETE FROM provider_images WHERE id=? AND provider_id=?").bind(imageId,account.provider_id).run();
        return respond({ok:true,message:"Photo deleted."});
      }

      if (path === "/api/provider/availability" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account || account.role!=="provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if(await providerDriverVerificationRequired(account,env.DB))return respond({error:"Complete driver verification before accessing provider operations."},403);
        await env.DB.prepare("UPDATE providers SET is_available=0,available_until=NULL WHERE id=? AND is_available=1 AND (available_until IS NULL OR available_until<=datetime('now'))").bind(account.provider_id).run();
        const p=await env.DB.prepare("SELECT is_available,available_until,CASE WHEN is_available=1 AND available_until>datetime('now') THEN 1 ELSE 0 END AS available_now FROM providers WHERE id=?").bind(account.provider_id).first();
        return respond({available:!!p?.available_now,available_until:p?.available_until||null});
      }
      if (path === "/api/provider/availability" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account || account.role!=="provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if(await providerDriverVerificationRequired(account,env.DB))return respond({error:"Complete driver verification before accessing provider operations."},403);
        const body=await request.json(), enabled=body.available===true;
        if(enabled){
          const provider=await env.DB.prepare("SELECT id,status,is_available,available_until FROM providers WHERE id=?").bind(account.provider_id).first();
          if(!provider || provider.status!=="active") return respond({error:"Your provider profile must be active before using Available Now."},403);
          const alreadyAvailable=Number(provider.is_available)===1 && provider.available_until && provider.available_until>new Date().toISOString().replace("T"," ").slice(0,19);
          if(!alreadyAvailable){
            const pending=await env.DB.prepare("SELECT COUNT(*) AS total FROM booking_requests WHERE provider_id=? AND status='pending'").bind(account.provider_id).first();
            const active=await env.DB.prepare("SELECT COUNT(*) AS total FROM booking_requests WHERE provider_id=? AND status='accepted'").bind(account.provider_id).first();
            if(Number(pending?.total||0)>0 || Number(active?.total||0)>0) return respond({error:"You have a pending or active booking. Update its status before going Available Now."},409);
            const updated=await env.DB.prepare("UPDATE providers SET is_available=1,available_until=datetime('now','+30 minutes') WHERE id=? AND status='active'").bind(account.provider_id).run();
            if(!updated.meta?.changes) return respond({error:"Your provider profile is not active. Available Now could not be enabled."},403);
            await env.DB.prepare("INSERT INTO provider_availability_activations (provider_id,standard_fee_inr,promotional_discount_inr,amount_paid_inr,promotion_code) VALUES (?,5,5,0,'LAUNCH_PROMO')").bind(account.provider_id).run();
          }
        }else{
          await env.DB.prepare("UPDATE providers SET is_available=0,available_until=NULL WHERE id=?").bind(account.provider_id).run();
        }
        const p=await env.DB.prepare("SELECT CASE WHEN is_available=1 AND available_until>datetime('now') THEN 1 ELSE 0 END AS available_now,available_until FROM providers WHERE id=?").bind(account.provider_id).first();
        return respond({ok:true,available:!!p?.available_now,available_until:p?.available_until||null,activation:{standard_fee_inr:5,promotional_discount_inr:5,amount_due_inr:0},message:p?.available_now?"You are visible as Available Now for up to 30 minutes.":"Your Available Now status is off."});
      }
      if (path === "/api/provider/reviews" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account || account.role!=="provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if(await providerDriverVerificationRequired(account,env.DB))return respond({error:"Complete driver verification before accessing provider operations."},403);
        const result=await env.DB.prepare("SELECT id,reviewer_name,rating,review_text,provider_reply,created_at FROM customer_reviews WHERE provider_id=? AND status='published' ORDER BY created_at DESC LIMIT 100").bind(account.provider_id).all();
        const summary=await env.DB.prepare("SELECT ROUND(AVG(rating),1) AS average_rating,COUNT(*) AS review_count FROM customer_reviews WHERE provider_id=? AND status='published'").bind(account.provider_id).first();
        return respond({reviews:result.results||[],average_rating:summary?.average_rating??null,review_count:Number(summary?.review_count||0)});
      }
      if (path === "/api/provider/review-reply" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account || account.role!=="provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if(await providerDriverVerificationRequired(account,env.DB))return respond({error:"Complete driver verification before accessing provider operations."},403);
        const body=await request.json(), id=Number.parseInt(body.review_id,10), reply=String(body.reply||"").trim().slice(0,1000);
        if(!Number.isInteger(id)||id<1||!reply) return respond({error:"Write a reply before saving."},400);
        const result=await env.DB.prepare("UPDATE customer_reviews SET provider_reply=? WHERE id=? AND provider_id=? AND status='published'").bind(reply,id,account.provider_id).run();
        if(!result.meta || result.meta.changes<1) return respond({error:"Published review not found for this provider."},404);
        return respond({ok:true,message:"Reply saved."});
      }
      if (path === "/api/provider/bookings" && request.method === "GET") {
        const account = await getAccount(request,env.DB);
        if(!account || account.role!=="provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if(await providerDriverVerificationRequired(account,env.DB))return respond({error:"Complete driver verification before accessing provider operations."},403);
        const result = await env.DB.prepare("SELECT id,customer_name,customer_phone,customer_email,service_date,service_location,details,status,created_at,provider_quote,provider_quote_note,customer_counter_offer,customer_counter_note FROM booking_requests WHERE provider_id=? ORDER BY created_at DESC LIMIT 200").bind(account.provider_id).all();
        return respond({bookings:result.results||[]});
      }
      if (path === "/api/provider/booking-quote" && request.method === "POST") {
        const account = await getAccount(request,env.DB);
        if(!account || account.role!=="provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if(await providerDriverVerificationRequired(account,env.DB))return respond({error:"Complete driver verification before accessing provider operations."},403);
        const body = await request.json();
        const id = Number.parseInt(body.booking_request_id,10);
        const quote = Number(body.quote);
        const note = String(body.note||"").trim().slice(0,1000);
        if(!Number.isInteger(id)||id<1||!Number.isFinite(quote)||quote<0||quote>100000000) return respond({error:"Enter a valid payment amount."},400);
        const booking = await env.DB.prepare("SELECT id,status FROM booking_requests WHERE id=? AND provider_id=?").bind(id,account.provider_id).first();
        if(!booking) return respond({error:"Booking not found for this provider."},404);
        if(!["pending","accepted"].includes(String(booking.status).toLowerCase())) return respond({error:"A quote can be sent only for pending or accepted bookings."},409);
        await env.DB.prepare("UPDATE booking_requests SET provider_quote=?,provider_quote_note=? WHERE id=? AND provider_id=?").bind(quote,note||null,id,account.provider_id).run();
        return respond({ok:true,booking_request_id:id,provider_quote:quote,provider_quote_note:note});
      }
      if (path === "/api/customer/booking-counter-offer" && request.method === "POST") {
        const account = await getAccount(request,env.DB);
        if(!account || !["customer","provider"].includes(account.role)) return respond({error:"Sign in with a customer account."},401);
        const body = await request.json();
        const id = Number.parseInt(body.booking_request_id,10);
        const offer = Number(body.offer);
        const note = String(body.note||"").trim().slice(0,1000);
        if(!Number.isInteger(id)||id<1||!Number.isFinite(offer)||offer<0||offer>100000000) return respond({error:"Enter a valid counter-offer amount."},400);
        const booking = await env.DB.prepare("SELECT id,status FROM booking_requests WHERE id=? AND customer_account_id=?").bind(id,account.id).first();
        if(!booking) return respond({error:"Booking not found for this customer account."},404);
        if(!["pending","accepted"].includes(String(booking.status).toLowerCase())) return respond({error:"A counter-offer can be sent only for pending or accepted bookings."},409);
        await env.DB.prepare("UPDATE booking_requests SET customer_counter_offer=?,customer_counter_note=? WHERE id=? AND customer_account_id=?").bind(offer,note||null,id,account.id).run();
        return respond({ok:true,booking_request_id:id,customer_counter_offer:offer,customer_counter_note:note});
      }

      if (path === "/api/provider/booking-status" && request.method === "POST") {
        const account = await getAccount(request,env.DB);
        if(!account || account.role!=="provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if(await providerDriverVerificationRequired(account,env.DB))return respond({error:"Complete driver verification before accessing provider operations."},403);
        const body = await request.json();
        const id = Number.parseInt(body.booking_request_id,10);
        const requestedStatus = String(body.status||"").toLowerCase();
        if(!Number.isInteger(id)||id<1||!["accepted","rejected","declined","completed"].includes(requestedStatus)) return respond({error:"Provide a booking and valid status."},400);
        // The production booking_requests CHECK constraint stores a provider's rejection as 'declined'
        // (writing 'rejected' fails with a constraint error), so clients may send either word.
        const status = requestedStatus==="rejected" ? "declined" : requestedStatus;
        const booking = await env.DB.prepare("SELECT id,status FROM booking_requests WHERE id=? AND provider_id=?").bind(id,account.provider_id).first();
        if(!booking) return respond({error:"Booking not found for this provider."},404);
        const current = String(booking.status||"").toLowerCase();
        if((["accepted","declined"].includes(status)&&current!=="pending")||(status==="completed"&&current!=="accepted")) return respond({error:status==="completed"?"Only accepted bookings can be marked completed.":"Only pending bookings can be accepted or rejected."},409);
        await env.DB.prepare("UPDATE booking_requests SET status=?,provider_response_at=CASE WHEN ? IN ('accepted','declined') THEN CURRENT_TIMESTAMP ELSE provider_response_at END,completed_at=CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP ELSE completed_at END WHERE id=? AND provider_id=?").bind(status,status,status,id,account.provider_id).run();
        if(status==="accepted") await env.DB.prepare("UPDATE providers SET is_available=0,available_until=NULL WHERE id=?").bind(account.provider_id).run();
        return respond({ok:true,booking_request_id:id,status});
      }

      // List and search active providers
      if (path === "/api/provider-image" && request.method === "GET") {
        const imageId = Number.parseInt(url.searchParams.get("id"), 10);
        if (!Number.isInteger(imageId) || imageId < 1 || !env.IMAGES) {
          return new Response("Image not found.", { status: 404, headers: { "Cache-Control": "public, max-age=300" } });
        }
        const imageAccount = await getAccount(request, env.DB);
        const imagePermissions = (()=>{try{return JSON.parse(imageAccount?.permissions_json||"[]")}catch{return []}})();
        const imageCanReview = !!imageAccount && ((imageAccount.role==="admin" && Number(imageAccount.is_main_admin)===1) || (imageAccount.role==="staff" && imagePermissions.includes("review_providers")));
        const imageRow = await env.DB.prepare(
          "SELECT i.object_key, i.content_type, i.provider_id, p.status FROM provider_images i JOIN providers p ON p.id=i.provider_id WHERE i.id=?"
        ).bind(imageId).first();
        const isOwner = !!imageAccount && imageAccount.role==="provider" && Number(imageAccount.provider_id)===Number(imageRow?.provider_id);
        const isPublic = String(imageRow?.status||"").toLowerCase()==="active";
        if (!imageRow || (!imageCanReview && !isOwner && !isPublic)) {
          return new Response("Image not found.", { status: 404, headers: { "Cache-Control": "public, max-age=300" } });
        }
        const object = await env.IMAGES.get(imageRow.object_key);
        if (!object) return new Response("Image not found.", { status: 404, headers: { "Cache-Control": "public, max-age=300" } });
        return new Response(object.body, { status: 200, headers: {
          ...headers,
          "Content-Type": imageRow.content_type || "image/jpeg",
          "Cache-Control": "public, max-age=86400",
          "X-Content-Type-Options": "nosniff"
        }});
      }

      if (path.startsWith("/api/category-icons/") && request.method === "GET") {
        const iconId=Number.parseInt(path.slice("/api/category-icons/".length),10);
        if(!Number.isInteger(iconId)||iconId<1||!env.IMAGES) return new Response("Image not found.",{status:404,headers:{"Cache-Control":"public, max-age=300"}});
        const object=await env.IMAGES.get("category-icons/"+iconId);
        if(!object) return new Response("Image not found.",{status:404,headers:{"Cache-Control":"public, max-age=300"}});
        return new Response(object.body,{status:200,headers:{"Content-Type":object.httpMetadata?.contentType||"image/png","Cache-Control":"public, max-age=31536000, immutable","X-Content-Type-Options":"nosniff"}});
      }


      if(path==="/api/push/public-key"&&request.method==="GET"){
        if(!env.VAPID_PUBLIC_KEY)return respond({error:"Push notifications are not configured yet."},503);
        return respond({public_key:env.VAPID_PUBLIC_KEY});
      }
      if(path==="/api/push/subscribe"&&request.method==="POST"){
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Please sign in."},401);
        const body=await request.json().catch(()=>({})),sub=body.subscription||{};
        const endpoint=String(sub.endpoint||"").trim(),p256dh=String(sub.keys?.p256dh||""),auth=String(sub.keys?.auth||"");
        if(!endpoint.startsWith("https://")||endpoint.length>2048||!p256dh||!auth)return respond({error:"A valid browser push subscription is required."},400);
        await env.DB.prepare("INSERT INTO push_subscriptions(account_id,endpoint,p256dh,auth,updated_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(endpoint) DO UPDATE SET account_id=excluded.account_id,p256dh=excluded.p256dh,auth=excluded.auth,updated_at=CURRENT_TIMESTAMP").bind(account.id,endpoint,p256dh,auth).run();
        return respond({ok:true,enabled:true});
      }
      if(path==="/api/push/unsubscribe"&&request.method==="POST"){
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Please sign in."},401);
        const body=await request.json().catch(()=>({})),endpoint=String(body.endpoint||"");
        if(!endpoint)return respond({error:"Push endpoint is required."},400);
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE account_id=? AND endpoint=?").bind(account.id,endpoint).run();
        return respond({ok:true,enabled:false});
      }

      // In-app notifications for the signed-in account (rows come from migration 0007 triggers).
      if (path === "/api/notifications" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account) return respond({error:"Please sign in."},401);
        try{
          const rows=await env.DB.prepare("SELECT id,kind,ref_id,status,link,created_at,read_at FROM notifications WHERE account_id=? ORDER BY id DESC LIMIT 30").bind(account.id).all();
          const unread=await env.DB.prepare("SELECT COUNT(*) AS total FROM notifications WHERE account_id=? AND read_at IS NULL").bind(account.id).first();
          return respond({notifications:rows.results||[],unread:Number(unread?.total||0)});
        }catch(error){
          // Before the migration is applied the bell simply stays empty.
          if(String(error.message||"").includes("no such table")) return respond({notifications:[],unread:0});
          throw error;
        }
      }
      if (path === "/api/notifications/read" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account) return respond({error:"Please sign in."},401);
        const body=await request.json().catch(()=>({})), upTo=Number.parseInt(body.up_to,10);
        if(!Number.isInteger(upTo)||upTo<1) return respond({error:"Provide the newest notification id that was seen."},400);
        await env.DB.prepare("UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE account_id=? AND read_at IS NULL AND id<=?").bind(account.id,upTo).run();
        return respond({ok:true});
      }

      // Coarse visitor region from Cloudflare, used only to pick the default language.
      if (path === "/api/geo" && request.method === "GET") {
        return respond({ country: request.cf?.country || "", region: request.cf?.region || "" });
      }

      if (path === "/api/categories" && request.method === "GET") {
        const result = await env.DB.prepare("SELECT id,name,name_ml,name_hi,slug,description,icon,sort_order,parent_id FROM categories WHERE active=1 ORDER BY COALESCE(parent_id,id),parent_id,sort_order,name").all();
        const categories=result.results||[];
        // Move legacy inline Base64 icons into R2 once, then expose only a short URL.
        for(const category of categories){
          const icon=String(category.icon||"");
          if(!icon.startsWith("data:image/")) continue;
          const match=icon.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
          if(!match||!env.IMAGES||match[2].length>1500000){category.icon="grid";continue;}
          try{
            const contentType=match[1].toLowerCase();
            const binary=atob(match[2].replace(/\s/g,""));
            const bytes=new Uint8Array(binary.length);
            for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
            await env.IMAGES.put("category-icons/"+category.id,bytes,{httpMetadata:{contentType}});
            category.icon="/api/category-icons/"+category.id;
            await env.DB.prepare("UPDATE categories SET icon=? WHERE id=?").bind(category.icon,category.id).run();
          }catch(error){
            console.error("Category icon migration failed for category "+category.id,error);
            category.icon="grid";
          }
        }
        return respond({categories});
      }
      if (path === "/api/admin/bootstrap" && request.method === "POST") {
        if (!(await isAdminKey(request, env))) return respond({error:"Unauthorized."},401);
        if (await env.DB.prepare("SELECT account_id FROM staff_access WHERE is_main_admin=1 LIMIT 1").first()) return respond({error:"Main admin already exists."},409);
        const body=await request.json();
        const email=String(body.email||"").trim().toLowerCase(), displayName=String(body.display_name||"").trim().slice(0,100), password=String(body.password||"");
        if(!email.includes("@")||!displayName||password.length<10||password.length>200) return respond({error:"Enter a valid email, name and password of at least 10 characters."},400);
        if(await env.DB.prepare("SELECT id FROM user_accounts WHERE email=?").bind(email).first()) return respond({error:"That email already belongs to an account. Use another email."},409);
        const salt=randomToken(), digest=await derivePassword(password,salt);
        const account=await env.DB.prepare("INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role) VALUES (?,?,?,?,?)").bind(email,displayName,salt,digest,"customer").run();
        await env.DB.prepare("INSERT INTO staff_access (account_id,job_role_id,is_main_admin) VALUES (?,NULL,1)").bind(account.meta.last_row_id).run();
        return respond({ok:true,message:"Main admin created. Sign in using these account credentials."},201);
      }
      const sessionAccount = await getAccount(request,env.DB);
      const sessionPermissions = (()=>{try{return JSON.parse(sessionAccount?.permissions_json||"[]")}catch{return []}})();
      const isMainAdmin = !!sessionAccount && sessionAccount.role==="admin" && Number(sessionAccount.is_main_admin)===1;
      const canManageCategories = isMainAdmin; // Categories and icons: super admin only.
      const canManageRoles = isMainAdmin || (!!sessionAccount && sessionAccount.role==="staff" && sessionPermissions.includes("manage_roles"));
      const canManageStaff = isMainAdmin || (!!sessionAccount && sessionAccount.role==="staff" && sessionPermissions.includes("manage_staff"));
      const canReviewProviders = isMainAdmin || (!!sessionAccount && sessionAccount.role==="staff" && sessionPermissions.includes("review_providers"));
      const canViewBookings = isMainAdmin || (!!sessionAccount && sessionAccount.role==="staff" && sessionPermissions.includes("view_bookings"));
      const canModerateReviews = isMainAdmin || (!!sessionAccount && sessionAccount.role==="staff" && sessionPermissions.includes("moderate_reviews"));
      const deliveryRole = sessionAccount?.job_role_id ? await env.DB.prepare("SELECT permissions_json FROM job_roles WHERE id=?").bind(sessionAccount.job_role_id).first() : null;
      const deliveryPermissions = (()=>{try{return JSON.parse(deliveryRole?.permissions_json||"[]")}catch{return []}})();
      const canManageDelivery = isMainAdmin || (!!sessionAccount && sessionAccount.role==="staff" && deliveryPermissions.includes("manage_delivery"));
      if (path === "/api/admin/bookings" && request.method === "GET") {
        if(!canViewBookings)return respond({error:"You do not have permission to view booking reports."},403);
        const result=await env.DB.prepare("SELECT b.id,b.provider_id,b.customer_account_id,b.customer_name,b.customer_phone,b.customer_email,b.service_date,b.service_location,b.details,b.status,b.created_at,b.provider_quote,b.provider_quote_note,b.customer_counter_offer,b.customer_counter_note,p.business_name,p.contact_name AS provider_contact,p.phone AS provider_phone,p.email AS provider_email,p.town AS provider_town,p.district AS provider_district,c.name AS category_name,a.display_name AS account_name FROM booking_requests b LEFT JOIN providers p ON p.id=b.provider_id LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN user_accounts a ON a.id=b.customer_account_id ORDER BY b.created_at DESC LIMIT 1000").all();
        const bookings=result.results||[];
        const today=new Date().toISOString().slice(0,10);
        const stats={total:bookings.length,pending:0,accepted:0,completed:0,rejected:0,today:0};
        for(const b of bookings){const status=String(b.status||"pending").toLowerCase();if(status==="declined")stats.rejected++;else if(Object.prototype.hasOwnProperty.call(stats,status))stats[status]++;if(String(b.created_at||"").slice(0,10)===today)stats.today++;}
        return respond({bookings,stats,limit:1000});
      }
      if (path === "/api/admin/categories" && request.method === "GET") {
        if(!canManageCategories)return respond({error:"Only the super admin can manage categories."},403);
        const result=await env.DB.prepare("SELECT id,name,name_ml,name_hi,slug,description,icon,active,sort_order,parent_id FROM categories ORDER BY COALESCE(parent_id,id),parent_id,sort_order,name").all();
        return respond({categories:result.results||[]});
      }
      if (path === "/api/admin/categories" && request.method === "POST") {
        if(!canManageCategories)return respond({error:"Only the super admin can manage categories."},403);
        const body=await request.json();
        const id=Number.parseInt(body.id,10)||0, name=String(body.name||"").trim().slice(0,100), nameMl=String(body.name_ml||"").trim().slice(0,100), nameHi=String(body.name_hi||"").trim().slice(0,100), description=String(body.description||"").trim().slice(0,300), icon=String(body.icon||"grid").trim(), active=body.active===false?0:1, sortOrder=Number.parseInt(body.sort_order,10)||100, parentId=Number.parseInt(body.parent_id,10)||null;
        if(icon!=="grid"&&!/^\/api\/category-icons\/[1-9][0-9]*$/.test(icon)&&(!icon.startsWith("data:image/png;base64,")||icon.length>82000||!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(icon)))return respond({error:"Category icon must be a PNG image no larger than 60 KB."},400);
        const slug=String(body.slug||name).trim().toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,100);
        if(!name||!slug)return respond({error:"Category name is required."},400);
        if(parentId){const parent=await env.DB.prepare("SELECT id,parent_id FROM categories WHERE id=?").bind(parentId).first();if(!parent||parent.parent_id||parentId===id)return respond({error:"Choose a valid main category. Subcategories cannot have another parent."},400);if(id>0){const children=await env.DB.prepare("SELECT COUNT(*) AS total FROM categories WHERE parent_id=?").bind(id).first();if(Number(children?.total||0)>0)return respond({error:"Move or remove this category's subcategories before changing its level."},400);}}
        try { if(id>0) await env.DB.prepare("UPDATE categories SET name=?,name_ml=?,name_hi=?,slug=?,description=?,icon=?,active=?,sort_order=?,parent_id=? WHERE id=?").bind(name,nameMl||null,nameHi||null,slug,description,icon,active,sortOrder,parentId,id).run(); else await env.DB.prepare("INSERT INTO categories (name,name_ml,name_hi,slug,description,icon,active,sort_order,parent_id) VALUES (?,?,?,?,?,?,?,?,?)").bind(name,nameMl||null,nameHi||null,slug,description,icon,active,sortOrder,parentId).run(); return respond({ok:true,message:id>0?"Category updated.":"Category created."}); } catch(error) { if(String(error.message||"").includes("UNIQUE"))return respond({error:"Category name or slug already exists."},409); throw error; }
      }
      if (path === "/api/admin/categories" && request.method === "DELETE") {
        if(!isMainAdmin)return respond({error:"Only the super admin can permanently delete categories."},403);
        const id=Number.parseInt(url.searchParams.get("id"),10);
        if(!Number.isInteger(id)||id<1)return respond({error:"A valid category ID is required."},400);
        const linked=await env.DB.prepare("SELECT (SELECT COUNT(*) FROM providers WHERE category_id=? OR subcategory_id=?) + (SELECT COUNT(*) FROM categories WHERE parent_id=?) AS total").bind(id,id,id).first();
        if(Number(linked?.total||0)>0)return respond({error:"This category is in use by "+linked.total+" provider(s) or subcategories. Reassign or move them first, or deactivate it."},409);
        const deleted=await env.DB.prepare("DELETE FROM categories WHERE id=?").bind(id).run();
        if(!deleted.meta?.changes)return respond({error:"Category not found."},404);
        return respond({ok:true,message:"Category deleted."});
      }
      if (path === "/api/admin/providers" && request.method === "GET") {
        if(!canReviewProviders)return respond({error:"You do not have permission to review provider applications."},403);
        const result=await env.DB.prepare("SELECT p.id,p.business_name,p.contact_name,p.phone,p.email,p.district,p.town,p.address,p.description,p.years_experience,p.category_id,p.latitude,p.longitude,p.status,p.created_at,c.name AS category_name FROM providers p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.created_at DESC LIMIT 500").all();
        const providers=result.results||[];
        if(providers.length){
          const ids=providers.map(p=>p.id), placeholders=ids.map(()=>"?").join(",");
          const images=await env.DB.prepare("SELECT id,provider_id,object_key,content_type,created_at FROM provider_images WHERE provider_id IN ("+placeholders+") ORDER BY id").bind(...ids).all();
          const grouped=new Map();
          const statusById=new Map(providers.map(p=>[p.id,String(p.status||"").toLowerCase()]));
          // Photos of active providers are public, so the page loads those by URL.
          // Only photos awaiting review (or rejected) are embedded, fetched in parallel.
          const rows=await Promise.all((images.results||[]).map(async image=>{
            let dataUrl=null,available=true;
            if(statusById.get(image.provider_id)!=="active"){
              const object=await env.IMAGES?.get(image.object_key);
              available=!!object;
              if(object){const bytes=new Uint8Array(await object.arrayBuffer());let binary="";for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);dataUrl="data:"+(image.content_type||"image/jpeg")+";base64,"+btoa(binary);}
            }
            return {providerId:image.provider_id,item:{id:image.id,url:"/api/provider-image?id="+image.id,data_url:dataUrl,created_at:image.created_at,available}};
          }));
          for(const r of rows){if(!grouped.has(r.providerId))grouped.set(r.providerId,[]);grouped.get(r.providerId).push(r.item);}
          for(const provider of providers)provider.images=grouped.get(provider.id)||[];
        }else{}
        return respond({providers});
      }
      if (path === "/api/admin/providers" && request.method === "PATCH") {
        if(!canReviewProviders)return respond({error:"You do not have permission to review provider applications."},403);
        const b=await request.json(),id=Number.parseInt(b.id,10);
        if(!isMainAdmin){
          const status=String(b.status||"");
          if(!["active","rejected"].includes(status))return respond({error:"Reviewers may only approve/publish or reject provider applications."},400);
          const updated=await env.DB.prepare("UPDATE providers SET status=? WHERE id=? AND status='pending'").bind(status,id).run();
          if(!updated.meta?.changes)return respond({error:"Pending provider not found or already reviewed."},404);
          return respond({ok:true,message:status==="active"?"Provider approved and published.":"Provider rejected and kept hidden."});
        }
        if(!Number.isInteger(id)||id<1)return respond({error:"A valid provider ID is required."},400);
        const business=String(b.business_name||"").trim().slice(0,160),contact=String(b.contact_name||"").trim().slice(0,120),phone=String(b.phone||"").trim().slice(0,40),email=String(b.email||"").trim().toLowerCase().slice(0,254),district=String(b.district||"").trim().slice(0,100),town=String(b.town||"").trim().slice(0,100),address=String(b.address||"").trim().slice(0,300),description=String(b.description||"").trim().slice(0,2000),years=Number.parseInt(b.years_experience,10)||0,status=String(b.status||"pending"),categoryId=Number.parseInt(b.category_id,10)||null,lat=b.latitude===""||b.latitude==null?null:Number(b.latitude),lng=b.longitude===""||b.longitude==null?null:Number(b.longitude);
        if(!business||!contact||!phone||!email)return respond({error:"Business name, contact name, phone and email are required."},400);
        if(!["pending","active","rejected"].includes(status))return respond({error:"Invalid provider status."},400);
        if((lat!==null&&!Number.isFinite(lat))||(lng!==null&&!Number.isFinite(lng))||(lat!==null&&(lat < -90||lat>90))||(lng!==null&&(lng < -180||lng>180)))return respond({error:"Enter valid latitude and longitude coordinates."},400);
        if(categoryId!==null){const category=await env.DB.prepare("SELECT id FROM categories WHERE id=?").bind(categoryId).first();if(!category)return respond({error:"Selected category was not found."},400);}
        const updated=await env.DB.prepare("UPDATE providers SET business_name=?,contact_name=?,phone=?,email=?,district=?,town=?,address=?,description=?,years_experience=?,category_id=?,latitude=?,longitude=?,status=? WHERE id=?").bind(business,contact,phone,email,district,town,address,description,years,categoryId,lat,lng,status,id).run();
        if(!updated.meta?.changes)return respond({error:"Provider not found or no changes were made."},404);
        return respond({ok:true,message:"Provider updated."});
      }
      if (path === "/api/admin/providers" && request.method === "DELETE") {
        if(!isMainAdmin)return respond({error:"Only the super admin can delete providers."},403);
        const id=Number.parseInt(url.searchParams.get("id"),10);
        if(!Number.isInteger(id)||id<1)return respond({error:"A valid provider ID is required."},400);
        const exists=await env.DB.prepare("SELECT id FROM providers WHERE id=?").bind(id).first();
        if(!exists)return respond({error:"Provider not found."},404);
        const bookings=await env.DB.prepare("SELECT COUNT(*) AS total FROM booking_requests WHERE provider_id=?").bind(id).first();
        const reviews=await env.DB.prepare("SELECT COUNT(*) AS total FROM customer_reviews WHERE provider_id=?").bind(id).first();
        if(Number(bookings?.total||0)>0||Number(reviews?.total||0)>0)return respond({error:"This provider has booking or review history. Change the provider status to rejected to remove them from public listings while preserving records."},409);
        await env.DB.prepare("DELETE FROM provider_images WHERE provider_id=?").bind(id).run();
        await env.DB.prepare("UPDATE user_accounts SET provider_id=NULL,role='customer' WHERE provider_id=?").bind(id).run();
        await env.DB.prepare("DELETE FROM providers WHERE id=?").bind(id).run();
        return respond({ok:true,message:"Provider deleted."});
      }
      if (path === "/api/admin/job-roles" && request.method === "GET") {
        if(!canManageRoles)return respond({error:"You do not have permission to manage job roles."},403);
        const result=await env.DB.prepare("SELECT id,name,description,permissions_json,created_at FROM job_roles ORDER BY name").all();
        return respond({roles:(result.results||[]).map(x=>({...x,permissions:(()=>{try{return JSON.parse(x.permissions_json)}catch{return []}})()}))});
      }
      if (path === "/api/admin/job-roles" && request.method === "POST") {
        if(!canManageRoles)return respond({error:"You do not have permission to manage job roles."},403);
        const body=await request.json(), name=String(body.name||"").trim().slice(0,100), description=String(body.description||"").trim().slice(0,300);
        const allowed=["manage_roles","manage_staff","review_providers","moderate_reviews","view_bookings","manage_delivery"];
        const permissions=Array.isArray(body.permissions)?[...new Set(body.permissions.filter(x=>allowed.includes(x)))]:[];
        if(!name)return respond({error:"Job role name is required."},400);
        try { await env.DB.prepare("INSERT INTO job_roles (name,description,permissions_json) VALUES (?,?,?)").bind(name,description,JSON.stringify(permissions)).run(); return respond({ok:true,message:"Job role created."},201); } catch(error) { if(String(error.message||"").includes("UNIQUE"))return respond({error:"A job role with that name already exists."},409); throw error; }
      }
      if (path === "/api/admin/staff" && request.method === "POST") {
        if(!canManageStaff)return respond({error:"You do not have permission to manage staff accounts."},403);
        const body=await request.json(), email=String(body.email||"").trim().toLowerCase(), displayName=String(body.display_name||"").trim().slice(0,100), password=String(body.password||""), roleId=Number.parseInt(body.job_role_id,10);
        if(!email.includes("@")||!displayName||password.length<10||password.length>200||!Number.isInteger(roleId))return respond({error:"Enter a valid email, name, password of 10+ characters and job role."},400);
        if(await env.DB.prepare("SELECT id FROM user_accounts WHERE email=?").bind(email).first())return respond({error:"An account with this email already exists."},409);
        if(!await env.DB.prepare("SELECT id FROM job_roles WHERE id=?").bind(roleId).first())return respond({error:"Choose an existing job role."},400);
        const salt=randomToken(), digest=await derivePassword(password,salt);
        const account=await env.DB.prepare("INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role) VALUES (?,?,?,?,?)").bind(email,displayName,salt,digest,"customer").run();
        await env.DB.prepare("INSERT INTO staff_access (account_id,job_role_id,is_main_admin) VALUES (?,?,0)").bind(account.meta.last_row_id,roleId).run();
        return respond({ok:true,message:"Staff account created."},201);
      }
      // Delivery foundation administration. All endpoints are scoped to delivery data.
      if(path==="/api/admin/delivery/panchayat-boundaries"&&request.method==="PATCH"){if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery areas."},403);const body=await request.json(),id=Number(body.panchayat_id),verified=body.verified===true?1:0;const r=await env.DB.prepare("UPDATE delivery_panchayat_boundaries SET verified=?,updated_at=CURRENT_TIMESTAMP WHERE panchayat_id=?").bind(verified,id).run();if(!r.meta.changes)return respond({error:"Boundary record not found."},404);return respond({ok:true,panchayat_id:id,verified:!!verified});}
      if (path === "/api/delivery/panchayats" && request.method === "GET") {
        const rows=await env.DB.prepare("SELECT id,state,district,block_name,panchayat_name,code,local_body_type FROM delivery_panchayats WHERE active=1 ORDER BY state,district,local_body_type,panchayat_name").all();
        return respond({panchayats:rows.results||[]});
      }
      if(path==="/api/admin/delivery/panchayat-boundaries"&&request.method==="POST"){
        if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery areas."},403);
        const body=await request.json();
        const features=Array.isArray(body.features)?body.features:(Array.isArray(body.geojson?.features)?body.geojson.features:[]);
        if(!features.length||features.length>1500)return respond({error:"Provide between 1 and 1,500 GeoJSON features."},400);
        const norm=v=>String(v||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"");
        const rows=await env.DB.prepare("SELECT id,district,panchayat_name FROM delivery_panchayats WHERE active=1").all();
        const panchayats=rows.results||[];
        const pick=(p,keys)=>{for(const k of keys){if(p[k]!==undefined&&p[k]!==null&&String(p[k]).trim())return String(p[k]).trim();}return "";};
        let imported=0,unmatched=[],invalid=[];
        for(let index=0;index<features.length;index++){
          const feature=features[index]||{},props=feature.properties||{},geometry=feature.geometry;
          if(!geometry||!["Polygon","MultiPolygon"].includes(geometry.type)||!Array.isArray(geometry.coordinates)){invalid.push(index);continue;}
          const name=pick(props,["panchayat_name","panchayat","name","NAME","local_body","localbody","lsgi_name","LSG_NAME","LocalBody","LOCAL_BODY"]);
          const district=pick(props,["district","DISTRICT","district_name","District_Name","DistName","dtname","DTNAME"]);
          if(!name){unmatched.push({feature:index,reason:"Panchayat name missing"});continue;}
          const candidates=panchayats.filter(x=>!district||norm(x.district)===norm(district));
          const target=norm(name);
          const similarity=(a,b)=>{a=norm(a);b=norm(b);if(a===b)return 1;if(!a||!b)return 0;const prev=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let diag=prev[0];prev[0]=i;for(let j=1;j<=b.length;j++){const above=prev[j],cost=a[i-1]===b[j-1]?0:1;prev[j]=Math.min(prev[j]+1,prev[j-1]+1,diag+cost);diag=above;}}return 1-prev[b.length]/Math.max(a.length,b.length);};
          const ranked=candidates.map(x=>({row:x,score:similarity(target,x.panchayat_name)})).sort((a,b)=>b.score-a.score);
          const exact=ranked.filter(x=>x.score===1);
          let selected=exact.length===1?exact[0]:null;
          if(exact.length>1){unmatched.push({feature:index,name,district,reason:"Ambiguous exact Panchayat match"});continue;}
          if(!selected&&ranked.length&&ranked[0].score>=0.86&&(ranked.length===1||ranked[0].score-ranked[1].score>=0.06))selected=ranked[0];
          if(!selected){unmatched.push({feature:index,name,district,reason:"No safe unique Panchayat match"});continue;}
          const geometryJson=JSON.stringify(geometry);
          if(geometryJson.length>2000000){invalid.push(index);continue;}
          await env.DB.prepare("INSERT INTO delivery_panchayat_boundaries (panchayat_id,geometry_json,source,source_version,verified,updated_at) VALUES (?,?,?,?,0,CURRENT_TIMESTAMP) ON CONFLICT(panchayat_id) DO UPDATE SET geometry_json=excluded.geometry_json,source=excluded.source,source_version=excluded.source_version,verified=0,updated_at=CURRENT_TIMESTAMP").bind(selected.row.id,geometryJson,String(body.source||"admin_geojson").slice(0,160),String(body.source_version||"").slice(0,120)).run();
          imported++;
        }
        return respond({ok:true,features_received:features.length,imported,unmatched,invalid_features:invalid,requires_verification:true,message:"Imported boundaries remain unverified until an administrator reviews and verifies each Panchayat."},200);
      }
      if (path === "/api/admin/delivery/panchayats" && request.method === "GET") {
        if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery areas."},403);
        const rows=await env.DB.prepare("SELECT id,state,district,block_name,panchayat_name,code,active,created_at,updated_at FROM delivery_panchayats ORDER BY state,district,panchayat_name").all();
        return respond({panchayats:rows.results||[]});
      }
      if (path === "/api/admin/delivery/panchayats" && request.method === "POST") {
        if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery areas."},403);
        const body=await request.json();
        const state=String(body.state||"Kerala").trim().slice(0,100), district=String(body.district||"").trim().slice(0,100), block=String(body.block_name||"").trim().slice(0,120), name=String(body.panchayat_name||"").trim().slice(0,160), code=String(body.code||"").trim().slice(0,80);
        if(!state||!district||!name)return respond({error:"State, district and Panchayat name are required."},400);
        try {
          const result=await env.DB.prepare("INSERT INTO delivery_panchayats (state,district,block_name,panchayat_name,code) VALUES (?,?,?,?,?)").bind(state,district,block||"",name,code||null).run();
          return respond({ok:true,panchayat_id:result.meta.last_row_id,message:"Panchayat added to delivery coverage."},201);
        } catch(error) {
          if(String(error.message||"").includes("UNIQUE"))return respond({error:"This Panchayat or code already exists."},409);
          throw error;
        }
      }
      if (path === "/api/admin/delivery/panchayats" && request.method === "PATCH") {
        if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery areas."},403);
        const body=await request.json(), id=Number.parseInt(body.id,10), active=body.active===false?0:1;
        if(!Number.isInteger(id)||id<1)return respond({error:"A valid Panchayat ID is required."},400);
        const result=await env.DB.prepare("UPDATE delivery_panchayats SET active=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(active,id).run();
        if(!result.meta?.changes)return respond({error:"Panchayat not found."},404);
        return respond({ok:true,message:active?"Panchayat activated.":"Panchayat deactivated."});
      }
      if (path === "/api/admin/delivery/partners" && request.method === "GET") {
        if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery partners."},403);
        const rows=await env.DB.prepare("SELECT p.id,p.company_name,p.contact_name,p.phone,p.email,p.status,p.created_at,p.updated_at,(SELECT COUNT(*) FROM delivery_partner_users u WHERE u.partner_id=p.id AND u.status='active') AS member_count,(SELECT COUNT(*) FROM delivery_partner_service_areas a WHERE a.partner_id=p.id AND a.active=1) AS service_area_count FROM delivery_partners p ORDER BY p.created_at DESC").all();
        return respond({partners:rows.results||[]});
      }
      if (path === "/api/admin/delivery/partners" && request.method === "POST") {
        if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery partners."},403);
        const body=await request.json(), company=String(body.company_name||"").trim().slice(0,160), contact=String(body.contact_name||"").trim().slice(0,100), phone=String(body.phone||"").trim().slice(0,60), email=String(body.email||"").trim().toLowerCase().slice(0,200);
        if(!company||!contact||!phone||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return respond({error:"Enter a company name, contact name, phone and valid email."},400);
        const status=String(body.status||"pending").toLowerCase();
        if(!["pending","active","suspended","rejected"].includes(status))return respond({error:"Choose a valid partner status."},400);
        const result=await env.DB.prepare("INSERT INTO delivery_partners (company_name,contact_name,phone,email,status) VALUES (?,?,?,?,?)").bind(company,contact,phone,email,status).run();
        return respond({ok:true,partner_id:result.meta.last_row_id,status,message:"Delivery partner created."},201);
      }
      if (path === "/api/admin/delivery/partners" && request.method === "PATCH") {
        if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery partners."},403);
        const body=await request.json(), id=Number.parseInt(body.id,10), company=String(body.company_name||"").trim().slice(0,160), contact=String(body.contact_name||"").trim().slice(0,100), phone=String(body.phone||"").trim().slice(0,60), email=String(body.email||"").trim().toLowerCase().slice(0,200), status=String(body.status||"").toLowerCase();
        if(!Number.isInteger(id)||id<1||!company||!contact||!phone||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!["pending","active","suspended","rejected"].includes(status))return respond({error:"Provide valid partner details and status."},400);
        const result=await env.DB.prepare("UPDATE delivery_partners SET company_name=?,contact_name=?,phone=?,email=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(company,contact,phone,email,status,id).run();
        if(!result.meta?.changes)return respond({error:"Delivery partner not found."},404);
        return respond({ok:true,message:"Delivery partner updated."});
      }
      if (path === "/api/admin/delivery/partner-users" && request.method === "POST") {
        if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery partner accounts."},403);
        const body=await request.json(), partnerId=Number.parseInt(body.partner_id,10), email=String(body.email||"").trim().toLowerCase(), displayName=String(body.display_name||"").trim().slice(0,100), password=String(body.password||""), role=String(body.role||"owner").toLowerCase();
        if(!Number.isInteger(partnerId)||partnerId<1||!email||!displayName||!["owner","manager","dispatcher","delivery_person"].includes(role))return respond({error:"Provide a partner, valid email, name and supported role."},400);
        if(!await env.DB.prepare("SELECT id FROM delivery_partners WHERE id=?").bind(partnerId).first())return respond({error:"Delivery partner not found."},404);
        let account=await env.DB.prepare("SELECT id,role FROM user_accounts WHERE email=?").bind(email).first(), accountId=account?.id;
        if(account && !["customer","provider"].includes(account.role))return respond({error:"This email is already assigned to a platform staff account."},409);
        if(!account){
          if(password.length<10||password.length>200)return respond({error:"For a new account, provide a password of at least 10 characters."},400);
          const salt=randomToken(), digest=await derivePassword(password,salt);
          const created=await env.DB.prepare("INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role,language) VALUES (?,?,?,?,'customer','en')").bind(email,displayName,salt,digest).run();
          accountId=created.meta.last_row_id;
        }
        try {
          await env.DB.prepare("INSERT INTO delivery_partner_users (partner_id,account_id,role,status) VALUES (?,?,?,'active')").bind(partnerId,accountId,role).run();
        } catch(error) {
          if(String(error.message||"").includes("UNIQUE"))return respond({error:"This account is already assigned to a delivery partner."},409);
          throw error;
        }
        return respond({ok:true,partner_id:partnerId,account_id:accountId,role,message:"Delivery partner account linked."},201);
      }
      if (path === "/api/admin/delivery/partner-areas" && request.method === "POST") {
        if(!canManageDelivery)return respond({error:"You do not have permission to manage delivery service areas."},403);
        const body=await request.json(), partnerId=Number.parseInt(body.partner_id,10), panchayatId=Number.parseInt(body.panchayat_id,10), active=body.active===false?0:1;
        if(!Number.isInteger(partnerId)||partnerId<1||!Number.isInteger(panchayatId)||panchayatId<1)return respond({error:"Choose a valid partner and Panchayat."},400);
        const partner=await env.DB.prepare("SELECT id FROM delivery_partners WHERE id=?").bind(partnerId).first(), panchayat=await env.DB.prepare("SELECT id FROM delivery_panchayats WHERE id=?").bind(panchayatId).first();
        if(!partner||!panchayat)return respond({error:"Partner or Panchayat not found."},404);
        await env.DB.prepare("INSERT INTO delivery_partner_service_areas (partner_id,panchayat_id,active) VALUES (?,?,?) ON CONFLICT(partner_id,panchayat_id) DO UPDATE SET active=excluded.active").bind(partnerId,panchayatId,active).run();
        return respond({ok:true,message:active?"Panchayat assigned to delivery partner.":"Panchayat removed from active coverage."});
      }

      if (path === "/api/delivery/areas" && request.method === "GET") {
        const rows=await env.DB.prepare("SELECT id,state,district,block_name,panchayat_name FROM delivery_panchayats WHERE active=1 ORDER BY district,panchayat_name").all();
        return respond({panchayats:rows.results||[]});
      }
      if (path === "/api/delivery/businesses" && request.method === "GET") {
        if(await rateLimited(env.DB,"delivery-business-search:"+ip,30,60))return respond({error:"Too many business searches. Please wait a moment."},429);
        const q=String(url.searchParams.get("q")||"").trim().slice(0,100);
        if(q.length<2)return respond({businesses:[]});
        const term="%"+q.replace(/[!%_]/g,"!$&")+"%";
        const rows=await env.DB.prepare(
          "SELECT p.id,p.business_name,p.address,p.town,p.district,p.latitude,p.longitude,"+
          "(SELECT dp.id FROM delivery_panchayats dp WHERE dp.active=1 AND LOWER(dp.district)=LOWER(p.district) AND LOWER(dp.panchayat_name)=LOWER(COALESCE(p.town,'')) LIMIT 1) AS panchayat_id,"+
          "(SELECT dp.panchayat_name FROM delivery_panchayats dp WHERE dp.active=1 AND LOWER(dp.district)=LOWER(p.district) AND LOWER(dp.panchayat_name)=LOWER(COALESCE(p.town,'')) LIMIT 1) AS panchayat_name "+
          "FROM providers p JOIN categories c ON c.id=p.category_id "+
          "WHERE p.status='active' AND c.parent_id IS NULL AND c.slug='shops-restaurants' "+
          "AND p.address IS NOT NULL AND TRIM(p.address)<>'' AND p.latitude IS NOT NULL AND p.longitude IS NOT NULL "+
          "AND (p.business_name LIKE ? ESCAPE '!' OR p.address LIKE ? ESCAPE '!' OR COALESCE(p.town,'') LIKE ? ESCAPE '!') "+
          "ORDER BY p.business_name LIMIT 8"
        ).bind(term,term,term).all();
        const stores=await env.DB.prepare(
          "SELECT s.id,s.store_name,s.address,s.town,s.district,s.latitude,s.longitude,"+
          "(SELECT dp.id FROM delivery_panchayats dp WHERE dp.active=1 AND LOWER(dp.district)=LOWER(s.district) AND LOWER(dp.panchayat_name)=LOWER(COALESCE(s.town,'')) LIMIT 1) AS panchayat_id,"+
          "(SELECT dp.panchayat_name FROM delivery_panchayats dp WHERE dp.active=1 AND LOWER(dp.district)=LOWER(s.district) AND LOWER(dp.panchayat_name)=LOWER(COALESCE(s.town,'')) LIMIT 1) AS panchayat_name "+
          "FROM store_profiles s WHERE s.status='active' AND s.address<>'' AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL AND (s.store_name LIKE ? ESCAPE '!' OR s.address LIKE ? ESCAPE '!' OR COALESCE(s.town,'') LIKE ? ESCAPE '!') ORDER BY s.store_name LIMIT 8"
        ).bind(term,term,term).all();
        const providerBusinesses=(rows.results||[]).map(p=>({id:p.id,name:p.business_name,address:p.address,town:p.town,district:p.district,lat:Number(p.latitude),lng:Number(p.longitude),panchayat_id:p.panchayat_id||null,panchayat_name:p.panchayat_name||null,address_label:[p.business_name,p.address,p.town,p.district].filter(Boolean).join(", "),business_type:"service_provider"}));
        const storeBusinesses=(stores.results||[]).map(s=>({id:s.id,name:s.store_name,address:s.address,town:s.town,district:s.district,lat:Number(s.latitude),lng:Number(s.longitude),panchayat_id:s.panchayat_id||null,panchayat_name:s.panchayat_name||null,address_label:[s.store_name,s.address,s.town,s.district].filter(Boolean).join(", "),business_type:"store"}));
        return respond({businesses:[...storeBusinesses,...providerBusinesses].slice(0,12)});
      }
      if (path === "/api/delivery/geocode" && request.method === "GET") {
        if(await rateLimited(env.DB,"delivery-geocode:"+ip,30,60))return respond({error:"Too many place searches. Please wait a moment."},429);
        const q=String(url.searchParams.get("q")||"").trim().slice(0,160);
        if(q.length<3)return respond({features:[]});
        try {
          const data=await geoapifyRequest(env,"/v1/geocode/autocomplete",{
            text:q+" Kerala India",limit:"6",filter:"countrycode:in",format:"geojson"
          });
          return respond({features:(data.features||[]).map(f=>({label:f.properties?.formatted||f.properties?.name||"Selected place",lat:f.properties?.lat??f.geometry?.coordinates?.[1],lng:f.properties?.lon??f.geometry?.coordinates?.[0]})).filter(f=>Number.isFinite(Number(f.lat))&&Number.isFinite(Number(f.lng)))});
        } catch (error) {
          return respond({error:String(error.message||"Address search is temporarily unavailable.")},Number(error.status)||503);
        }
      }
      if (path === "/api/delivery/quotes" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account || !["customer","provider"].includes(account.role))return respond({error:"Sign in with your Nearestor customer account to check delivery prices."},401);
        if(await rateLimited(env.DB,"delivery-quotes:"+account.id,12,60))return respond({error:"Too many quote requests. Please wait a moment."},429);
        try{return respond(await calculateDeliveryQuotes(env,await request.json()));}
        catch(error){return respond({error:String(error.message||"Could not calculate delivery quotes.")},400);}
      }
      if (path === "/api/delivery/requests" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in before requesting a delivery."},401);
        if(!["customer","provider"].includes(account.role))return respond({error:"This account cannot create a customer delivery request."},403);
        if(await rateLimited(env.DB,"delivery-booking:"+account.id,5,3600))return respond({error:"Too many delivery requests. Please try again later."},429);
        const body=await request.json(), partnerId=Number.parseInt(body.partner_id,10);
        if(!Number.isInteger(partnerId)||partnerId<1)return respond({error:"Choose a delivery partner quote first."},400);
        let businessPickup=null;
        if(body.pickup_source==="business"){
          const businessId=Number(body.pickup_business_id);
          if(!Number.isInteger(businessId)||businessId<1)return respond({error:"Choose a registered shop or restaurant for pickup."},400);
          businessPickup=await env.DB.prepare("SELECT id,store_name AS name,address,town,district,latitude,longitude FROM store_profiles WHERE id=? AND status='active' AND address IS NOT NULL AND TRIM(address)<>'' AND latitude IS NOT NULL AND longitude IS NOT NULL").bind(businessId).first();
          if(!businessPickup)businessPickup=await env.DB.prepare("SELECT p.id,p.business_name AS name,p.address,p.town,p.district,p.latitude,p.longitude FROM providers p JOIN categories c ON c.id=p.category_id WHERE p.id=? AND p.status='active' AND c.parent_id IS NULL AND c.slug='shops-restaurants' AND p.address IS NOT NULL AND TRIM(p.address)<>'' AND p.latitude IS NOT NULL AND p.longitude IS NOT NULL").bind(businessId).first();
          if(!businessPickup)return respond({error:"This shop is not approved or its pickup address and map location are incomplete."},409);
          body.pickup_address=[businessPickup.name,businessPickup.address,businessPickup.town,businessPickup.district].filter(Boolean).join(", ");
          body.pickup_building=businessPickup.name;body.pickup_locality=businessPickup.town||businessPickup.district||"Business pickup";
          body.pickup_lat=Number(businessPickup.latitude);body.pickup_lng=Number(businessPickup.longitude);
        }
        const fields={pickup_base:String(body.pickup_address||"").trim().slice(0,300),dropoff_base:String(body.dropoff_address||"").trim().slice(0,300),pickup_building:String(body.pickup_building||"").trim().slice(0,160),pickup_floor:String(body.pickup_floor||"").trim().slice(0,40),pickup_unit:String(body.pickup_unit||"").trim().slice(0,40),pickup_locality:String(body.pickup_locality||"").trim().slice(0,120),pickup_landmark:String(body.pickup_landmark||"").trim().slice(0,160),dropoff_building:String(body.dropoff_building||"").trim().slice(0,160),dropoff_floor:String(body.dropoff_floor||"").trim().slice(0,40),dropoff_unit:String(body.dropoff_unit||"").trim().slice(0,40),dropoff_locality:String(body.dropoff_locality||"").trim().slice(0,120),dropoff_landmark:String(body.dropoff_landmark||"").trim().slice(0,160),sender_name:String(body.sender_name||"").trim().slice(0,100),sender_phone:String(body.sender_phone||"").trim().slice(0,60),recipient_name:String(body.recipient_name||"").trim().slice(0,100),recipient_phone:String(body.recipient_phone||"").trim().slice(0,60)};
        if(!fields.pickup_base||!fields.dropoff_base||(!businessPickup&&(!fields.pickup_building||!fields.pickup_locality))||!fields.dropoff_building||!fields.dropoff_locality||!fields.sender_name||!fields.sender_phone||!fields.recipient_name||!fields.recipient_phone)return respond({error:"Complete both map locations, destination address and sender/recipient contact details."},400);
        const formatAddress=(base,building,floor,unit,locality,landmark)=>[base,building,floor,unit,locality,landmark].filter(Boolean).join(", ").slice(0,1000);
        fields.pickup_address=formatAddress(fields.pickup_base,fields.pickup_building,fields.pickup_floor,fields.pickup_unit,fields.pickup_locality,fields.pickup_landmark);
        fields.dropoff_address=formatAddress(fields.dropoff_base,fields.dropoff_building,fields.dropoff_floor,fields.dropoff_unit,fields.dropoff_locality,fields.dropoff_landmark);
        let quote;try{quote=await calculateDeliveryQuotes(env,body);}catch(error){return respond({error:String(error.message||"Could not validate the delivery quote.")},400);}
        const offer=quote.offers.find(x=>x.partner_id===partnerId);
        if(!offer)return respond({error:"That delivery partner is no longer available for these locations or parcel details. Please refresh the quotes."},409);
        let storeOrder=null,storePayout=null,chargePayer=null;
        const storeOrderId=body.store_order_id==null?0:Number(body.store_order_id);
        if(storeOrderId){
          if(!Number.isInteger(storeOrderId)||storeOrderId<1)return respond({error:"Choose a valid store order."},400);
          storeOrder=await env.DB.prepare("SELECT o.id,o.store_id,o.customer_account_id,o.status,o.agreed_product_total_inr,o.product_payment_method,o.product_payment_status,s.cod_collection_mode,s.account_id AS store_account_id FROM store_order_intents o JOIN store_profiles s ON s.id=o.store_id WHERE o.id=? AND (o.customer_account_id=? OR s.account_id=?) AND s.status='active'").bind(storeOrderId,account.id,account.id).first();
          if(!storeOrder||storeOrder.status!=="ready_for_pickup")return respond({error:"The shop must confirm the order and mark it ready for pickup before delivery can be booked."},409);
          const paid=storeOrder.product_payment_method==="upi"&&storeOrder.product_payment_status==="payment_confirmed";
          const cod=storeOrder.product_payment_method==="cod"&&storeOrder.product_payment_status==="cod_selected";
          if(!paid&&!cod)return respond({error:"The shop must confirm UPI receipt, or the customer must select the shop's COD option, before delivery booking."},409);
          if(!Number.isFinite(Number(storeOrder.agreed_product_total_inr))||Number(storeOrder.agreed_product_total_inr)<0)return respond({error:"The shop has not set the final product amount."},409);
          chargePayer=String(body.delivery_charge_payer||"");
          if(!["shop","customer"].includes(chargePayer))return respond({error:"Choose whether the shop or customer pays the delivery charge."},400);
          if(storeOrder.product_payment_method==="cod"&&(chargePayer!=="customer"||storeOrder.cod_collection_mode!=="delivery_person"))return respond({error:"For launch COD orders, the customer pays the delivery fee and the delivery person collects the full amount."},409);
          // Booking is independent of the partner's internal driver commission configuration.
          storePayout={payout_inr:0};
        }
        const result=await env.DB.prepare("INSERT INTO delivery_requests (customer_account_id,partner_id,pickup_address,pickup_lat,pickup_lng,pickup_panchayat_id,dropoff_address,dropoff_lat,dropoff_lng,dropoff_panchayat_id,sender_name,sender_phone,recipient_name,recipient_phone,parcel_category,weight_kg,fragile,road_distance_km,estimated_minutes,quoted_fee_inr) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(storeOrder?storeOrder.customer_account_id:account.id,partnerId,fields.pickup_address,Number(body.pickup_lat),Number(body.pickup_lng),quote.pickup_panchayat_id,fields.dropoff_address,Number(body.dropoff_lat),Number(body.dropoff_lng),quote.dropoff_panchayat_id,fields.sender_name,fields.sender_phone,fields.recipient_name,fields.recipient_phone,quote.category,quote.weight_kg,quote.fragile?1:0,quote.route.distance_km,Math.round(quote.route.duration_minutes),offer.price_inr).run();
        const requestId=result.meta.last_row_id;
        if(storeOrder){
          const personPayout=0,partnerDue=Number(offer.price_inr);
          await env.DB.batch([
            env.DB.prepare("INSERT INTO delivery_settlements (delivery_request_id,store_order_id,store_id,partner_id,product_total_inr,product_payment_method,product_payment_status,product_payment_utr,product_payment_confirmed_by,product_payment_confirmed_at,delivery_fee_inr,delivery_charge_payer,delivery_person_payout_inr,delivery_partner_due_inr,cod_collection_mode) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(requestId,storeOrder.id,storeOrder.store_id,partnerId,Number(storeOrder.agreed_product_total_inr),storeOrder.product_payment_method,storeOrder.product_payment_status,storeOrder.product_payment_utr||null,storeOrder.product_payment_confirmed_by||null,storeOrder.product_payment_confirmed_at||null,offer.price_inr,chargePayer,personPayout,partnerDue,storeOrder.cod_collection_mode),
            env.DB.prepare("UPDATE store_order_intents SET delivery_request_id=?,delivery_charge_payer=?,delivery_fee_inr=?,status='delivery_booked',updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=?").bind(requestId,chargePayer,offer.price_inr,storeOrder.id,storeOrder.store_id)
          ]);
          const settlement=await env.DB.prepare("SELECT id FROM delivery_settlements WHERE delivery_request_id=?").bind(requestId).first();
          if(storeOrder.product_payment_method==="upi")await env.DB.prepare("UPDATE delivery_settlements SET store_settled_at=CURRENT_TIMESTAMP WHERE id=?").bind(settlement.id).run();
          if(settlement)await env.DB.prepare("INSERT INTO delivery_settlement_events (settlement_id,actor_account_id,event_type,amount_inr,note) VALUES (?,?, 'settlement_created', ?, ?)").bind(settlement.id,account.id,offer.price_inr,"Store delivery booking created; product and delivery amounts recorded separately.").run();
        }
        const dispatchSetting=await env.DB.prepare("SELECT enabled FROM delivery_partner_dispatch_settings WHERE partner_id=?").bind(partnerId).first();
        const automaticMode=!dispatchSetting||Number(dispatchSetting.enabled)===1;
        let status="requested",dispatch=null;
        if(automaticMode){
          const accepted=await env.DB.prepare("UPDATE delivery_requests SET status='accepted',updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND status='requested'").bind(requestId,partnerId).run();
          if(accepted.meta.changes){
            status="accepted";
            await env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,'accepted',?)").bind(requestId,partnerId,account.id,"Automatically accepted by the partner's automatic dispatch setting.").run();
            dispatch=await autoAssignDelivery(env,partnerId,requestId,account.id);
          }
        }
        const message=status==="requested"
          ?"Your delivery request has been sent. The delivery partner will review and accept it."
          :dispatch?.assigned
            ?"Your delivery request was automatically accepted and offered to an available delivery person."
            :"Your delivery request was automatically accepted. We are waiting for an eligible delivery person to become available.";
        return respond({ok:true,request_id:requestId,partner:offer,status,dispatch,message},201);
      }


      if (path === "/api/delivery/dispatch-settings" && request.method === "POST") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only a partner owner or manager can change automatic dispatch."},403);
        const body=await request.json();
        if(typeof body.enabled!=="boolean")return respond({error:"Choose whether automatic dispatch should be enabled."},400);
        await env.DB.prepare("INSERT INTO delivery_partner_dispatch_settings (partner_id,enabled,updated_at) VALUES (?,?,CURRENT_TIMESTAMP) ON CONFLICT(partner_id) DO UPDATE SET enabled=excluded.enabled,updated_at=CURRENT_TIMESTAMP").bind(access.membership.partner_id,body.enabled?1:0).run();
        return respond({ok:true,enabled:body.enabled,message:body.enabled?"Automatic dispatch enabled.":"Automatic dispatch disabled. New requests will remain available for manual assignment."});
      }

      if (path === "/api/delivery/requests" && request.method === "GET") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager","dispatcher"].includes(access.membership.role))return respond({error:"Delivery request operations are not available to this account."},403);
        await expireDeliveryOffers(env,access.membership.partner_id,access.account.id);
        const pending=await env.DB.prepare("SELECT id FROM delivery_requests WHERE partner_id=? AND status='accepted' AND id NOT IN (SELECT request_id FROM delivery_request_assignments)").bind(access.membership.partner_id).all();
        for(const row of pending.results||[])await autoAssignDelivery(env,access.membership.partner_id,row.id,access.account.id);
        const [requests,people]=await Promise.all([
          env.DB.prepare("SELECT r.id,r.customer_account_id,r.pickup_address,r.pickup_lat,r.pickup_lng,r.pickup_panchayat_id,r.dropoff_address,r.dropoff_lat,r.dropoff_lng,r.dropoff_panchayat_id,r.sender_name,r.sender_phone,r.recipient_name,r.recipient_phone,r.parcel_category,r.weight_kg,r.fragile,r.road_distance_km,r.estimated_minutes,r.quoted_fee_inr,r.status,r.created_at,r.updated_at,pa.panchayat_name AS pickup_panchayat,da.panchayat_name AS dropoff_panchayat,COALESCE(a.display_name,'Customer') AS customer_name,ass.delivery_person_account_id,COALESCE(person.display_name,'') AS delivery_person_name,COALESCE(dp.phone,'') AS delivery_person_phone,CASE WHEN s.store_order_id IS NOT NULL THEN 1 ELSE 0 END AS is_store_delivery,s.store_order_id,COALESCE(sp.store_name,'') AS store_name FROM delivery_requests r LEFT JOIN delivery_panchayats pa ON pa.id=r.pickup_panchayat_id LEFT JOIN delivery_panchayats da ON da.id=r.dropoff_panchayat_id LEFT JOIN user_accounts a ON a.id=r.customer_account_id LEFT JOIN delivery_request_assignments ass ON ass.request_id=r.id LEFT JOIN user_accounts person ON person.id=ass.delivery_person_account_id LEFT JOIN delivery_person_profiles dp ON dp.partner_id=ass.partner_id AND dp.account_id=ass.delivery_person_account_id LEFT JOIN delivery_settlements s ON s.delivery_request_id=r.id LEFT JOIN store_profiles sp ON sp.id=s.store_id WHERE r.partner_id=? ORDER BY CASE r.status WHEN 'requested' THEN 0 WHEN 'accepted' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,r.created_at DESC LIMIT 100").bind(access.membership.partner_id).all(),
          env.DB.prepare("SELECT u.account_id,a.display_name,dp.phone FROM delivery_partner_users u JOIN user_accounts a ON a.id=u.account_id JOIN delivery_person_profiles dp ON dp.partner_id=u.partner_id AND dp.account_id=u.account_id WHERE u.partner_id=? AND u.role='delivery_person' AND u.status='active' AND dp.active=1 ORDER BY a.display_name").bind(access.membership.partner_id).all()
        ]);
        const dispatchSetting=await env.DB.prepare("SELECT enabled FROM delivery_partner_dispatch_settings WHERE partner_id=?").bind(access.membership.partner_id).first();
        return respond({partner:{id:access.membership.partner_id,company_name:access.membership.company_name,role:access.membership.role,auto_dispatch_enabled:dispatchSetting?Number(dispatchSetting.enabled):1},requests:requests.results||[],delivery_people:people.results||[]});
      }
      if (path === "/api/delivery/requests/action" && request.method === "POST") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager","dispatcher"].includes(access.membership.role))return respond({error:"You do not have permission to manage delivery requests."},403);
        const body=await request.json(),requestId=Number.parseInt(body.request_id,10),action=String(body.action||"").toLowerCase(),partnerId=access.membership.partner_id;
        if(!Number.isInteger(requestId)||requestId<1||!["accept","reject","assign"].includes(action))return respond({error:"Choose a valid request and action."},400);
        const requestRow=await env.DB.prepare("SELECT id,status FROM delivery_requests WHERE id=? AND partner_id=?").bind(requestId,partnerId).first();
        if(!requestRow)return respond({error:"Delivery request not found for this partner."},404);
        if(action==="accept"||action==="reject"){
          if(requestRow.status!=="requested")return respond({error:"This request has already been processed."},409);
          const reason=String(body.reason||"").trim().slice(0,500);
          if(action==="reject"&&!reason)return respond({error:"Enter a reason for rejecting this request."},400);
          const next=action==="accept"?"accepted":"rejected";
          const result=await env.DB.prepare("UPDATE delivery_requests SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND status='requested'").bind(next,requestId,partnerId).run();
          if(!result.meta.changes)return respond({error:"The request was updated by another team member. Refresh the inbox."},409);
          await env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,?,?)").bind(requestId,partnerId,access.account.id,next,reason).run();
          if(action==="reject")await env.DB.prepare("UPDATE delivery_settlements SET settlement_status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE delivery_request_id=?").bind(requestId).run();
          if(action==="accept"){
            const dispatch=await autoAssignDelivery(env,partnerId,requestId,access.account.id);
            return respond({ok:true,status:next,dispatch,message:dispatch.assigned?"Request accepted and automatically offered to the best available delivery person.": "Request accepted. No eligible delivery person is currently online; use manual assignment or retry when someone becomes available."});
          }
          return respond({ok:true,status:next,message:"Delivery request rejected."});
        }
        if(requestRow.status!=="accepted")return respond({error:"Accept the delivery request before assigning a delivery person."},409);
        const personId=Number.parseInt(body.delivery_person_account_id,10);
        if(!Number.isInteger(personId)||personId<1)return respond({error:"Choose an active delivery person."},400);
        const person=await env.DB.prepare("SELECT u.account_id FROM delivery_partner_users u JOIN delivery_person_profiles dp ON dp.partner_id=u.partner_id AND dp.account_id=u.account_id WHERE u.partner_id=? AND u.account_id=? AND u.role='delivery_person' AND u.status='active' AND dp.active=1").bind(partnerId,personId).first();
        if(!person)return respond({error:"That delivery person is not active in your company."},404);
        await env.DB.prepare("UPDATE delivery_dispatch_attempts SET status='expired',responded_at=CURRENT_TIMESTAMP WHERE request_id=? AND status='offered'").bind(requestId).run();
        await env.DB.prepare("INSERT INTO delivery_request_assignments (request_id,partner_id,delivery_person_account_id,assigned_by_account_id) VALUES (?,?,?,?) ON CONFLICT(request_id) DO UPDATE SET delivery_person_account_id=excluded.delivery_person_account_id,assigned_by_account_id=excluded.assigned_by_account_id,assigned_at=CURRENT_TIMESTAMP").bind(requestId,partnerId,personId,access.account.id).run();
        await env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,'assigned',?)").bind(requestId,partnerId,access.account.id,String(personId)).run();
        await env.DB.prepare("UPDATE delivery_settlements SET delivery_person_account_id=?,updated_at=CURRENT_TIMESTAMP WHERE delivery_request_id=? AND partner_id=?").bind(personId,requestId,partnerId).run();
        return respond({ok:true,message:"Delivery person assigned."});
      }


      if (path === "/api/delivery/person/requests" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const membership=await env.DB.prepare("SELECT u.partner_id,u.role,p.company_name,p.status AS partner_status FROM delivery_partner_users u JOIN delivery_partners p ON p.id=u.partner_id JOIN delivery_person_profiles dp ON dp.partner_id=u.partner_id AND dp.account_id=u.account_id WHERE u.account_id=? AND u.status='active' AND u.role='delivery_person' AND dp.active=1 LIMIT 1").bind(account.id).first();
        if(!membership||membership.partner_status!=="active")return respond({error:"This account is not an active delivery person."},403);
        await expireDeliveryOffers(env,membership.partner_id,account.id);
        const presence=await env.DB.prepare("SELECT available,latitude,longitude,updated_at FROM delivery_person_presence WHERE partner_id=? AND account_id=?").bind(membership.partner_id,account.id).first();
        const rows=await env.DB.prepare("SELECT r.id,r.pickup_address,r.dropoff_address,r.sender_name,r.sender_phone,r.recipient_name,r.recipient_phone,r.parcel_category,r.weight_kg,r.fragile,r.road_distance_km,r.estimated_minutes,r.quoted_fee_inr,r.status,r.created_at,r.updated_at,pa.panchayat_name AS pickup_panchayat,da.panchayat_name AS dropoff_panchayat,t.status AS assignment_status,s.id AS settlement_id,s.product_total_inr,s.delivery_fee_inr,s.delivery_charge_payer,s.product_payment_status,o.verified_at,dp.upi_qr_data_url FROM delivery_request_assignments ass JOIN delivery_requests r ON r.id=ass.request_id JOIN delivery_panchayats pa ON pa.id=r.pickup_panchayat_id JOIN delivery_panchayats da ON da.id=r.dropoff_panchayat_id LEFT JOIN delivery_dispatch_attempts t ON t.request_id=r.id AND t.delivery_person_account_id=ass.delivery_person_account_id LEFT JOIN delivery_settlements s ON s.delivery_request_id=r.id LEFT JOIN delivery_delivery_otps o ON o.request_id=r.id LEFT JOIN delivery_partners dp ON dp.id=r.partner_id WHERE ass.partner_id=? AND ass.delivery_person_account_id=? ORDER BY r.updated_at DESC").bind(membership.partner_id,account.id).all();
        const ratingSummary=await env.DB.prepare("SELECT COALESCE(AVG(rating),0) AS average_rating,COUNT(*) AS rating_count FROM delivery_person_ratings WHERE partner_id=? AND delivery_person_account_id=?").bind(membership.partner_id,account.id).first();
        const ratings=await env.DB.prepare("SELECT id,request_id,rating,review_text,created_at FROM delivery_person_ratings WHERE partner_id=? AND delivery_person_account_id=? ORDER BY created_at DESC LIMIT 100").bind(membership.partner_id,account.id).all();
        return respond({partner:{company_name:membership.company_name},presence:presence||{available:0},rating_summary:{average_rating:Number(ratingSummary?.average_rating||0),rating_count:Number(ratingSummary?.rating_count||0)},ratings:ratings.results||[],requests:rows.results||[]});
      }

      if (path === "/api/delivery/person/availability" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const membership=await env.DB.prepare("SELECT u.partner_id FROM delivery_partner_users u JOIN delivery_partners p ON p.id=u.partner_id JOIN delivery_person_profiles dp ON dp.partner_id=u.partner_id AND dp.account_id=u.account_id WHERE u.account_id=? AND u.status='active' AND u.role='delivery_person' AND dp.active=1 AND p.status='active' LIMIT 1").bind(account.id).first();
        if(!membership)return respond({error:"This account is not an active delivery person."},403);
        const body=await request.json(),available=body.available===true;
        let lat=null,lng=null;
        if(available){
          lat=Number(body.latitude);lng=Number(body.longitude);
          if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return respond({error:"Share a valid current location to become available for automatic dispatch."},400);
        }
        await env.DB.prepare("INSERT INTO delivery_person_presence (partner_id,account_id,available,latitude,longitude,updated_at) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(partner_id,account_id) DO UPDATE SET available=excluded.available,latitude=excluded.latitude,longitude=excluded.longitude,updated_at=CURRENT_TIMESTAMP").bind(membership.partner_id,account.id,available?1:0,lat,lng).run();
        return respond({ok:true,available,message:available?"You are available for automatic delivery assignment. Your location will be refreshed when you update availability.":"You are now offline and will not receive automatic assignments."});
      }

      if (path === "/api/delivery/person/status" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const membership=await env.DB.prepare("SELECT u.partner_id,p.status AS partner_status FROM delivery_partner_users u JOIN delivery_partners p ON p.id=u.partner_id JOIN delivery_person_profiles dp ON dp.partner_id=u.partner_id AND dp.account_id=u.account_id WHERE u.account_id=? AND u.status='active' AND u.role='delivery_person' AND dp.active=1 LIMIT 1").bind(account.id).first();
        if(!membership||membership.partner_status!=="active")return respond({error:"This account is not an active delivery person."},403);
        const body=await request.json(),requestId=Number.parseInt(body.request_id,10),action=String(body.action||"").toLowerCase();
        if(!Number.isInteger(requestId)||requestId<1||!["accept_assignment","decline_assignment","pickup_completed","out_for_delivery","delivered","verify_otp","collect_store_payment"].includes(action))return respond({error:"Choose a valid delivery action."},400);
        const row=await env.DB.prepare("SELECT r.id,r.status,t.status AS assignment_status FROM delivery_requests r JOIN delivery_request_assignments ass ON ass.request_id=r.id LEFT JOIN delivery_dispatch_attempts t ON t.request_id=r.id AND t.delivery_person_account_id=ass.delivery_person_account_id WHERE r.id=? AND r.partner_id=? AND ass.delivery_person_account_id=? AND ass.partner_id=?").bind(requestId,membership.partner_id,account.id,membership.partner_id).first();
        if(!row)return respond({error:"This delivery is not assigned to your account."},404);
        if(action==="accept_assignment"){
          if(row.assignment_status!=="offered")return respond({error:"This delivery offer is no longer waiting for your response."},409);
          const accepted=await env.DB.prepare("UPDATE delivery_dispatch_attempts SET status='accepted',responded_at=CURRENT_TIMESTAMP WHERE request_id=? AND delivery_person_account_id=? AND status='offered' AND offered_at>datetime('now','-2 minutes') AND EXISTS (SELECT 1 FROM delivery_request_assignments ass JOIN delivery_requests r ON r.id=ass.request_id WHERE ass.request_id=delivery_dispatch_attempts.request_id AND ass.delivery_person_account_id=delivery_dispatch_attempts.delivery_person_account_id AND r.status='accepted')").bind(requestId,account.id).run();
          if(!accepted.meta.changes)return respond({error:"This delivery offer has expired or was reassigned. Refresh your deliveries."},409);
          await env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,'assignment_accepted','')").bind(requestId,membership.partner_id,account.id).run();
          return respond({ok:true,message:"Delivery accepted. You can now collect the parcel."});
        }
        if(action==="decline_assignment"){
          if(row.assignment_status!=="offered")return respond({error:"Only a new offer can be declined."},409);
          const declined=await env.DB.prepare("UPDATE delivery_dispatch_attempts SET status='declined',responded_at=CURRENT_TIMESTAMP WHERE request_id=? AND delivery_person_account_id=? AND status='offered' AND offered_at>datetime('now','-2 minutes') AND EXISTS (SELECT 1 FROM delivery_request_assignments ass JOIN delivery_requests r ON r.id=ass.request_id WHERE ass.request_id=delivery_dispatch_attempts.request_id AND ass.delivery_person_account_id=delivery_dispatch_attempts.delivery_person_account_id AND r.status='accepted')").bind(requestId,account.id).run();
          if(!declined.meta.changes)return respond({error:"This delivery offer has expired or was reassigned. Refresh your deliveries."},409);
          await env.DB.batch([
            env.DB.prepare("DELETE FROM delivery_request_assignments WHERE request_id=? AND delivery_person_account_id=?").bind(requestId,account.id),
            env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,'assignment_declined','')").bind(requestId,membership.partner_id,account.id)
          ]);
          const next=await autoAssignDelivery(env,membership.partner_id,requestId,account.id);
          return respond({ok:true,dispatch:next,message:next.assigned?"Offer declined. The next eligible delivery person has been notified.":"Offer declined. No other eligible delivery person is online; the partner can assign someone manually."});
        }
        if(row.assignment_status==="offered")return respond({error:"Accept this delivery offer before updating its delivery status."},409);
        if(action==="verify_otp"){
          if(row.status!=="out_for_delivery")return respond({error:"OTP can only be verified while out for delivery."},409);
          const otp=String(body.otp||"").replace(/\s/g,"");if(!/^\d{6}$/.test(otp))return respond({error:"Enter the 6-digit recipient OTP."},400);
          const record=await env.DB.prepare("SELECT otp_salt,otp_hash,expires_at,attempts FROM delivery_delivery_otps WHERE request_id=?").bind(requestId).first();
          if(!record)return respond({error:"The delivery confirmation code is unavailable."},409);
          if(new Date(record.expires_at.replace(" ","T")+"Z").getTime()<=Date.now())return respond({error:"This OTP has expired. Contact Nearestor support."},410);
          if(Number(record.attempts)>=5)return respond({error:"Too many incorrect attempts. Confirmation is locked."},429);
          const digest=await hashText(otpSecret(env)+":"+record.otp_salt+":"+otp);
          if(digest!==record.otp_hash){await env.DB.prepare("UPDATE delivery_delivery_otps SET attempts=attempts+1 WHERE request_id=? AND attempts<5").bind(requestId).run();return respond({error:"Incorrect OTP. Check with the recipient and try again."},400);}
          await env.DB.prepare("UPDATE delivery_delivery_otps SET verified_at=CURRENT_TIMESTAMP WHERE request_id=?").bind(requestId).run();
          await env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,'otp_verified','Recipient OTP verified; awaiting full store payment.')").bind(requestId,membership.partner_id,account.id).run();
          return respond({ok:true,otp_verified:true,message:"OTP verified. Collect the full payment to complete delivery."});
        }
        if(action==="collect_store_payment"){
          if(row.status!=="out_for_delivery")return respond({error:"This delivery is not awaiting payment."},409);
          const settlement=await env.DB.prepare("SELECT id,product_total_inr,delivery_fee_inr,delivery_charge_payer,product_payment_status FROM delivery_settlements WHERE delivery_request_id=? AND partner_id=? AND delivery_person_account_id=?").bind(requestId,membership.partner_id,account.id).first();
          const otpState=await env.DB.prepare("SELECT verified_at FROM delivery_delivery_otps WHERE request_id=?").bind(requestId).first();
          if(!settlement||!otpState?.verified_at)return respond({error:"Verify the recipient OTP before collecting payment."},409);
          if(settlement.product_payment_status==="cod_collected")return respond({error:"Payment has already been recorded."},409);
          const method=String(body.payment_method||"").toLowerCase();if(!["cash","upi"].includes(method))return respond({error:"Choose Cash or UPI."},400);
          if(method==="upi"){const qr=await env.DB.prepare("SELECT upi_qr_data_url FROM delivery_partners WHERE id=?").bind(membership.partner_id).first();if(!qr?.upi_qr_data_url)return respond({error:"Your partner has not uploaded a UPI QR code yet."},409);}
          const total=Number(settlement.product_total_inr)+(settlement.delivery_charge_payer==="customer"?Number(settlement.delivery_fee_inr):0);
          const saved=await env.DB.prepare("UPDATE delivery_settlements SET product_payment_status='cod_collected',product_cash_collected_by=?,product_cash_collected_at=CURRENT_TIMESTAMP,cod_collection_method=?,cod_total_collected_inr=?,cod_collected_at=CURRENT_TIMESTAMP,delivery_fee_status=CASE WHEN delivery_charge_payer='customer' THEN 'collected' ELSE delivery_fee_status END,delivery_fee_collected_by=CASE WHEN delivery_charge_payer='customer' THEN ? ELSE delivery_fee_collected_by END,delivery_fee_collected_at=CASE WHEN delivery_charge_payer='customer' THEN CURRENT_TIMESTAMP ELSE delivery_fee_collected_at END,updated_at=CURRENT_TIMESTAMP WHERE id=? AND product_payment_status<>'cod_collected'").bind(account.id,method,total,account.id,settlement.id).run();
          if(!saved.meta.changes)return respond({error:"Payment was already recorded. Refresh the delivery."},409);
          await env.DB.batch([
            env.DB.prepare("UPDATE delivery_requests SET status='delivered',updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND status='out_for_delivery'").bind(requestId,membership.partner_id),
            env.DB.prepare("INSERT INTO delivery_settlement_events (settlement_id,actor_account_id,event_type,amount_inr,note) VALUES (?,?, 'full_store_payment_collected', ?, ?)").bind(settlement.id,account.id,total,"Full customer amount collected using "+method.toUpperCase()+"."),
            env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,'delivered','OTP verified and full payment recorded.')").bind(requestId,membership.partner_id,account.id),
            env.DB.prepare("DELETE FROM delivery_delivery_otps WHERE request_id=?").bind(requestId)
          ]);
          return respond({ok:true,status:"delivered",message:"Full payment recorded and delivery completed."});
        }
        const next={accepted:"pickup_completed",pickup_completed:"out_for_delivery"};
        if(next[row.status]!==action)return respond({error:"This delivery cannot move to that status. Refresh your assigned deliveries."},409);
        if(action==="out_for_delivery"){
          const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,"0");
          const salt=randomToken(),digest=await hashText(otpSecret(env)+":"+salt+":"+code);
          const keyBytes=await crypto.subtle.digest("SHA-256",encoder.encode(otpSecret(env)+"|nearestor-delivery-otp"));
          const aesKey=await crypto.subtle.importKey("raw",keyBytes,{name:"AES-GCM"},false,["encrypt"]);
          const iv=crypto.getRandomValues(new Uint8Array(12));
          const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv},aesKey,encoder.encode(code));
          const cipher=tokenText(iv)+"."+tokenText(new Uint8Array(encrypted));
          const updated=await env.DB.prepare("UPDATE delivery_requests SET status='out_for_delivery',updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND status='pickup_completed'").bind(requestId,membership.partner_id).run();
          if(!updated.meta.changes)return respond({error:"Delivery status changed. Refresh and try again."},409);
          await env.DB.prepare("INSERT INTO delivery_delivery_otps (request_id,otp_salt,otp_hash,otp_cipher,expires_at,attempts) VALUES (?,?,?,?,datetime('now','+12 hours'),0) ON CONFLICT(request_id) DO UPDATE SET otp_salt=excluded.otp_salt,otp_hash=excluded.otp_hash,otp_cipher=excluded.otp_cipher,expires_at=excluded.expires_at,attempts=0,created_at=CURRENT_TIMESTAMP").bind(requestId,salt,digest,cipher).run();
        } else {
          const updated=await env.DB.prepare("UPDATE delivery_requests SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND status=?").bind(action,requestId,membership.partner_id,row.status).run();
          if(!updated.meta.changes)return respond({error:"Delivery status changed. Refresh and try again."},409);
          if(action==="delivered")await env.DB.prepare("DELETE FROM delivery_delivery_otps WHERE request_id=?").bind(requestId).run();
        }
        await env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,?,?)").bind(requestId,membership.partner_id,account.id,action,"").run();
        return respond({ok:true,status:action,message:action==="pickup_completed"?"Pickup completed.":action==="out_for_delivery"?"Delivery is now out for delivery.":"OTP verified. Delivery marked as delivered."});
      }

      if (path === "/api/delivery/my-requests/cancel" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        if(!["customer","provider"].includes(account.role))return respond({error:"Only the customer who placed this delivery can cancel it."},403);
        const body=await request.json(),requestId=Number.parseInt(body.request_id,10);
        if(!Number.isInteger(requestId)||requestId<1)return respond({error:"Choose a valid delivery request."},400);
        const row=await env.DB.prepare("SELECT id,partner_id,status FROM delivery_requests WHERE id=? AND customer_account_id=?").bind(requestId,account.id).first();
        if(!row)return respond({error:"Delivery request not found."},404);
        if(!["requested","accepted"].includes(row.status))return respond({error:"This delivery can no longer be cancelled online. Please contact the delivery partner for assistance."},409);
        const updated=await env.DB.prepare("UPDATE delivery_requests SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=? AND customer_account_id=? AND status IN ('requested','accepted')").bind(requestId,account.id).run();
        if(!updated.meta.changes)return respond({error:"The delivery status changed before cancellation. Refresh and try again."},409);
        await env.DB.batch([
          env.DB.prepare("UPDATE delivery_dispatch_attempts SET status='cancelled',responded_at=CURRENT_TIMESTAMP WHERE request_id=? AND status IN ('offered','accepted')").bind(requestId),
          env.DB.prepare("DELETE FROM delivery_request_assignments WHERE request_id=?").bind(requestId),
          env.DB.prepare("DELETE FROM delivery_delivery_otps WHERE request_id=?").bind(requestId),
          env.DB.prepare("INSERT INTO delivery_request_events (request_id,partner_id,actor_account_id,event_type,note) VALUES (?,?,?,'cancelled','Cancelled by customer before pickup.')").bind(requestId,row.partner_id,account.id)
        ]);
        await env.DB.prepare("UPDATE delivery_settlements SET settlement_status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE delivery_request_id=?").bind(requestId).run();
        return respond({ok:true,status:"cancelled",message:"Your delivery request has been cancelled."});
      }

      if (path === "/api/delivery/my-requests" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        // Customers can view their own requests; store owners can also view deliveries linked to orders from their store.
        const rows=await env.DB.prepare("SELECT r.id,r.pickup_address,r.dropoff_address,r.sender_name,r.sender_phone,r.recipient_name,r.recipient_phone,r.parcel_category,r.weight_kg,r.fragile,r.road_distance_km,r.estimated_minutes,r.quoted_fee_inr,r.status,r.created_at,r.updated_at,s.product_total_inr,s.delivery_fee_inr,s.delivery_charge_payer,s.cod_total_collected_inr,s.cod_collection_method,p.company_name,pa.panchayat_name AS pickup_panchayat,da.panchayat_name AS dropoff_panchayat,o.otp_hash,o.otp_cipher,o.expires_at,o.attempts,ass.delivery_person_account_id,COALESCE(person.display_name,'') AS delivery_person_name,rt.rating AS my_rating,COALESCE(person_rating.average_rating,0) AS delivery_person_average_rating,COALESCE(person_rating.rating_count,0) AS delivery_person_rating_count FROM delivery_requests r JOIN delivery_partners p ON p.id=r.partner_id JOIN delivery_panchayats pa ON pa.id=r.pickup_panchayat_id JOIN delivery_panchayats da ON da.id=r.dropoff_panchayat_id LEFT JOIN delivery_delivery_otps o ON o.request_id=r.id LEFT JOIN delivery_request_assignments ass ON ass.request_id=r.id LEFT JOIN user_accounts person ON person.id=ass.delivery_person_account_id LEFT JOIN delivery_settlements s ON s.delivery_request_id=r.id LEFT JOIN delivery_person_ratings rt ON rt.request_id=r.id AND rt.customer_account_id=r.customer_account_id LEFT JOIN (SELECT partner_id,delivery_person_account_id,AVG(rating) AS average_rating,COUNT(*) AS rating_count FROM delivery_person_ratings GROUP BY partner_id,delivery_person_account_id) person_rating ON person_rating.partner_id=r.partner_id AND person_rating.delivery_person_account_id=ass.delivery_person_account_id WHERE r.customer_account_id=? OR EXISTS (SELECT 1 FROM delivery_settlements own_s JOIN store_profiles own_sp ON own_sp.id=own_s.store_id WHERE own_s.delivery_request_id=r.id AND own_sp.account_id=?) ORDER BY r.created_at DESC LIMIT 100").bind(account.id,account.id).all();
        const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"===".slice((s.length+3)%4)),c=>c.charCodeAt(0));
        const requests=await Promise.all((rows.results||[]).map(async r=>{
          let otp=null;
          if(r.status==="out_for_delivery"&&r.otp_hash&&r.otp_cipher&&r.expires_at&&new Date(r.expires_at.replace(" ","T")+"Z").getTime()>Date.now()&&Number(r.attempts)<5){
            try{
              const parts=String(r.otp_cipher).split(".");
              const keyBytes=await crypto.subtle.digest("SHA-256",encoder.encode(otpSecret(env)+"|nearestor-delivery-otp"));
              const aesKey=await crypto.subtle.importKey("raw",keyBytes,{name:"AES-GCM"},false,["decrypt"]);
              otp=new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(parts[0])},aesKey,decode(parts[1])));
            }catch(_){otp=null;}
          }
          const {otp_hash,otp_cipher,expires_at,attempts,...safe}=r;
          return {...safe,otp,otp_expires_at:otp?expires_at:null};
        }));
        return respond({requests});
      }

      if (path === "/api/delivery/my-requests/rating" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        if(!["customer","provider"].includes(account.role))return respond({error:"Only the customer who booked this delivery can rate it."},403);
        const body=await request.json(),requestId=Number.parseInt(body.request_id,10),rating=Number.parseInt(body.rating,10),review=String(body.review||"").trim().slice(0,500);
        if(!Number.isInteger(requestId)||requestId<1||!Number.isInteger(rating)||rating<1||rating>5)return respond({error:"Choose a rating from 1 to 5 stars."},400);
        const row=await env.DB.prepare("SELECT r.id,r.partner_id,r.customer_account_id,r.status,ass.delivery_person_account_id FROM delivery_requests r JOIN delivery_request_assignments ass ON ass.request_id=r.id WHERE r.id=? AND r.customer_account_id=?").bind(requestId,account.id).first();
        if(!row)return respond({error:"Delivery request not found."},404);
        if(row.status!=="delivered")return respond({error:"You can rate a delivery after it has been delivered."},409);
        try{await env.DB.prepare("INSERT INTO delivery_person_ratings (partner_id,delivery_person_account_id,customer_account_id,request_id,rating,review_text) VALUES (?,?,?,?,?,?)").bind(row.partner_id,row.delivery_person_account_id,account.id,requestId,rating,review).run();}
        catch(error){if(String(error.message||"").includes("UNIQUE"))return respond({error:"You have already rated this delivery."},409);throw error;}
        return respond({ok:true,message:"Thank you. Your delivery rating has been saved."});
      }

      if (path === "/api/delivery/me" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account)return respond({error:"Please sign in."},401);
        const membership=await env.DB.prepare("SELECT u.partner_id,u.role,u.status,p.company_name,p.status AS partner_status FROM delivery_partner_users u JOIN delivery_partners p ON p.id=u.partner_id WHERE u.account_id=? AND u.status='active' LIMIT 1").bind(account.id).first();
        if(!membership)return respond({error:"This account is not assigned to a delivery partner."},403);
        if(membership.partner_status!=="active")return respond({error:"This delivery partner account is not active."},403);
        const areas=await env.DB.prepare("SELECT a.panchayat_id,p.state,p.district,p.block_name,p.panchayat_name FROM delivery_partner_service_areas a JOIN delivery_panchayats p ON p.id=a.panchayat_id WHERE a.partner_id=? AND a.active=1 AND p.active=1 ORDER BY p.district,p.panchayat_name").bind(membership.partner_id).all();
        return respond({delivery_access:{partner_id:membership.partner_id,company_name:membership.company_name,role:membership.role,service_areas:areas.results||[]}});
      }


      // Delivery partner workspace: every query is scoped to the signed-in partner.
      if (path === "/api/delivery/workspace" && request.method === "GET") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"This workspace is available to partner owners and managers. Operational access will be provided separately."},403);
        const partnerId=access.membership.partner_id;
        const [partner,team,areas,panchayats,hours,pricing,parcelRules,policies]=await Promise.all([
          env.DB.prepare("SELECT id,company_name,contact_name,phone,email,status,upi_qr_data_url FROM delivery_partners WHERE id=?").bind(partnerId).first(),
          env.DB.prepare("SELECT u.account_id,u.role,u.status,a.display_name,a.email,COALESCE(dp.phone,'') AS phone FROM delivery_partner_users u JOIN user_accounts a ON a.id=u.account_id LEFT JOIN delivery_person_profiles dp ON dp.partner_id=u.partner_id AND dp.account_id=u.account_id WHERE u.partner_id=? ORDER BY CASE u.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'dispatcher' THEN 2 ELSE 3 END,a.display_name").bind(partnerId).all(),
          env.DB.prepare("SELECT a.panchayat_id,p.state,p.district,p.block_name,p.panchayat_name,a.active FROM delivery_partner_service_areas a JOIN delivery_panchayats p ON p.id=a.panchayat_id WHERE a.partner_id=? ORDER BY p.district,p.panchayat_name").bind(partnerId).all(),
          env.DB.prepare("SELECT id,state,district,block_name,panchayat_name,code FROM delivery_panchayats WHERE active=1 ORDER BY district,panchayat_name").all(),
          env.DB.prepare("SELECT weekday,opens_at,closes_at,is_closed FROM delivery_partner_hours WHERE partner_id=? ORDER BY weekday").bind(partnerId).all(),
          env.DB.prepare("SELECT id,min_distance_km,max_distance_km,base_fee_inr,included_weight_kg,extra_per_kg_inr,active FROM delivery_partner_pricing WHERE partner_id=? ORDER BY min_distance_km").bind(partnerId).all(),
          env.DB.prepare("SELECT max_weight_kg,max_length_cm,max_width_cm,max_height_cm,accepted_categories_json,prohibited_items_text,accepts_fragile,special_handling_text FROM delivery_partner_parcel_rules WHERE partner_id=?").bind(partnerId).first(),
          env.DB.prepare("SELECT cancellation_fee_requested,cancellation_fee_accepted,cancellation_fee_assigned,cancellation_fee_picked_up,cancellation_fee_out_for_delivery,terms_text FROM delivery_partner_policies WHERE partner_id=?").bind(partnerId).first()
        ]);
        const parcelDefaults={max_weight_kg:null,max_length_cm:null,max_width_cm:null,max_height_cm:null,accepted_categories_json:"[]",prohibited_items_text:"",accepts_fragile:0,special_handling_text:""};const effectiveParcelRules={...parcelDefaults,...(parcelRules||{}),accepted_categories_json:JSON.stringify((()=>{try{return JSON.parse(parcelRules?.accepted_categories_json||"[]").includes("pharmacy")?["pharmacy"]:[]}catch{return []}})())};return respond({partner,role:access.membership.role,team:team.results||[],service_areas:areas.results||[],available_panchayats:panchayats.results||[],hours:hours.results||[],pricing:pricing.results||[],parcel_rules:effectiveParcelRules,policies:policies||null});
      }
      if (path === "/api/delivery/upi-qr" && request.method === "PUT") {
        const access=await getDeliveryMembership(request,env.DB);if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only a partner owner or manager can update the UPI QR."},403);
        const body=await request.json(),data=String(body.data_url||"");
        if(!data){await env.DB.prepare("UPDATE delivery_partners SET upi_qr_data_url=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(access.membership.partner_id).run();return respond({ok:true});}
        if(data.length>700000||!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(data))return respond({error:"Upload PNG, JPG or WebP under 500 KB."},400);
        await env.DB.prepare("UPDATE delivery_partners SET upi_qr_data_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(data,access.membership.partner_id).run();
        return respond({ok:true,message:"UPI QR saved."});
      }
      if (path === "/api/delivery/profile" && request.method === "PATCH") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only a partner owner or manager can update company details."},403);
        const body=await request.json(), company=String(body.company_name||"").trim().slice(0,160), contact=String(body.contact_name||"").trim().slice(0,100), phone=String(body.phone||"").trim().slice(0,60), email=String(body.email||"").trim().toLowerCase().slice(0,200);
        if(!company||!contact||!phone||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return respond({error:"Enter a company name, contact name, phone and valid email."},400);
        try { await env.DB.prepare("UPDATE delivery_partners SET company_name=?,contact_name=?,phone=?,email=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(company,contact,phone,email,access.membership.partner_id).run(); }
        catch(error){if(String(error.message||"").includes("UNIQUE"))return respond({error:"Another delivery partner already uses this email."},409);throw error;}
        return respond({ok:true,message:"Company details updated."});
      }
      if (path === "/api/delivery/team" && request.method === "POST") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only an owner or manager can add team accounts."},403);
        const body=await request.json(), email=String(body.email||"").trim().toLowerCase(), name=String(body.display_name||"").trim().slice(0,100), phone=String(body.phone||"").trim().slice(0,60), password=String(body.password||""), role=String(body.role||"").toLowerCase();
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!name||!["manager","dispatcher","delivery_person"].includes(role)||(access.membership.role==="manager"&&role==="manager"))return respond({error:"Provide a valid email, name and a role you are allowed to assign."},400);
        let account=await env.DB.prepare("SELECT id,role FROM user_accounts WHERE email=?").bind(email).first(), accountId=account?.id;
        if(account&&!["customer","provider"].includes(account.role))return respond({error:"This email belongs to a platform staff account."},409);
        if(!account){if(password.length<10||password.length>200)return respond({error:"For a new login, enter a password of at least 10 characters."},400);const salt=randomToken(),digest=await derivePassword(password,salt);const created=await env.DB.prepare("INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role,language) VALUES (?,?,?,?,'customer','en')").bind(email,name,salt,digest).run();accountId=created.meta.last_row_id;}
        try {
          await env.DB.prepare("INSERT INTO delivery_partner_users (partner_id,account_id,role,status) VALUES (?,?,?,'active')").bind(access.membership.partner_id,accountId,role).run();
          if(role==="delivery_person")await env.DB.prepare("INSERT INTO delivery_person_profiles (partner_id,account_id,phone) VALUES (?,?,?)").bind(access.membership.partner_id,accountId,phone).run();
        } catch(error){if(String(error.message||"").includes("UNIQUE"))return respond({error:"This account is already linked to a delivery partner."},409);throw error;}
        return respond({ok:true,account_id:accountId,role,message:"Team account added."},201);
      }
      if (path === "/api/delivery/team" && request.method === "PATCH") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only an owner or manager can update team accounts."},403);
        const body=await request.json(), accountId=Number.parseInt(body.account_id,10), active=body.active===false?0:1;
        if(!Number.isInteger(accountId)||accountId<1||accountId===access.account.id)return respond({error:"Choose a valid team account other than your own."},400);
        const target=await env.DB.prepare("SELECT role FROM delivery_partner_users WHERE partner_id=? AND account_id=?").bind(access.membership.partner_id,accountId).first();
        if(!target)return respond({error:"Team account not found."},404);
        if(target.role==="owner")return respond({error:"The owner account cannot be disabled or changed here."},403);
        await env.DB.prepare("UPDATE delivery_partner_users SET status=? WHERE partner_id=? AND account_id=?").bind(active?"active":"disabled",access.membership.partner_id,accountId).run();
        await env.DB.prepare("UPDATE delivery_person_profiles SET active=?,updated_at=CURRENT_TIMESTAMP WHERE partner_id=? AND account_id=?").bind(active,access.membership.partner_id,accountId).run();
        return respond({ok:true,message:active?"Team account activated.":"Team account disabled."});
      }
      if (path === "/api/delivery/service-areas" && request.method === "POST") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only an owner or manager can manage service areas."},403);
        const body=await request.json(), panchayatId=Number.parseInt(body.panchayat_id,10), active=body.active===false?0:1;
        if(!Number.isInteger(panchayatId)||panchayatId<1)return respond({error:"Choose a valid Panchayat."},400);
        if(!await env.DB.prepare("SELECT id FROM delivery_panchayats WHERE id=? AND active=1").bind(panchayatId).first())return respond({error:"Panchayat not found or inactive."},404);
        await env.DB.prepare("INSERT INTO delivery_partner_service_areas (partner_id,panchayat_id,active) VALUES (?,?,?) ON CONFLICT(partner_id,panchayat_id) DO UPDATE SET active=excluded.active").bind(access.membership.partner_id,panchayatId,active).run();
        return respond({ok:true,message:active?"Service area added.":"Service area removed."});
      }
      if (path === "/api/delivery/hours" && request.method === "PUT") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only an owner or manager can update operating hours."},403);
        const body=await request.json(), days=Array.isArray(body.days)?body.days:[];
        if(days.length!==7||days.some((d,i)=>Number(d.weekday)!==i||(!d.is_closed&&(!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(d.opens_at||""))||!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(d.closes_at||""))))))return respond({error:"Provide seven valid weekday schedules, using 24-hour times."},400);
        const pid=access.membership.partner_id;
        const stmts=days.map(d=>env.DB.prepare("INSERT INTO delivery_partner_hours (partner_id,weekday,opens_at,closes_at,is_closed) VALUES (?,?,?,?,?) ON CONFLICT(partner_id,weekday) DO UPDATE SET opens_at=excluded.opens_at,closes_at=excluded.closes_at,is_closed=excluded.is_closed").bind(pid,Number(d.weekday),d.is_closed?null:String(d.opens_at),d.is_closed?null:String(d.closes_at),d.is_closed?1:0));
        await env.DB.batch(stmts);
        return respond({ok:true,message:"Operating hours saved."});
      }
      if (path === "/api/delivery/pricing" && request.method === "PUT") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only an owner or manager can manage pricing."},403);
        const body=await request.json(), bands=Array.isArray(body.bands)?body.bands:[];
        if(!bands.length||bands.length>20||bands.some(b=>![b.min_distance_km,b.max_distance_km,b.base_fee_inr,b.included_weight_kg,b.extra_per_kg_inr].every(v=>Number.isFinite(Number(v)))||Number(b.min_distance_km)<0||Number(b.max_distance_km)<=Number(b.min_distance_km)||Number(b.base_fee_inr)<0||Number(b.included_weight_kg)<0||Number(b.extra_per_kg_inr)<0))return respond({error:"Add 1–20 valid distance bands with non-negative fees and weight values."},400);
        const sorted=[...bands].sort((a,b)=>Number(a.min_distance_km)-Number(b.min_distance_km));
        for(let i=1;i<sorted.length;i++)if(Number(sorted[i].min_distance_km)<Number(sorted[i-1].max_distance_km))return respond({error:"Distance bands must not overlap."},400);
        const pid=access.membership.partner_id;
        const stmts=[env.DB.prepare("DELETE FROM delivery_partner_pricing WHERE partner_id=?").bind(pid),...sorted.map(b=>env.DB.prepare("INSERT INTO delivery_partner_pricing (partner_id,min_distance_km,max_distance_km,base_fee_inr,included_weight_kg,extra_per_kg_inr,active) VALUES (?,?,?,?,?,?,1)").bind(pid,Number(b.min_distance_km),Number(b.max_distance_km),Number(b.base_fee_inr),Number(b.included_weight_kg),Number(b.extra_per_kg_inr)))];
        await env.DB.batch(stmts);
        return respond({ok:true,message:"Distance and weight pricing saved."});
      }
      if (path === "/api/delivery/parcel-rules" && request.method === "PUT") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only an owner or manager can update parcel rules."},403);
        const b=await request.json(), pid=access.membership.partner_id, categories=b.accepts_pharmacy===true?["pharmacy"]:[];
        const nums=["max_weight_kg","max_length_cm","max_width_cm","max_height_cm"];
        for(const k of nums)if(b[k]!==null&&b[k]!==undefined&&b[k]!==""&&(!Number.isFinite(Number(b[k]))||Number(b[k])<=0))return respond({error:"Parcel size and weight limits must be positive numbers."},400);
        await env.DB.prepare("INSERT INTO delivery_partner_parcel_rules (partner_id,max_weight_kg,max_length_cm,max_width_cm,max_height_cm,accepted_categories_json,prohibited_items_text,accepts_fragile,special_handling_text,updated_at) VALUES (?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(partner_id) DO UPDATE SET max_weight_kg=excluded.max_weight_kg,max_length_cm=excluded.max_length_cm,max_width_cm=excluded.max_width_cm,max_height_cm=excluded.max_height_cm,accepted_categories_json=excluded.accepted_categories_json,prohibited_items_text=excluded.prohibited_items_text,accepts_fragile=excluded.accepts_fragile,special_handling_text=excluded.special_handling_text,updated_at=CURRENT_TIMESTAMP").bind(pid,...nums.map(k=>b[k]===""?null:(b[k]===undefined?null:b[k])),JSON.stringify(categories),String(b.prohibited_items_text||"").slice(0,4000),b.accepts_fragile?1:0,String(b.special_handling_text||"").slice(0,2000)).run();
        return respond({ok:true,message:"Parcel restrictions saved."});
      }
      if (path === "/api/delivery/policies" && request.method === "PUT") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only an owner or manager can update delivery terms."},403);
        const b=await request.json(), keys=["cancellation_fee_requested","cancellation_fee_accepted","cancellation_fee_assigned","cancellation_fee_picked_up","cancellation_fee_out_for_delivery"];
        if(keys.some(k=>!Number.isFinite(Number(b[k]??0))||Number(b[k]??0)<0))return respond({error:"Cancellation fees must be zero or a positive amount."},400);
        const pid=access.membership.partner_id;
        await env.DB.prepare("INSERT INTO delivery_partner_policies (partner_id,cancellation_fee_requested,cancellation_fee_accepted,cancellation_fee_assigned,cancellation_fee_picked_up,cancellation_fee_out_for_delivery,terms_text,updated_at) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(partner_id) DO UPDATE SET cancellation_fee_requested=excluded.cancellation_fee_requested,cancellation_fee_accepted=excluded.cancellation_fee_accepted,cancellation_fee_assigned=excluded.cancellation_fee_assigned,cancellation_fee_picked_up=excluded.cancellation_fee_picked_up,cancellation_fee_out_for_delivery=excluded.cancellation_fee_out_for_delivery,terms_text=excluded.terms_text,updated_at=CURRENT_TIMESTAMP").bind(pid,...keys.map(k=>Number(b[k]??0)),String(b.terms_text||"").slice(0,4000)).run();
        return respond({ok:true,message:"Cancellation fees and terms saved."});
      }
      if (path === "/api/admin/job-roles" && request.method === "PATCH") {
        if(!canManageRoles)return respond({error:"You do not have permission to manage job roles."},403);
        const body=await request.json(), id=Number.parseInt(body.id,10), name=String(body.name||"").trim().slice(0,100), description=String(body.description||"").trim().slice(0,300), allowed=["manage_roles","manage_staff","review_providers","moderate_reviews","view_bookings","manage_delivery"], permissions=Array.isArray(body.permissions)?[...new Set(body.permissions.filter(x=>allowed.includes(x)))]:[];
        if(!Number.isInteger(id)||id<1||!name)return respond({error:"Role ID and name are required."},400);
        await env.DB.prepare("UPDATE job_roles SET name=?,description=?,permissions_json=? WHERE id=?").bind(name,description,JSON.stringify(permissions),id).run();
        return respond({ok:true,message:"Job role updated."});
      }
      if (path === "/api/providers" && request.method === "GET") {
        const conditions = ["p.status = 'active'"];
        const values = [];

        const district = url.searchParams.get("district");
        const category = url.searchParams.get("category");
        const search = url.searchParams.get("q");

        if (district) {
          conditions.push("LOWER(p.district) = LOWER(?)");
          values.push(district);
        }

        if (category) {
          conditions.push(
            "(LOWER(c.slug) = LOWER(?) OR LOWER(c.name) = LOWER(?))"
          );
          values.push(category, category);
        }

        if (search) {
          conditions.push(
            "(p.business_name LIKE ? ESCAPE '!' OR p.description LIKE ? ESCAPE '!' OR p.town LIKE ? ESCAPE '!' OR p.district LIKE ? ESCAPE '!')"
          );

          const term = "%" + search.slice(0,100).replace(/[!%_]/g, "!$&") + "%";
          values.push(term, term, term, term);
        }


        const sql =
          "SELECT " +
          "p.id, p.business_name, p.contact_name, p.phone, p.email, " +
          "p.district, p.town, p.address, p.description, p.latitude, p.longitude, " +
          "p.years_experience, p.created_at, CASE WHEN p.is_available=1 AND p.available_until>datetime('now') THEN 1 ELSE 0 END AS available_now, CASE WHEN p.is_available=1 AND p.available_until>datetime('now') THEN p.available_until ELSE NULL END AS available_until, " +
          "c.name AS category_name, c.slug AS category_slug, sc.name AS subcategory_name, sc.slug AS subcategory_slug, " +
          "ROUND(AVG(CASE WHEN r.status = 'published' THEN r.rating END), 1) AS average_rating, " +
          "COUNT(CASE WHEN r.status = 'published' THEN r.id END) AS review_count " +
          "FROM providers p " +
          "LEFT JOIN categories c ON c.id = p.category_id " +
          "LEFT JOIN categories sc ON sc.id = p.subcategory_id " +
          "LEFT JOIN customer_reviews r ON r.provider_id = p.id " +
          "WHERE " + conditions.join(" AND ") + " " +
          "GROUP BY p.id " +
          "ORDER BY p.created_at DESC " +
          "LIMIT 100";

        const result = await env.DB.prepare(sql)
          .bind(...values)
          .all();

        const providers = result.results || [];
        if (providers.length) {
          const ids = providers.map(p => p.id);
          const placeholders = ids.map(() => "?").join(",");
          const imageRows = await env.DB.prepare(
            "SELECT id, provider_id FROM provider_images WHERE provider_id IN (" + placeholders + ") ORDER BY id"
          ).bind(...ids).all();
          const byProvider = new Map();
          for (const image of (imageRows.results || [])) {
            if (!byProvider.has(image.provider_id)) byProvider.set(image.provider_id, []);
            byProvider.get(image.provider_id).push({ id: image.id, url: "/api/provider-image?id=" + image.id });
          }
          for (const provider of providers) provider.images = byProvider.get(provider.id) || [];
        }
        return respond({ providers });
      }

      // Register a provider for manual review
      if (
        path === "/api/provider-register" &&
        request.method === "POST"
      ) {
        if (await rateLimited(env.DB, "provider-register:" + ip, 10, 3600)) return respond({error:"Too many registration attempts. Please try again later."},429);
        const body = await request.json();
        if(!(await legalAcceptanceStorageReady(env.DB)))return respond({error:"Legal consent storage is not yet configured. Please try again shortly."},503);

        const accountEmail = String(body.email || "").trim().toLowerCase().slice(0,200);
        const submittedLegalPolicies=body.legal_acceptance?.policies;
        const accountPassword = String(body.password || "");
        const providerLanguage = ["en","ml","hi"].includes(String(body.language||"")) ? String(body.language) : "en";
        const signedInAccount = await getAccount(request, env.DB);
        if (String(body.registration_type || "") === "store") {
          const email = String(body.email || "").trim().toLowerCase().slice(0,200);
          const password = String(body.password || "");
          const storeName = String(body.store_name || body.business_name || "").trim().slice(0,160);
          const contactName = String(body.contact_name || "").trim().slice(0,100);
          const phone = String(body.phone || "").trim().slice(0,60);
          const district = String(body.district || "").trim().slice(0,100);
          const address = String(body.address || "").trim().slice(0,300);
          const town = String(body.town || "").trim().slice(0,120);
          const lat = body.latitude == null ? null : Number(body.latitude);
          const lng = body.longitude == null ? null : Number(body.longitude);
          const language = ["en","ml","hi"].includes(String(body.language || "")) ? String(body.language) : "en";
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return respond({error:"Enter a valid account email address."},400);
          const storeCategory = String(body.store_category || "").trim().slice(0,80);
           if(missingSubmittedLegalPolicies("provider",submittedLegalPolicies).length)return respond({error:"Please accept the Terms, Privacy Policy and Provider Agreement before registering your store."},400);
          if (!storeName || !contactName || !phone || !district || !address || !storeCategory) return respond({error:"Store name, contact name, phone, shop category, district and selected address are required."},400);
          if (signedInAccount) {
            if (!["customer","provider"].includes(signedInAccount.role)) return respond({error:"This account cannot register a store."},403);
            if (signedInAccount.email.toLowerCase() !== email) return respond({error:"Use the same email address as your signed-in account."},400);
            const exists = await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(signedInAccount.id).first();
            if (exists) return respond({error:"A store is already linked to this account."},409);
          } else {
            if (password.length < 10 || password.length > 200) return respond({error:"A password of at least 10 characters is required."},400);
            if (await env.DB.prepare("SELECT id FROM user_accounts WHERE email=?").bind(email).first()) return respond({error:"An account with this email already exists. Sign in first to register the store."},409);
          }
          let accountId, sessionToken;
          if (signedInAccount) {
            accountId = signedInAccount.id;
            sessionToken = request.headers.get("Authorization").slice(7).trim();
          } else {
            const salt = randomToken();
            const passwordDigest = await derivePassword(password, salt);
            const accountResult = await env.DB.prepare("INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role,language) VALUES (?,?,?,?, 'customer', ?)").bind(email,contactName,salt,passwordDigest,language).run();
            accountId = accountResult.meta.last_row_id;
            sessionToken = await issueSession(accountId, env.DB);
          }
          await saveLegalAcceptances(env.DB,accountId,"provider",submittedLegalPolicies,request);
           const storeResult = await env.DB.prepare("INSERT INTO store_profiles (account_id,store_name,contact_name,phone,business_category,address,district,town,latitude,longitude,status) VALUES (?,?,?,?,?,?,?,?,?,?, 'pending')").bind(accountId,storeName,contactName,phone,String(body.store_category||"").trim().slice(0,80),address,district,town,Number.isFinite(lat)&&lat>=-90&&lat<=90?lat:null,Number.isFinite(lng)&&lng>=-180&&lng<=180?lng:null).run();
          return respond({ok:true,message:"Shop or restaurant registration submitted for review.",store_id:storeResult.meta.last_row_id,status:"pending",token:sessionToken,account:{id:accountId,email,display_name:contactName,language,role:signedInAccount?.role||"customer"}},201);
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(accountEmail)) {
          return respond({error:"Enter a valid account email address."},400);
        }
        if (signedInAccount) {
          if (!["customer","provider"].includes(signedInAccount.role)) return respond({error:"This account cannot register a provider profile."},403);
          if (signedInAccount.email.toLowerCase() !== accountEmail) return respond({error:"Use the same email address as your signed-in account."},400);
          if (signedInAccount.provider_id) return respond({error:"A provider profile is already linked to this account. Open your provider dashboard to manage it."},409);
        } else {
          if (accountPassword.length < 10 || accountPassword.length > 200) return respond({error:"A password of at least 10 characters is required for a new provider account."},400);

          if (await env.DB.prepare("SELECT id FROM user_accounts WHERE email = ?").bind(accountEmail).first()) return respond({error:"An account with this email already exists. Sign in first, then add your provider profile."},409);
        }
        const businessName = String(body.business_name || "").trim().slice(0,160);
        const contactName = String(body.contact_name || "").trim().slice(0,100);
        const phone = String(body.phone || "").trim().slice(0,60);
        const district = String(body.district || "").trim().slice(0,100);

        if (!businessName || !contactName || !phone || !district) {
          return respond({
            error:
              "Business name, contact name, phone and district are required."
          }, 400);
        }

        let categoryId = null, subcategoryId = null;
        const submittedCategory = String(body.category || "").trim();
        const categoryAliases = {
          "taxi": "taxi-transportation",
          "rentals": "item-equipment-rentals",
          "workers": "labour-skilled-workers",
          "home services": "home-business-services"
        };
        const categoryKey = submittedCategory.toLowerCase();
        const categoryValue = categoryAliases[categoryKey] || submittedCategory;

        if (categoryValue) {
          const categorySql =
            "SELECT id,parent_id FROM categories " +
            "WHERE active=1 AND (LOWER(slug) = LOWER(?) " +
            "OR LOWER(name) = LOWER(?)) LIMIT 1";

          const categoryRow = await env.DB.prepare(categorySql)
            .bind(categoryValue, categoryValue)
            .first();

          if (categoryRow && !categoryRow.parent_id) {
            categoryId = categoryRow.id;
          }
        }
        if(!categoryId)return respond({error:"Choose a valid active main service category."},400);const subValue=String(body.subcategory||"").trim();const childCount=await env.DB.prepare("SELECT COUNT(*) AS total FROM categories WHERE parent_id=? AND active=1").bind(categoryId).first();if(Number(childCount?.total||0)>0&&!subValue)return respond({error:"Choose a service subcategory."},400);if(subValue){const sub=await env.DB.prepare("SELECT id,parent_id FROM categories WHERE active=1 AND (LOWER(slug)=LOWER(?) OR LOWER(name)=LOWER(?)) LIMIT 1").bind(subValue,subValue).first();if(!sub||Number(sub.parent_id)!==Number(categoryId))return respond({error:"Choose a subcategory that belongs to the selected main category."},400);subcategoryId=sub.id;}

        const isDriverDirectoryListing=/taxi|transport|driver|auto|rickshaw|chauffeur/.test((String(submittedCategory||"")+" "+String(subValue||"")).toLowerCase());
        const providerExtras=isDriverDirectoryListing?["driver_directory"]:[];
        if(missingSubmittedLegalPolicies("provider",submittedLegalPolicies,providerExtras).length)return respond({error:isDriverDirectoryListing?"Please accept the Terms, Privacy, Provider Agreement and Driver Directory Terms before registering as a driver.":"Please accept the Terms, Privacy Policy and Provider Agreement before registering as a provider."},400);

        const insertSql =
          "INSERT INTO providers (" +
          "business_name, contact_name, phone, email, district, " +
          "town, address, description, years_experience, category_id, subcategory_id, status, latitude, longitude" +
          ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)";

        const result = await env.DB.prepare(insertSql)
          .bind(
            businessName,
            contactName,
            phone,
            accountEmail || null,
            district,
            String(body.town || "").trim().slice(0,120) || null,
            String(body.address || "").trim().slice(0,300) || null,
            String(body.description || "").trim().slice(0,2000) || null,
            Math.max(
              0,
              Number.parseInt(body.years_experience, 10) || 0
            ),
            categoryId,
            subcategoryId,
            Number.isFinite(Number(body.latitude)) && body.latitude !== "" && Number(body.latitude) >= -90 && Number(body.latitude) <= 90 ? Number(body.latitude) : null,
            Number.isFinite(Number(body.longitude)) && body.longitude !== "" && Number(body.longitude) >= -180 && Number(body.longitude) <= 180 ? Number(body.longitude) : null
          )
          .run();

        const providerId = result.meta.last_row_id;
        let accountId, token;
        if (signedInAccount) {
          accountId = signedInAccount.id;
          await env.DB.prepare("UPDATE user_accounts SET role='provider',provider_id=? WHERE id=?").bind(providerId,accountId).run();
          token = request.headers.get("Authorization").slice(7).trim();
        } else {
          const salt = randomToken();
          const passwordDigest = await derivePassword(accountPassword, salt);
          const accountResult = await env.DB.prepare("INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role,provider_id,language) VALUES (?,?,?,?, 'provider', ?, ?)").bind(accountEmail,contactName,salt,passwordDigest,providerId,providerLanguage).run();
          accountId = accountResult.meta.last_row_id;
          token = await issueSession(accountId, env.DB);
        }
        await saveLegalAcceptances(env.DB,accountId,"provider",submittedLegalPolicies,request,providerExtras);
        return respond({
          ok: true,
          message: "Provider registration submitted for review. Your existing account is now linked to a provider profile.",
          provider_id: providerId,
          status: "pending",
          token,
          account: {id:accountId,email:accountEmail,display_name:signedInAccount?.display_name||contactName,language:signedInAccount?.language||providerLanguage,role:"provider",provider_id:providerId}
        }, 201);
      }

      // Admin review of transport driver onboarding and private verification documents.
      if (path === "/api/admin/driver-onboarding" && request.method === "GET") {
        if (!isMainAdmin) return respond({error:"Super admin access required."},403);
        const result=await env.DB.prepare("SELECT o.provider_id,o.service_type,o.personal_json,o.vehicle_json,o.documents_json,o.status,o.review_note,o.submitted_at,o.verified_at,o.updated_at,p.business_name,p.contact_name,p.phone,p.email,p.status AS provider_status,c.name AS category_name FROM provider_driver_onboarding o JOIN providers p ON p.id=o.provider_id LEFT JOIN categories c ON c.id=p.category_id ORDER BY CASE o.status WHEN 'submitted' THEN 0 WHEN 'under_review' THEN 1 WHEN 'rejected' THEN 2 WHEN 'verified' THEN 3 ELSE 4 END,o.submitted_at DESC LIMIT 500").all();
        const applications=(result.results||[]).map(row=>{
          let personal={},vehicle={},documents={};
          try{personal=JSON.parse(row.personal_json||"{}");vehicle=JSON.parse(row.vehicle_json||"{}");documents=JSON.parse(row.documents_json||"{}");}catch(e){}
          const safeDocuments={},documentConsent=documents.document_consent||null;
          for(const [name,doc] of Object.entries(documents)){if(name==="document_consent")continue;safeDocuments[name]={name:doc?.name||name,content_type:doc?.content_type||"",uploaded_at:doc?.uploaded_at||"",available:!!doc?.object_key};}
          const {personal_json,vehicle_json,documents_json,...meta}=row;
          return {...meta,personal,vehicle,documents:safeDocuments,document_consent:documentConsent};
        });
        return respond({applications});
      }
      if (path === "/api/admin/driver-consent" && request.method === "GET") {
        if (!isMainAdmin) return new Response("Super admin access required.",{status:403,headers});
        const providerId=Number.parseInt(url.searchParams.get("provider_id"),10);
        if(!Number.isInteger(providerId)||providerId<1)return new Response("A valid provider is required.",{status:400,headers});
        const row=await env.DB.prepare("SELECT o.service_type,o.personal_json,o.documents_json,o.submitted_at,p.email FROM provider_driver_onboarding o JOIN providers p ON p.id=o.provider_id WHERE o.provider_id=?").bind(providerId).first();
        if(!row)return new Response("Consent record not found.",{status:404,headers});
        let personal={},documents={};try{personal=JSON.parse(row.personal_json||"{}");documents=JSON.parse(row.documents_json||"{}");}catch(e){}
        const consent=documents.document_consent;
        if(consent?.accepted!==true)return new Response("Consent record not found.",{status:404,headers});
        const lines=["NEARESTOR — PROVIDER DOCUMENT CONSENT RECORD","", "Provider ID: "+providerId,"Provider name: "+String(consent.provider_name||personal.full_name||"Not recorded"),"Provider email: "+String(consent.provider_email||personal.email||row.email||"Not recorded"),"Service type: "+String(row.service_type||"Not recorded"),"Accepted: Yes","Accepted at (UTC): "+String(consent.accepted_at||"Not recorded"),"Consent version: "+String(consent.version||"legacy"),"Accepted by account ID: "+String(consent.accepted_by_account_id||"Not recorded"),"","CONSENT TEXT","",String(consent.consent_text||"I consent to Nearestor collecting, securely storing and reviewing my live face photo, identity proof, driving licence and applicable vehicle documents for driver verification and service eligibility. I confirm the documents I submit are mine and the information is accurate. I understand my driver access will be paused when a required document expires and will return only after I submit renewed documents and Nearestor approves them."),"","Application submitted at: "+String(row.submitted_at||"Not recorded"),"","This record was generated by Nearestor from the consent acceptance saved with the provider onboarding application."];
        const safeName="nearestor-provider-consent-"+providerId+".txt";
        return new Response(lines.join("\n"),{status:200,headers:{...headers,"Content-Type":"text/plain; charset=utf-8","Content-Disposition":"attachment; filename=\""+safeName+"\"","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
      }
      if (path === "/api/admin/driver-document" && request.method === "GET") {
        if (!isMainAdmin) return new Response("Super admin access required.",{status:403});
        const providerId=Number.parseInt(url.searchParams.get("provider_id"),10);
        const documentName=String(url.searchParams.get("document")||"");
        if(!Number.isInteger(providerId)||providerId<1||!["profile_photo","identity_document","licence_document","rc_document","insurance_document","permit_document","fitness_document"].includes(documentName)||!env.IMAGES)return new Response("Document not found.",{status:404});
        const row=await env.DB.prepare("SELECT documents_json FROM provider_driver_onboarding WHERE provider_id=?").bind(providerId).first();
        let docs={};try{docs=JSON.parse(row?.documents_json||"{}");}catch(e){}
        const doc=docs[documentName];
        if(!doc?.object_key)return new Response("Document not found.",{status:404});
        const object=await env.IMAGES.get(doc.object_key);
        if(!object)return new Response("Document not found.",{status:404});
        return new Response(object.body,{status:200,headers:{...headers,"Content-Type":doc.content_type||object.httpMetadata?.contentType||"application/octet-stream","Content-Disposition":(url.searchParams.get("download")==="1"?"attachment":"inline")+"; filename="+JSON.stringify(String(doc.name||documentName).replace(/[\r\n"]/g,"_")),"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
      }
      if (path === "/api/admin/driver-onboarding" && request.method === "PATCH") {
        if (!isMainAdmin) return respond({error:"Super admin access required."},403);
        const body=await request.json(),providerId=Number.parseInt(body.provider_id,10),status=String(body.status||"").toLowerCase(),note=String(body.review_note||"").trim().slice(0,1000);
        if(!Number.isInteger(providerId)||providerId<1||!["verified","rejected","under_review"].includes(status))return respond({error:"Choose a valid application and review status."},400);
        const current=await env.DB.prepare("SELECT status,service_type,personal_json,vehicle_json,documents_json FROM provider_driver_onboarding WHERE provider_id=?").bind(providerId).first();
        if(!current)return respond({error:"Driver application not found."},404);
        if(status==="verified"){
          let p={},v={},d={};try{p=JSON.parse(current.personal_json||"{}");v=JSON.parse(current.vehicle_json||"{}");d=JSON.parse(current.documents_json||"{}");}catch(e){}
          const required=current.service_type==="hire_a_driver"?["profile_photo","identity_document","licence_document"]:["profile_photo","identity_document","licence_document","rc_document","insurance_document","permit_document"];
          for(const key of required)if(!d[key]?.object_key)return respond({error:"Cannot verify: required document missing ("+key+")."},409);
           if(!/^image\/(jpeg|png|webp)$/i.test(String(d.profile_photo?.content_type||"")))return respond({error:"Cannot verify: a valid face profile photo is required."},409);
          if(d.document_consent?.accepted!==true)return respond({error:"Cannot verify: provider consent to document collection and review is missing."},409);
          const expiryIssues=driverDocumentExpiryIssues(current.service_type,p,v,d);
          if(expiryIssues.length)return respond({error:"Cannot verify: "+expiryIssues.join(" ")},409);
        }
        const updated=await env.DB.prepare("UPDATE provider_driver_onboarding SET status=?,review_note=?,verified_at=CASE WHEN ?='verified' THEN CURRENT_TIMESTAMP ELSE NULL END,updated_at=CURRENT_TIMESTAMP WHERE provider_id=?").bind(status,note||null,status,providerId).run();
        if(!updated.meta?.changes)return respond({error:"Application could not be updated."},409);
        return respond({ok:true,status,message:status==="verified"?"Driver application verified. Provider dashboard access is now enabled.":status==="rejected"?"Application rejected. The provider can update and resubmit it.":"Application marked under review."});
      }

      // Protected admin: activate or reject a pending provider
      if (
        path === "/api/admin/provider-status" &&
        request.method === "POST"
      ) {
        if (!env.ADMIN_API_KEY) {
          return respond({ error: "Admin authentication is not configured." }, 503);
        }
        if (!(await isAdminKey(request, env))) {
          return respond({ error: "Unauthorized." }, 401);
        }

        const body = await request.json();
        const providerId = Number.parseInt(body.provider_id, 10);
        const status = String(body.status || "").trim().toLowerCase();

        if (!Number.isInteger(providerId) || providerId < 1 ||
            !["active", "rejected"].includes(status)) {
          return respond({ error: "Provide a valid provider_id and status (active or rejected)." }, 400);
        }

        const result = await env.DB.prepare(
          "UPDATE providers SET status = ? WHERE id = ? AND status = 'pending'"
        ).bind(status, providerId).run();

        if (!result.meta || result.meta.changes < 1) {
          return respond({ error: "Pending provider not found or already reviewed." }, 404);
        }

        return respond({
          ok: true,
          provider_id: providerId,
          status,
          message: status === "active" ? "Provider activated and now public." : "Provider rejected."
        });
      }

      // Customer reviews use their own table to avoid changing existing data.
      if (
        (path === "/api/reviews" && request.method === "POST") ||
        (path === "/api/admin/reviews" && request.method === "GET") ||
        (path === "/api/admin/review-status" && request.method === "POST")
      ) {

        if (path === "/api/reviews" && request.method === "POST") {
          const account = await getAccount(request,env.DB);
          if(!account || !["customer","provider"].includes(account.role)) return respond({error:"Sign in with a customer account to rate a completed booking."},401);
          const body = await request.json();
          const bookingId = Number.parseInt(body.booking_request_id,10);
          const rating = Number.parseInt(body.rating,10);
          const reviewText = String(body.review_text||"").trim().slice(0,2000);
          if(!Number.isInteger(bookingId)||bookingId<1||!Number.isInteger(rating)||rating<1||rating>5||!reviewText) return respond({error:"Provide a completed booking, a 1–5 star rating and a written review."},400);
          const booking = await env.DB.prepare("SELECT id,provider_id,status,customer_account_id FROM booking_requests WHERE id=?").bind(bookingId).first();
          if(!booking || Number(booking.customer_account_id)!==Number(account.id)) return respond({error:"This booking does not belong to your account."},403);
          if(String(booking.status).toLowerCase()!=="completed") return respond({error:"You can rate only after the provider marks the booking completed."},409);
          if(await env.DB.prepare("SELECT id FROM customer_reviews WHERE booking_request_id=?").bind(bookingId).first()) return respond({error:"This booking has already been rated."},409);
          const result=await env.DB.prepare("INSERT INTO customer_reviews (provider_id,reviewer_name,rating,review_text,status,booking_request_id,customer_account_id) VALUES (?,?,?,?,'published',?,?)").bind(booking.provider_id,account.display_name,rating,reviewText,bookingId,account.id).run();
          return respond({ok:true,review_id:result.meta.last_row_id,status:"published",message:"Your review is now published."},201);
        }

        if (path === "/api/admin/reviews" && request.method === "GET") {
          const apiKeyOk = await isAdminKey(request, env);
          if (!apiKeyOk && !canModerateReviews) return respond({ error: "Unauthorized." }, 401);

          const result = await env.DB.prepare(
            "SELECT r.id, r.provider_id, r.booking_request_id, r.reviewer_name, r.rating, r.review_text, " +
            "r.status, r.created_at, p.business_name " +
            "FROM customer_reviews r JOIN providers p ON p.id = r.provider_id " +
            "WHERE r.status = 'pending' ORDER BY r.created_at ASC LIMIT 200"
          ).all();
          return respond({ reviews: result.results || [] });
        }

        if (path === "/api/admin/review-status" && request.method === "POST") {
          const apiKeyOk = await isAdminKey(request, env);
          if (!apiKeyOk && !canModerateReviews) return respond({ error: "Unauthorized." }, 401);

          const body = await request.json();
          const reviewId = Number.parseInt(body.review_id, 10);
          const status = String(body.status || "").trim().toLowerCase();
          if (!Number.isInteger(reviewId) || reviewId < 1 ||
              !["published", "rejected"].includes(status)) {
            return respond({ error: "Provide a valid review_id and status (published or rejected)." }, 400);
          }
          const result = await env.DB.prepare(
            "UPDATE customer_reviews SET status = ? WHERE id = ? AND status = 'pending'"
          ).bind(status, reviewId).run();
          if (!result.meta || result.meta.changes < 1) {
            return respond({ error: "Pending review not found or already reviewed." }, 404);
          }
          return respond({ ok: true, review_id: reviewId, status, message: status === "published" ? "Review published." : "Review rejected." });
        }
      }

      if (path === "/api/provider-reviews" && request.method === "GET") {
        const providerId = Number.parseInt(url.searchParams.get("provider_id"), 10);
        if (!Number.isInteger(providerId) || providerId < 1) {
          return respond({ error: "A valid provider_id is required." }, 400);
        }
        const result = await env.DB.prepare(
          "SELECT reviewer_name, rating, review_text, created_at FROM customer_reviews " +
          "WHERE provider_id = ? AND status = 'published' ORDER BY created_at DESC LIMIT 50"
        ).bind(providerId).all();
        return respond({ reviews: result.results || [] });
      }

      // Instant Service Request: one customer request can be sent to multiple matching providers.
      if (path === "/api/service-requests" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account || !["customer","provider"].includes(account.role)) return respond({error:"Please sign in with a customer account."},401);
        const body=await request.json();
        const category=String(body.category||"").trim().slice(0,100);
        const subcategory=String(body.subcategory||"").trim().slice(0,100);
        const location=String(body.service_location||"").trim().slice(0,300);
        const locationKey=location.split(",")[0].trim();
        const details=String(body.details||"").trim().slice(0,2000);
        const phone=String(body.customer_phone||"").trim().slice(0,60);
        const date=String(body.service_date||"").trim().slice(0,40);
        if(!category||!location||!details||!phone) return respond({error:"Choose a main category, enter the location, describe the job and provide a contact number."},400);
        if(locationKey.length<2) return respond({error:"Enter a town or district for the service location."},400);
        if(await rateLimited(env.DB,"service-request:"+account.id,10,3600)) return respond({error:"Too many requests. Please try again later."},429);
        const cat=await env.DB.prepare("SELECT id FROM categories WHERE active=1 AND parent_id IS NULL AND (LOWER(slug)=LOWER(?) OR LOWER(name)=LOWER(?)) LIMIT 1").bind(category,category).first();
        if(!cat) return respond({error:"Choose a valid active main service category."},400);
        const childCount=await env.DB.prepare("SELECT COUNT(*) AS total FROM categories WHERE parent_id=? AND active=1").bind(cat.id).first();
        let subcatId=null;
        if(subcategory){
          const sub=await env.DB.prepare("SELECT id FROM categories WHERE active=1 AND parent_id=? AND (LOWER(slug)=LOWER(?) OR LOWER(name)=LOWER(?)) LIMIT 1").bind(cat.id,subcategory,subcategory).first();
          if(!sub)return respond({error:"Choose a valid subcategory under the selected main category."},400);
          subcatId=sub.id;
        }else if(Number(childCount?.total||0)>0){
          return respond({error:"Please choose a service subcategory."},400);
        }
        const providers=await env.DB.prepare("SELECT id FROM providers WHERE status='active' AND category_id=? AND (? IS NULL OR subcategory_id=?) AND (LOWER(COALESCE(town,'')) LIKE LOWER(?) OR LOWER(COALESCE(district,'')) LIKE LOWER(?) OR LOWER(COALESCE(address,'')) LIKE LOWER(?)) ORDER BY id LIMIT 30").bind(cat.id,subcatId,subcatId,"%"+locationKey+"%","%"+locationKey+"%","%"+locationKey+"%").all();
        if(!providers.results?.length) return respond({error:"No active providers were found for this service in that area. Try a nearby town or district."},404);
        const result=await env.DB.prepare("INSERT INTO service_requests (customer_account_id,customer_name,customer_phone,category_id,subcategory_id,service_location,service_date,details) VALUES (?,?,?,?,?,?,?,?)").bind(account.id,account.display_name,phone,cat.id,subcatId,location,date||null,details).run();
        const requestId=result.meta.last_row_id;
        const inserts=providers.results.map(p=>env.DB.prepare("INSERT INTO service_request_recipients (request_id,provider_id) VALUES (?,?)").bind(requestId,p.id));
        await env.DB.batch(inserts);
        return respond({ok:true,request_id:requestId,providers_notified:providers.results.length,status:"open",message:"Your request has been sent to "+providers.results.length+" matching provider(s)."},201);
      }
      if (path === "/api/customer/service-requests" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account || !["customer","provider"].includes(account.role)) return respond({error:"Sign in with a customer account."},401);
        const rows=await env.DB.prepare("SELECT r.id,r.customer_name,r.customer_phone,r.service_location,r.service_date,r.details,r.status,r.created_at,c.name AS category_name,sc.name AS subcategory_name,x.provider_id,p.business_name,x.status AS provider_status,x.quote,x.quote_note,x.response_at,CASE WHEN r.selected_provider_id=x.provider_id THEN 1 ELSE 0 END AS selected FROM service_requests r JOIN categories c ON c.id=r.category_id LEFT JOIN categories sc ON sc.id=r.subcategory_id JOIN service_request_recipients x ON x.request_id=r.id JOIN providers p ON p.id=x.provider_id WHERE r.customer_account_id=? ORDER BY r.created_at DESC,x.created_at ASC LIMIT 300").bind(account.id).all();
        const grouped=new Map();
        for(const row of rows.results||[]){if(!grouped.has(row.id)){const {provider_id,business_name,provider_status,quote,quote_note,response_at,selected,...request}=row;grouped.set(row.id,{...request,providers:[]});}grouped.get(row.id).providers.push({provider_id:row.provider_id,business_name:row.business_name,status:row.provider_status,quote:row.quote,quote_note:row.quote_note,response_at:row.response_at,selected:!!row.selected});}
        return respond({requests:[...grouped.values()]});
      }
      if (path === "/api/provider/service-requests" && request.method === "GET") {
        const account=await getAccount(request,env.DB);
        if(!account || account.role!=="provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if(await providerDriverVerificationRequired(account,env.DB))return respond({error:"Complete driver verification before accessing provider operations."},403);
        const rows=await env.DB.prepare("SELECT r.id,r.customer_name,r.customer_phone,r.service_location,r.service_date,r.details,r.created_at,c.name AS category_name,sc.name AS subcategory_name,x.status,x.quote,x.quote_note,x.response_at FROM service_request_recipients x JOIN service_requests r ON r.id=x.request_id JOIN categories c ON c.id=r.category_id LEFT JOIN categories sc ON sc.id=r.subcategory_id WHERE x.provider_id=? ORDER BY r.created_at DESC LIMIT 200").bind(account.provider_id).all();
        return respond({requests:rows.results||[]});
      }
      if (path === "/api/provider/service-request-response" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account || account.role!=="provider" || !account.provider_id) return respond({error:"Sign in with a provider account."},401);
        if(await providerDriverVerificationRequired(account,env.DB))return respond({error:"Complete driver verification before accessing provider operations."},403);
        const body=await request.json(), id=Number.parseInt(body.request_id,10), status=String(body.status||"").toLowerCase(), quote=body.quote===""||body.quote==null?null:Number(body.quote), note=String(body.note||"").trim().slice(0,1000);
        if(!Number.isInteger(id)||id<1||!["interested","declined"].includes(status)||(quote!==null&&(!Number.isFinite(quote)||quote<0||quote>100000000))) return respond({error:"Provide a valid request response and optional quote."},400);
        const row=await env.DB.prepare("SELECT x.id FROM service_request_recipients x JOIN service_requests r ON r.id=x.request_id WHERE x.request_id=? AND x.provider_id=? AND r.status='open'").bind(id,account.provider_id).first();
        if(!row) return respond({error:"Open service request not found for this provider."},404);
        await env.DB.prepare("UPDATE service_request_recipients SET status=?,quote=?,quote_note=?,response_at=CURRENT_TIMESTAMP WHERE id=?").bind(status,quote,note||null,row.id).run();
        return respond({ok:true,message:"Your response has been sent to the customer."});
      }
      if (path === "/api/customer/service-request-select" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account || !["customer","provider"].includes(account.role)) return respond({error:"Sign in with a customer account."},401);
        const body=await request.json(), id=Number.parseInt(body.request_id,10), providerId=Number.parseInt(body.provider_id,10);
        if(!Number.isInteger(id)||id<1||!Number.isInteger(providerId)||providerId<1) return respond({error:"Choose a valid provider response."},400);
        const chosen=await env.DB.prepare("SELECT id FROM service_request_recipients WHERE request_id=? AND provider_id=? AND status='interested'").bind(id,providerId).first();
        if(!chosen) return respond({error:"This provider has not submitted an offer."},404);
        const updated=await env.DB.prepare("UPDATE service_requests SET selected_provider_id=?,status='matched',updated_at=CURRENT_TIMESTAMP WHERE id=? AND customer_account_id=? AND status='open'").bind(providerId,id,account.id).run();
        if(!updated.meta?.changes) return respond({error:"This request is no longer open."},409);
        await env.DB.prepare("UPDATE providers SET is_available=0,available_until=NULL WHERE id=?").bind(providerId).run();
        return respond({ok:true,message:"Provider selected. You can now contact them to confirm the job."});
      }

      if (path === "/api/booking-requests" && request.method === "POST") {
        const account = await getAccount(request,env.DB);
        if(!account || !["customer","provider"].includes(account.role)) return respond({error:"Create a customer account or sign in before requesting a service."},401);
        if(await rateLimited(env.DB,"booking:"+account.id,20,3600)) return respond({error:"Too many requests. Please try again later."},429);
        const body=await request.json();
        const providerId=Number.parseInt(body.provider_id,10);
        const customerName=String(body.customer_name||account.display_name).trim().slice(0,100);
        const customerPhone=String(body.customer_phone||"").trim().slice(0,60);
        const serviceLocation=String(body.service_location||"").trim().slice(0,300);
        if(!Number.isInteger(providerId)||providerId<1||!customerName||!customerPhone||!serviceLocation) return respond({error:"A valid provider, customer name, phone and service location are required."},400);
        const provider=await env.DB.prepare("SELECT id FROM providers WHERE id=? AND status='active'").bind(providerId).first();
        if(!provider) return respond({error:"Active provider not found."},404);
        const result=await env.DB.prepare("INSERT INTO booking_requests (provider_id,customer_name,customer_phone,customer_email,service_date,service_location,details,status,customer_account_id) VALUES (?,?,?,?,?,?,?,'pending',?)").bind(providerId,customerName,customerPhone,account.email,String(body.service_date||"").trim()||null,serviceLocation,String(body.details||"").trim()||null,account.id).run();
        return respond({ok:true,message:"Booking request submitted.",booking_request_id:result.meta.last_row_id,status:"pending"},201);
      }



      if (path === "/api/admin/stores" && request.method === "GET") {
        const admin=await getAccount(request,env.DB);if(!(await isAdminKey(request,env))&&admin?.role!=="admin")return respond({error:"Super admin access required."},403);
        const rows=await env.DB.prepare("SELECT id,store_name,contact_name,phone,address,district,town,status,upi_id,upi_enabled,upi_verified,upi_qr_image_key,cod_enabled,cod_collection_mode,created_at FROM store_profiles ORDER BY created_at DESC LIMIT 300").all();
        return respond({stores:rows.results||[]});
      }
      if (path === "/api/admin/store-status" && request.method === "POST") {
        const admin=await getAccount(request,env.DB);if(!(await isAdminKey(request,env))&&admin?.role!=="admin")return respond({error:"Super admin access required."},403);
        const body=await request.json(),id=Number(body.store_id),status=String(body.status||"");
        if(!Number.isInteger(id)||id<1||!["active","suspended"].includes(status))return respond({error:"Provide a valid store_id and status (active or suspended)."},400);
        const r=await env.DB.prepare("UPDATE store_profiles SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('pending','active','suspended')").bind(status,id).run();
        if(!r.meta.changes)return respond({error:"Store not found."},404);return respond({ok:true,store_id:id,status});
      }

      // Store Provider: store accounts are linked to an existing customer/provider login.
      if (path === "/api/store/register" && request.method === "POST") {
        const account=await getAccount(request,env.DB);
        if(!account || !["customer","provider"].includes(account.role))return respond({error:"Sign in with a Nearestor customer account first."},401);
        const body=await request.json();
        const storeName=String(body.store_name||"").trim().slice(0,160),contact=String(body.contact_name||account.display_name||"").trim().slice(0,100),phone=String(body.phone||"").trim().slice(0,60),address=String(body.address||"").trim().slice(0,300),district=String(body.district||"").trim().slice(0,100),town=String(body.town||"").trim().slice(0,120),lat=body.latitude==null?null:Number(body.latitude),lng=body.longitude==null?null:Number(body.longitude);
        if(!storeName||!contact||!phone||!address||!district)return respond({error:"Store name, contact name, phone, full address and district are required."},400);
        const exists=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(account.id).first();
        if(exists)return respond({error:"A store is already linked to this account."},409);
        const result=await env.DB.prepare("INSERT INTO store_profiles (account_id,store_name,contact_name,phone,address,district,town,latitude,longitude,status) VALUES (?,?,?,?,?,?,?,?,?, 'pending')").bind(account.id,storeName,contact,phone,address,district,town,Number.isFinite(lat)?lat:null,Number.isFinite(lng)?lng:null).run();
        return respond({ok:true,store_id:result.meta.last_row_id,status:"pending",message:"Store registration submitted for Nearestor review."},201);
      }
      if (path === "/api/store/me" && request.method === "GET") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id,store_name,contact_name,phone,address,district,town,panchayat_id,latitude,longitude,working_hours_json,status,plan_tier,upi_id,upi_qr_image_key,upi_enabled,upi_verified,cod_enabled,cod_collection_mode FROM store_profiles WHERE account_id=?").bind(account.id).first();
        if(!store)return respond({error:"No store is linked to this account."},404);
        return respond({store});
      }
      if (path === "/api/store/profile" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const body=await request.json(),store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(account.id).first();
        if(!store)return respond({error:"Store profile not found."},404);
        const storeName=String(body.store_name||"").trim().slice(0,160),phone=String(body.phone||"").trim().slice(0,60),address=String(body.address||"").trim().slice(0,300),district=String(body.district||"").trim().slice(0,100),town=String(body.town||"").trim().slice(0,120),lat=body.latitude==null?null:Number(body.latitude),lng=body.longitude==null?null:Number(body.longitude),hours=body.working_hours&&typeof body.working_hours==="object"?JSON.stringify(body.working_hours).slice(0,3000):"{}";const panchayatId=Number.parseInt(body.panchayat_id,10),panchayat=await env.DB.prepare("SELECT id FROM delivery_panchayats WHERE id=? AND active=1").bind(panchayatId).first();if(!panchayat)return respond({error:"Select an active store Panchayat."},400);
        if(!storeName||!phone||!address||!district||!town||!Number.isFinite(lat)||!Number.isFinite(lng)||lat===0&&lng===0)return respond({error:"Store name, phone, complete pickup address, district, town/locality and shop map location are required."},400);
        await env.DB.prepare("UPDATE store_profiles SET store_name=?,phone=?,address=?,district=?,town=?,panchayat_id=?,latitude=?,longitude=?,working_hours_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(storeName,phone,address,district,town,panchayatId,Number.isFinite(lat)?lat:null,Number.isFinite(lng)?lng:null,hours,store.id).run();
        return respond({ok:true});
      }
      if (path === "/api/store/categories" && request.method === "GET") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(account.id).first();if(!store)return respond({error:"Store profile not found."},404);
        const rows=await env.DB.prepare("SELECT id,name,description,sort_order,active FROM store_categories WHERE store_id=? ORDER BY sort_order,name").bind(store.id).all();
        return respond({categories:rows.results||[]});
      }
      if (path === "/api/store/categories" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=? AND status='active'").bind(account.id).first();if(!store)return respond({error:"Your store must be approved before you can manage it."},403);
        const body=await request.json(),name=String(body.name||"").trim().slice(0,100),description=String(body.description||"").trim().slice(0,300);
        if(!name)return respond({error:"Enter a category name."},400);
        try{const r=await env.DB.prepare("INSERT INTO store_categories (store_id,name,description) VALUES (?,?,?)").bind(store.id,name,description).run();return respond({ok:true,id:r.meta.last_row_id},201);}catch(e){return respond({error:"That category already exists or could not be saved."},409);}
      }
      if (path === "/api/store/products" && request.method === "GET") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(account.id).first();if(!store)return respond({error:"Store profile not found."},404);
        const rows=await env.DB.prepare("SELECT p.id,p.category_id,p.name,p.description,p.price_inr,p.unit_label,p.available,c.name AS category_name FROM store_products p LEFT JOIN store_categories c ON c.id=p.category_id WHERE p.store_id=? ORDER BY p.created_at DESC").bind(store.id).all();
        return respond({products:rows.results||[]});
      }
      if (path === "/api/store/products" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id,plan_tier FROM store_profiles WHERE account_id=? AND status='active'").bind(account.id).first();if(!store)return respond({error:"Your store must be approved before you can manage it."},403);
        const body=await request.json(),name=String(body.name||"").trim().slice(0,160),description=String(body.description||"").trim().slice(0,1000),price=body.price_inr===""||body.price_inr==null?null:Number(body.price_inr),unit=String(body.unit_label||"").trim().slice(0,40),categoryId=body.category_id?Number(body.category_id):null;
        if(!name||(price!==null&&(!Number.isFinite(price)||price<0||price>10000000)))return respond({error:"Enter a product name and a valid optional price."},400);
        if(body.image_key)return respond({error:"Product images are a Premium feature and are not enabled at launch."},403);
        if(categoryId&&!await env.DB.prepare("SELECT id FROM store_categories WHERE id=? AND store_id=? AND active=1").bind(categoryId,store.id).first())return respond({error:"Choose a category from your store."},400);
        const r=await env.DB.prepare("INSERT INTO store_products (store_id,category_id,name,description,price_inr,unit_label) VALUES (?,?,?,?,?,?)").bind(store.id,categoryId,name,description,price,unit).run();
        return respond({ok:true,id:r.meta.last_row_id},201);
      }
      if (path === "/api/store/products/update" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=? AND status='active'").bind(account.id).first();if(!store)return respond({error:"Your store must be approved before you can manage it."},403);
        const body=await request.json(),id=Number(body.id),name=String(body.name||"").trim().slice(0,160),description=String(body.description||"").trim().slice(0,1000),price=body.price_inr===""||body.price_inr==null?null:Number(body.price_inr);
        if(!Number.isInteger(id)||id<1||!name||(price!==null&&(!Number.isFinite(price)||price<0)))return respond({error:"Enter valid product details."},400);
        const r=await env.DB.prepare("UPDATE store_products SET name=?,description=?,price_inr=?,available=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=?").bind(name,description,price,body.available===false?0:1,id,store.id).run();
        if(!r.meta.changes)return respond({error:"Product not found."},404);return respond({ok:true});
      }
      if (path === "/api/stores" && request.method === "GET") {
        const q=String(url.searchParams.get("q")||"").trim().slice(0,100);
        const term="%"+q.replace(/[!%_]/g,"!$&")+"%";
        const rows=await env.DB.prepare("SELECT id,store_name,phone,address,district,town,latitude,longitude,business_category FROM store_profiles WHERE status='active' AND (?='' OR store_name LIKE ? ESCAPE '!' OR town LIKE ? ESCAPE '!' OR district LIKE ? ESCAPE '!') ORDER BY store_name LIMIT 100").bind(q,term,term,term).all();
        return respond({stores:rows.results||[]});
      }
      if (path.startsWith("/api/stores/") && request.method === "GET" && /^[/]api[/]stores[/][0-9]+$/.test(path)) {
        const id=Number(path.split("/").pop()),store=await env.DB.prepare("SELECT id,store_name,phone,address,district,town,working_hours_json,upi_id,upi_enabled,upi_verified,cod_enabled,cod_collection_mode FROM store_profiles WHERE id=? AND status='active'").bind(id).first();
        if(!store)return respond({error:"Store not found."},404);
        const [categories,products,reviews]=await Promise.all([
          env.DB.prepare("SELECT id,name,description FROM store_categories WHERE store_id=? AND active=1 ORDER BY sort_order,name").bind(id).all(),
          env.DB.prepare("SELECT id,category_id,name,description,price_inr,unit_label FROM store_products WHERE store_id=? AND available=1 ORDER BY name").bind(id).all(),
          env.DB.prepare("SELECT reviewer_name,rating,review_text,store_reply,created_at FROM store_reviews WHERE store_id=? AND status='published' ORDER BY created_at DESC LIMIT 50").bind(id).all()
        ]);
        return respond({store,categories:categories.results||[],products:products.results||[],reviews:reviews.results||[]});
      }
      if (path === "/api/store/order-intents" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account || !["customer","provider"].includes(account.role))return respond({error:"Sign in to place a store order."},401);
        const body=await request.json(),storeId=Number(body.store_id),name=String(body.customer_name||account.display_name).trim().slice(0,100),phone=String(body.customer_phone||"").trim().slice(0,60),addressId=Number(body.delivery_address_id);
        if(body.delivery_address_confirmed!==true)return respond({error:"Please review and confirm the delivery address before placing the order."},400);
        if(!Number.isInteger(addressId)||addressId<1)return respond({error:"Select a delivery address."},400);
        const deliveryAddress=await env.DB.prepare("SELECT id,recipient_name,phone,address_line,building,floor,unit,locality,landmark,latitude,longitude FROM customer_addresses WHERE id=? AND account_id=?").bind(addressId,account.id).first();
        if(!deliveryAddress)return respond({error:"Selected delivery address was not found. Please choose a saved address."},404);
        const items=Array.isArray(body.items)?body.items:[];
        if(!Number.isInteger(storeId)||storeId<1||!name||!phone||!items.length||items.length>100)return respond({error:"Choose products and enter customer contact details."},400);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE id=? AND status='active'").bind(storeId).first();if(!store)return respond({error:"Store is not available."},404);
        const clean=[];for(const item of items){const productId=Number(item.product_id),qty=Number(item.quantity);if(!Number.isInteger(productId)||productId<1||!Number.isInteger(qty)||qty<1||qty>100)return respond({error:"Invalid product or quantity in cart."},400);const product=await env.DB.prepare("SELECT id,name,price_inr FROM store_products WHERE id=? AND store_id=? AND available=1").bind(productId,storeId).first();if(!product)return respond({error:"A product in your cart is no longer available."},409);clean.push({product_id:product.id,name:product.name,quantity:qty,price:product.price_inr});}
        const summary=clean.map(x=>x.name+" × "+x.quantity).join(", ").slice(0,1000),qty=clean.reduce((n,x)=>n+x.quantity,0),quoted=clean.every(x=>x.price!==null)?clean.reduce((n,x)=>n+Number(x.price)*x.quantity,0):null;
        const addressText=[deliveryAddress.address_line,deliveryAddress.building,deliveryAddress.floor,deliveryAddress.unit,deliveryAddress.locality,deliveryAddress.landmark].filter(Boolean).join(", ");
        const r=await env.DB.prepare("INSERT INTO store_order_intents (store_id,customer_account_id,customer_name,customer_phone,product_summary,quantity,quoted_product_total_inr,delivery_address_id,delivery_address_text,delivery_latitude,delivery_longitude) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(storeId,account.id,name,phone,summary,qty,quoted,deliveryAddress.id,addressText,deliveryAddress.latitude,deliveryAddress.longitude).run();
        const orderId=r.meta.last_row_id,statements=clean.map(x=>env.DB.prepare("INSERT INTO store_order_items (order_id,product_id,product_name,quantity,quoted_unit_price_inr) VALUES (?,?,?,?,?)").bind(orderId,x.product_id,x.name,x.quantity,x.price));
        if(statements.length)await env.DB.batch(statements);
        return respond({ok:true,order_id:orderId,message:"Your cart has been sent to the shop for confirmation."},201);
      }

      if (path === "/api/store/orders" && request.method === "GET") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(account.id).first();if(!store)return respond({error:"Store profile not found."},404);
        const rows=await env.DB.prepare("SELECT o.id,o.customer_account_id,o.customer_name,o.customer_phone,o.product_summary,o.quantity,o.quoted_product_total_inr,o.agreed_unit_price_inr,o.agreed_product_total_inr,o.product_payment_method,o.product_payment_status,o.product_payment_utr,o.delivery_charge_payer,o.delivery_fee_inr,o.status,o.stock_arrangement_days,o.stock_expected_date,o.stock_customer_response,o.delivery_request_id,o.delivery_address_id,o.delivery_address_text,o.delivery_latitude,o.delivery_longitude,o.created_at,s.store_name,s.address AS store_address,s.town AS store_town,s.district AS store_district,s.latitude AS store_latitude,s.longitude AS store_longitude FROM store_order_intents o JOIN store_profiles s ON s.id=o.store_id WHERE o.store_id=? ORDER BY o.created_at DESC LIMIT 100").bind(store.id).all();
        const ids=(rows.results||[]).map(x=>x.id),items=ids.length?await env.DB.prepare("SELECT id,order_id,product_id,product_name,quantity,quoted_unit_price_inr,agreed_unit_price_inr,line_total_inr FROM store_order_items WHERE order_id IN ("+ids.map(()=>"?").join(",")+") ORDER BY id").bind(...ids).all():{results:[]};
        return respond({orders:(rows.results||[]).map(o=>({...o,items:(items.results||[]).filter(i=>i.order_id===o.id)}))});
      }
      if (path === "/api/store/arrange-delivery" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=? AND status='active'").bind(account.id).first();if(!store)return respond({error:"Approved store account required."},403);
        const body=await request.json(),id=Number(body.order_id);if(!Number.isInteger(id)||id<1)return respond({error:"Invalid store order."},400);
        const owned=await env.DB.prepare("SELECT id,status,delivery_request_id FROM store_order_intents WHERE id=? AND store_id=?").bind(id,store.id).first();
        if(!owned)return respond({error:"Store order not found."},404);
        if(owned.delivery_request_id)return respond({ok:true,already_created:true,request_id:owned.delivery_request_id});
        if(owned.status!=="ready_for_pickup")return respond({error:"Mark the order ready for pickup before arranging delivery."},409);
        const result=await createAutomaticStoreOrderDelivery(env,id,account.id);
        if(!result.created)return respond({error:"Delivery could not be booked automatically. Details: "+String(result.reason||"unknown_reason")+(result.diagnostic?" — "+String(result.diagnostic):""),reason:result.reason},409);
        return respond({ok:true,...result});
      }
      if (path === "/api/store/order-status" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=? AND status='active'").bind(account.id).first();if(!store)return respond({error:"Store not found or not approved."},403);
        const body=await request.json(),id=Number(body.id),status=String(body.status||"");
        if(!Number.isInteger(id)||!["confirmed","ready_for_pickup","cancelled","stock_out_arranging"].includes(status))return respond({error:"Choose a valid order status."},400);if(status==="stock_out_arranging"){const days=Number(body.arrangement_days);if(!Number.isInteger(days)||days<1||days>10)return respond({error:"Choose an expected stock-arrangement period from 1 to 10 days."},400);const order=await env.DB.prepare("SELECT customer_account_id,status FROM store_order_intents WHERE id=? AND store_id=?").bind(id,store.id).first();if(!order||order.status!=="awaiting_shop_confirmation")return respond({error:"This order is no longer awaiting shop confirmation."},409);const date=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());const expected=new Date(date+"T00:00:00+05:30");expected.setDate(expected.getDate()+days);const expectedDate=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(expected);await env.DB.prepare("UPDATE store_order_intents SET status='stock_arranging',stock_arrangement_days=?,stock_expected_date=?,stock_customer_response='pending',stock_reminder_sent_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=? AND status='awaiting_shop_confirmation'").bind(days,expectedDate,id,store.id).run();await env.DB.prepare("INSERT INTO notifications(account_id,kind,ref_id,status,link) VALUES (?,'store_stock_arranged',?,'pending','/orders.html')").bind(order.customer_account_id,id).run();return respond({ok:true,expected_date:expectedDate,days});}
        let unitPrice=null,total=null,itemPrices=[];
        const currentOrder=(status==="confirmed"||status==="ready_for_pickup")?await env.DB.prepare("SELECT quantity,status,stock_customer_response FROM store_order_intents WHERE id=? AND store_id=?").bind(id,store.id).first():null;
        if(status==="confirmed"||status==="ready_for_pickup"){
          const requested=Array.isArray(body.items)?body.items:[];
          if(requested.length){const existing=await env.DB.prepare("SELECT id,quantity FROM store_order_items WHERE order_id=?").bind(id).all();if(!existing.results?.length||requested.length!==existing.results.length)return respond({error:"Order items changed. Refresh and try again."},409);let sum=0;for(const item of requested){const itemId=Number(item.id),price=Number(item.unit_price_inr),row=existing.results.find(x=>x.id===itemId);if(!row||!Number.isFinite(price)||price<0)return respond({error:"Enter a valid price for every item."},400);sum+=price*Number(row.quantity);itemPrices.push({id:itemId,price,quantity:Number(row.quantity)});}total=Math.round(sum*100)/100;
          }else{unitPrice=body.unit_price_inr==null?null:Number(body.unit_price_inr);total=currentOrder&&unitPrice!==null?Math.round(unitPrice*Number(currentOrder.quantity)*100)/100:null;if(unitPrice===null||!Number.isFinite(unitPrice)||unitPrice<0)return respond({error:"Enter a valid per-item price."},400);}
          if(!currentOrder||!Number.isFinite(total))return respond({error:"Order not found or invalid total."},400);
        }
        if(status==="ready_for_pickup"&&currentOrder?.status==="stock_arranging"&&currentOrder.stock_customer_response!=="agreed")return respond({error:"The customer must agree to the stock arrangement before pickup readiness."},409);
        const r=status==="confirmed"
          ?await env.DB.prepare("UPDATE store_order_intents SET status=?,agreed_unit_price_inr=?,agreed_product_total_inr=?,product_payment_method='cod',product_payment_status='cod_selected',updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=? AND status IN ('awaiting_shop_confirmation','confirmed','stock_arranging')").bind(status,unitPrice,total,id,store.id).run()
          :status==="ready_for_pickup"
            ?await env.DB.prepare("UPDATE store_order_intents SET status='ready_for_pickup',agreed_unit_price_inr=?,agreed_product_total_inr=?,product_payment_method='cod',product_payment_status='cod_selected',updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=? AND status IN ('confirmed','stock_arranging')").bind(unitPrice,total,id,store.id).run()
            :await env.DB.prepare("UPDATE store_order_intents SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=? AND status IN ('awaiting_shop_confirmation','confirmed','ready_for_pickup','stock_arranging')").bind(status,id,store.id).run();
        if(!r.meta.changes)return respond({error:"Order request not found or payment requirements are not satisfied."},404);
        if((status==="confirmed"||status==="ready_for_pickup")&&itemPrices.length)await env.DB.batch(itemPrices.map(x=>env.DB.prepare("UPDATE store_order_items SET agreed_unit_price_inr=?,line_total_inr=? WHERE id=? AND order_id=?").bind(x.price,Math.round(x.price*x.quantity*100)/100,x.id,id)));
        if(status==="ready_for_pickup"){const order=await env.DB.prepare("SELECT customer_account_id FROM store_order_intents WHERE id=? AND store_id=?").bind(id,store.id).first();if(order?.customer_account_id)await env.DB.prepare("INSERT INTO notifications(account_id,kind,ref_id,status,link) VALUES (?,'store_ready_for_pickup',?,'pending','/orders.html')").bind(order.customer_account_id,id).run();const automaticDelivery=await createAutomaticStoreOrderDelivery(env,id,account.id);return respond({ok:true,product_total_inr:total,payment_method:"cod",automatic_delivery:automaticDelivery});}
      }
      if (path === "/api/store/reviews" && request.method === "GET") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(account.id).first();if(!store)return respond({error:"Store profile not found."},404);
        const rows=await env.DB.prepare("SELECT id,reviewer_name,rating,review_text,store_reply,created_at FROM store_reviews WHERE store_id=? ORDER BY created_at DESC LIMIT 100").bind(store.id).all();
        return respond({reviews:rows.results||[]});
      }
      if (path === "/api/store/review-reply" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(account.id).first();if(!store)return respond({error:"Store profile not found."},404);
        const body=await request.json(),id=Number(body.id),reply=String(body.reply||"").trim().slice(0,1000);
        if(!Number.isInteger(id)||id<1||!reply)return respond({error:"Enter a review reply."},400);
        const r=await env.DB.prepare("UPDATE store_reviews SET store_reply=? WHERE id=? AND store_id=?").bind(reply,id,store.id).run();
        if(!r.meta.changes)return respond({error:"Review not found."},404);return respond({ok:true});
      }


      if (path === "/api/store/payment-qr" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        if(!env.IMAGES)return respond({error:"Image storage is not configured."},503);
        const store=await env.DB.prepare("SELECT id,upi_qr_image_key FROM store_profiles WHERE account_id=? AND status='active'").bind(account.id).first();
        if(!store)return respond({error:"Approved store account required."},403);
        const body=await request.json(),value=String(body.data_url||""),match=value.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i);
        if(!match)return respond({error:"Upload a JPG, PNG or WebP UPI QR image."},400);
        const binary=atob(match[2]);if(binary.length>200*1024)return respond({error:"The compressed QR image must be 200 KB or smaller."},400);
        const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
        const contentType=match[1].toLowerCase()==="jpg"?"image/jpeg":"image/"+match[1].toLowerCase();
        const key="stores/"+store.id+"/payment-qr/"+crypto.randomUUID()+"."+match[1].toLowerCase();
        await env.IMAGES.put(key,bytes,{httpMetadata:{contentType}});
        await env.DB.prepare("UPDATE store_profiles SET upi_qr_image_key=?,upi_verified=0,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(key,store.id).run();
        if(store.upi_qr_image_key)await env.IMAGES.delete(store.upi_qr_image_key);
        return respond({ok:true,message:"UPI QR uploaded. Nearestor admin verification is required before customers can use it."});
      }
      if (path === "/api/store/payment-qr" && request.method === "GET") {
        const id=Number(url.searchParams.get("store_id"));
        if(!Number.isInteger(id)||id<1)return respond({error:"Invalid store."},400);
        const store=await env.DB.prepare("SELECT upi_qr_image_key FROM store_profiles WHERE id=? AND status='active' AND upi_enabled=1 AND upi_verified=1").bind(id).first();
        if(!store?.upi_qr_image_key||!env.IMAGES)return respond({error:"Verified UPI QR is unavailable."},404);
        const object=await env.IMAGES.get(store.upi_qr_image_key);if(!object)return respond({error:"UPI QR image not found."},404);
        return new Response(object.body,{headers:{"Content-Type":object.httpMetadata?.contentType||"image/jpeg","Cache-Control":"public, max-age=300","Access-Control-Allow-Origin":"*"}});
      }
      if (path === "/api/admin/store-payment-qr" && request.method === "GET") {
        const admin=await getAccount(request,env.DB);if(!(await isAdminKey(request,env))&&admin?.role!=="admin")return respond({error:"Super admin access required."},403);
        const id=Number(url.searchParams.get("store_id"));if(!Number.isInteger(id)||id<1)return respond({error:"Invalid store."},400);
        const store=await env.DB.prepare("SELECT upi_qr_image_key FROM store_profiles WHERE id=?").bind(id).first();
        if(!store?.upi_qr_image_key||!env.IMAGES)return respond({error:"UPI QR image unavailable."},404);
        const object=await env.IMAGES.get(store.upi_qr_image_key);if(!object)return respond({error:"UPI QR image not found."},404);
        return new Response(object.body,{headers:{"Content-Type":object.httpMetadata?.contentType||"image/jpeg","Cache-Control":"no-store","Access-Control-Allow-Origin":"*"}});
      }
      if (path === "/api/admin/store-upi-verify" && request.method === "POST") {
        const admin=await getAccount(request,env.DB);if(!(await isAdminKey(request,env))&&admin?.role!=="admin")return respond({error:"Super admin access required."},403);
        const body=await request.json(),id=Number(body.store_id),verified=body.verified===true;
        if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid store."},400);
        const r=await env.DB.prepare("UPDATE store_profiles SET upi_verified=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND upi_enabled=1 AND upi_id<>'' AND upi_qr_image_key IS NOT NULL").bind(verified?1:0,id).run();
        if(!r.meta.changes)return respond({error:"Store UPI ID and QR image must be submitted before verification."},409);
        return respond({ok:true,verified});
      }

      // Store payment settings: UPI details are shown to customers; activation remains admin-verifiable.
      if (path === "/api/store/payment-settings" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(account.id).first();if(!store)return respond({error:"Store profile not found."},404);
        const body=await request.json(),upiId=String(body.upi_id||"").trim().slice(0,120),upiEnabled=body.upi_enabled===true,codEnabled=body.cod_enabled!==false,mode=String(body.cod_collection_mode||"delivery_person");
        if(upiEnabled&&!/^[A-Za-z0-9._-]{2,100}@[A-Za-z0-9.-]{2,60}$/.test(upiId))return respond({error:"Enter a valid UPI ID before enabling UPI payments."},400);
        if(!["delivery_person","shop_direct"].includes(mode))return respond({error:"Choose a valid COD collection arrangement."},400);
        await env.DB.prepare("UPDATE store_profiles SET upi_id=?,upi_enabled=?,upi_verified=0,cod_enabled=?,cod_collection_mode=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(upiId,upiEnabled?1:0,codEnabled?1:0,mode,store.id).run();
        return respond({ok:true,message:"Store payment settings saved. UPI activation is subject to admin verification."});
      }
      // Customer submits UPI reference or selects COD. The shop alone confirms UPI receipt.
      if (path === "/api/store/my-orders" && request.method === "GET") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const rows=await env.DB.prepare("SELECT o.id,o.store_id,o.product_summary,o.quantity,o.status,o.stock_arrangement_days,o.stock_expected_date,o.stock_customer_response,o.agreed_product_total_inr,o.product_payment_method,o.product_payment_status,o.product_payment_utr,o.delivery_charge_payer,o.delivery_fee_inr,o.delivery_request_id,o.delivery_address_id,o.delivery_address_text,o.delivery_latitude,o.delivery_longitude,o.customer_name,o.customer_phone,o.created_at,s.store_name,s.phone,s.address AS store_address,s.town AS store_town,s.district AS store_district,s.latitude AS store_latitude,s.longitude AS store_longitude,s.upi_id,s.upi_enabled,s.upi_verified,s.cod_enabled,s.cod_collection_mode FROM store_order_intents o JOIN store_profiles s ON s.id=o.store_id WHERE o.customer_account_id=? ORDER BY o.created_at DESC LIMIT 100").bind(account.id).all();
        const ids=(rows.results||[]).map(x=>x.id),items=ids.length?await env.DB.prepare("SELECT id,order_id,product_id,product_name,quantity,quoted_unit_price_inr,agreed_unit_price_inr,line_total_inr FROM store_order_items WHERE order_id IN ("+ids.map(()=>"?").join(",")+") ORDER BY id").bind(...ids).all():{results:[]};
        return respond({orders:(rows.results||[]).map(o=>({...o,items:(items.results||[]).filter(i=>i.order_id===o.id)}))});
      }
      if (path === "/api/store/order-stock-response" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const body=await request.json(),id=Number(body.order_id),choice=String(body.choice||"");if(!Number.isInteger(id)||!["agree","cancel"].includes(choice))return respond({error:"Choose agree or cancel for this order."},400);
        const order=await env.DB.prepare("SELECT id,store_id,status,stock_customer_response FROM store_order_intents WHERE id=? AND customer_account_id=?").bind(id,account.id).first();if(!order)return respond({error:"Order not found."},404);if(order.status!=="stock_arranging"||order.stock_customer_response!=="pending")return respond({error:"This stock arrangement is no longer awaiting your response."},409);
        const next=choice==="agree"?"agreed":"cancelled";const status=choice==="agree"?"stock_arranging":"cancelled";const changed=await env.DB.prepare("UPDATE store_order_intents SET stock_customer_response=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND customer_account_id=? AND status='stock_arranging' AND stock_customer_response='pending'").bind(next,status,id,account.id).run();if(!changed.meta.changes)return respond({error:"The order has already been updated."},409);
        const store=await env.DB.prepare("SELECT account_id FROM store_profiles WHERE id=?").bind(order.store_id).first();if(store?.account_id)await env.DB.prepare("INSERT INTO notifications(account_id,kind,ref_id,status,link) VALUES (?,'store_stock_customer_response',?,?, '/store/dashboard/')").bind(store.account_id,id,next).run();return respond({ok:true,status,stock_customer_response:next});
      }
      if (path === "/api/store/order-payment" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const body=await request.json(),id=Number(body.order_id),action=String(body.action||"");
        if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid store order."},400);
        const order=await env.DB.prepare("SELECT o.id,o.customer_account_id,o.store_id,o.status,o.agreed_product_total_inr,s.upi_enabled,s.upi_verified,s.cod_enabled,s.cod_collection_mode FROM store_order_intents o JOIN store_profiles s ON s.id=o.store_id WHERE o.id=?").bind(id).first();
        if(!order)return respond({error:"Store order not found."},404);
        if(order.customer_account_id===account.id){
          if(order.status!=="confirmed"&&order.status!=="ready_for_pickup")return respond({error:"Wait for the shop to confirm the product request and final amount."},409);
          if(action==="start_upi"){
            return respond({error:"Product payments are currently Cash on Delivery only."},409);
            if(!Number(order.upi_enabled)||!Number(order.upi_verified))return respond({error:"This shop's UPI details have not been verified by Nearestor yet."},409);
            await env.DB.prepare("UPDATE store_order_intents SET product_payment_method='upi',product_payment_status='awaiting_payment',updated_at=CURRENT_TIMESTAMP WHERE id=? AND customer_account_id=?").bind(id,account.id).run();
            return respond({ok:true,message:"Scan the shop's verified UPI QR, pay directly to the shop and submit the UTR."});
          }
          if(action==="submit_upi"){
            return respond({error:"Product payments are currently Cash on Delivery only."},409);
            const utr=String(body.utr||"").trim().slice(0,80);
            if(!Number(order.upi_enabled)||!Number(order.upi_verified))return respond({error:"This shop's UPI details have not been verified by Nearestor yet."},409);
            if(!utr||utr.length<6)return respond({error:"Enter the UPI transaction reference/UTR."},400);
            await env.DB.prepare("UPDATE store_order_intents SET product_payment_method='upi',product_payment_status='payment_submitted',product_payment_utr=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND customer_account_id=?").bind(utr,id,account.id).run();
            return respond({ok:true,message:"UPI reference submitted. The shop must verify receipt before delivery can proceed."});
          }
          if(action==="choose_cod"){
            if(!Number(order.cod_enabled))return respond({error:"This shop does not accept Cash on Delivery."},409);
            await env.DB.prepare("UPDATE store_order_intents SET product_payment_method='cod',product_payment_status='cod_selected',updated_at=CURRENT_TIMESTAMP WHERE id=? AND customer_account_id=?").bind(id,account.id).run();
            return respond({ok:true,cod_collection_mode:order.cod_collection_mode,message:"Cash on Delivery selected. Delivery can be booked after the shop confirms the order."});
          }
          return respond({error:"Unsupported customer payment action."},400);
        }
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=? AND id=? AND status='active'").bind(account.id,order.store_id).first();
        if(!store)return respond({error:"Only the approved shop can confirm this payment."},403);
        if(action==="confirm_upi"){
          const r=await env.DB.prepare("UPDATE store_order_intents SET product_payment_status='payment_confirmed',product_payment_confirmed_by=?,product_payment_confirmed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=? AND product_payment_method='upi' AND product_payment_status='payment_submitted'").bind(account.id,id,store.id).run();
          if(!r.meta.changes)return respond({error:"No submitted UPI payment is awaiting confirmation."},409);
          return respond({ok:true,message:"UPI payment marked as received by the shop."});
        }
        return respond({error:"Unsupported shop payment action."},400);
      }
      // Delivery partner controls its own per-order delivery-person payout.
      if (path === "/api/delivery/store-payout-rate" && request.method === "PUT") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only a delivery partner owner or manager can set team payout rates."},403);
        const body=await request.json(),amount=Number(body.payout_inr);
        if(!Number.isFinite(amount)||amount<0||amount>100000)return respond({error:"Enter a valid non-negative payout amount."},400);
        await env.DB.prepare("INSERT INTO delivery_partner_store_payout_rates (partner_id,payout_inr,active,updated_by_account_id,updated_at) VALUES (?,?,1,?,CURRENT_TIMESTAMP) ON CONFLICT(partner_id) DO UPDATE SET payout_inr=excluded.payout_inr,active=1,updated_by_account_id=excluded.updated_by_account_id,updated_at=CURRENT_TIMESTAMP").bind(access.membership.partner_id,amount,access.account.id).run();
        return respond({ok:true,payout_inr:amount,message:"Store-delivery team payout rate saved. New settlements will use this rate."});
      }
      if (path === "/api/delivery/store-payout-rate" && request.method === "GET") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        const rate=await env.DB.prepare("SELECT payout_inr,active,updated_at FROM delivery_partner_store_payout_rates WHERE partner_id=?").bind(access.membership.partner_id).first();
        return respond({payout_rate:rate||null});
      }
      if (path === "/api/store/settlements/confirm-cash" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const body=await request.json(),id=Number(body.settlement_id);
        if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid settlement."},400);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=? AND status='active'").bind(account.id).first();if(!store)return respond({error:"Approved store account required."},403);
        const r=await env.DB.prepare("UPDATE delivery_settlements SET product_payment_status='cod_collected',store_settled_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=? AND product_payment_method='cod' AND store_settled_at IS NULL AND ((cod_collection_mode='delivery_person' AND product_payment_status='cod_collected') OR (cod_collection_mode='shop_direct' AND product_payment_status='cod_selected' AND EXISTS (SELECT 1 FROM delivery_requests r WHERE r.id=delivery_settlements.delivery_request_id AND r.status='delivered')))").bind(id,store.id).run();
        if(!r.meta.changes)return respond({error:"No COD cash handover is awaiting shop confirmation."},409);
        await env.DB.prepare("INSERT INTO delivery_settlement_events (settlement_id,actor_account_id,event_type,amount_inr,note) VALUES (?,?, 'shop_cash_received', (SELECT product_total_inr FROM delivery_settlements WHERE id=?), 'Shop confirmed receipt of COD product cash.')").bind(id,account.id,id).run();
        await env.DB.prepare("UPDATE delivery_settlements SET settlement_status='completed' WHERE id=? AND delivery_fee_status='collected' AND partner_settled_at IS NOT NULL AND delivery_person_paid_at IS NOT NULL AND (product_payment_method='upi' OR store_settled_at IS NOT NULL)").bind(id).run();
        return respond({ok:true,message:"Shop receipt of COD product cash recorded."});
      }
      if (path === "/api/store/settlements" && request.method === "GET") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const store=await env.DB.prepare("SELECT id FROM store_profiles WHERE account_id=?").bind(account.id).first();if(!store)return respond({error:"Store profile not found."},404);
        const rows=await env.DB.prepare("SELECT s.*,r.status AS delivery_status FROM delivery_settlements s JOIN delivery_requests r ON r.id=s.delivery_request_id WHERE s.store_id=? ORDER BY s.created_at DESC LIMIT 200").bind(store.id).all();
        return respond({settlements:rows.results||[]});
      }
      if (path === "/api/delivery/settlements/collect-delivery-fee" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const body=await request.json(),id=Number(body.settlement_id);
        if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid settlement."},400);
        const membership=await env.DB.prepare("SELECT partner_id FROM delivery_partner_users WHERE account_id=? AND status='active' AND role='delivery_person' LIMIT 1").bind(account.id).first();
        if(!membership)return respond({error:"Active delivery-person access required."},403);
        const r=await env.DB.prepare("UPDATE delivery_settlements SET delivery_fee_status='collected',delivery_fee_collected_by=?,delivery_fee_collected_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND delivery_person_account_id=? AND delivery_charge_payer='customer' AND delivery_fee_status='pending' AND EXISTS (SELECT 1 FROM delivery_requests r WHERE r.id=delivery_settlements.delivery_request_id AND r.status='delivered')").bind(account.id,id,membership.partner_id,account.id).run();
        if(!r.meta.changes)return respond({error:"Delivery fee is not assigned to you or has already been recorded."},409);
        await env.DB.prepare("INSERT INTO delivery_settlement_events (settlement_id,actor_account_id,event_type,amount_inr,note) VALUES (?,?, 'delivery_fee_collected', (SELECT delivery_fee_inr FROM delivery_settlements WHERE id=?), 'Delivery person recorded delivery-fee collection.')").bind(id,account.id,id).run();
        await env.DB.prepare("UPDATE delivery_settlements SET settlement_status='completed' WHERE id=? AND delivery_fee_status='collected' AND partner_settled_at IS NOT NULL AND delivery_person_paid_at IS NOT NULL AND (product_payment_method='upi' OR store_settled_at IS NOT NULL)").bind(id).run();
        return respond({ok:true,message:"Delivery-fee collection recorded."});
      }
      if (path === "/api/delivery/settlements/pay-person" && request.method === "POST") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only a partner owner or manager can record team payouts."},403);
        const body=await request.json(),id=Number(body.settlement_id);
        if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid settlement."},400);
        const r=await env.DB.prepare("UPDATE delivery_settlements SET delivery_person_paid_at=CURRENT_TIMESTAMP,delivery_person_paid_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND delivery_person_account_id IS NOT NULL AND delivery_person_paid_at IS NULL AND EXISTS (SELECT 1 FROM delivery_requests r WHERE r.id=delivery_settlements.delivery_request_id AND r.status='delivered')").bind(access.account.id,id,access.membership.partner_id).run();
        if(!r.meta.changes)return respond({error:"The delivery must be completed and assigned to a person before payout can be recorded."},409);
        await env.DB.prepare("INSERT INTO delivery_settlement_events (settlement_id,actor_account_id,event_type,amount_inr,note) VALUES (?,?, 'delivery_person_paid', (SELECT delivery_person_payout_inr FROM delivery_settlements WHERE id=?), 'Partner recorded payment of the delivery-person payout.')").bind(id,access.account.id,id).run();
        await env.DB.prepare("UPDATE delivery_settlements SET settlement_status='completed' WHERE id=? AND delivery_fee_status='collected' AND partner_settled_at IS NOT NULL AND delivery_person_paid_at IS NOT NULL AND (product_payment_method='upi' OR store_settled_at IS NOT NULL)").bind(id).run();
        return respond({ok:true,message:"Delivery-person payout recorded."});
      }
      if (path === "/api/delivery/settlements/mark-shop-fee-received" && request.method === "POST") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only a partner owner or manager can record shop fee receipt."},403);
        const body=await request.json(),id=Number(body.settlement_id);
        if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid settlement."},400);
        const r=await env.DB.prepare("UPDATE delivery_settlements SET delivery_fee_status='collected',partner_settled_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND delivery_charge_payer='shop' AND delivery_fee_status='pending'").bind(id,access.membership.partner_id).run();
        if(!r.meta.changes)return respond({error:"This shop-paid delivery fee is not awaiting receipt."},409);
        await env.DB.prepare("INSERT INTO delivery_settlement_events (settlement_id,actor_account_id,event_type,amount_inr,note) VALUES (?,?, 'shop_delivery_fee_received', (SELECT delivery_fee_inr FROM delivery_settlements WHERE id=?), 'Partner recorded receipt of delivery fee from the shop.')").bind(id,access.account.id,id).run();
        await env.DB.prepare("UPDATE delivery_settlements SET settlement_status='completed' WHERE id=? AND delivery_fee_status='collected' AND partner_settled_at IS NOT NULL AND delivery_person_paid_at IS NOT NULL AND (product_payment_method='upi' OR store_settled_at IS NOT NULL)").bind(id).run();
        return respond({ok:true,message:"Shop delivery-fee receipt recorded."});
      }
      if (path === "/api/delivery/settlements/partner-settle" && request.method === "POST") {
        const access=await getDeliveryMembership(request,env.DB);
        if(access.error)return respond({error:access.error},access.status);
        if(!["owner","manager"].includes(access.membership.role))return respond({error:"Only a partner owner or manager can record partner settlement."},403);
        const body=await request.json(),id=Number(body.settlement_id);
        if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid settlement."},400);
        const r=await env.DB.prepare("UPDATE delivery_settlements SET partner_settled_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND partner_settled_at IS NULL AND delivery_fee_status='collected'").bind(id,access.membership.partner_id).run();
        if(!r.meta.changes)return respond({error:"This settlement is not ready for partner settlement."},409);
        await env.DB.prepare("INSERT INTO delivery_settlement_events (settlement_id,actor_account_id,event_type,amount_inr,note) VALUES (?,?, 'partner_settled', (SELECT delivery_partner_due_inr FROM delivery_settlements WHERE id=?), 'Partner settlement recorded.')").bind(id,access.account.id,id).run();
        await env.DB.prepare("UPDATE delivery_settlements SET settlement_status='completed' WHERE id=? AND delivery_fee_status='collected' AND partner_settled_at IS NOT NULL AND delivery_person_paid_at IS NOT NULL AND (product_payment_method='upi' OR store_settled_at IS NOT NULL)").bind(id).run();
        return respond({ok:true,message:"Partner settlement recorded."});
      }
      // Partner, delivery-person and super-admin settlement views share the same immutable ledger.
      if (path === "/api/delivery/settlements" && request.method === "GET") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const isAdmin=account.role==="admin"||await isAdminKey(request,env);
        const membership=await env.DB.prepare("SELECT partner_id,role FROM delivery_partner_users WHERE account_id=? AND status='active' LIMIT 1").bind(account.id).first();
        const person=membership?.role==="delivery_person";
        if(!isAdmin&&!membership)return respond({error:"Delivery settlement access required."},403);
        const where=isAdmin?"1=1":person?"s.delivery_person_account_id=?":"s.partner_id=?";
        const bind=isAdmin?[]:[person?account.id:membership.partner_id];
        const rows=await env.DB.prepare("SELECT s.*,sp.store_name,dp.company_name,COALESCE(ua.display_name,'') AS delivery_person_name,r.status AS delivery_status FROM delivery_settlements s JOIN delivery_requests r ON r.id=s.delivery_request_id JOIN store_profiles sp ON sp.id=s.store_id JOIN delivery_partners dp ON dp.id=s.partner_id LEFT JOIN user_accounts ua ON ua.id=s.delivery_person_account_id WHERE "+where+" ORDER BY s.created_at DESC LIMIT 200").bind(...bind).all();
        return respond({settlements:rows.results||[]});
      }
      if (path === "/api/delivery/settlements/collect-cod" && request.method === "POST") {
        const account=await getAccount(request,env.DB);if(!account)return respond({error:"Sign in first."},401);
        const body=await request.json(),id=Number(body.settlement_id);
        if(!Number.isInteger(id)||id<1)return respond({error:"Choose a valid settlement."},400);
        const membership=await env.DB.prepare("SELECT partner_id,role FROM delivery_partner_users WHERE account_id=? AND status='active' AND role='delivery_person' LIMIT 1").bind(account.id).first();
        if(!membership)return respond({error:"Active delivery-person access required."},403);
        const method=String(body.collection_method||"").toLowerCase();
        if(!["cash","upi"].includes(method))return respond({error:"Choose Cash or UPI as the collection method."},400);
        const r=await env.DB.prepare("UPDATE delivery_settlements SET product_payment_status='cod_collected',product_cash_collected_by=?,product_cash_collected_at=CURRENT_TIMESTAMP,cod_collection_method=?,cod_total_collected_inr=product_total_inr+CASE WHEN delivery_charge_payer='customer' THEN delivery_fee_inr ELSE 0 END,cod_collected_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND partner_id=? AND delivery_person_account_id=? AND cod_collection_mode='delivery_person' AND product_payment_method='cod' AND product_payment_status='cod_selected' AND cod_collection_method IS NULL AND EXISTS (SELECT 1 FROM delivery_requests r WHERE r.id=delivery_settlements.delivery_request_id AND r.status='out_for_delivery')").bind(account.id,method,id,membership.partner_id,account.id).run();
        if(!r.meta.changes)return respond({error:"This COD collection is not assigned to you, is not out for delivery, or has already been recorded."},409);
        await env.DB.prepare("UPDATE delivery_settlements SET delivery_fee_status=CASE WHEN delivery_charge_payer='customer' THEN 'collected' ELSE delivery_fee_status END,delivery_fee_collected_by=CASE WHEN delivery_charge_payer='customer' THEN ? ELSE delivery_fee_collected_by END,delivery_fee_collected_at=CASE WHEN delivery_charge_payer='customer' THEN CURRENT_TIMESTAMP ELSE delivery_fee_collected_at END WHERE id=?").bind(account.id,id).run();
        await env.DB.prepare("INSERT INTO delivery_settlement_events (settlement_id,actor_account_id,event_type,amount_inr,note) VALUES (?,?, 'cod_full_collection_recorded', (SELECT cod_total_collected_inr FROM delivery_settlements WHERE id=?), ?)").bind(id,account.id,id,"Full customer COD collection recorded by delivery person using "+method.toUpperCase()+".").run();
        return respond({ok:true,message:"Full COD collection recorded. Verify the recipient OTP to complete delivery."});
      }
      if (path === "/api/admin/store-settlements" && request.method === "GET") {
        const account=await getAccount(request,env.DB);if(!(await isAdminKey(request,env))&&account?.role!=="admin")return respond({error:"Super admin access required."},403);
        const rows=await env.DB.prepare("SELECT s.*,sp.store_name,dp.company_name,COALESCE(ua.display_name,'') AS delivery_person_name FROM delivery_settlements s JOIN store_profiles sp ON sp.id=s.store_id JOIN delivery_partners dp ON dp.id=s.partner_id LEFT JOIN user_accounts ua ON ua.id=s.delivery_person_account_id ORDER BY s.created_at DESC LIMIT 500").all();
        return respond({settlements:rows.results||[]});
      }

      return respond({
        error: "API endpoint not found."
      }, 404);

    } catch (error) {
      if (error instanceof SyntaxError) return respond({ error: "Invalid request body." }, 400);
      console.error("Unhandled error on " + path, error && error.stack ? error.stack : error);
      return respond({ error: "The request could not be completed." }, 500);
    }
  },
  async scheduled(controller, env, ctx) {
    if(!env.DB)return;
    const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    const due=await env.DB.prepare("SELECT o.id,s.account_id FROM store_order_intents o JOIN store_profiles s ON s.id=o.store_id WHERE o.status='stock_arranging' AND o.stock_customer_response='agreed' AND o.stock_reminder_sent_at IS NULL AND date(o.stock_expected_date,'-1 day')<=date(?)").bind(today).all();
    for(const row of due.results||[]){const result=await env.DB.prepare("UPDATE store_order_intents SET stock_reminder_sent_at=CURRENT_TIMESTAMP WHERE id=? AND stock_reminder_sent_at IS NULL").bind(row.id).run();if(result.meta.changes&&row.account_id)await env.DB.prepare("INSERT INTO notifications(account_id,kind,ref_id,status,link) VALUES (?,'store_stock_reminder',?,'due_tomorrow','/store/dashboard/')").bind(row.account_id,row.id).run();}
    try{await dispatchPendingPushNotifications(env);}catch(error){console.error('Web Push dispatch failed',String(error?.message||error).slice(0,180));}
  },
};