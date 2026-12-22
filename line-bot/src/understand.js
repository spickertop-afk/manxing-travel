// 看懂旅客傳來的文字：目的地、天數、日期、興趣、步調，以及是不是一串地點。
const CN = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const cn = (s) => {
  if (/^\d+$/.test(s)) return +s;
  if (s.length === 1) return CN[s] || 0;
  if (s[0] === "十") return 10 + (CN[s[1]] || 0);
  return (CN[s[0]] || 0) * 10 + (CN[s[2]] || 0);
};
export const MAX_DAYS = 14;

// 常見的其他叫法 -> 資料庫目的地 id
const ALIAS = {
  那霸: "okinawa", 琉球: "okinawa", 迪拜: "dubai", 清州島: "jeju", 濟州: "jeju", 巴里島: "bali", 峇厘島: "bali", 巴厘島: "bali",
  嘉義: "alishan", 悉尼: "sydney", 三藩市: "san-francisco", 羅省: "los-angeles", 漢城: "seoul", 大峽谷: "las-vegas-grand-canyon", 尼加拉瀑布: "toronto-niagara",
  北海道: "hokkaido-sapporo", 富士山: "fuji-five-lakes", 河口湖: "fuji-five-lakes", 宮島: "hiroshima", 夏威夷: "honolulu", 歐胡島: "honolulu",
};
const COUNTRY_ALIAS = { 南韓: "KR", 臺灣: "TW", 土耳其: "TR", 阿聯酋: "AE", 杜拜酋長國: "AE", 澳大利亞: "AU", 新西蘭: "NZ", 意大利: "IT", 印度尼西亞: "ID", 泰國: "TH" };

const DAYS = /(?<!第\s*)(\d{1,2}|[一二兩三四五六七八九]?十[一二三四五六七八九]?|[一二兩三四五六七八九])\s*(?:天|日(?!\s*出|期))(?:\s*(?:\d{1,2}|[一二兩三四五六七八九十]{1,3})\s*[夜晚])?(?:\s*(?:遊|行程))?/;
const DATE = /(?:(20\d{2})\s*[\/年.\-]\s*)?(?<!\d)(1[0-2]|0?[1-9])\s*[\/月]\s*(3[01]|[12]\d|0?[1-9])(?!\d)\s*[日號号]?/;
const PACE = [[/悠閒|輕鬆|慢慢|慢遊|不要太趕|不趕/, "悠閒"], [/緊湊|充實|排滿|行程滿|特種兵/, "緊湊"], [/適中/, "適中"]];
const WHO = [[/小孩|親子|小朋友|孩子|寶寶|兒童/, "帶小孩"], [/長輩|爸媽|父母|長者|老人|阿公|阿嬤/, "帶長輩"]];
const EXTRA_INT = { 吃: "美食", 逛街: "購物", 買東西: "購物", 拍照: "攝影", 歷史: "歷史文化", 古蹟: "歷史文化", 大自然: "自然風景", 爬山: "登山健行", 樂園: "主題樂園", 酒吧: "夜生活", 海邊: "海灘水上", 玩水: "海灘水上", 看展: "博物館藝術" };

