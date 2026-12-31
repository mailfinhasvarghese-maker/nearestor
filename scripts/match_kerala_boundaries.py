#!/usr/bin/env python3
import collections, difflib, json, re, sqlite3, sys, unicodedata, zipfile
archive, seed_sql = sys.argv[1:3]
def norm(value):
    value=unicodedata.normalize("NFKD",str(value or "")).encode("ascii","ignore").decode().lower()
    value=re.sub(r"[^a-z0-9]+","",value)
    for suffix in ("gramapanchayat","gramapanachayath","gramapanchayath","gramapanchayat","gramapanchayath","municipality","corporation","gramapanchayat"):
        if value.endswith(suffix): value=value[:-len(suffix)]
    return value
db=sqlite3.connect(":memory:")
db.executescript("""CREATE TABLE delivery_panchayats(id INTEGER PRIMARY KEY AUTOINCREMENT,state TEXT,district TEXT,block_name TEXT,panchayat_name TEXT,code TEXT UNIQUE,local_body_type TEXT,active INTEGER,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);""")
db.execute("INSERT INTO delivery_panchayats(id,state,district,block_name,panchayat_name,code,local_body_type,active) VALUES(1,'Kerala','Ernakulam','Vadavukode Block Panchayat','Puthencruz','682308','grama_panchayat',1)")
db.executescript(open(seed_sql,encoding="utf-8").read())
rows=db.execute("SELECT id,district,panchayat_name,code,local_body_type FROM delivery_panchayats WHERE active=1").fetchall()
bydistrict=collections.defaultdict(list)
for row in rows: bydistrict[norm(row[1])].append(row)
with zipfile.ZipFile(archive) as z:
 fn=next(n for n in z.namelist() if "localbody" in n.lower() and n.lower().endswith(".geojson"))
 features=json.loads(z.read(fn)).get("features",[])
matched=[]; unresolved=[]; duplicate_codes=collections.Counter(); method_counts=collections.Counter()
for i,f in enumerate(features):
 p=f.get("properties") or {}
 name=p.get("name") or p.get("Name") or p.get("local_body") or ""
 district=p.get("DistName") or p.get("District") or p.get("district") or ""
 code=p.get("lb_code") or p.get("LSGI_Code") or p.get("lsgi_code") or ""
 typ=p.get("Lsgd_Type") or p.get("local_auth") or ""
 d=norm(district); n=norm(name); candidates=bydistrict.get(d,[])\n expected_type="municipality" if "municip" in norm(typ) else "corporation" if "corpor" in norm(typ) else "grama_panchayat" if "grama" in norm(typ) or "panchayat" in norm(typ) else ""\n if expected_type: candidates=[r for r in candidates if r[4]==expected_type]
 exact=[r for r in candidates if norm(r[2])==n]
 chosen=None; method=""
 if len(exact)==1: chosen=exact[0]; method="exact"
 elif len(exact)>1: unresolved.append({"feature":i,"name":name,"district":district,"reason":"ambiguous exact","ids":[x[0] for x in exact]}); continue
 else:
  scored=sorted(((difflib.SequenceMatcher(None,n,norm(r[2])).ratio(),r) for r in candidates),key=lambda x:x[0],reverse=True)
  if scored and scored[0][0]>=0.86 and (len(scored)==1 or scored[0][0]-scored[1][0]>=0.06):
   chosen=scored[0][1];method="fuzzy"
  else:
   unresolved.append({"feature":i,"name":name,"district":district,"code":code,"reason":"no safe unique match","top_candidates":[{"score":round(x[0],3),"id":x[1][0],"name":x[1][2]} for x in scored[:3]]});continue
 if chosen[4] not in ("grama_panchayat","municipality","corporation"): unresolved.append({"feature":i,"name":name,"district":district,"reason":"type mismatch"});continue
 matched.append({"feature":i,"panchayat_id":chosen[0],"directory_name":chosen[2],"source_name":name,"district":district,"source_code":code,"method":method,"geometry_type":(f.get("geometry") or {}).get("type")})
 method_counts[method]+=1
 if code: duplicate_codes[code]+=1
print("SOURCE_FEATURES",len(features));print("DIRECTORY_ROWS",len(rows));print("SAFE_MATCHES",len(matched));print("UNRESOLVED",len(unresolved));print("MATCH_METHODS",json.dumps(method_counts));print("DUPLICATE_SOURCE_CODES",json.dumps({k:v for k,v in duplicate_codes.items() if v>1}))
print("MATCHED_DETAILS",json.dumps(matched,ensure_ascii=False));print("UNRESOLVED_DETAILS",json.dumps(unresolved,ensure_ascii=False))
