#!/usr/bin/env python3
"""讀取「貼上就排」使用者送來的新地點，排除資料庫已有的，整理成待審清單。

用法：
  WORKER_URL=https://manxing-ai.xxxx.workers.dev ADMIN_TOKEN=... python3 tools/review_submissions.py
  python3 tools/review_submissions.py --file submissions.json      # 用下載好的檔案
輸出 submissions-review.json：每個地點附出現次數、OSM 來源、建議目的地。
審核後再依 travel-db 的格式（中英文名稱與介紹、verified=false、sources）併入資料庫。
"""
import json, math, os, sys, unicodedata, urllib.request
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def norm(s):
    s = unicodedata.normalize("NFKC", str(s or "")).lower()
    return "".join(c for c in s if c.isalnum()).replace("覇", "霸")


def km(a, b):
    r = math.radians
    dl, dn = r(b["lat"] - a["lat"]), r(b["lng"] - a["lng"])
    h = math.sin(dl / 2) ** 2 + math.cos(r(a["lat"])) * math.cos(r(b["lat"])) * math.sin(dn / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def fetch_all(base, token):
    items, cursor = [], ""
    while True:
        req = urllib.request.Request(f"{base.rstrip('/')}/submissions" + (f"?cursor={cursor}" if cursor else ""),
                                     headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=30) as r:
            j = json.load(r)
        items += j.get("items", [])
        cursor = j.get("cursor")
        if not cursor:
            return items


def main():
    if "--file" in sys.argv:
        subs = json.load(open(sys.argv[sys.argv.index("--file") + 1], encoding="utf-8"))
        subs = subs.get("items", subs) if isinstance(subs, dict) else subs
    else:
        base, token = os.environ.get("WORKER_URL"), os.environ.get("ADMIN_TOKEN")
        if not base or not token:
            sys.exit("請設定 WORKER_URL 與 ADMIN_TOKEN，或用 --file")
        subs = fetch_all(base, token)
    db = json.load(open(os.path.join(ROOT, "db.json"), encoding="utf-8"))
    known = [(set(norm(x) for x in [a["name"].get("zh-Hant"), a["name"].get("en"), *(a.get("aliases") or [])] if x), a)
             for a in db["attractions"]]
    groups = defaultdict(lambda: {"count": 0, "names": set(), "place": None, "submissions": []})
    for s in subs:
        for p in s.get("places") or []:
            loc = p.get("location") or {}
            if not isinstance(loc.get("lat"), (int, float)):
                continue
            nm = p.get("name") or {}
            names = {norm(nm.get("zh-Hant")), norm(nm.get("en"))} - {""}
            dup = next((a["id"] for ns, a in known if ns & names and a.get("location") and km(a["location"], loc) < 5), None)
            if dup:
                continue
            osm = p.get("osm") or {}
            key = f"{osm.get('type')}{osm.get('id')}" if osm.get("id") else f"{round(loc['lat'], 3)},{round(loc['lng'], 3)}"
            g = groups[key]
            g["count"] += 1
            g["names"] |= {nm.get("zh-Hant"), nm.get("en")} - {None, ""}
            g["place"] = g["place"] or p
            g["submissions"].append(s.get("key"))
    out = []
    for key, g in sorted(groups.items(), key=lambda kv: -kv[1]["count"]):
        p = g["place"]
        osm = p.get("osm") or {}
        out.append({
            "count": g["count"], "names": sorted(g["names"]), "near_destination": p.get("near"),
            "category": p.get("category"), "duration_min": p.get("duration_min"), "location": p.get("location"),
            "opening": p.get("opening"), "address": p.get("address"), "gmaps": p.get("gmaps"),
            "source": f"https://www.openstreetmap.org/{osm['type']}/{osm['id']}" if osm.get("id") else None,
            "osm_opening_hours": osm.get("opening_hours"), "website": osm.get("website"), "submission_keys": g["submissions"],
        })
    json.dump(out, open("submissions-review.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"{len(subs)} 筆投稿，{len(out)} 個資料庫沒有的新地點 → submissions-review.json")
    for o in out[:30]:
        print(f"  ×{o['count']}  {' / '.join(o['names'])}  ({o['near_destination'] or '無鄰近目的地'}, {o['category']}, {o['duration_min']} 分)")


if __name__ == "__main__":
    main()
