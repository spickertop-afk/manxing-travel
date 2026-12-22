# LINE 官方帳號「排行程小幫手」：上線步驟

旅客加好友後，傳「東京 5 天 美食」或貼上一串地點，就會收到每天的行程卡片，可以再加天數、換日期、調步調，也能打開網站看地圖和修改。
排程規則和景點資料與網站相同，不需要 AI 金鑰。

## 1. 建立 LINE 官方帳號並取得兩組鑰匙
1. 到 https://manager.line.biz 用你的 LINE 登入，建立官方帳號（名稱例如「漫行圖」）。
2. 右上角「設定」→「Messaging API」→ 啟用。會請你選或新增「服務提供者（Provider）」，**選定後不能更改**，名稱可填「漫行圖」。
3. 到 https://developers.line.biz/console/ 打開剛才的頻道：
   - **Basic settings** 分頁：複製 `Channel secret`。
   - **Messaging API** 分頁最下方：按 Issue 產生 `Channel access token (long-lived)`，複製。
4. 這兩組是密碼，只貼到下一步的 Cloudflare，不要貼到聊天或 GitHub。

## 2. 部署到 Cloudflare
1. Cloudflare 後台 → 運算 → Workers 和 Pages → 建立應用程式 → GitHub，選 `spickertop-afk/manxing-travel`。
2. 專案名稱填 `manxing-line`（要和 `wrangler.toml` 的 name 一致），**根目錄填 `line-bot`**（在進階設定裡），組建命令留空，部署命令保持 `npx wrangler deploy`，按部署。已經建好但填錯的，到這個 Worker 的「設定」改名稱和「組建」裡的根目錄即可。儲存空間（KV）應會自動建立；第 3 步的設定頁會檢查，沒建立的話到 Storage & Databases → KV 手動建一個，再到 Worker 的 Settings → Bindings 以 `STORE` 綁定。
3. 部署好後到這個 Worker 的 Settings → Variables and Secrets，新增兩個 **Secret**：
   `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`。

## 3. 一鍵設定
1. 用瀏覽器打開 `https://manxing-line.<你的帳號>.workers.dev/setup`，貼上 Channel secret，按「開始設定」。
   會自動設好 Webhook 網址和聊天室下方的選單，並列出哪一項沒過。
2. LINE Developers → Messaging API 分頁：把 **Use webhook** 打開。
3. 官方帳號後台（manager.line.biz）→ 回應設定：關閉「加入好友的歡迎訊息」和「自動回應訊息」，不然會和小幫手重複回覆。
4. 想讓旅伴把小幫手拉進群組：同一個後台的帳號設定 → 開啟「允許加入群組」。群組裡要 @小幫手，或用「排行程 東京 5 天」開頭才會回。

用手機加好友，傳「東京 5 天」測試。

## 費用
- LINE：小幫手只用「回覆訊息」，不計入每月訊息則數，免費方案就能用。之後要主動群發才會用到則數。
- Cloudflare：Workers 免費方案每天 10 萬次請求，但每次只有 10 毫秒運算時間；地點貼很多時可能超過，建議用付費方案。

## 使用說明圖
旅客加好友或傳「說明」時，會收到 `assets/help.jpg`。要換圖就換掉這個檔案（JPEG、1 MB 以內），並把 `src/index.js` 裡 `help.jpg?v=1` 的數字加 1。

## 資料
- 儲存空間只放行程內容：行程連結 180 天、貼上的地點 30 天、上一份行程的設定 1 天（以雜湊代碼對應，不存 LINE 使用者 ID）、地圖查詢結果 30 天。
- 資料庫沒有的地點會把名稱送到 OpenStreetMap 查位置，每次最多查 12 個、每秒 1 個。

## 更新
- 推送到 main 後 Cloudflare 會重新部署，並從 `index.html` 和 `db.json` 重新取出排程函式和景點資料。
- 改網站排程函式後可先跑 `cd line-bot && npm install && npm test`。如果網站拿掉小幫手需要的函式，部署會停下並說明缺哪個，線上仍是舊版。
