// 從網站的 index.html 取出排行程用的函式、從 db.json 取出需要的欄位，產生 src/*.gen.js。
// LINE 機器人因此和網站用同一套排程規則；網站改了，重新部署就會跟著更新。
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parse } from "acorn";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const src = join(here, "../src");

/* ---------- 排程函式 ---------- */
// 機器人直接用到的函式；它們用到的其他函式會自動一起帶出來
const ROOTS = ["qpParse", "qpMatch", "qpNorm", "qpResolve", "qpPlan", "qpAutoDays", "ruleIt", "tripFromAI", "newTrip",
  "schedule", "packTrip", "zipStr", "gmParse", "addDays", "hhmm", "hav", "L", "isBig", "isNight", "baseLeg", "dirURL", "qURL", "rHit", "QP_DAY", "qpGeocode"];
// 由 engine-prelude 提供，不從網站拿
const PROVIDED = new Set(["DB", "ATTR", "DEST", "CTRY", "INTEREST", "LANG", "sget", "sset", "qpFetchJSON", "AI_API", "aiCur", "matchDests"]);

const html = readFileSync(join(root, "index.html"), "utf8");
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).sort((a, b) => b.length - a.length)[0];
const ast = parse(script, { ecmaVersion: "latest", sourceType: "script" });

const decl = new Map(); // 名稱 -> 頂層宣告
for (const n of ast.body) {
  if (n.type === "FunctionDeclaration") decl.set(n.id.name, n);
  else if (n.type === "VariableDeclaration") for (const d of n.declarations) if (d.id.type === "Identifier") decl.set(d.id.name, { ...d, kind: n.kind });
}
function idents(node, out = new Set()) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) { node.forEach((x) => idents(x, out)); return out; }
  if (node.type === "Identifier") { out.add(node.name); return out; }
  for (const k in node) {
    if (k === "type" || k === "start" || k === "end") continue;
    if (k === "property" && node.type === "MemberExpression" && !node.computed) continue;
    if (k === "key" && node.type === "Property" && !node.computed) continue;
    idents(node[k], out);
  }
  return out;
}
const need = new Set();
const queue = [...ROOTS];
while (queue.length) {
  const name = queue.pop();
  if (need.has(name) || PROVIDED.has(name)) continue;
  const n = decl.get(name);
  if (!n) { if (ROOTS.includes(name)) throw new Error(`index.html 裡找不到 ${name}，LINE 機器人需要它`); continue; }
  need.add(name);
  for (const id of idents(n)) if (decl.has(id)) queue.push(id);
}
let parts = [...need].map((n) => decl.get(n)).sort((a, b) => a.start - b.start)
  .map((n) => (n.kind ? `${n.kind} ${script.slice(n.start, n.end)};` : script.slice(n.start, n.end)));

// 名稱正規化很花時間（每個地點要比對一千多個景點），結果記在模組裡重複使用
const normAt = parts.findIndex((p) => /^const qpNorm=s=>/.test(p));
if (normAt < 0) throw new Error("index.html 的 qpNorm 寫法變了，請更新 tools/gen.mjs");
parts[normAt] = parts[normAt].replace("const qpNorm=s=>", "const qpNormRaw=s=>") +
  "\nconst qpNorm=s=>{let v=NORM.get(s);if(v===undefined){v=qpNormRaw(s);if(NORM.size<20000)NORM.set(s,v)}return v};";

writeFileSync(join(src, "engine.gen.js"), `// 自動產生（tools/gen.mjs），不要手動修改
const NORM = new Map();
export function createEngine(data, { fetchJSON }) {
const window = globalThis;
const DB = data, LANG = "zh-Hant", AI_API = "";
let ATTR = Object.fromEntries(DB.attractions.map((a) => [a.id, a]));
let aiCur = null;
const DEST = Object.fromEntries(DB.destinations.map((d) => [d.id, d]));
const CTRY = Object.fromEntries(DB.countries.map((c) => [c.id, c]));
const INTEREST = Object.fromEntries(DB.taxonomy.interests.map((i) => [i.id, i.name["zh-Hant"]]));
const sget = (k, d) => d, sset = () => {};
const qpFetchJSON = fetchJSON;
// 機器人先認好目的地，再用「@id,id」傳進來，避免「墨西哥城」被當成整個墨西哥
const matchDests = (q) => (String(q || "")[0] === "@" ? q.slice(1).split(",").map((id) => DEST[id]).filter(Boolean) : []);
${parts.join("\n")}
const ruleTrip = (p) => { const it = ruleIt(p); if (!it) return null; aiCur = { it, p }; const t = tripFromAI();
  // 晚餐與夜間景點保留原本排好的時間，才不會被往前擠到下午
  t.days.forEach((d, i) => d.stops.forEach((s, j) => { const x = it.days[i].items[j]; if (x && /^\\d{2}:\\d{2}$/.test(x.time) && (/^晚餐/.test(s.name) || (s.aid && isNight(ATTR[s.aid])))) s.time = x.time; }));
  return t; };
return { DB, ATTR, DEST, CTRY, ruleTrip, ${ROOTS.filter((r) => r !== "ruleIt" && r !== "tripFromAI").join(", ")} };
}
`);

/* ---------- 資料 ---------- */
const db = JSON.parse(readFileSync(join(root, "db.json"), "utf8"));
const zh = (o) => (o ? { "zh-Hant": o["zh-Hant"] || o.en } : null);
const both = (o) => ({ "zh-Hant": o["zh-Hant"], en: o.en });
const data = {
  taxonomy: { interests: db.taxonomy.interests.map((i) => ({ id: i.id, name: both(i.name), synonyms: i.synonyms })) },
  countries: db.countries.map((c) => ({ id: c.id, name: both(c.name), currency: c.currency })),
  destinations: db.destinations.map((d) => ({ id: d.id, name: both(d.name), country: d.country, location: d.location })),
  attractions: db.attractions.map((a) => ({
    id: a.id, name: both(a.name), destination: a.destination, country: a.country, category: a.category,
    interests: a.interests, audiences: a.audiences, location: a.location,
    access: a.access && a.access.nearest_station ? { nearest_station: zh(a.access.nearest_station) } : null,
    duration_min: a.duration_min, price: a.price,
    opening: { hours: (a.opening || {}).hours || null, closed_days: (a.opening || {}).closed_days || [] },
    booking_required: a.booking_required, tip: zh(a.tip), aliases: a.aliases, verified: a.verified,
  })),
};
writeFileSync(join(src, "data.gen.js"), `// 自動產生（tools/gen.mjs），不要手動修改\nexport default JSON.parse(${JSON.stringify(JSON.stringify(data))});\n`);
console.log(`engine: ${need.size} 個函式／常數；data: ${data.destinations.length} 目的地、${data.attractions.length} 景點`);
