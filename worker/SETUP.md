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
