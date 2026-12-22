import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker, { respond, verify, richMenu, expandShort } from "../src/index.js";
import { decodeState, encodeState } from "../src/messages.js";
import { newEngine } from "../src/planner.js";

const NOW = Date.parse("2026-12-22T06:00:00Z");
const kv = () => { const m = new Map(); return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) }; };
const mkEnv = () => ({ SITE_URL: "https://site.test/app", LINE_CHANNEL_SECRET: "s3cret", LINE_CHANNEL_ACCESS_TOKEN: "tok", STORE: kv() });
const say = (text, env = mkEnv(), who = "U1") => respond({ text }, env, { origin: "https://bot.test", who, now: NOW });
const tap = (item, env, date) => { const st = decodeState(item.action.data); if (date) st.q.start = date; return respond({ postback: st }, env, { origin: "https://bot.test", who: "U1", now: NOW }); };
const quick = (r, label) => r.messages.at(-1).quickReply.items.find((i) => i.action.label === label);
const stops = (r) => r.result.trip.days.map((d) => d.stops.map((s) => s.name));
const E = newEngine();

globalThis.fetch = async (u) => { throw new Error("unexpected fetch " + u); };

// LINE 訊息格式的上限
function check(messages) {
  assert.ok(messages.length >= 1 && messages.length <= 5);
  for (const m of messages) {
    if (m.type === "flex") {
      assert.ok(m.altText.length <= 400);
      assert.ok(m.contents.contents.length <= 12);
      assert.ok(Buffer.byteLength(JSON.stringify(m.contents)) <= 50000);
      for (const b of m.contents.contents) assert.ok(Buffer.byteLength(JSON.stringify(b)) <= 30000);
    } else if (m.type === "image") assert.match(m.originalContentUrl, /^https:/);
    else assert.ok(m.text.length <= 5000);
    const items = m.quickReply ? m.quickReply.items : [];
    assert.ok(items.length <= 13);
    JSON.stringify(m, (k, v) => {
      if (v && v.type === "uri") { assert.ok(v.uri.length <= 1000, v.uri.length); assert.match(v.uri, /^https:/); }
      if (v && ["postback", "datetimepicker"].includes(v.type)) assert.ok(v.data.length <= 300);
      if (v && v.type && v.label) assert.ok(Array.from(v.label).length <= 20);
      if (k === "text") assert.ok(typeof v === "string" && v.length > 0);
      return v;
    });
  }
}

