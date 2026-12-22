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

const GEO_PAD = 1.2;
// 貼上地點：比對資料庫，沒有的用 OpenStreetMap 找，再依營業時間與距離排
export async function planByPlaces(E, q, now, expand) {
  const items = E.qpParse(q.text);
  if (!items.length) return null;
  // 只有短網址、沒有名稱的，先展開才知道是哪裡
  if (expand) await Promise.all(items.filter((o) => o.short && !o.name).slice(0, 12).map(async (o) => {
    const full = await expand(o.url).catch(() => "");
    if (full) { const g = E.gmParse(full); Object.assign(o, { name: g.name || "", gname: g.name || "", lat: g.lat, lng: g.lng, short: false }); }
  }));
  let hint = destIds(E, q.dests || []);
  if (!hint.length) {
    const first = items.map((o) => E.qpMatch(o, [])).find(Boolean);
    if (first) hint = [first.destination];
  }
  const c = hint.length && E.DEST[hint[0]] && E.DEST[hint[0]].location;
  const box = c ? [c.lng - GEO_PAD, c.lat + GEO_PAD, c.lng + GEO_PAD, c.lat - GEO_PAD] : null;
  const res = await E.qpResolve(items, hint, box);
  const mid = (l, k) => l.map((x) => x[k]).sort((a, b) => a - b)[l.length >> 1];
  let locs = res.filter((x) => x.a && x.a.location).map((x) => x.a.location);
  if (locs.length >= 3) {
    const md = { lat: mid(locs, "lat"), lng: mid(locs, "lng") };
    // 同名但離其他地點太遠的，多半不是同一個地方
    res.forEach((x) => { if (x.src === "new" && E.hav(md, x.a.location) > 300) { x.src = "none"; x.a = null; } });
    locs = res.filter((x) => x.a && x.a.location).map((x) => x.a.location);
  }
  const missing = res.filter((x) => x.src === "none").map((x) => x.o.name || x.o.gname || "Google 地圖連結");
  if (!locs.length) return { trip: null, missing, left: [] };
  const keepDays = items.some((o) => o.day != null);
  const known = res.find((x) => x.a && E.DEST[x.a.destination]);
  const dest = known ? known.a.destination : "";
  const hotel = res.find((x) => x.src === "hotel");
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
  return { trip, dated: !!q.start, left: plan.left.map((a) => E.L(a.name)), missing };
}

export async function shareCode(E, trip) { return E.zipStr(JSON.stringify(E.packTrip(trip))); }
