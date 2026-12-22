// 漫行圖 LINE 官方帳號：收到旅客訊息就排行程並回覆。
// 只用「回覆訊息」（reply），LINE 不計入每月訊息則數；排程用網站同一套規則，不需要 AI 金鑰。
import { newEngine, understander, planByDest, planByPlaces, shareCode, destLabel, taipeiToday } from "./planner.js";
import * as M from "./messages.js";
import richMenuImage from "../assets/richmenu.jpg";
import helpImage from "../assets/help.jpg";

const API = "https://api.line.me/v2/bot"; // 本機測試可用 LINE_API 換成假的伺服器
const TTL_TRIP = 60 * 60 * 24 * 180, TTL_PASTE = 60 * 60 * 24 * 30, TTL_GEO = 60 * 60 * 24 * 30, TTL_LAST = 60 * 60 * 24;
const GEO_BUDGET_MS = 18000, GEO_MAX = 12; // 回覆權杖約 1 分鐘有效、Worker 回應後最多再跑 30 秒
const enc = new TextEncoder();
const site = (env) => (env.SITE_URL || "").replace(/\/+$/, "");
const helpUrl = (origin) => (origin ? origin + "/help.jpg?v=1" : ""); // 換圖時把 v 加 1，LINE 才會抓新圖
const rid = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replace(/\+/g, "-").replace(/\//g, "_");

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/webhook") return webhook(request, env, ctx, url.origin);
    if (request.method === "GET" && url.pathname.startsWith("/t/")) return openTrip(url, env);
    if (url.pathname === "/setup") return setup(request, env, url.origin);
    if (url.pathname === "/help.jpg") return new Response(helpImage, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" } });
    if (url.pathname === "/") return new Response("manxing-line ok");
    return new Response("not found", { status: 404 });
  },
};

/* ---------- 收訊息 ---------- */
export async function verify(body, signature, secret) {
  if (!secret || !signature) return false;
  let sig;
  try { sig = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0)); } catch { return false; }
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, sig, enc.encode(body));
}
async function webhook(request, env, ctx, origin) {
  const body = await request.text();
  if (!(await verify(body, request.headers.get("x-line-signature"), env.LINE_CHANNEL_SECRET))) return new Response("bad signature", { status: 401 });
  let events = [];
  try { events = JSON.parse(body).events || []; } catch { return new Response("bad request", { status: 400 }); }
  // 先回 200，再慢慢排
  ctx.waitUntil(Promise.all(events.map((e) => onEvent(e, env, origin).catch((x) => console.error("event failed", x && x.stack)))));
  return new Response("ok");
}

