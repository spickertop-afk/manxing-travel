// 排行程：兩種方式都用網站的排程規則，結果是和網站「我的旅行」相同格式的行程。
import data from "./data.gen.js";
import { createEngine } from "./engine.gen.js";
import { makeUnderstander, MAX_DAYS } from "./understand.js";

// 每個請求各自一份引擎，旅客貼的地點不會混到別人的行程
export function newEngine(fetchJSON) {
  const E = createEngine(data, { fetchJSON: fetchJSON || (async () => { throw new Error("offline"); }) });
  return E;
}
// 啟動時先跑一次比對，把景點名稱整理好，之後每個請求就很快
{ const E = newEngine(); E.qpMatch({ name: "warm-up" }, []); }
let U;
export function understander() { return U || (U = makeUnderstander(newEngine())); }

export const taipeiToday = (now = Date.now()) => new Date(now + 8 * 3600e3).toISOString().slice(0, 10);
export const defaultStart = (E, now) => E.addDays(taipeiToday(now), 30);

export function destIds(E, keys) {
  return keys.flatMap((k) => (k.startsWith("c:") ? E.DB.destinations.filter((d) => d.country === k.slice(2)).map((d) => d.id) : E.DEST[k] ? [k] : []));
}
export function destLabel(E, keys) {
  return keys.map((k) => (k.startsWith("c:") ? (E.CTRY[k.slice(2)] || {}).name : (E.DEST[k] || {}).name)).filter(Boolean).map((n) => E.L(n)).join("、");
}

const closedOn = (E, t) => t.days.some((_, i) => /沒有營業/.test(E.schedule(t, i).warn || ""));

// 「東京 5 天 美食」：從資料庫挑景點
export function planByDest(E, q, now) {
  const ids = destIds(E, q.dests);
  if (!ids.length) return null;
  const days = Math.min(MAX_DAYS, Math.max(1, q.days || 3));
  const start = q.start || defaultStart(E, now);
  const pace = q.pace || "適中";
  const p = { dest: "@" + ids.join(","), days, month: "", who: q.who || "", budget: "中等", pace, rise: "一般", interests: q.interests || [], diet: "", must: q.must || "", avoid: "", easy: false };
  let t = E.ruleTrip(p);
  if (!t) return null;
  t.start = start;
  // 跨城市的行程：每天從當天住的城市出發，而不是都從第一個城市出發
  if (ids.length > 1) t.days.forEach((d) => {
    const a = d.stops.map((s) => s.aid && E.ATTR[s.aid]).find(Boolean);
    if (!a) return;
    d.base = ids.includes(a.destination) ? a.destination
      : ids.map((id) => [id, E.hav(E.DEST[id].location, a.location)]).sort((x, y) => x[1] - y[1])[0][0];
  });
  // 有指定日期而且撞到公休：同一批景點依日期重新分配
  if (q.start && closedOn(E, t)) {
    const res = t.days.flatMap((d) => d.stops).filter((s) => s.aid).map((s) => ({ a: E.ATTR[s.aid], o: {} }));
    const o = { base: (E.DEST[t.dest] || {}).location, start, pace, keepDays: false, arrMin: null, depMin: null, days };
    const plan = E.qpPlan(res, o);
    if (plan.days.every((d) => d.stops.length)) t.days = plan.days;
  }
  // 整天型景點（樂園、國家公園）提早出門，開門就到
  t.days.forEach((d) => {
    const a = d.stops[0] && d.stops[0].aid && E.ATTR[d.stops[0].aid];
    if (!a || !E.isBig(a)) return;
    const leg = E.baseLeg((E.DEST[d.base || t.dest] || {}).location, a);
    if (leg) d.start = E.hhmm(Math.max(420, Math.floor((540 - leg) / 15) * 15));
  });
  t.name = `${destLabel(E, q.dests)} ${days} 天`;
  const label = [...new Set(t.days.flatMap((d) => d.stops).map((s) => s.aid && E.ATTR[s.aid].destination).filter(Boolean))].map((id) => E.L(E.DEST[id].name));
  t.destName = label.slice(0, 4).join("、") || t.destName;
  const mustMissing = (q.must || "").split(/[、,，;；\s]+/).filter((w) => w.length >= 2 && !t.days.some((d) => d.stops.some((s) => s.aid && E.rHit(E.ATTR[s.aid], w))));
  return { trip: t, dated: !!q.start, left: [], missing: mustMissing };
}

