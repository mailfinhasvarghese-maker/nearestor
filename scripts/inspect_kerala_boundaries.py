#!/usr/bin/env python3
import json, zipfile, collections, sys
archive=sys.argv[1]
with zipfile.ZipFile(archive) as z:
    name=next((n for n in z.namelist() if "localbody" in n.lower() and n.lower().endswith(".geojson")),None)
    if not name: raise SystemExit("Local-body GeoJSON not found in source archive")
    data=json.loads(z.read(name))
features=data.get("features",[])
print("SOURCE_FILE:",name)
print("FEATURE_COUNT:",len(features))
print("GEOMETRY_TYPES:",dict(collections.Counter((f.get("geometry") or {}).get("type") for f in features)))
keys=collections.Counter()
for f in features: keys.update((f.get("properties") or {}).keys())
print("PROPERTY_KEYS:",json.dumps(sorted(keys),ensure_ascii=False))
for i,f in enumerate(features[:12]):
    print("SAMPLE",i+1,json.dumps({"properties":f.get("properties"),"geometry_type":(f.get("geometry") or {}).get("type"),"coordinates_present":bool((f.get("geometry") or {}).get("coordinates"))},ensure_ascii=False))
