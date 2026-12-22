#!/usr/bin/env python3
"""從 db.json 產生每個行程、城市、景點的獨立網頁（中文在根目錄、英文在 en/），以及 sitemap.xml、robots.txt。
在倉庫根目錄執行：python3 tools/build_pages.py"""
import json, os, shutil, html, datetime

BASE = "https://spickertop-afk.github.io/manxing-travel/"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
db = json.load(open(os.path.join(ROOT, "db.json"), encoding="utf-8"))
try: GD = json.load(open(os.path.join(ROOT, "guides.json"), encoding="utf-8"))
except Exception: GD = {"guides": [], "cats": {}}
E = lambda s: html.escape(str(s or ""), quote=True)
def pick(o, lang):
    if not isinstance(o, dict): return o or ""
    return o.get(lang) or o.get("zh-Hant") or o.get("en") or ""
DEST = {d["id"]: d for d in db["destinations"]}
CTRY = {c["id"]: c for c in db["countries"]}
ATTR = {a["id"]: a for a in db["attractions"]}
PHOTO = {p["id"]: p for p in db["photos"]}
TRIPS_BY_ATTR, TRIPS_BY_DEST, SPOTS_BY_DEST = {}, {}, {}
for t in db["itineraries"]:
    for d in t.get("destinations", []): TRIPS_BY_DEST.setdefault(d, []).append(t)
    for dp in t.get("day_plans", []):
        for it in dp.get("items", []):
            for aid in it.get("attraction_ids") or []: TRIPS_BY_ATTR.setdefault(aid, set()).add(t["id"])
for a in db["attractions"]: SPOTS_BY_DEST.setdefault(a["destination"], []).append(a)

TX = {
 "zh-Hant": dict(site="漫行圖 自由行", brand="漫行圖", explore="探索", all="全部", home="回首頁", allcities="全部城市與景點", plan="幫我排行程",
   foot="景點營業時間與票價為約略資料，標示「待核對」者出發前請到官網確認。", photo="照片", stay="建議停留", stay_v="約 {} 分鐘", ticket="門票", free="免費", approx="（約略）",
   hours="開放時間", station="最近車站", walk="，步行約 {} 分", booking="預約", booking_v="需要事先預約", city="城市", official="官方網站",
   verified="✓ 已核對（{}）", unverified="資料待核對：營業時間與票價為約略資訊（更新於 {}），出發前請再到官網確認。",
   open_spot="在漫行圖打開（地圖、加入行程）", gmap="Google 地圖", trips_with="包含這個景點的推薦行程", others="{}的其他景點",
   spot_title="{}｜{}景點介紹", tip="小提醒：", city_h="{}自由行攻略", country="國家", months="推薦月份", month="{} 月", currency="貨幣",
   nspots="景點數", nspots_v="{} 個", open_city="在漫行圖打開城市攻略", plan_city="幫我排{}行程", rec="推薦行程", days_v="{} 天", spots_h="{}景點",
   city_title="{}自由行攻略與景點", city_desc="{}自由行攻略：{} 收錄 {} 個景點{}。", city_desc_t="與 {} 條推薦行程",
   days="天數", season="最佳季節", budget="預算", excl="不含住宿約 US${}–{}／人", incl="含住宿約 US${}–{}／人", noair="（皆不含機票）",
   open_trip="在漫行圖打開（地圖、複製成我的行程）", daily="每日行程", day_h="第 {} 天・{}", transport="交通：", budget_p="預算：",
   explore_h="探索全部城市與推薦行程", trips_n="推薦行程（{} 條）", cities_n="城市（{} 個）", spots_count="{} 個景點",
   guides_n="旅遊情報（{} 篇）", open_guide="在漫行圖打開", src="資料來源：", guide_note="規定和價格可能隨時調整，出發前請再到官方網站確認。", guides_h="旅遊情報", timetable="一日時間表", faq="常見問題", explore_desc="漫行圖收錄 {} 個城市、{} 個景點與 {} 條自由行推薦行程。", sep="、", semi="；", other="English", dash="…"),
 "en": dict(site="Manxing Map · Independent travel", brand="Manxing Map", explore="Explore", all="All", home="Home", allcities="All cities and sights", plan="Plan my trip",
   foot="Opening hours and prices are approximate. For anything marked “not yet verified”, check the official site before you go.", photo="Photo", stay="Time needed", stay_v="About {} min", ticket="Tickets", free="Free", approx=" (approx.)",
   hours="Opening hours", station="Nearest station", walk=", about {} min walk", booking="Booking", booking_v="Book ahead", city="City", official="Official site",
   verified="✓ Verified ({})", unverified="Not yet verified: hours and prices are approximate (updated {}). Check the official site before you go.",
   open_spot="Open in Manxing Map (map, add to a trip)", gmap="Google Maps", trips_with="Trips that include this sight", others="More sights in {}",
   spot_title="{} | {} sights", tip="Tip: ", city_h="{} travel guide", country="Country", months="Best months", month="{}", currency="Currency",
   nspots="Sights", nspots_v="{}", open_city="Open the city guide", plan_city="Plan my {} trip", rec="Recommended trips", days_v="{} days", spots_h="Sights in {}",
   city_title="{} travel guide and top sights", city_desc="{} travel guide: {} {} sights{}.", city_desc_t=" and {} recommended trips",
   days="Days", season="Best time", budget="Budget", excl="About US${}–{} per person excluding lodging", incl="about US${}–{} including lodging", noair=" (airfare not included)",
   open_trip="Open in Manxing Map (map, copy to My trips)", daily="Day by day", day_h="Day {} · {}", transport="Getting around: ", budget_p="Budget: ",
   explore_h="Explore all cities and recommended trips", trips_n="Recommended trips ({})", cities_n="Cities ({})", spots_count="{} sights",
   guides_n="Travel tips ({})", open_guide="Open in Manxing Map", src="Sources: ", guide_note="Rules and prices can change at any time. Check the official sites before you go.", guides_h="Travel tips", timetable="Timetable", faq="Common questions", explore_desc="Manxing Map covers {} cities, {} sights and {} recommended independent-travel itineraries.", sep=", ", semi="; ", other="中文", dash="…"),
}
MONTH_EN = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

