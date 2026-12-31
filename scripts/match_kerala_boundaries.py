#!/usr/bin/env python3
import collections, json, re, sqlite3, sys, unicodedata, zipfile
archive, seed_sql = sys.argv[1:3]
def norm(value):
    value=unicodedata.normalize("NFKD", str(value or "")).encode("ascii","ignore").decode().lower()
    value=re.sub(r"[^a-z0-9]+","",value)
    for suffix in ("gramapanchayat","gramapanachayath","gramapanchayath","municipality","corporation"):
        if value.endswith(suffix): value=value[:-len(suffix)]
    return value
db=sqlite3.connect(":memory:")
db.executescript("""CREATE TABLE delivery_panchayats(id INTEGER PRIMARY KEY AUTOINCREMENT,state TEXT,district TEXT,block_name TEXT,panchayat_name TEXT,code TEXT UNIQUE,local_body_type TEXT,active INTEGER,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);""")
db.execute("INSERT INTO delivery_panchayats(id,state,district,block_name,panchayat_name,code,local_body_type,active) VALUES(1,'Kerala','Ernakulam','Vadavukode Block Panchayat','Puthencruz','682308','grama_panchayat',1)")
sql=open(seed_sql,encoding="utf-8").read()
db.executescript(sql)
rows=db.execute("SELECT id,district,panchayat_name,code,local_body_type FROM delivery_panchayats WHERE active=1").fetchall()
idx=collections.defaultdict(list)
for row in rows: idx[(norm(row[1]),norm(row[2]))].append(row)
with zipfile.ZipFile(archive) as z:
    fn=next(n for n in z.namelist() if "localbody" in n.lower() and n.lower().endswith(".geojson"))
    features=json.loads(z.read(fn)).get("features",[])
matched=[]; unmatched=[]; duplicate_source=collections.Counter()
for f in features:
    p=f.get("properties") or {}; key=(norm(p.get("DistName")),norm(p.get("name")))
    hits=idx.get(key,[])
    rec={"source_name":p.get("name"),"district":p.get("DistName"),"lb_code":p.get("lb_code"),"type":p.get("Lsgd_Type")}
    if len(hits)==1: matched.append((rec,hits[0],f))
    else: unmatched.append({**rec,"reason":"no match" if not hits else "ambiguous match","candidates":[{"id":x[0],"name":x[2]} for x in hits]})
    duplicate_source[p.get("lb_code")]+=1
print("SOURCE_FEATURES",len(features))
print("DIRECTORY_ROWS",len(rows))
print("EXACT_MATCHES",len(matched))
print("UNMATCHED_OR_AMBIGUOUS",len(unmatched))
print("DUPLICATE_SOURCE_CODES",json.dumps({k:v for k,v in duplicate_source.items() if v>1},ensure_ascii=False))
print("UNMATCHED_DETAILS",json.dumps(unmatched,ensure_ascii=False))
