// 把行程變成 LINE 訊息（Flex 卡片＋快速回覆按鈕）。
// LINE 的上限：一次最多 5 則、輪播最多 12 張／50 KB、快速回覆 13 個、按鈕 data 300 字、網址 1000 字。
import { MAX_DAYS } from "./understand.js";
const INK = "#15302e", SUB = "#5a6d6a", ACCENT = "#0e6e6a", LINE_C = "#e3d9c6", PAPER = "#fffdf8", WARN = "#b8431f";
const cut = (s, n) => { const a = Array.from(String(s || "")); return a.length > n ? a.slice(0, n - 1).join("") + "…" : a.join(""); };
const text = (t, o = {}) => ({ type: "text", text: cut(t, 300) || " ", size: "sm", color: INK, wrap: true, ...o });
const uri = (label, u) => ({ type: "uri", label: cut(label, 20), uri: u });
const okUri = (u) => typeof u === "string" && /^https:\/\//.test(u) && u.length <= 1000;

/* ---- 按鈕狀態：不需要伺服器記憶，全部放在按鈕裡 ---- */
export function encodeState(a, q) {
  const clean = (v) => String(v).replace(/[&=\n]/g, " ");
  const make = (must) => Object.entries({ a, r: q.rid, d: (q.dests || []).join(","), n: q.days || "", i: (q.interests || []).join(","), p: q.pace, w: q.who, s: q.start, m: must })
    .filter(([, v]) => v).map(([k, v]) => `${k}=${clean(v)}`).join("&");
  const full = make(q.must);
  return full.length <= 300 ? full : make("").slice(0, 300);
}
export function decodeState(data) {
  const m = Object.fromEntries(String(data || "").split("&").map((p) => { const i = p.indexOf("="); return i < 0 ? [p, ""] : [p.slice(0, i), p.slice(i + 1)]; }));
  const list = (v) => (v ? v.split(",").filter(Boolean) : []);
  return { a: m.a || "", q: { rid: /^[\w-]{8,40}$/.test(m.r || "") ? m.r : "", dests: list(m.d), days: Math.min(MAX_DAYS, Math.max(0, +m.n || 0)), interests: list(m.i), pace: m.p || "", who: m.w || "", start: /^\d{4}-\d{2}-\d{2}$/.test(m.s || "") ? m.s : "", must: m.m || "" } };
}
const pb = (label, a, q) => ({ type: "action", action: { type: "postback", label: cut(label, 20), data: encodeState(a, q), displayText: cut(label, 60) } });
const say = (label, t) => ({ type: "action", action: { type: "message", label: cut(label, 20), text: t } });
const withQuick = (msg, items) => ({ ...msg, quickReply: { items: items.slice(0, 13) } });
export const plain = (t) => ({ type: "text", text: cut(t, 4900) });

export const HOT = [["東京", "tokyo"], ["大阪", "osaka"], ["京都", "kyoto"], ["沖繩", "okinawa"], ["首爾", "seoul"], ["曼谷", "bangkok"], ["香港", "hong-kong"], ["新加坡", "singapore"], ["台北", "taipei"], ["阿里山", "alishan"], ["巴黎", "paris"], ["倫敦", "london"]];
const hotButtons = () => HOT.map(([n, id]) => pb(n, "days", { dests: [id] }));