def photo(pid, prefix, t, lang):
    p = PHOTO.get(pid)
    if not p or not os.path.exists(os.path.join(ROOT, p["url"])): return "", ""
    credit = f'{t["photo"]}: <a href="{E(p.get("page_url"))}" rel="nofollow">{E(p.get("author") or "Wikimedia Commons")}</a>, {E(p.get("license"))}'
    return (f'<figure><img src="{prefix}{E(p["url"])}" alt="{E(pick(p.get("alt"), lang))}" width="{p.get("width","")}" height="{p.get("height","")}"><figcaption>{credit}</figcaption></figure>',
            BASE + p["url"])

def page(lang, rel, title, desc, body, crumbs, og_img="", ld=None):
    t = TX[lang]
    path = ("en/" if lang == "en" else "") + rel
    prefix = "../" * path.count("/")
    zh_url, en_url = BASE + rel, BASE + "en/" + rel
    url = en_url if lang == "en" else zh_url
    other_href = (prefix + rel) if lang == "en" else (prefix + "en/" + rel)
    app = prefix + ("?lang=en" if lang == "en" else "")
    explore = prefix + ("en/" if lang == "en" else "") + "explore/"
    crumb = " › ".join([f'<a href="{explore}">{t["explore"]}</a>'] + crumbs)
    doc = f"""<!DOCTYPE html>
<html lang="{'en' if lang=='en' else 'zh-Hant'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{E(title)} | {E(t['site'])}</title>
<meta name="description" content="{E(desc[:160])}">
<link rel="canonical" href="{url}">
<link rel="alternate" hreflang="zh-Hant" href="{zh_url}"><link rel="alternate" hreflang="en" href="{en_url}"><link rel="alternate" hreflang="x-default" href="{zh_url}">
<meta property="og:title" content="{E(title)}"><meta property="og:description" content="{E(desc[:160])}">
<meta property="og:type" content="article"><meta property="og:url" content="{url}">
{f'<meta property="og:image" content="{og_img}">' if og_img else ''}
<link rel="icon" href="{prefix}assets/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="{prefix}assets/apple-touch-icon.png">
<link rel="stylesheet" href="{prefix}assets/page.css">
{f'<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>' if ld else ''}
</head><body>
<header><a class="brand" href="{app}">{t['brand']}</a><nav class="crumb">{crumb}・<a href="{other_href}" hreflang="{'zh-Hant' if lang=='en' else 'en'}">{t['other']}</a></nav></header>
<main>{body}</main>
<footer>{E(t['site'])} · {t['foot']}<br>
<a href="{app}">{t['home']}</a> · <a href="{explore}">{t['allcities']}</a> · <a href="{prefix}{'?lang=en' if lang=='en' else ''}#ai-planner">{t['plan']}</a></footer>
</body></html>"""
    out = os.path.join(ROOT, path, "index.html")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, "w", encoding="utf-8").write(doc)
    return url

