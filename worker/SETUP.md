# 讓正式網站可以「用 AI 排行程」：設定步驟

網站按「用 AI 排」時，會把問卷送到這個 Cloudflare Worker，Worker 再用你的 Anthropic API 金鑰呼叫 Claude。
金鑰只存在 Cloudflare 的「Secret」裡，網站和 GitHub 上都看不到。

## 1. Anthropic API（付費、金鑰）
1. 到 https://console.anthropic.com 註冊或登入（這是 API 帳號，跟 claude.ai 訂閱是分開的）。
2. Billing：加入付款方式並儲值。
3. Limits：設定每月花費上限（建議先設 US$20）。
4. API Keys：Create Key，名稱填 manxing-ai，複製下來（只會顯示一次，不要貼到聊天或 GitHub）。

## 2. Cloudflare Turnstile（擋機器人，免費）
1. Cloudflare 後台左側選 Turnstile → Add widget。
2. Hostname 填 `spickertop-afk.github.io`，Widget mode 選 Managed。
3. 建好後會看到 Site Key（公開的）和 Secret Key（祕密的）。

## 3. 建立次數計算用的 KV（免費）
1. Cloudflare 後台 → Storage & Databases → KV → Create，名稱 `manxing-rate`。
2. 建好後複製它的 ID（不是祕密）。

## 4. 部署 Worker
1. Cloudflare 後台 → Workers & Pages → Create → Import a repository。
2. 連結 GitHub，選 `spickertop-afk/manxing-travel`，Root directory 填 `worker`，部署。
3. 部署完成後，到這個 Worker 的 Settings → Variables and Secrets，新增兩個 **Secret**：
   - `ANTHROPIC_API_KEY`：第 1 步的金鑰
   - `TURNSTILE_SECRET`：第 2 步的 Secret Key
4. 記下 Worker 網址，例如 `https://manxing-ai.xxxx.workers.dev`。

把 **Site Key、KV ID、Worker 網址** 這三個（都不是祕密）交給 Claude，Claude 會填進 `wrangler.toml` 和網站，再推上去。

## 費用與保護（可在 wrangler.toml 調整）
- `MODEL`：預設 `claude-opus-5-5`（品質最好）。想大幅省錢可改 `claude-haiku-5-5`。
- `PER_IP_DAILY`：每個人每天可用次數，預設 5。
- `GLOBAL_DAILY`：全站每天上限，預設 100，超過就請使用者明天再來。
- Anthropic 後台的每月花費上限是最後一道保險。

## 「貼上就排」收新地點（同一個 Worker）
網站的「貼上就排行程」遇到資料庫沒有的地點，會用 OpenStreetMap 找位置與營業時間，並送到這個 Worker 的 `/submit`。
送來的資料先放在 KV（`sub:` 開頭，保留 90 天），**不會直接公開**，要審核後才併入資料庫。
1. Worker 的 Settings → Variables and Secrets 再加一個 **Secret**：`ADMIN_TOKEN`，自己設一串長密碼。
2. 審核：在電腦上執行
   `WORKER_URL=https://manxing-ai.xxxx.workers.dev ADMIN_TOKEN=… python3 tools/review_submissions.py`
   會列出新地點（已排除資料庫已有的），並輸出 `submissions-review.json` 給資料庫匯入。
3. Google 地圖短網址（maps.app.goo.gl）也是透過這個 Worker 的 `/expand` 展開；沒設定 Worker 時，請使用者在網址前面附上地點名稱。
