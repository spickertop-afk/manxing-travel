#!/usr/bin/env python3
"""從 db.json 產生每個行程、城市、景點的獨立網頁，以及 sitemap.xml、robots.txt。
在倉庫根目錄執行：python3 tools/build_pages.py"""
import json, os, shutil, html, datetime

BASE = "https://spickertop-afk.github.io/manxing-travel/"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
db = json.load(open(os.path.join(ROOT, "db.json"), encoding="utf-8"))
E = lambda s: html.escape(str(s or ""), quote=True)
zh = lambda o: (o or {}).get("zh-Hant") or (o or {}).get("en") or "" if isinstance(o, dict) else (o or "")
en = lambda o: (o or {}).get("en") or "" if isinstance(o, dict) else ""

DEST = {d["id"]: d for d in db["destinations"]}
CTRY = {c["id"]: c for c in db["countries"]}
ATTR = {a["id"]: a for a in db["attractions"]}
PHOTO = {p["id"]: p for p in db["photos"]}
TRIPS_BY_ATTR, TRIPS_BY_DEST = {}, {}
for t in db["itineraries"]:
    for d in t.get("destinations", []):
        TRIPS_BY_DEST.setdefault(d, []).append(t)
    for dp in t.get("day_plans", []):
        for it in dp.get("items", []):
            for aid in it.get("attraction_ids") or []:
                TRIPS_BY_ATTR.setdefault(aid, set()).add(t["id"])

def photo(pid, prefix):
    p = PHOTO.get(pid)
    if not p or not os.path.exists(os.path.join(ROOT, p["url"])):
        return "", ""
    credit = f'照片：<a href="{E(p.get("page_url"))}" rel="nofollow">{E(p.get("author") or "Wikimedia Commons")}</a>，{E(p.get("license"))}'
    fig = f'<figure><img src="{prefix}{E(p["url"])}" alt="{E(zh(p.get("alt")))}" width="{p.get("width","")}" height="{p.get("height","")}" loading="eager"><figcaption>{credit}</figcaption></figure>'
    return fig, BASE + p["url"]

def page(path, title, desc, body, crumbs, og_img="", ld=None):
    depth = path.count("/")
    prefix = "../" * depth
    url = BASE + path
    crumb = " › ".join([f'<a href="{prefix}explore/">探索</a>'] + crumbs)
    doc = f"""<!DOCTYPE html>
<html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{E(title)}｜漫行圖 自由行</title>
<meta name="description" content="{E(desc[:160])}">
<link rel="canonical" href="{url}">
<meta property="og:title" content="{E(title)}"><meta property="og:description" content="{E(desc[:160])}">
<meta property="og:type" content="article"><meta property="og:url" content="{url}">
{f'<meta property="og:image" content="{og_img}">' if og_img else ''}
<link rel="stylesheet" href="{prefix}assets/page.css">
{f'<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>' if ld else ''}
</head><body>
<header><a class="brand" href="{prefix}">漫行圖</a><nav class="crumb">{crumb}</nav></header>
<main>{body}</main>
<footer>漫行圖 自由行・景點營業時間與票價為約略資料，標示「待核對」者出發前請到官網確認。<br>
<a href="{prefix}">回首頁</a>・<a href="{prefix}explore/">全部城市與景點</a>・<a href="{prefix}#ai-planner">幫我排行程</a></footer>
</body></html>"""
    out = os.path.join(ROOT, path, "index.html")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, "w", encoding="utf-8").write(doc)
    return url

def verify_note(o):
    if o.get("verified"):
        return f'<p class="muted">✓ 已核對（{E(o.get("verified_at"))}）</p>'
    return f'<p class="note">資料待核對：營業時間與票價為約略資訊（更新於 {E(o.get("updated_at"))}），出發前請再到官網確認。</p>'

def price_text(p):
    if not p: return ""
    if p.get("type") == "free": return "免費"
    if p.get("type") == "paid":
        cur = p.get("currency", "")
        lo, hi = p.get("min"), p.get("max")
        return f"{cur} {lo}" + (f"–{hi}" if hi and hi != lo else "") + "（約略）"
    return ""

urls = []
for sub in ("trip", "city", "spot", "explore"):
    shutil.rmtree(os.path.join(ROOT, sub), ignore_errors=True)