// 剛加好友或傳「說明」：使用說明圖＋一句話＋城市按鈕
export function welcome(image) {
  return [
    ...(okUri(image) ? [{ type: "image", originalContentUrl: image, previewImageUrl: image }] : []),
    withQuick(plain("嗨，我會幫你排旅遊行程 👋\n\n跟我說城市和天數，例如「東京 5 天 美食」，或把想去的地點一行一個貼上來。\n\n也可以直接點下面的城市開始。"), hotButtons())];
}
export function askPlaces() {
  return [plain("把想去的地方貼上來，一行一個，景點名稱或 Google 地圖連結都可以。例如：\n\n東京 3 天\n淺草寺\n晴空塔\nhttps://maps.app.goo.gl/…\n\n第一行寫城市和天數會更準；也可以用「第一天」「第二天」分好天，我會照你的分天排時間。")];
}
export function askDest(count) { return [withQuick(plain(`想去哪裡？點下面的城市，或直接打城市、國家名稱（目前有 ${count} 個目的地）。`), hotButtons())]; }
export function askDays(label, q, intro) {
  const n = [2, 3, 4, 5, 6, 7, 8, 10];
  return [withQuick(plain(`${intro ? intro + "\n" : ""}${label}想玩幾天？`), n.map((d) => pb(`${d} 天`, "plan", { ...q, days: d })))];
}
export function notUnderstood(place) {
  return [withQuick(plain(`${place ? `我還沒有「${cut(place, 30)}」的資料，` : "我沒看懂這句，"}可以換個說法試試：\n・城市＋天數，例如「京都 4 天」\n・把想去的地點一行一個貼上來`), hotButtons())];
}

