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

## 實際套用的設定（2026-11-30 20:36–20:38 台北時間）

| 項目 | 新值 | ID |
|---|---|---|
| DNS `yzu-class` | `proxied: true`（橘雲） | record `4b34dc3553e8e617015edad80c4f0077` |
| WAF 自訂規則「YZU Classes managed challenge (page navigations only)」 | Managed Challenge | ruleset `134064ee284c4528832587364109e225`、rule `893c012c747e4ff1af4d74ca262202d4` |
| Rate limiting「YZU Classes API rate limit」 | `/api/` 同 IP 每 10 秒 60 次，超過封鎖 10 秒 | ruleset `fc48c2d21328402a865702dba72734dd`、rule `bcdef5d6bf5a4384bc0820d56de78ebc` |
| Telegram webhook | `https://yzu-seats-jpq5lzun4q-de.a.run.app/api/seats/telegram/webhook` | `cloud/deploy_seats.sh` |

WAF 規則運算式：

```
(http.host eq "yzu-class.piyou.me" and http.request.method eq "GET" and not cf.client.bot
 and any(http.request.headers["sec-fetch-dest"][*] eq "document")
 and not starts_with(http.request.uri.path, "/api/") and not starts_with(http.request.uri.path, "/__/")
 and not starts_with(http.request.uri.path, "/.well-known/") and not starts_with(http.request.uri.path, "/catalog/")
 and not starts_with(http.request.uri.path, "/data/") and not starts_with(http.request.uri.path, "/assets/")
 and not starts_with(http.request.uri.path, "/icons/")
 and not http.request.uri.path in {"/sw.js" "/version.json" "/manifest.webmanifest" "/robots.txt" "/favicon.svg"})
```

SSL 模式（full）、Security Level（medium）、Bot Fight Mode（開）、最低 TLS 版本等整個 zone 的設定沒有更動（會影響 gugugu.piyou.me）。

## 驗證結果

| 測試 | 結果 |
|---|---|
| 瀏覽器開啟 `/`、`/admin`、`/classic`（Sec-Fetch-Dest: document） | 403＋`cf-mitigated: challenge`，顯示「正在執行安全驗證」 |
| 一般請求（非頁面導覽） | 200，不 Challenge |
| `/api/seats/*`（未登入 401、public-stats 200）、`/__/auth/handler`、`/__/firebase/init.json`、`/.well-known/acme-challenge/*`、`/data/*`、`/version.json`、`/sw.js`、`/manifest.webmanifest` | 都沒有 Challenge |
| 網頁內的 fetch 呼叫 API（經 Cloudflare） | 200，`server: cloudflare` |
| http → https | 一次 301，沒有轉址迴圈 |
| 安全標頭（CSP、HSTS includeSubDomains、nosniff） | 經 Cloudflare 後保留 |
| Telegram webhook（getWebhookInfo） | 指向 Cloud Run，pending 0、沒有錯誤 |
| Cloud Scheduler → `/api/seats/tick` | 每分鐘 200（直接呼叫 Cloud Run） |
| Cloudflare 安全事件 | 記錄到 `managed_challenge`（firewallCustom） |

未能代為完成：自動化瀏覽器被要求勾選「驗證您是人類」，依安全規範不能代為完成驗證碼。一般使用者以平常的瀏覽器開啟，通常會自動通過或勾選一次即可，請實際確認一次。

## 回復方法

1. Cloudflare Dashboard → DNS → `yzu-class` 改回「DNS only」（灰雲）：流量立即回到直連 Firebase，WAF 與 Challenge 都不再作用。
2. Security → WAF → Custom rules：停用或刪除描述為「YZU Classes managed challenge」的規則；Rate limiting rules：刪除「YZU Classes API rate limit」。
3. Telegram webhook 若要改回網域：在 Cloud Shell 執行 `bash cloud/deploy_seats.sh inventory-app-486605`（腳本會設定為 `https://yzu-class.piyou.me/api/seats/telegram/webhook`）。