# ---- spots
for a in db["attractions"]:
    d = DEST.get(a["destination"], {}); c = CTRY.get(a.get("country"), {})
    name = zh(a["name"]); ename = en(a["name"])
    fig, og = photo((a.get("photos") or [None])[0], "../../")
    facts = []
    if a.get("duration_min"): facts.append(("建議停留", f'約 {a["duration_min"]} 分鐘'))
    pt = price_text(a.get("price"));  pt and facts.append(("門票", pt))
    op = a.get("opening") or {}
    if op.get("hours"): facts.append(("開放時間", E(op["hours"])))
    if a.get("access", {}).get("nearest_station"): facts.append(("最近車站", E(zh(a["access"]["nearest_station"])) + (f'，步行約 {a["access"]["walk_min"]} 分' if a["access"].get("walk_min") else "")))
    if a.get("booking_required"): facts.append(("預約", "需要事先預約"))
    facts.append(("城市", f'<a href="../../city/{E(d.get("id"))}/">{E(zh(d.get("name")))}</a>，{E(zh(c.get("name")))}'))
    if a.get("official_url"): facts.append(("官方網站", f'<a href="{E(a["official_url"])}" rel="nofollow">{E(a["official_url"])}</a>'))
    loc = a.get("location") or {}
    gmap = f'https://www.google.com/maps/search/?api=1&query={loc.get("lat")},{loc.get("lng")}' if loc.get("lat") else ""
    near = [x for x in db["attractions"] if x["destination"] == a["destination"] and x["id"] != a["id"]][:8]
    trips = [t for t in db["itineraries"] if t["id"] in TRIPS_BY_ATTR.get(a["id"], set())]
    body = f"""<h1>{E(name)} <span class="en">{E(ename)}</span></h1>
{fig}<p>{E(zh(a.get("description")))}</p>
{f'<p><strong>小提醒：</strong>{E(zh(a.get("tip")))}</p>' if a.get("tip") else ''}
<dl class="facts">{''.join(f'<dt>{k}</dt><dd>{v}</dd>' for k,v in facts)}</dl>
{verify_note(a)}
<p><a class="cta" href="../../#spot-{E(a['id'])}">在漫行圖打開（地圖、加入行程）</a>{f'<a class="cta ghost" href="{gmap}" rel="nofollow">Google 地圖</a>' if gmap else ''}</p>
{('<h2>包含這個景點的推薦行程</h2><ul class="cards">' + ''.join(f'<li><a href="../../trip/{E(t["id"])}/">{E(zh(t["title"]))}</a></li>' for t in trips) + '</ul>') if trips else ''}
{('<h2>' + E(zh(d.get("name"))) + '的其他景點</h2><ul class="cards">' + ''.join(f'<li><a href="../{E(x["id"])}/">{E(zh(x["name"]))}</a><div class="muted">{E(zh(x.get("description")))[:40]}…</div></li>' for x in near) + '</ul>') if near else ''}"""
    ld = {"@context": "https://schema.org", "@type": "TouristAttraction", "name": name, "alternateName": ename,
          "description": zh(a.get("description")), "url": BASE + f"spot/{a['id']}/"}
    if loc.get("lat"): ld["geo"] = {"@type": "GeoCoordinates", "latitude": loc["lat"], "longitude": loc["lng"]}
    if og: ld["image"] = og
    desc = f'{name}（{ename}）：{zh(a.get("description"))}'
    urls.append(page(f"spot/{a['id']}/", f'{name}｜{zh(d.get("name"))}景點介紹', desc, body,
                     [f'<a href="../../city/{E(d.get("id"))}/">{E(zh(d.get("name")))}</a>', E(name)], og, ld))

# ---- cities
for d in db["destinations"]:
    c = CTRY.get(d.get("country"), {})
    spots = [a for a in db["attractions"] if a["destination"] == d["id"]]
    trips = TRIPS_BY_DEST.get(d["id"], [])
    fig, og = photo(d.get("cover_photo"), "../../")
    months = "、".join(f"{m} 月" for m in d.get("best_months") or [])
    body = f"""<h1>{E(zh(d["name"]))}自由行攻略 <span class="en">{E(en(d["name"]))}</span></h1>
{fig}<p>{E(zh(d.get("summary")))}</p>
<dl class="facts"><dt>國家</dt><dd>{E(zh(c.get("name")))}</dd>{f'<dt>推薦月份</dt><dd>{months}</dd>' if months else ''}<dt>貨幣</dt><dd>{E(c.get("currency"))}</dd><dt>景點數</dt><dd>{len(spots)} 個</dd></dl>
<p><a class="cta" href="../../#dest-{E(d['id'])}">在漫行圖打開城市攻略</a><a class="cta ghost" href="../../#ai-planner">幫我排{E(zh(d["name"]))}行程</a></p>
{('<h2>推薦行程</h2><ul class="cards">' + ''.join(f'<li><a href="../../trip/{E(t["id"])}/">{E(zh(t["title"]))}</a><div class="muted">{t["days"]} 天</div></li>' for t in trips) + '</ul>') if trips else ''}
<h2>{E(zh(d["name"]))}景點</h2><ul class="cards">{''.join(f'<li><a href="../../spot/{E(a["id"])}/">{E(zh(a["name"]))}</a><div class="muted">{E(zh(a.get("description")))[:50]}…</div></li>' for a in spots)}</ul>"""
    desc = f'{zh(d["name"])}自由行攻略：{zh(d.get("summary"))} 收錄 {len(spots)} 個景點' + (f'與 {len(trips)} 條推薦行程' if trips else '') + '。'
    urls.append(page(f"city/{d['id']}/", f'{zh(d["name"])}自由行攻略與景點', desc, body, [E(zh(d["name"]))], og,
                     {"@context": "https://schema.org", "@type": "TouristDestination", "name": zh(d["name"]), "alternateName": en(d["name"]), "description": zh(d.get("summary")), "url": BASE + f"city/{d['id']}/"}))