test("城市＋天數直接排好", async () => {
  const r = await say("東京5天4夜 美食 輕鬆 3/20出發");
  check(r.messages);
  assert.equal(r.result.trip.days.length, 5);
  assert.equal(r.result.trip.start, "2027-03-20");
  assert.match(JSON.stringify(r.messages), /3\/20（六）/);
});
test("晚餐排在傍晚", async () => {
  const { trip } = (await say("東京 4 天")).result;
  trip.days.forEach((_, i) => E.schedule(trip, i).rows.filter((x) => /^晚餐/.test(x.s.name)).forEach((x) => assert.ok(x.st >= 17 * 60)));
});
test("只說城市會問天數，點按鈕就排", async () => {
  const env = mkEnv(), r = await say("我要去曼谷玩", env);
  check(r.messages);
  assert.match(r.messages[0].text, /曼谷想玩幾天/);
  const r2 = await tap(quick(r, "4 天"), env);
  assert.equal(r2.result.trip.days.length, 4);
  assert.deepEqual(r2.result.missing, []);
});
test("指定景點與帶小孩", async () => {
  const r = await say("想帶小孩去大阪四天，想去環球影城和海遊館");
  const all = stops(r).flat().join();
  assert.match(all, /環球影城/); assert.match(all, /海遊館/);
  assert.deepEqual(r.result.missing, []);
});
test("墨西哥城不會變成整個墨西哥；國家可以跨城市", async () => {
  const r = await say("墨西哥城三天");
  assert.equal(r.result.trip.dest, "mexico-city");
  assert.equal(r.result.trip.days.flatMap((d) => d.stops).filter((s) => s.aid && !/^mexico-city/.test(E.ATTR[s.aid].destination)).length, 0);
  const jp = await say("日本 14天");
  check(jp.messages);
  assert.equal(jp.result.trip.days.length, 14);
  jp.result.trip.days.forEach((d, i) => { const s = E.schedule(jp.result.trip, i); if (s.rows.length) assert.ok(s.rows[0].st < 13 * 60, `第 ${i + 1} 天太晚開始`); });
});
test("貼上一串地點、再加一天、選日期", async () => {
  const env = mkEnv();
  const r = await say("東京 2天\n淺草寺\n晴空塔\n明治神宮\n秋葉原\nSHIBUYA SKY", env);
  check(r.messages);
  assert.equal(r.result.trip.days.length, 2);
  assert.equal(stops(r).flat().filter((n) => !/餐/.test(n)).length, 5);
  assert.deepEqual(r.result.missing, []);
  assert.equal((await tap(quick(r, "加一天"), env)).result.trip.days.length, 3);
  const dated = await tap(quick(r, "選出發日期"), env, "2027-02-01");
  assert.equal(dated.result.trip.start, "2027-02-01");
  assert.equal(dated.result.dated, true);
});
test("自己分好天就照著分", async () => {
  const r = await say("第一天\n淺草寺\n晴空塔\n第二天\n明治神宮");
  assert.equal(r.result.trip.days.length, 2);
  assert.match(stops(r)[1].join(), /明治神宮/);
  assert.doesNotMatch(stops(r)[0].join(), /明治神宮/);
});
test("單一景點會先問天數", async () => {
  const r = await say("淺草寺");
  assert.match(r.messages[0].text, /淺草寺.*東京/s);
});
test("接著說「加一天」「輕鬆一點」會改上一份", async () => {
  const env = mkEnv();
  await say("首爾 3 天", env);
  assert.equal((await say("加一天", env)).result.trip.days.length, 4);
  const r = await say("改成5天，輕鬆一點", env);
  assert.equal(r.result.trip.days.length, 5);
  assert.equal(quick(r, "輕鬆一點"), undefined);
  assert.equal((await say("加一天", env, "別人")).result, undefined);
});
test("閒聊、說明、定位", async () => {
  for (const t of ["你好", "謝謝", "想去哪裡", "貼上地點", "今天天氣如何", "你好\n我想問一下\n可以退款嗎"]) check((await say(t)).messages);
  const r = await respond({ location: { lat: 35.0, lng: 135.77 } }, mkEnv(), { now: NOW });
  assert.match(r.messages[0].text, /京都想玩幾天/);
});
test("沒有儲存空間也能排", async () => {
  const env = mkEnv(); delete env.STORE;
  const r = await say("東京\n淺草寺\n明治神宮", env);
  check(r.messages);
  assert.match(JSON.stringify(r.messages), /site\.test\/app\/#share-z/);
});
test("不同旅客的地點不會混在一起；查不到會說", async () => {
  const env = mkEnv(), old = globalThis.fetch;
  globalThis.fetch = async (u) => Response.json(/%E7%A5%9E%E7%A7%98%E5%92%96%E5%95%A1/.test(String(u)) ? [{ osm_type: "node", osm_id: 9, lat: "35.70", lon: "139.77", name: "神秘咖啡", category: "amenity", type: "cafe", extratags: {}, namedetails: {}, display_name: "x" }] : []);
  try {
    const r = await say("東京 1天\n淺草寺\n神秘咖啡\n不存在的店名啦", env);
    assert.match(stops(r).flat().join(), /神秘咖啡/);
    assert.deepEqual(r.result.missing, ["不存在的店名啦"]);
    assert.equal(newEngine().ATTR["u-n9"], undefined);
  } finally { globalThis.fetch = old; }
});
test("按鈕狀態可還原且不超過 300 字", () => {
  const q = { rid: "", dests: ["tokyo", "osaka"], days: 5, interests: ["美食"], pace: "悠閒", who: "帶小孩", start: "2027-01-02", must: "a&b=c" };
  assert.deepEqual(decodeState(encodeState("plan", q)).q, { ...q, must: "a b c" });
  assert.ok(encodeState("plan", { ...q, must: "很".repeat(400) }).length <= 300);
});
test("台北五天＋公司的地圖短網址：排滿五天，公司當出發點", async () => {
  const old = globalThis.fetch, text = "台北五天\n\nhttps://maps.app.goo.gl/uH2rS4qkowukg65L7?g_st=ic";
  const place = "達欣工程股份有限公司, 106台灣臺北市大安區龍雲里敦化南路二段92號9樓";
  const net = (geo, link = true) => async (u) => {
    u = String(u);
    if (u.startsWith("https://maps.app.goo.gl/")) { if (!link) throw new Error("down"); return new Response(null, { status: 302, headers: { Location: "https://maps.google.com/?q=" + encodeURIComponent(place) + "&ftid=0x1:0x2" } }); }
    const q = new URL(u).searchParams.get("q");
    return Response.json(geo && q === "臺北市大安區敦化南路二段" ? [{ osm_type: "way", osm_id: 5, lat: "25.0290", lon: "121.5490", name: "敦化南路二段", category: "highway", type: "primary" }] : []);
  };
  const full = (r) => { check(r.messages); assert.equal(r.result.trip.days.length, 5); assert.equal(r.result.trip.dest, "taipei"); assert.ok(r.result.trip.days.filter((d) => d.stops.some((s) => s.aid)).length >= 4); };
  try {
    globalThis.fetch = net(true);
    const env = mkEnv(), r = await say(text, env);
    full(r); assert.equal(r.result.trip.hotel, "達欣工程股份有限公司"); assert.equal(r.result.trip.base.lat, 25.029); assert.deepEqual(r.result.missing, []);
    const more = await tap(quick(r, "加一天"), env);
    assert.equal(more.result.trip.days.length, 6); assert.equal(more.result.from, "達欣工程股份有限公司");
    globalThis.fetch = net(false);
    const r2 = await say(text); full(r2); assert.equal(r2.result.fromUnknown, true);
    globalThis.fetch = net(false, false);
    full(await say(text));
  } finally { globalThis.fetch = old; }
});
test("指定少數景點時會排進去並補滿其他天", async () => {
  const r = await say("東京 4天\n淺草寺\n明治神宮");
  const all = stops(r).flat().join();
  assert.match(all, /淺草寺/); assert.match(all, /明治神宮/);
  const zoo = await say("東京 4天\n鎌倉大佛\n東京迪士尼度假區"); // 較遠的和整天型的也要排得進去
  assert.match(stops(zoo).flat().join(), /大佛/); assert.match(stops(zoo).flat().join(), /迪士尼/); assert.deepEqual(zoo.result.left, []);
  assert.ok(r.result.added >= 4); assert.ok(r.result.trip.days.every((d) => d.stops.some((s) => s.aid)));
});
test("短網址只跟隨 Google", async () => {
  const old = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(null, { status: 302, headers: { Location: "https://evil.test/x" } });
    assert.equal(await expandShort("https://maps.app.goo.gl/a"), "");
    globalThis.fetch = async () => new Response(null, { status: 302, headers: { Location: "https://www.google.com/maps/place/x" } });
    assert.equal(await expandShort("https://maps.app.goo.gl/a"), "https://www.google.com/maps/place/x");
  } finally { globalThis.fetch = old; }
});
test("webhook：簽章、群組規則、短網址轉址", async () => {
  const env = mkEnv(), old = globalThis.fetch, calls = [], jobs = [];
  globalThis.fetch = async (u, o) => { calls.push([String(u), JSON.parse(o.body)]); return Response.json({}); };
  const ctx = { waitUntil: (p) => jobs.push(p) };
  const send = async (events, sig) => {
    const body = JSON.stringify({ events });
    const r = await worker.fetch(new Request("https://bot.test/webhook", { method: "POST", body, headers: { "x-line-signature": sig || createHmac("sha256", "s3cret").update(body).digest("base64") } }), env, ctx);
    await Promise.all(jobs.splice(0));
    return r.status;
  };
  const msg = (text, source, extra = {}) => ({ type: "message", replyToken: "rt", source, message: { type: "text", text, ...extra } });
  try {
    assert.equal(await send([msg("東京 2 天", { type: "user", userId: "U1" })], "AAAA"), 401);
    assert.equal(calls.length, 0);
    assert.equal(await send([msg("東京 2 天", { type: "user", userId: "U1" })]), 200);
    const out = calls.find(([u]) => u.endsWith("/message/reply"));
    assert.equal(out[1].replyToken, "rt"); check(out[1].messages);
    calls.length = 0;
    await send([msg("我們去東京 2 天吧", { type: "group", groupId: "G" })]);
    assert.equal(calls.length, 0);
    await send([msg("@小幫手 東京 2 天", { type: "group", groupId: "G" }, { mention: { mentionees: [{ index: 0, length: 4, isSelf: true }] } })]);
    assert.equal(calls.length, 1);
    const id = [...env.STORE.m.keys()].find((k) => k.startsWith("t:")).slice(2);
    const r = await worker.fetch(new Request("https://bot.test/t/" + id + "?openExternalBrowser=1"), env, ctx);
    assert.match(r.headers.get("Location"), /^https:\/\/site\.test\/app\/#share-z/);
    // 儲存的內容不含使用者 id
    assert.doesNotMatch(JSON.stringify([...env.STORE.m]), /"U1"|U1[^\w]/);
  } finally { globalThis.fetch = old; }
});
test("加好友和「說明」會先傳使用說明圖", async () => {
  const env = mkEnv(), old = globalThis.fetch, calls = [], jobs = [];
  globalThis.fetch = async (u, o) => { calls.push(JSON.parse(o.body)); return Response.json({}); };
  try {
    const body = JSON.stringify({ events: [{ type: "follow", replyToken: "rt", source: { type: "user", userId: "U1" } }] });
    await worker.fetch(new Request("https://bot.test/webhook", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", "s3cret").update(body).digest("base64") } }), env, { waitUntil: (p) => jobs.push(p) });
    await Promise.all(jobs);
  } finally { globalThis.fetch = old; }
  const [img, txt] = calls[0].messages;
  assert.equal(img.type, "image");
  assert.match(img.originalContentUrl, /^https:\/\/bot\.test\/help\.jpg/);
  assert.ok(txt.quickReply.items.length);
  assert.equal((await say("說明")).messages[0].type, "image");
  const r = await worker.fetch(new Request(img.originalContentUrl), env, {});
  assert.equal(r.headers.get("Content-Type"), "image/jpeg");
});
test("圖文選單範圍蓋滿整張圖", () => {
  const m = richMenu(mkEnv());
  assert.equal(m.areas.reduce((s, a) => s + a.bounds.width, 0), m.size.width);
});
