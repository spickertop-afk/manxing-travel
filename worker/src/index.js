// 漫行圖 AI 行程後端：網站把問卷提示送來，這裡檢查人機驗證與次數後呼叫 Claude，
// 再把文字一路串流回網站。API 金鑰只存在 Cloudflare 的 secret 裡。
import Anthropic from "@anthropic-ai/sdk";

const MAX_PROMPT_CHARS = 40000;
const SYSTEM =
  "你是「漫行圖」旅遊網站的行程規劃助手。只處理旅遊行程的規劃、調整與景點介紹，" +
  "並完全依照使用者訊息指定的 JSON 格式回覆，不要輸出 JSON 以外的文字。" +
  "如果要求與旅遊行程無關，回覆 {\"error\":\"off_topic\"}。";

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : allowed[0] || "",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const err = (code, status, headers) =>
  new Response(JSON.stringify({ code }), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  });

async function verifyTurnstile(token, ip, env) {
  if (!env.TURNSTILE_SECRET) return true; // 尚未設定時略過（上線前請設定）
  if (!token) return false;
  const body = new FormData();
  body.append("secret", env.TURNSTILE_SECRET);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  const j = await r.json().catch(() => ({}));
  return !!j.success;
}

// 回傳 true 代表還有額度（並記上一次）
async function takeQuota(ip, env) {
  if (!env.RATE) return true;
  const day = new Date().toISOString().slice(0, 10);
  const ipKey = `ip:${day}:${ip}`;
  const allKey = `all:${day}`;
  const [ipN, allN] = await Promise.all([env.RATE.get(ipKey), env.RATE.get(allKey)]);
  if (+(ipN || 0) >= +(env.PER_IP_DAILY || 5)) return "ip";
  if (+(allN || 0) >= +(env.GLOBAL_DAILY || 100)) return "all";
  const ttl = { expirationTtl: 60 * 60 * 48 };
  await Promise.all([
    env.RATE.put(ipKey, String(+(ipN || 0) + 1), ttl),
    env.RATE.put(allKey, String(+(allN || 0) + 1), ttl),
  ]);
  return true;
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const h = cors(origin, env);
    if (request.method === "OPTIONS") return new Response(null, { headers: h });
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/config")
      return new Response(JSON.stringify({ sitekey: env.TURNSTILE_SITEKEY || "" }), {
        headers: { ...h, "Content-Type": "application/json" },
      });
    // 「貼上就排」：展開 Google 地圖短網址（只接受 Google 的短網址，避免被拿來亂連）
    if (request.method === "GET" && url.pathname === "/expand") return expand(url, h);
    // 「貼上就排」：使用者貼的新地點與行程先進審核佇列，不會直接公開
    if (request.method === "POST" && url.pathname === "/submit") return submit(request, env, h, origin);
    // 站長讀取／刪除審核佇列：Authorization: Bearer <ADMIN_TOKEN>
    if (url.pathname === "/submissions") return submissions(request, url, env, h);
    if (request.method !== "POST" || url.pathname !== "/plan") return err("not_found", 404, h);
    if (!h["Access-Control-Allow-Origin"] || h["Access-Control-Allow-Origin"] !== origin) return err("forbidden", 403, h);

    let body;
    try { body = await request.json(); } catch { return err("bad_request", 400, h); }
    const prompt = typeof body.prompt === "string" ? body.prompt : "";
    if (!prompt) return err("bad_request", 400, h);
    if (prompt.length > MAX_PROMPT_CHARS) return err("prompt_too_large", 413, h);

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (!(await verifyTurnstile(body.token, ip, env))) return err("captcha_failed", 403, h);
    const q = await takeQuota(ip, env);
    if (q === "ip") return err("daily_limit", 429, h);
    if (q === "all") return err("site_busy", 429, h);

    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const enc = new TextEncoder();

    ctx.waitUntil((async () => {
      try {
        const stream = client.beta.messages.stream({
          model: env.MODEL || "claude-opus-5-5",
          max_tokens: 32000,
          output_config: { effort: "low" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: SYSTEM,
          messages: [{ role: "user", content: prompt }],
        });
        stream.on("text", (t) => { writer.write(enc.encode(t)).catch(() => {}); });
        const msg = await stream.finalMessage();
        if (msg.stop_reason === "refusal") await writer.write(enc.encode("\n\u0000ERR:refused"));
        else if (msg.stop_reason === "max_tokens") await writer.write(enc.encode("\n\u0000ERR:prompt_too_large"));
      } catch (e) {
        const code = e instanceof Anthropic.RateLimitError ? "rate_limited"
          : e instanceof Anthropic.AuthenticationError ? "server_config"
          : e instanceof Anthropic.APIError ? "upstream_error" : "upstream_error";
        console.error("claude error", e && e.message);
        await writer.write(enc.encode("\n\u0000ERR:" + code)).catch(() => {});
      } finally {
        await writer.close().catch(() => {});
      }
    })());

    return new Response(readable, {
      headers: { ...h, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  },
};

const SHORT_HOSTS = new Set(["maps.app.goo.gl", "goo.gl"]);
async function expand(url, h) {
  const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { ...h, "Content-Type": "application/json" } });
  let u;
  try { u = new URL(url.searchParams.get("u") || ""); } catch { return json({ code: "bad_request" }, 400); }
  if (u.protocol !== "https:" || !SHORT_HOSTS.has(u.hostname)) return json({ code: "not_allowed" }, 400);
  let cur = u.toString();
  for (let i = 0; i < 4; i++) {
    const r = await fetch(cur, { redirect: "manual" });
    const loc = r.headers.get("Location");
    if (!loc) break;
    cur = new URL(loc, cur).toString();
    const host = new URL(cur).hostname;
    if (!SHORT_HOSTS.has(host)) {
      if (!/(^|\.)google\.[a-z.]+$/.test(host)) return json({ code: "not_allowed" }, 400);
      return json({ url: cur });
    }
  }
  return json({ code: "not_found" }, 404);
}

async function submit(request, env, h, origin) {
  const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { ...h, "Content-Type": "application/json" } });
  if (h["Access-Control-Allow-Origin"] !== origin) return json({ code: "forbidden" }, 403);
  if (!env.RATE) return json({ code: "not_configured" }, 503);
  const raw = await request.text();
  if (raw.length > 60000) return json({ code: "too_large" }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ code: "bad_request" }, 400); }
  if (!body || !Array.isArray(body.places) || body.places.length > 60) return json({ code: "bad_request" }, 400);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  const k = `subip:${day}:${ip}`;
  const n = +((await env.RATE.get(k)) || 0);
  if (n >= +(env.SUBMIT_PER_IP_DAILY || 20)) return json({ code: "daily_limit" }, 429);
  await env.RATE.put(k, String(n + 1), { expirationTtl: 60 * 60 * 48 });
  const id = `sub:${new Date().toISOString()}:${crypto.randomUUID().slice(0, 8)}`;
  await env.RATE.put(id, JSON.stringify({ at: new Date().toISOString(), country: request.cf && request.cf.country, ...body }), { expirationTtl: 60 * 60 * 24 * 90 });
  return json({ ok: true });
}

async function submissions(request, url, env, h) {
  const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  const auth = request.headers.get("Authorization") || "";
  if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) return json({ code: "forbidden" }, 403);
  if (!env.RATE) return json({ code: "not_configured" }, 503);
  if (request.method === "DELETE") {
    const key = url.searchParams.get("key") || "";
    if (!key.startsWith("sub:")) return json({ code: "bad_request" }, 400);
    await env.RATE.delete(key);
    return json({ ok: true });
  }
  const list = await env.RATE.list({ prefix: "sub:", cursor: url.searchParams.get("cursor") || undefined, limit: 200 });
  const items = await Promise.all(list.keys.map(async (k) => ({ key: k.name, ...(JSON.parse((await env.RATE.get(k.name)) || "{}")) })));
  return json({ items, cursor: list.list_complete ? null : list.cursor });
}
