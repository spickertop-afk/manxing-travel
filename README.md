# 漫行圖 自由行

全球自由行推薦行程、城市攻略、景點介紹與行程規劃。單一頁面網站，資料在 `db.json`，照片在 `photos/`。

- 景點照片來自 Wikimedia Commons，各照片的作者與授權顯示在網站上。
- 景點營業時間與票價為約略資料，標示「待核對」者請出發前到官網確認。

## 更新資料時
1. 把新的 `db.json`（與新照片 `photos/`）放進來。
2. 執行 `python3 tools/build_pages.py`，重新產生每個行程（`trip/`）、城市（`city/`）、景點（`spot/`）的獨立網頁、`explore/` 總覽與 `sitemap.xml`。

## 旅遊情報
- 內容在 `guides.json`（中英文、附資料來源），網站與 `guide/` 獨立網頁都從這裡讀。
- 每半個月由排程更新：新增情報、修正過期內容，再執行 `python3 tools/build_pages.py` 後推上來。

## LINE 官方帳號
`line-bot/` 是 LINE 排行程小幫手（Cloudflare Worker），部署時會從 `index.html` 與 `db.json` 取出排程函式和資料。步驟見 `line-bot/SETUP.md`。