async function call(env, path, body, method = "POST") {
  const r = await fetch((env.LINE_API || API) + path, { method, headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) { const t = await r.text(); console.error("LINE", path, r.status, t); const e = new Error(`LINE ${r.status} ${t}`); e.status = r.status; throw e; }
  return r.json().catch(() => ({}));
}
const reply = (env, token, messages) => call(env, "/message/reply", { replyToken: token, messages });

const GROUP_CALL = /^\s*(?:漫行圖|排行程|幫我排)[\s，,：:]*/;
async function onEvent(e, env, origin) {
  if (!e.replyToken || e.mode === "standby") return;
  const src = e.source || {}, solo = src.type === "user";
  let input = null;
  if (e.type === "follow" || e.type === "join") return void (await reply(env, e.replyToken, M.welcome(helpUrl(origin))));
  if (e.type === "postback") {
    const st = M.decodeState(e.postback.data);
    if (e.postback.params && e.postback.params.date) st.q.start = e.postback.params.date;
    input = { postback: st };
  } else if (e.type === "message" && e.message.type === "text") {
    let t = e.message.text;
    if (!solo) {
      // 群組裡只有被點名才回，避免打擾聊天
      const me = ((e.message.mention || {}).mentionees || []).filter((m) => m.isSelf);
      if (!me.length && !GROUP_CALL.test(t)) return;
      for (const m of me.sort((a, b) => b.index - a.index)) t = t.slice(0, m.index) + t.slice(m.index + m.length);
      t = t.replace(GROUP_CALL, "");
    }
    input = { text: t.trim() };
  } else if (e.type === "message" && e.message.type === "location") input = { location: { lat: e.message.latitude, lng: e.message.longitude } };
  else if (e.type === "message" && solo) return void (await reply(env, e.replyToken, M.notUnderstood()));
  if (!input || (e.type === "message" && e.message.type === "location" && !solo)) return;
  if (solo) call(env, "/chat/loading/start", { chatId: src.userId, loadingSeconds: 20 }).catch(() => {});

  let out;
  try { out = await respond(input, env, { origin, who: src.groupId || src.roomId || src.userId || "" }); }
  catch (x) { console.error("respond failed", x && x.stack); out = { messages: [M.plain("排行程時出了點問題，請再傳一次。如果一直不行，可以先用網站排：\n" + site(env) + "/#quick")] }; }
  try { await reply(env, e.replyToken, out.messages); }
  catch (x) { if (x.status === 400 && out.fallback) await reply(env, e.replyToken, [M.plain(out.fallback)]); }
}

/* ---------- 決定怎麼回 ---------- */
export async function respond(input, env, { origin = "", who = "", now = Date.now() } = {}) {
  const today = taipeiToday(now);
  const geo = geocoder(env);
  const E = newEngine(geo.fetchJSON), U = understander();
  const lastKey = who && env.STORE ? "u:" + (await hash(who + (env.LINE_CHANNEL_SECRET || ""))) : "";
  const only = (messages) => ({ messages });

  // 存下行程連結、記住上一份，回傳卡片
  const finish = async (r, q) => {
    if (!r.trip) return only([M.plain(`這些地點都找不到：${r.missing.join("、")}。\n${geo.state.stopped ? "地圖還沒查完，過一分鐘再傳一次會接著查。" : "可以加上城市名稱（例如第一行寫「東京 3 天」），或換成當地語言的寫法再試。"}`)]);
    r.timedOut = geo.state.stopped;
    q = { ...q, days: r.trip.days.length };
    const code = await shareCode(E, r.trip), id = rid();
    const link = origin && (await put(env, "t:" + id, code, TTL_TRIP)) ? `${origin}/t/${id}` : `${site(env)}/#share-${code}`;
    const tunable = q.rid || q.dests.length;
    if (lastKey && tunable) await put(env, lastKey, M.encodeState("plan", q), TTL_LAST);
    const messages = M.tripMessages(E, r, q, { link, site: site(env), today });
    if (!tunable) delete messages[messages.length - 1].quickReply; // 沒有儲存空間就不能接著調整
    return { messages, fallback: M.tripText(E, r, link), result: r };
  };
  const run = async (q) => {
    if (q.start && q.start < today) q = { ...q, start: "" };
    if (!q.rid) {
      q = { ...q, dests: q.dests.filter((k) => destLabel(E, [k])) };
      const r = planByDest(E, q, now);
      return r ? finish(r, q) : only(M.notUnderstood());
    }
    const saved = JSON.parse((await get(env, "p:" + q.rid)) || "null");
    if (!saved) return only([M.plain("這份行程放太久了，請把地點再貼一次。")]);
    const r = await planByPlaces(E, { ...q, ...saved }, now, expandShort);
    return r ? finish(r, q) : only(M.askPlaces());
  };
  const runOrAsk = (q, intro) => (q.days ? run(q) : only(M.askDays(destLabel(E, q.dests), q, intro)));

  if (input.postback) {
    const { a, q } = input.postback;
    if (a === "dest") return only(M.askDest(E.DB.destinations.length));
    if (a === "paste") return only(M.askPlaces());
    if (a === "days" && q.dests.length) return runOrAsk({ ...q, days: 0 });
    if (a === "plan" && (q.rid || q.dests.length)) return run(q);
    return only(M.notUnderstood());
  }
  if (input.location) {
    let best = null, bk = 1e9;
    for (const d of E.DB.destinations) if (d.location) { const km = E.hav(input.location, d.location); if (km < bk) { bk = km; best = d; } }
    if (!best || bk > 120) return only(M.notUnderstood());
    return only(M.askDays(E.L(best.name), { dests: [best.id] }, `這裡離${E.L(best.name)}約 ${Math.round(bk)} 公里。`));
  }

  const text = (input.text || "").slice(0, 5000);
  if (!text || /^(說明|幫助|選單|help|menu|hi|hello|嗨|你好|哈囉|開始)[!！。~～]*$/i.test(text)) return only(M.welcome(helpUrl(origin)));
  if (/^(想去哪裡|排行程|幫我排行程|熱門城市)$/.test(text)) return only(M.askDest(E.DB.destinations.length));
  if (/^(貼上地點|貼地點)$/.test(text)) return only(M.askPlaces());

  const found = U.findDests(text), { o } = U.options(text, today);
  // 「想去曼谷玩」的「曼谷玩」不是指定景點
  o.must = o.must.split("、").map((w) => { let x = w; for (const n of found.names) if (x.toLowerCase().startsWith(n)) x = x.slice(n.length); return x.replace(/(自由行|旅遊|旅行|玩|走走|看看|逛逛)$/, "").replace(DAYS_TAIL, "").trim(); }).filter((w) => w.length >= 2).join("、").slice(0, 60);

  const body = U.stripHeader(text, found, today);
  const items = E.qpParse(body);
  const lines = body.split(/\r?\n/).filter((l) => l.trim()).length;
  const isSpot = (it) => { const n = it.name || it.gname; if (!n) return null; const f = U.findDests(n); if (f.names.some((x) => x === n.toLowerCase())) return null; return E.qpMatch(it, []); };
  const spots = items.map(isSpot).filter(Boolean);
  const marked = items.some((it) => it.day != null);
  const hasUrl = items.some((it) => it.url);
  const list = items.length && (hasUrl || (items.length >= 2 && (spots.length >= 1 || (lines >= 3 && found.dests.length))) || (marked && spots.length));
  if (list && !(items.length === 1 && !hasUrl && !marked)) {
    // 有城市和天數、但地點不多（每天不到 2 個）：剩下的時間用資料庫補滿
    const fill = !!(found.dests.length && o.days && !marked && items.length < o.days * 2);
    const keep = { text: body, dests: found.dests, fill, interests: o.interests, who: o.who };
    const q = { ...keep, days: marked ? 0 : o.days, pace: o.pace, start: marked ? "" : o.start };
    const r = await planByPlaces(E, q, now, expandShort);
    if (!r) return only(M.askPlaces());
    const id = rid();
    const kept = r.trip && (await put(env, "p:" + id, JSON.stringify(keep), TTL_PASTE));
    return finish(r, { rid: kept ? id : "", dests: [], pace: q.pace, start: q.start });
  }
  if (found.dests.length) return runOrAsk({ ...o, dests: found.dests });
  if (spots.length) {
    const a = spots[0];
    return runOrAsk({ ...o, dests: [a.destination], must: E.L(a.name) }, `「${E.L(a.name)}」在${E.L(E.DEST[a.destination].name)}，我會把它排進去。`);
  }
  // 沒提到地點、只說「改成 4 天」「輕鬆一點」：改上一份行程
  const delta = /(?:加|多)\s*[一1]?\s*天/.test(text) ? 1 : /(?:少|減)\s*[一1]?\s*天/.test(text) ? -1 : 0;
  if (lastKey && (delta || o.days || o.pace || o.start || o.who || o.interests.length)) {
    const last = await get(env, lastKey);
    if (last) {
      const { q } = M.decodeState(last);
      q.days = delta ? Math.max(1, q.days + delta) : o.days || q.days;
      for (const k of ["pace", "start", "who"]) if (o[k]) q[k] = o[k];
      if (o.interests.length) q.interests = [...new Set([...q.interests, ...o.interests])].slice(-4);
      return run(q);
    }
  }
  if (o.days) return only(M.askDest(E.DB.destinations.length));
  return only(M.notUnderstood(text.length <= 12 ? text : ""));

}
const DAYS_TAIL = /[\d一二兩三四五六七八九十]+\s*[天日].*$/;

/* ---------- 儲存（KV）：沒設定或額度用完時照樣能排，只是少了短網址與接著調整 ---------- */
async function get(env, k) { try { return env.STORE ? await env.STORE.get(k) : null; } catch { return null; } }
async function put(env, k, v, ttl) { try { if (!env.STORE) return false; await env.STORE.put(k, v, { expirationTtl: ttl }); return true; } catch (x) { console.error("kv", x && x.message); return false; } }
async function hash(s) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)))].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join(""); }