# ---- trips
for t in db["itineraries"]:
    fig, og = photo(t.get("cover_photo"), "../../")
    days = []
    for dp in t.get("day_plans", []):
        lis = []
        for it in dp.get("items", []):
            links = "".join(f'（<a href="../../spot/{E(x)}/">{E(zh(ATTR[x]["name"]))}</a>）' for x in (it.get("attraction_ids") or []) if x in ATTR)
            lis.append(f'<li><strong>{E(zh(it.get("slot")))}</strong> {E(zh(it.get("text")))}{links}</li>')
        tr = "；".join(zh(x) for x in dp.get("transport") or [])
        tn = f'<p class="muted">交通：{E(tr)}</p>' if tr else ""
        bn = f'<p class="muted">預算：{E(zh(dp.get("budget_note")))}</p>' if dp.get("budget_note") else ""
        days.append(f'<section class="day"><h3>第 {dp["day"]} 天・{E(zh(dp.get("title")))}</h3><ul>{"".join(lis)}</ul>{tn}{bn}</section>')
    b = t.get("budget") or {}
    bl = []
    if b.get("excl_lodging"): bl.append(f'不含住宿約 US${b["excl_lodging"]["min"]}–{b["excl_lodging"]["max"]}／人')
    if b.get("incl_lodging"): bl.append(f'含住宿約 US${b["incl_lodging"]["min"]}–{b["incl_lodging"]["max"]}／人')
    cities = "、".join(f'<a href="../../city/{E(x)}/">{E(zh(DEST[x]["name"]))}</a>' for x in t.get("destinations", []) if x in DEST)
    body = f"""<h1>{E(zh(t["title"]))}</h1><p class="en">{E(en(t["title"]))}</p>
{fig}<p>{E(zh(t.get("summary")))}</p>
<dl class="facts"><dt>天數</dt><dd>{t["days"]} 天</dd><dt>城市</dt><dd>{cities}</dd>{f'<dt>最佳季節</dt><dd>{E(zh(t.get("season_text")))}</dd>' if t.get("season_text") else ''}{f'<dt>預算</dt><dd>{"；".join(bl)}（皆不含機票）</dd>' if bl else ''}</dl>
<p><a class="cta" href="../../#trip-{E(t['id'])}">在漫行圖打開（地圖、複製成我的行程）</a></p>
<h2>每日行程</h2>{''.join(days)}
{verify_note(t)}"""
    desc = f'{zh(t["title"])}。{zh(t.get("summary"))}'
    urls.append(page(f"trip/{t['id']}/", zh(t["title"]), desc, body, [E(zh(t["title"]))], og,
                     {"@context": "https://schema.org", "@type": "TouristTrip", "name": zh(t["title"]), "description": zh(t.get("summary")), "url": BASE + f"trip/{t['id']}/"}))

# ---- explore index
by_ctry = {}
for d in db["destinations"]:
    by_ctry.setdefault(d["country"], []).append(d)
sec = []
for cid, ds in sorted(by_ctry.items(), key=lambda x: zh(CTRY.get(x[0], {}).get("name"))):
    sec.append(f'<h3>{E(zh(CTRY.get(cid,{}).get("name")))}</h3><ul class="cards">' + "".join(f'<li><a href="../city/{E(d["id"])}/">{E(zh(d["name"]))}</a><div class="muted">{sum(1 for a in db["attractions"] if a["destination"]==d["id"])} 個景點</div></li>' for d in ds) + "</ul>")
body = f"""<h1>探索全部城市與推薦行程</h1>
<h2>推薦行程（{len(db["itineraries"])} 條）</h2><ul class="cards">{''.join(f'<li><a href="../trip/{E(t["id"])}/">{E(zh(t["title"]))}</a></li>' for t in db["itineraries"])}</ul>
<h2>城市（{len(db["destinations"])} 個）</h2>{''.join(sec)}"""
urls.insert(0, page("explore/", "探索全部城市與推薦行程", f'漫行圖收錄 {len(db["destinations"])} 個城市、{len(db["attractions"])} 個景點與 {len(db["itineraries"])} 條自由行推薦行程。', body, ["全部"]))

# ---- sitemap & robots
today = datetime.date.today().isoformat()
sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', f"<url><loc>{BASE}</loc><lastmod>{today}</lastmod></url>"]
sm += [f"<url><loc>{u}</loc><lastmod>{today}</lastmod></url>" for u in urls]
sm.append("</urlset>")
open(os.path.join(ROOT, "sitemap.xml"), "w", encoding="utf-8").write("\n".join(sm))
open(os.path.join(ROOT, "robots.txt"), "w").write(f"User-agent: *\nAllow: /\nSitemap: {BASE}sitemap.xml\n")
print(f"pages: {len(urls)}")