export function makeUnderstander(E) {
  const names = []; // [文字, {dest|country}]
  const add = (t, v) => { t = (t || "").toLowerCase().trim(); if (t.length >= 2) names.push([t, v]); };
  for (const d of E.DB.destinations) {
    const zh = d.name["zh-Hant"];
    add(zh, { dest: d.id });
    zh.split(/[・（）]/).forEach((x) => add(x, { dest: d.id }));
    add(d.name.en, { dest: d.id });
    (d.name.en || "").split(/\s*[&,(]\s*|\)/).forEach((x) => add(x, { dest: d.id }));
  }
  for (const k in ALIAS) if (E.DEST[ALIAS[k]]) add(k, { dest: ALIAS[k] });
  const taken = new Set(names.map((n) => n[0]));
  for (const c of E.DB.countries) for (const t of [c.name["zh-Hant"], c.name.en]) if (!taken.has((t || "").toLowerCase())) add(t, { country: c.id });
  for (const k in COUNTRY_ALIAS) if (E.CTRY[COUNTRY_ALIAS[k]]) add(k, { country: COUNTRY_ALIAS[k] });
  names.sort((a, b) => b[0].length - a[0].length);
  const interestWords = [];
  for (const i of E.DB.taxonomy.interests) for (const w of [i.name["zh-Hant"], ...(i.synonyms || [])]) interestWords.push([w, i.name["zh-Hant"]]);
  for (const w in EXTRA_INT) interestWords.push([w, EXTRA_INT[w]]);

  // 找出文字裡的目的地。長的名稱優先，認過的字不再重複認
  function findDests(text) {
    let t = text.toLowerCase().replace(/臺/g, "台");
    const hits = [];
    for (const [n, v] of names) {
      let at = t.indexOf(n);
      if (at < 0) continue;
      if (/^[\x00-\x7f]+$/.test(n)) {
        const m = new RegExp(`(?<![a-z])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z])`).exec(t);
        if (!m) continue;
        at = m.index;
      }
      hits.push({ at, name: n, ...v });
      t = t.slice(0, at) + "\u0001".repeat(n.length) + t.slice(at + n.length);
    }
    hits.sort((a, b) => a.at - b.at);
    const dests = [...new Set(hits.filter((h) => h.dest).map((h) => h.dest))];
    const countries = [...new Set(hits.filter((h) => h.country).map((h) => h.country))];
    return { dests: dests.length ? dests : countries.map((c) => "c:" + c), names: hits.map((h) => h.name) };
  }

  // 讀出選項；rest 是把認得的字拿掉後剩下的文字
  function options(text, today) {
    const o = { days: 0, start: "", pace: "", who: "", interests: [], must: "" };
    let rest = text;
    const dm = DATE.exec(rest);
    if (dm) {
      const y0 = +today.slice(0, 4);
      const iso = (y) => `${y}-${dm[2].padStart(2, "0")}-${dm[3].padStart(2, "0")}`;
      let s = iso(dm[1] || y0);
      if (!dm[1] && s < today) s = iso(y0 + 1);
      const d = new Date(s + "T00:00:00Z");
      if (!isNaN(d) && d.toISOString().slice(0, 10) === s && s >= today) o.start = s;
      rest = rest.replace(dm[0], " ");
    }
    const n = DAYS.exec(rest);
    if (n) { o.days = Math.min(MAX_DAYS, Math.max(1, cn(n[1]) || 0)); rest = rest.replace(n[0], " "); }
    const mm = /(?:一定要去|想去|必去|要去)\s*([^，。,.!！\n]{2,40})/.exec(rest);
    for (const [re, v] of PACE) if (re.test(rest)) { o.pace = v; rest = rest.replace(re, " "); break; }
    for (const [re, v] of WHO) if (re.test(rest)) { o.who = v; break; }
    if (mm) o.must = mm[1].replace(/[&=]/g, " ").replace(/\s*(?:和|跟|與|及|還有)\s*/g, "、").trim();
    const s = new Set();
    for (const [w, v] of interestWords) if (rest.includes(w)) s.add(v);
    o.interests = [...s].slice(0, 4);
    return { o, rest };
  }

  // 一串地點時，第一行常是「東京 5 天」這種標題：把標題拿掉，只留下地點
  function stripHeader(text, found, today) {
    const lines = text.split(/\r?\n/);
    const i = lines.findIndex((l) => l.trim());
    if (i < 0 || !DAYS.test(lines[i]) || /^\s*(?:day|d)\s*\d|^\s*第/i.test(lines[i]) || /https?:/.test(lines[i])) return text;
    let { rest } = options(lines[i], today);
    for (const n of found.names) {
      const k = rest.toLowerCase().replace(/臺/g, "台").indexOf(n);
      if (k >= 0) { rest = rest.slice(0, k) + " " + rest.slice(k + n.length); break; }
    }
    rest = rest.replace(/出發|自由行|行程|旅遊|之旅|幫我排|排|[：:]\s*$/g, " ").replace(/^[\s:：、,，]+/, "").trim();
    lines[i] = rest.length >= 2 ? rest : "";
    return lines.join("\n");
  }

  return { findDests, options, stripHeader };
}