/* ---------- 資料庫沒有的地點：查 OpenStreetMap（每秒最多 1 次、結果存 30 天） ---------- */
export function geocoder(env, budget = GEO_BUDGET_MS) {
  const state = { stopped: false }, begin = Date.now();
  let last = 0, n = 0;
  async function fetchJSON(u) {
    const key = "g:" + (await hash(u));
    const hit = await get(env, key);
    if (hit) return JSON.parse(hit);
    if (n >= GEO_MAX || Date.now() - begin > budget) { state.stopped = true; throw new Error("geocode budget"); }
    n++;
    const wait = 1100 - (Date.now() - last);
    if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
    last = Date.now();
    const r = await fetch(u, { headers: { Accept: "application/json", "User-Agent": env.NOMINATIM_UA || "line-trip-planner/1.0" }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) { state.stopped = true; throw new Error("geocode " + r.status); }
    const j = await r.json();
    await put(env, key, JSON.stringify(j), TTL_GEO);
    return j;
  }
  return { fetchJSON, state };
}
// 展開 Google 地圖短網址，只跟隨 Google 的網址
const SHORT = new Set(["maps.app.goo.gl", "goo.gl"]);
export async function expandShort(u) {
  let cur = u;
  for (let i = 0; i < 4; i++) {
    const x = new URL(cur);
    if (x.protocol !== "https:") return "";
    if (!SHORT.has(x.hostname)) return /(^|\.)google\.[a-z.]+$/.test(x.hostname) ? cur : "";
    const loc = (await fetch(cur, { redirect: "manual", signal: AbortSignal.timeout(5000) })).headers.get("Location");
    if (!loc) return "";
    cur = new URL(loc, cur).toString();
  }
  return "";
}

/* ---------- 行程短網址：轉到網站的分享頁 ---------- */
async function openTrip(url, env) {
  const id = url.pathname.slice(3);
  const code = /^[\w-]{8,40}$/.test(id) ? await get(env, "t:" + id) : null;
  return new Response(null, { status: 302, headers: { Location: code ? `${site(env)}/#share-${code}` : `${site(env)}/`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

/* ---------- 一鍵設定：Webhook 網址與圖文選單 ---------- */
const page = (html, status = 200) => new Response(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>LINE 小幫手設定</title><style>body{font:16px/1.7 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#15302e;background:#f5f0e6}input,button{font:inherit;padding:.6rem;width:100%;box-sizing:border-box;margin:.4rem 0}button{background:#0e6e6a;color:#fff;border:0;border-radius:8px}</style><h1>LINE 小幫手設定</h1>${html}</html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
async function setup(request, env, origin) {
  const missing = ["LINE_CHANNEL_SECRET", "LINE_CHANNEL_ACCESS_TOKEN"].filter((k) => !env[k]);
  if (missing.length) return page(`<p>還缺少：${missing.join("、")}。請到 Cloudflare 這個 Worker 的 Settings → Variables and Secrets 新增後再回來。</p>`, 503);
  if (request.method !== "POST") return page(`<p>輸入 LINE 的 Channel secret 確認是你本人，按下後會自動設定 Webhook 網址和聊天室下方的選單。</p><form method="post"><input type="password" name="secret" placeholder="Channel secret" autocomplete="off" required><button>開始設定</button></form>`);
  const given = String((await request.formData()).get("secret") || "").trim();
  if ((await hash(given)) !== (await hash(env.LINE_CHANNEL_SECRET))) return page("<p>Channel secret 不對，請回上一頁再試。</p>", 403);
  const log = [];
  const step = async (name, f) => { try { const x = await f(); log.push(`✅ ${name}${x ? "：" + x : ""}`); return true; } catch (x) { log.push(`❌ ${name}：${x.message}`); return false; } };
  await step("存取權杖可用", async () => (await call(env, "/info", undefined, "GET")).displayName);
  await step("Webhook 網址", async () => { await call(env, "/channel/webhook/endpoint", { endpoint: origin + "/webhook" }, "PUT"); return origin + "/webhook"; });
  await step("聊天室下方選單", () => installRichMenu(env));
  await step("儲存空間（KV）", async () => { if (!(await put(env, "check", "1", 60))) throw new Error("沒有綁定 STORE，短網址與接著調整不能用"); });
  const hook = await call(env, "/channel/webhook/endpoint", undefined, "GET").catch(() => ({}));
  log.push(hook.active ? "✅ Use webhook 已開啟" : "⚠️ 還要到 LINE Developers → Messaging API 分頁，把「Use webhook」打開");
  return page(`<ul>${log.map((l) => `<li>${esc(l)}</li>`).join("")}</ul><p>完成後用手機加好友，傳「東京 5 天」試試看。</p>`);
}
export function richMenu(env) {
  const W = 2500, H = 843, w = [833, 834, 833];
  const act = [
    { type: "postback", label: "幫我排行程", data: "a=dest", displayText: "幫我排行程" },
    { type: "postback", label: "貼上地點排", data: "a=paste", displayText: "貼上地點排", inputOption: "openKeyboard" },
    { type: "uri", label: "看推薦行程", uri: `${site(env)}/?openExternalBrowser=1#regions` }];
  let x = 0;
  return { size: { width: W, height: H }, selected: true, name: "manxing-main", chatBarText: "排行程", areas: act.map((action, i) => { const a = { bounds: { x, y: 0, width: w[i], height: H }, action }; x += w[i]; return a; }) };
}
async function installRichMenu(env) {
  const old = ((await call(env, "/richmenu/list", undefined, "GET")).richmenus || []).filter((m) => m.name === "manxing-main");
  const { richMenuId } = await call(env, "/richmenu", richMenu(env));
  const r = await fetch(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, { method: "POST", headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, "Content-Type": "image/jpeg" }, body: richMenuImage });
  if (!r.ok) throw new Error(`選單圖片上傳失敗 ${r.status}`);
  await call(env, `/user/all/richmenu/${richMenuId}`);
  for (const m of old) await call(env, `/richmenu/${m.richMenuId}`, undefined, "DELETE").catch(() => {});
}
