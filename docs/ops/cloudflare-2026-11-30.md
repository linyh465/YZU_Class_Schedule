# Cloudflare 安全驗證設定紀錄（2026-11-30）

Zone：`piyou.me`（Free 方案，Zone ID `7425ea527772ff317eab7b0c9fccc07d`）。網站：`yzu-class.piyou.me` → Firebase Hosting（`inventory-app-486605.web.app`）。

## 修改前的設定（回復用）

| 項目 | 原始值 |
|---|---|
| DNS `yzu-class` CNAME → `inventory-app-486605.web.app` | `proxied: false`（灰雲，只做 DNS，流量不經過 Cloudflare） |
| SSL/TLS 模式 | `full` |
| Security Level | `medium` |
| Always Use HTTPS | `off` |
| 最低 TLS 版本 | `1.0` |
| Bot Fight Mode | 開啟（整個 zone，含 gugugu.piyou.me） |
| Challenge Passage | 1800 秒 |
| WAF 自訂規則（ruleset `134064ee284c4528832587364109e225`） | 2 條，都是 `gugugu.piyou.me` 的規則（skip 已驗證爬蟲、managed challenge 首頁），本次不更動 |

## 設計

- 只有「瀏覽器開啟頁面」（`Sec-Fetch-Dest: document`）才做 Managed Challenge；看起來是一般使用者時通常不需要互動，自動通過後顯示網站。
- 以下路徑一律不做 Challenge（否則 API 與登入會壞掉）：
  - `/api/`（`yzu-seats` 的 API，網頁以 fetch 呼叫，無法完成 Challenge；本身有 Firebase ID token 驗證與伺服器端限流）
  - `/catalog/`、`/data/`、`/assets/`、`/icons/`（課程資料與靜態檔）
  - `/__/`（Firebase Authentication 的登入彈出視窗與 iframe：`/__/auth/handler`、`/__/auth/iframe`）
  - `/.well-known/`（Firebase Hosting 憑證續約）
  - `/sw.js`、`/version.json`、`/manifest.webmanifest`、`/robots.txt`、`/favicon.svg`
- 已驗證的搜尋引擎爬蟲（`cf.client.bot`）不 Challenge。
- 不使用 Under Attack Mode：它會對所有請求（包含網頁對 `/api/` 的 fetch）顯示驗證頁，網站功能會無法使用。
- Telegram webhook 改直接指向 Cloud Run 網址（`yzu-seats` 本身以 secret token 驗證），不經過 Cloudflare；
  Bot Fight Mode 在 Free 方案無法用 WAF 規則略過，否則 Telegram 的請求可能被擋。
- Cloud Scheduler 呼叫的是 Cloud Run 網址（OIDC），不經過 Cloudflare。
- 速率限制（Free 方案 1 條）：同一 IP 每 10 秒對 `/api/` 超過 60 個請求即封鎖 10 秒。

## 回復方法

1. Cloudflare Dashboard → DNS → `yzu-class` 改回「DNS only」（灰雲）：流量立即回到直連 Firebase，WAF 與 Challenge 都不再作用。
2. Security → WAF → Custom rules：停用或刪除描述為「YZU Classes managed challenge」的規則；Rate limiting rules：刪除「YZU Classes API rate limit」。
3. Telegram webhook 若要改回網域：在 Cloud Shell 執行 `bash cloud/deploy_seats.sh inventory-app-486605`（腳本會設定為 `https://yzu-class.piyou.me/api/seats/telegram/webhook`）。