def verify_note(o, t):
    if o.get("verified"): return f'<p class="muted">{t["verified"].format(E(o.get("verified_at")))}</p>'
    return f'<p class="note">{t["unverified"].format(E(o.get("updated_at")))}</p>'

def price_text(p, t):
    if not p: return ""
    if p.get("type") == "free": return t["free"]
    if p.get("type") == "paid":
        lo, hi = p.get("min"), p.get("max")
        return f'{p.get("currency","")} {lo}' + (f"–{hi}" if hi and hi != lo else "") + t["approx"]
    return ""

def short(s, n): s = s or ""; return E(s[:n]) + ("…" if len(s) > n else "")

def build(lang):
    t = TX[lang]; L = lambda o: pick(o, lang); other = "zh-Hant" if lang == "en" else "en"
    q = "?lang=en" if lang == "en" else ""
    urls = []
    for a in db["attractions"]:
        d = DEST.get(a["destination"], {}); c = CTRY.get(a.get("country"), {})
        name, oname = L(a["name"]), pick(a["name"], other)
        fig, og = photo((a.get("photos") or [None])[0], "../../" + ("../" if lang == "en" else ""), t, lang)
        facts = []
        if a.get("duration_min"): facts.append((t["stay"], t["stay_v"].format(a["duration_min"])))
        pt = price_text(a.get("price"), t)
        if pt: facts.append((t["ticket"], pt))
        op = a.get("opening") or {}
        if op.get("hours"): facts.append((t["hours"], E(L(op["hours"]))))
        acc = a.get("access") or {}
        if acc.get("nearest_station"): facts.append((t["station"], E(L(acc["nearest_station"])) + (t["walk"].format(acc["walk_min"]) if acc.get("walk_min") else "")))
        if a.get("booking_required"): facts.append((t["booking"], t["booking_v"]))
        facts.append((t["city"], f'<a href="../../city/{E(d.get("id"))}/">{E(L(d.get("name")))}</a>, {E(L(c.get("name")))}'))
        if a.get("official_url"): facts.append((t["official"], f'<a href="{E(a["official_url"])}" rel="nofollow">{E(a["official_url"])}</a>'))
        loc = a.get("location") or {}
        gmap = f'https://www.google.com/maps/search/?api=1&query={loc.get("lat")},{loc.get("lng")}' if loc.get("lat") else ""
        near = [x for x in SPOTS_BY_DEST.get(a["destination"], []) if x["id"] != a["id"]][:8]
        trips = [x for x in db["itineraries"] if x["id"] in TRIPS_BY_ATTR.get(a["id"], set())]
        app = "../../" + ("../" if lang == "en" else "")
        body = f"""<h1>{E(name)} <span class="en">{E(oname)}</span></h1>
{fig}<p>{E(L(a.get("description")))}</p>
{f'<p><strong>{t["tip"]}</strong>{E(L(a.get("tip")))}</p>' if a.get("tip") else ''}
<dl class="facts">{''.join(f'<dt>{k}</dt><dd>{v}</dd>' for k,v in facts)}</dl>
{verify_note(a, t)}
<p><a class="cta" href="{app}{q}#spot-{E(a['id'])}">{t['open_spot']}</a>{f'<a class="cta ghost" href="{gmap}" rel="nofollow">{t["gmap"]}</a>' if gmap else ''}</p>
{('<h2>'+t['trips_with']+'</h2><ul class="cards">' + ''.join(f'<li><a href="../../trip/{E(x["id"])}/">{E(L(x["title"]))}</a></li>' for x in trips) + '</ul>') if trips else ''}
{('<h2>' + t['others'].format(E(L(d.get("name")))) + '</h2><ul class="cards">' + ''.join(f'<li><a href="../{E(x["id"])}/">{E(L(x["name"]))}</a><div class="muted">{short(L(x.get("description")), 60 if lang=="en" else 40)}</div></li>' for x in near) + '</ul>') if near else ''}"""
        ld = {"@context": "https://schema.org", "@type": "TouristAttraction", "name": name, "alternateName": oname, "description": L(a.get("description")), "inLanguage": lang,
              "url": BASE + ("en/" if lang == "en" else "") + f"spot/{a['id']}/"}
        if loc.get("lat"): ld["geo"] = {"@type": "GeoCoordinates", "latitude": loc["lat"], "longitude": loc["lng"]}
        if og: ld["image"] = og
        urls.append(page(lang, f"spot/{a['id']}/", t["spot_title"].format(name, L(d.get("name"))), f'{name}: {L(a.get("description"))}', body,
                         [f'<a href="../../city/{E(d.get("id"))}/">{E(L(d.get("name")))}</a>', E(name)], og, ld))
    for d in db["destinations"]:
        c = CTRY.get(d.get("country"), {}); spots = SPOTS_BY_DEST.get(d["id"], []); trips = TRIPS_BY_DEST.get(d["id"], [])
        fig, og = photo(d.get("cover_photo"), "../../" + ("../" if lang == "en" else ""), t, lang)
        months = t["sep"].join(t["month"].format(MONTH_EN[m] if lang == "en" else m) for m in d.get("best_months") or [])
        app = "../../" + ("../" if lang == "en" else "")
        n = L(d["name"])
        body = f"""<h1>{E(t['city_h'].format(n))} <span class="en">{E(pick(d['name'], other))}</span></h1>
{fig}<p>{E(L(d.get("summary")))}</p>
<dl class="facts"><dt>{t['country']}</dt><dd>{E(L(c.get("name")))}</dd>{f'<dt>{t["months"]}</dt><dd>{months}</dd>' if months else ''}<dt>{t['currency']}</dt><dd>{E(c.get("currency"))}</dd><dt>{t['nspots']}</dt><dd>{t['nspots_v'].format(len(spots))}</dd></dl>
<p><a class="cta" href="{app}{q}#dest-{E(d['id'])}">{t['open_city']}</a><a class="cta ghost" href="{app}{q}#ai-planner">{E(t['plan_city'].format(n))}</a></p>
{('<h2>'+t['rec']+'</h2><ul class="cards">' + ''.join(f'<li><a href="../../trip/{E(x["id"])}/">{E(L(x["title"]))}</a><div class="muted">{t["days_v"].format(x["days"])}</div></li>' for x in trips) + '</ul>') if trips else ''}
<h2>{E(t['spots_h'].format(n))}</h2><ul class="cards">{''.join(f'<li><a href="../../spot/{E(a["id"])}/">{E(L(a["name"]))}</a><div class="muted">{short(L(a.get("description")), 80 if lang=="en" else 50)}</div></li>' for a in spots)}</ul>"""
        desc = t["city_desc"].format(n, L(d.get("summary")), len(spots), t["city_desc_t"].format(len(trips)) if trips else "")
        urls.append(page(lang, f"city/{d['id']}/", t["city_title"].format(n), desc, body, [E(n)], og,
                         {"@context": "https://schema.org", "@type": "TouristDestination", "name": n, "description": L(d.get("summary")), "inLanguage": lang,
                          "url": BASE + ("en/" if lang == "en" else "") + f"city/{d['id']}/"}))
    for tr in db["itineraries"]:
        fig, og = photo(tr.get("cover_photo"), "../../" + ("../" if lang == "en" else ""), t, lang)
        app = "../../" + ("../" if lang == "en" else "")
        days = []
        for dp in tr.get("day_plans", []):
            lis = []
            for it in dp.get("items", []):
                links = "".join(f' (<a href="../../spot/{E(x)}/">{E(L(ATTR[x]["name"]))}</a>)' for x in (it.get("attraction_ids") or []) if x in ATTR)
                lis.append(f'<li><strong>{E(L(it.get("slot")))}</strong> {E(L(it.get("text")))}{links}</li>')
            trn = t["semi"].join(L(x) for x in dp.get("transport") or [])
            tn = f'<p class="muted">{t["transport"]}{E(trn)}</p>' if trn else ""
            bn = f'<p class="muted">{t["budget_p"]}{E(L(dp.get("budget_note")))}</p>' if dp.get("budget_note") else ""
            days.append(f'<section class="day"><h3>{E(t["day_h"].format(dp["day"], L(dp.get("title"))))}</h3><ul>{"".join(lis)}</ul>{tn}{bn}</section>')
        b = tr.get("budget") or {}; bl = []
        if b.get("excl_lodging"): bl.append(t["excl"].format(b["excl_lodging"]["min"], b["excl_lodging"]["max"]))
        if b.get("incl_lodging"): bl.append(t["incl"].format(b["incl_lodging"]["min"], b["incl_lodging"]["max"]))
        cities = t["sep"].join(f'<a href="../../city/{E(x)}/">{E(L(DEST[x]["name"]))}</a>' for x in tr.get("destinations", []) if x in DEST)
        title = L(tr["title"])
        body = f"""<h1>{E(title)}</h1><p class="en">{E(pick(tr['title'], other))}</p>
{fig}<p>{E(L(tr.get("summary")))}</p>
<dl class="facts"><dt>{t['days']}</dt><dd>{t['days_v'].format(tr["days"])}</dd><dt>{t['city']}</dt><dd>{cities}</dd>{f'<dt>{t["season"]}</dt><dd>{E(L(tr.get("season_text")))}</dd>' if tr.get("season_text") else ''}{f'<dt>{t["budget"]}</dt><dd>{t["semi"].join(bl)}{t["noair"]}</dd>' if bl else ''}</dl>
<p><a class="cta" href="{app}{q}#trip-{E(tr['id'])}">{t['open_trip']}</a></p>
<h2>{t['daily']}</h2>{''.join(days)}
{verify_note(tr, t)}"""
        urls.append(page(lang, f"trip/{tr['id']}/", title, f'{title}. {L(tr.get("summary"))}', body, [E(title)], og,
                         {"@context": "https://schema.org", "@type": "TouristTrip", "name": title, "description": L(tr.get("summary")), "inLanguage": lang,
                          "url": BASE + ("en/" if lang == "en" else "") + f"trip/{tr['id']}/"}))
    gl = sorted(GD.get("guides", []), key=lambda g: g.get("date", ""), reverse=True)
    for g in gl:
        gfig, gog = photo(g.get("photo"), "../../" + ("../" if lang == "en" else ""), t, lang) if g.get("photo") else ("", "")
        day = ""
        if g.get("table"):
            tb = g["table"]
            day += f'<h2>{E(L(tb["title"]))}</h2><div class="tw"><table><thead><tr>{"".join(f"<th>{E(L(c))}</th>" for c in tb["head"])}</tr></thead><tbody>' + "".join("<tr>" + "".join(f"<td>{E(L(c))}</td>" for c in r) + "</tr>" for r in tb["rows"]) + "</tbody></table></div>"
        if g.get("time"):
            spot = lambda x: f'<a href="../../spot/{E(x["aid"])}/">{E(L(x["h"]))}</a>' if x.get("aid") else E(L(x["h"]))
            day += f'<h2>{t["timetable"]}</h2><ol class="tl">' + "".join(f'<li><time>{E(x["t"])}</time><div><strong>{spot(x)}</strong><br>{E(L(x["p"]))}</div></li>' for x in g["time"]) + "</ol>"
        faq = (f'<h2>{t["faq"]}</h2>' + "".join(f'<h3>{E(L(x["q"]))}</h3><p>{E(L(x["a"]))}</p>' for x in g["faq"])) if g.get("faq") else ""
        cat = L(GD.get("cats", {}).get(g.get("cat"))) or g.get("cat", "")
        app = "../../" + ("../" if lang == "en" else "")
        src = (t["src"] + t["sep"].join(f'<a href="{E(x["url"])}" rel="nofollow">{E(L(x["name"]))}</a>' for x in g.get("sources") or [])) if g.get("sources") else ""
        rel = "".join(f'<li><a href="../../city/{E(x)}/">{E(L(DEST[x]["name"]))}</a></li>' for x in g.get("dests", []) if x in DEST)
        body = f"""<p class="muted">{E(cat)} · {E(g.get("date","").replace("-","/"))}</p><h1>{E(L(g["title"]))}</h1><p>{E(L(g.get("sum")))}</p>{gfig}{day}
{''.join(f'<h2>{E(L(x["h"]))}</h2><p>{E(L(x["p"]))}</p>' for x in g.get("pts", []))}{faq}
<p class="note">{t["guide_note"]}{"<br>"+src if src else ""}</p>
<p><a class="cta" href="{app}{q}#guide-{E(g['id'])}">{t['open_guide']}</a></p>
{('<h2>'+t['city']+'</h2><ul class="cards">'+rel+'</ul>') if rel else ''}"""
        urls.append(page(lang, f"guide/{g['id']}/", L(g["title"]), f'{L(g["title"])}. {L(g.get("sum"))}', body, [E(t["guides_h"]), E(L(g["title"]))], gog,
                         {"@context": "https://schema.org", "@type": "Article", "headline": L(g["title"]), "description": L(g.get("sum")), "datePublished": g.get("date"), "inLanguage": lang,
                          "url": BASE + ("en/" if lang == "en" else "") + f"guide/{g['id']}/"}))
    by_ctry = {}
    for d in db["destinations"]: by_ctry.setdefault(d["country"], []).append(d)
    sec = []
    for cid, ds in sorted(by_ctry.items(), key=lambda x: L(CTRY.get(x[0], {}).get("name"))):
        sec.append(f'<h3>{E(L(CTRY.get(cid,{}).get("name")))}</h3><ul class="cards">' + "".join(f'<li><a href="../city/{E(d["id"])}/">{E(L(d["name"]))}</a><div class="muted">{t["spots_count"].format(len(SPOTS_BY_DEST.get(d["id"], [])))}</div></li>' for d in ds) + "</ul>")
    body = f"""<h1>{t['explore_h']}</h1>
<h2>{t['trips_n'].format(len(db["itineraries"]))}</h2><ul class="cards">{''.join(f'<li><a href="../trip/{E(x["id"])}/">{E(L(x["title"]))}</a></li>' for x in db["itineraries"])}</ul>
<h2>{t['guides_n'].format(len(gl))}</h2><ul class="cards">{''.join(f'<li><a href="../guide/{E(g["id"])}/">{E(L(g["title"]))}</a></li>' for g in gl)}</ul>
<h2>{t['cities_n'].format(len(db["destinations"]))}</h2>{''.join(sec)}"""
    urls.insert(0, page(lang, "explore/", t["explore_h"], t["explore_desc"].format(len(db["destinations"]), len(db["attractions"]), len(db["itineraries"])), body, [t["all"]]))
    return urls

for sub in ("trip", "city", "spot", "guide", "explore", "en"):
    shutil.rmtree(os.path.join(ROOT, sub), ignore_errors=True)
urls = build("zh-Hant") + build("en")
today = datetime.date.today().isoformat()
sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', f"<url><loc>{BASE}</loc><lastmod>{today}</lastmod></url>"]
sm += [f"<url><loc>{u}</loc><lastmod>{today}</lastmod></url>" for u in urls]
sm.append("</urlset>")
open(os.path.join(ROOT, "sitemap.xml"), "w", encoding="utf-8").write("\n".join(sm))
open(os.path.join(ROOT, "robots.txt"), "w").write(f"User-agent: *\nAllow: /\nSitemap: {BASE}sitemap.xml\n")
print(f"pages: {len(urls)}")