/* ---- 行程卡片 ---- */
const WD = ["日", "一", "二", "三", "四", "五", "六"];
const md = (iso) => { const d = new Date(iso + "T00:00:00Z"); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WD[d.getUTCDay()]}）`; };
const divider = { type: "separator", color: LINE_C, margin: "md" };

function dayBubble(E, r, i, site) {
  const t = r.trip, d = t.days[i], sc = E.schedule(t, i);
  const rows = sc.rows.slice(0, 14).map(({ s, st }) => {
    const a = s.aid && E.ATTR[s.aid];
    const link = !a ? "" : !a.user ? `${site}/?openExternalBrowser=1#spot-${a.id}` : a.gmaps || `https://www.google.com/maps/search/?api=1&query=${a.location.lat},${a.location.lng}`;
    const row = { type: "box", layout: "horizontal", spacing: "md", margin: "md", contents: [
      text(E.hhmm(Math.round(st / 5) * 5), { flex: 0, color: a ? ACCENT : SUB, weight: "bold", wrap: false }),
      text(s.name, { flex: 1, color: a ? INK : SUB })] };
    return okUri(link) ? { ...row, action: uri("查看地點", link) } : row;
  });
  if (!rows.length) rows.push(text("自由活動，還沒有排地點。", { color: SUB, margin: "md" }));
  const warn = (sc.warn || "").replace(/，或用「這天輕鬆一點」把其他地點移走/, "");
  const stops = d.stops.map((s) => s.aid && E.ATTR[s.aid]).filter((a) => a && a.location);
  const route = E.dirURL(stops);
  const b = { type: "bubble", size: "mega", body: { type: "box", layout: "vertical", backgroundColor: PAPER, contents: [
    text(`第 ${i + 1} 天${r.dated ? "・" + md(E.addDays(t.start, i)) : ""}`, { size: "lg", weight: "bold" }), divider, ...rows,
    ...(warn ? [divider, text("⚠ " + warn, { size: "xs", color: WARN, margin: "md" })] : [])] } };
  if (okUri(route)) b.footer = { type: "box", layout: "vertical", contents: [{ type: "button", height: "sm", style: "link", color: ACCENT, action: uri("Google 地圖看路線", route) }] };
  return b;
}
function coverBubble(r, link) {
  const t = r.trip, notes = [];
  if (!r.dated) notes.push("還沒選日期，所以沒有檢查公休日。點下面「選出發日期」我會避開公休重排。");
  if (r.from) notes.push(r.fromUnknown ? `「${r.from}」不是景點，我當成你的出發點，但地圖上找不到確切位置，先從市中心估算交通。` : `「${r.from}」當成每天的出發點。`);
  if (r.added) notes.push(`你指定的地點之外，另外補了 ${r.added} 個景點把天數排滿。`);
  if (r.left.length) notes.push(`這幾天排不進去：${r.left.join("、")}。可以加一天再試。`);
  if (r.missing.length) notes.push(`找不到或資料庫沒有：${r.missing.join("、")}。可以換個寫法或加上城市名。`);
  if (r.timedOut) notes.push("有些地點還沒查完，過一分鐘把同一串再傳一次就會接著查。");
  const buttons = [];
  if (okUri(link)) {
    const open = link + (link.includes("#") ? "" : "?openExternalBrowser=1");
    buttons.push({ type: "button", style: "primary", color: ACCENT, height: "sm", action: uri("看地圖、自己調整", open) });
    const share = "https://line.me/R/share?text=" + encodeURIComponent(`${t.name}\n${link}`);
    if (okUri(share)) buttons.push({ type: "button", style: "link", color: ACCENT, height: "sm", action: uri("分享給旅伴", share) });
  }
  const b = { type: "bubble", size: "mega", body: { type: "box", layout: "vertical", backgroundColor: PAPER, contents: [
    text("漫行圖・行程", { size: "xs", color: SUB }), text(cut(t.name, 60), { size: "xl", weight: "bold", margin: "sm" }),
    text([r.dated ? `${md(t.start)}出發` : "", t.destName, "往右滑看每天安排"].filter(Boolean).join("・"), { color: SUB, margin: "sm" }),
    ...notes.flatMap((n) => [divider, text(n, { size: "xs", margin: "md" })]),
    text("營業時間與票價出發前請再到官網確認。", { size: "xxs", color: SUB, margin: "lg" })] } };
  if (buttons.length) b.footer = { type: "box", layout: "vertical", spacing: "sm", contents: buttons };
  return b;
}
export function tuneButtons(E, r, q, today) {
  const n = r.trip.days.length, b = [];
  const go = (label, o) => b.push(pb(label, "plan", { ...q, days: n, ...o }));
  b.push({ type: "action", action: { type: "datetimepicker", label: r.dated ? "換出發日期" : "選出發日期", mode: "date", data: encodeState("plan", { ...q, days: n, start: "" }), min: today, initial: r.dated ? r.trip.start : today } });
  if (n < MAX_DAYS) go("加一天", { days: n + 1 });
  if (n > 1) go("少一天", { days: n - 1 });
  if (q.pace !== "悠閒") go("輕鬆一點", { pace: "悠閒" });
  if (q.pace !== "緊湊") go("排緊湊一點", { pace: "緊湊" });
  if (!q.rid) {
    for (const [label, v] of [["多一點美食", "美食"], ["多一點自然", "自然風景"], ["多一點購物", "購物"], ["多一點文化", "歷史文化"]]) if (!(q.interests || []).includes(v)) go(label, { interests: [...(q.interests || []), v].slice(-4) });
    if (q.who !== "帶小孩") go("帶小孩", { who: "帶小孩" });
    if (q.who !== "帶長輩") go("帶長輩", { who: "帶長輩" });
  }
  b.push(say("排別的地方", "想去哪裡"));
  return b;
}
const size = (o) => new TextEncoder().encode(JSON.stringify(o)).length;
export function tripMessages(E, r, q, { link, site, today }) {
  const bubbles = [coverBubble(r, link), ...r.trip.days.map((_, i) => dayBubble(E, r, i, site))];
  const groups = [[]];
  let sum = 0;
  for (const b of bubbles) {
    const s = size(b);
    if (groups[groups.length - 1].length && (sum + s > 45000 || groups[groups.length - 1].length >= 12)) { groups.push([]); sum = 0; }
    groups[groups.length - 1].push(b); sum += s;
  }
  const msgs = groups.slice(0, 5).map((g) => ({ type: "flex", altText: cut(`${r.trip.name}排好了`, 100), contents: { type: "carousel", contents: g } }));
  msgs[msgs.length - 1] = withQuick(msgs[msgs.length - 1], tuneButtons(E, r, q, today));
  return msgs;
}
// 卡片送不出去時的純文字版
export function tripText(E, r, link) {
  return [r.trip.name, ...r.trip.days.map((_, i) => `\n第 ${i + 1} 天\n` + (E.schedule(r.trip, i).rows.map((x) => `${E.hhmm(Math.round(x.st / 5) * 5)} ${x.s.name}`).join("\n") || "自由活動")), ...(okUri(link) ? ["\n" + link] : [])].join("\n");
}