// Google 地圖短網址展開後常是「名稱, 106台灣臺北市大安區…」，把名稱和地址分開
export function splitPlace(s) {
  s = (s || "").trim();
  const m = /^(.+?)\s*(?:[,，]\s*|\s+)((?:〒|\d{3,6}\s*(?=\D)|(?:台灣|臺灣|日本)).{4,})$/.exec(s);
  return m ? { name: m[1].trim(), addr: m[2].trim() } : { name: s, addr: "" };
}
// 地址由細到粗：門牌 → 路段 → 行政區
export function addressForms(a) {
  const x = a.replace(/^〒?\s*[\d-]{3,8}\s*/, "").replace(/^(台灣|臺灣)\s*/, "").replace(/(區|鄉|鎮|市)[^區鄉鎮市路街道大]{1,3}里/, "$1").replace(/(號).*$/, "$1");
  const road = x.replace(/\d+(?:之\d+)?號$/, ""), dist = (/^.*?[縣市].*?[區鄉鎮市]/.exec(x) || [""])[0];
  return [...new Set([x, road, dist])].filter((v) => v.length >= 3);
}
const LODGING = /公司|大樓|辦公|住家|宿舍|飯店|酒店|旅館|旅店|民宿|hotel|hostel|車站|機場/i;
const GEO_PAD = 1.2;
// 貼上地點：比對資料庫，沒有的用 OpenStreetMap 找，再依營業時間與距離排
export async function planByPlaces(E, q, now, expand) {
  const items = E.qpParse(q.text);
  if (!items.length) return null;
  // 只有短網址、沒有名稱的，先展開才知道是哪裡
  if (expand) await Promise.all(items.filter((o) => o.short && !o.name).slice(0, 12).map(async (o) => {
    const full = await expand(o.url).catch(() => "");
    if (full) { const g = E.gmParse(full); Object.assign(o, splitPlace(g.name), { lat: g.lat, lng: g.lng, short: false, linkOnly: true }); o.gname = o.name; }
  }));
  let hint = destIds(E, q.dests || []);
  if (!hint.length) {
    const first = items.map((o) => E.qpMatch(o, [])).find(Boolean);
    if (first) hint = [first.destination];
  }
  const c = hint.length && E.DEST[hint[0]] && E.DEST[hint[0]].location;
  const box = c ? [c.lng - GEO_PAD, c.lat + GEO_PAD, c.lng + GEO_PAD, c.lat - GEO_PAD] : null;
  const res = await E.qpResolve(items, hint, box);
  // 公司、住處這類不是景點的地方，當成每天的出發點（住宿）
  for (const x of res) {
    if (x.src === "db" || x.src === "hotel") continue;
    const unknown = x.src === "none" || /^未知類型/.test(((x.a || {}).duration_basis || {})["zh-Hant"] || "");
    if (!unknown || !(LODGING.test(x.o.name || "") || (x.o.linkOnly && x.o.name))) continue;
    let loc = x.a ? x.a.location : x.o.lat != null ? { lat: x.o.lat, lng: x.o.lng } : null;
    for (const f of loc || !x.o.addr ? [] : addressForms(x.o.addr)) {
      const g = await E.qpGeocode(f, box, null);
      if (g) { loc = { lat: +g.lat, lng: +g.lon }; break; }
    }
    if (loc || x.o.linkOnly) Object.assign(x, { src: "hotel", a: null, name: x.o.name, loc });
  }
  const mid = (l, k) => l.map((x) => x[k]).sort((a, b) => a - b)[l.length >> 1];
  let locs = res.filter((x) => x.a && x.a.location).map((x) => x.a.location);
  if (locs.length >= 3) {
    const md = { lat: mid(locs, "lat"), lng: mid(locs, "lng") };
    // 同名但離其他地點太遠的，多半不是同一個地方
    res.forEach((x) => { if (x.src === "new" && E.hav(md, x.a.location) > 300) { x.src = "none"; x.a = null; } });
    locs = res.filter((x) => x.a && x.a.location).map((x) => x.a.location);
  }
  const missing = res.filter((x) => x.src === "none").map((x) => x.o.name || x.o.gname || "Google 地圖連結");
  const stay = res.find((x) => x.src === "hotel");
  // 只給了少數地點（或只有出發點）卻有城市和天數：其他時間用資料庫的景點補滿
  if (q.fill && hint.length) {
    const r = planByDest(E, { ...q, dests: q.dests }, now);
    if (r) return withPlaces(E, r, res, stay, missing, q);
  }
  if (!locs.length) return { trip: null, missing, left: [] };
  const keepDays = items.some((o) => o.day != null);
  const known = res.find((x) => x.a && E.DEST[x.a.destination]);
  const dest = known ? known.a.destination : "";
  const hotel = stay && stay.loc ? stay : null;
  const base = hotel ? hotel.loc : dest ? E.DEST[dest].location : { lat: mid(locs, "lat"), lng: mid(locs, "lng") };
  const start = q.start || defaultStart(E, now);
  const o = { base, start, pace: q.pace || "適中", keepDays, arrMin: null, depMin: null, days: 0 };
  const marked = keepDays ? Math.max(...items.map((x) => x.day ?? 0)) + 1 : 0;
  let nd = Math.min(MAX_DAYS, Math.max(1, marked, q.days || marked || E.qpAutoDays(res, o)));
  o.days = nd;
  let plan = E.qpPlan(res, o);
  if (!q.days && plan.left.length && nd < MAX_DAYS) { o.days = nd = Math.min(MAX_DAYS, nd + Math.ceil(plan.left.length / 3)); plan = E.qpPlan(res, o); }
  if (!q.days && !keepDays) while (plan.days.length > 1 && !plan.days[plan.days.length - 1].stops.length) plan.days.pop();
  const label = dest ? E.L(E.DEST[dest].name) : "我的行程";
  const trip = E.newTrip({ name: `${label} ${plan.days.length} 天`, dest, destName: dest ? label : "", start, hotel: hotel ? hotel.name : "", base: base ? { lat: base.lat, lng: base.lng } : null, daysArr: plan.days });
  return { trip, dated: !!q.start, left: plan.left.map((a) => E.L(a.name)), missing, from: hotel ? hotel.name : "" };
}
// 把旅客指定的地點放進資料庫排出的行程；排不下時先拿掉補上的景點
function withPlaces(E, r, res, stay, missing, q) {
  const t = r.trip, base = (stay && stay.loc) || (E.DEST[t.dest] || {}).location;
  const mine = res.filter((x) => x.a), ids = new Set(mine.map((x) => x.a.id));
  const single = destIds(E, q.dests).length === 1;
  let left = [], added = 0;
  const has = (d, id) => d.stops.some((s) => s.aid === id);
  const own = (d) => d.stops.filter((s) => ids.has(s.aid)).length;
  // 已經在行程裡的不動；缺的放進最近的那一天，只重排那一天
  for (const { a } of mine) {
    if (t.days.some((d) => has(d, a.id))) continue;
    const km = (d) => Math.min(...d.stops.map((s) => (s.aid && E.ATTR[s.aid].location ? E.hav(E.ATTR[s.aid].location, a.location) : 999)), 1000);
    const big = (d) => d.stops.some((s) => s.aid && E.isBig(E.ATTR[s.aid]));
    const order = t.days.map((d, i) => ({ d, i })).sort((x, y) => (E.isBig(a) ? own(x.d) - own(y.d) || y.i - x.i : big(x.d) - big(y.d) || km(x.d) - km(y.d)));
    const done = order.some(({ d, i }) => {
      if (E.isBig(a) && own(d)) return false;
      const others = d.stops.filter((s) => s.aid).map((s) => E.ATTR[s.aid]);
      const must = [a, ...others.filter((x) => ids.has(x.id))], fill = others.filter((x) => !ids.has(x.id));
      const o = { base, start: E.addDays(t.start, i), pace: q.pace || "適中", keepDays: false, arrMin: null, depMin: null, days: 1 };
      for (let k = fill.length; k >= 0; k--) {
        const plan = E.qpPlan([...must, ...fill.slice(0, k)].map((x) => ({ a: x, o: {} })), o);
        if (!plan.left.some((x) => must.includes(x))) { t.days[i] = { ...d, ...plan.days[0] }; return true; }
      }
      return false;
    });
    if (!done) left.push(a);
  }
  mine.forEach((x) => { if (x.o.time) t.days.forEach((d) => d.stops.forEach((s) => { if (s.aid === x.a.id) s.time = x.o.time; })); });
  t.days.forEach((d) => d.stops.forEach((s) => { if (s.aid && !ids.has(s.aid)) added++; }));
  if (stay) { t.hotel = stay.name; if (stay.loc && single) t.base = { lat: stay.loc.lat, lng: stay.loc.lng }; }
  return { ...r, left: left.map((a) => E.L(a.name)), missing, from: stay ? stay.name : "", fromUnknown: !!stay && !stay.loc, added: mine.length ? added : 0 };
}

export async function shareCode(E, trip) { return E.zipStr(JSON.stringify(E.packTrip(trip))); }
