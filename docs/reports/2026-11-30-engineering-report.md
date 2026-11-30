# 工程報告：1.7.0（2026-11-30）

範圍：課表匯出（BUG-001～003）、選課機器人狀態同步（BUG-004）、選課公告與時程管理（FEATURE-001）、全域檢查、資安攻防、測試、GitHub、部署與 Cloudflare。

## A. Bug 修復

### BUG-001 課程名稱與教師名稱遭到裁切
- **根本原因**：`.block .name` 設定 `max-height: 2.6em; overflow: hidden`，單節課（`.short`）設定 `white-space: nowrap; text-overflow: ellipsis`，`.sub` 也有最大高度。所有節次固定同一列高，課名一長就被截掉。匯出時只是把同一套畫面放大截圖，所以 PDF、PNG、IG 限動圖都有同樣問題。
- **修改檔案**：`src/new001/Timetable.jsx`、`src/new001/gridRows.js`（新）、`src/new001/exportCapture.js`、`src/new001/exportPages.jsx`、`src/new001/new001.css`。
- **修復方式**：
  - 移除行數限制，課名、教師與課號都可以完整換行（`overflow-wrap: anywhere`，中英文都適用）。
  - 量測每個區塊實際需要的高度（`blockNeeds`），用 `fitRows` 只加高需要的節次，再用 `spreadRows` 把一頁 A4 剩下的空間平均分給每一節，時間軸維持對齊。
  - 匯出字級放大：課名 15→17px、教師與地點 12→13.5px、課號 11→12px、節次 14→16px、星期 16→18px。
  - 截圖倍率固定為 2 倍，圖片從 1680×2376 提高到 2240×3168。
  - 每次量測與截圖前都等字型載入完成（`document.fonts.ready`）。
  - 畫面上的週課表也依內容自動加高（每節最多 120px），視窗寬度改變時重新計算。
- **驗證方式**：用 `test/visual/export-harness.html` 實際產生 5 種情境的 PDF、PNG 與 IG 限動圖，以 pypdfium2 轉成圖片逐頁檢視；畫面課表在 1366px 與 768px 寬時，以程式檢查沒有任何區塊被裁切（`scrollHeight - clientHeight ≤ 1`）。另有單元測試 `test/exportLayout.test.js`。
- **修復前後**：見 `docs/evidence/2026-11-30/`。修改前：before_BUG001_timetable.jpg（「Introduction to Computational…」與教師被截掉）。修改後：after_BUG001_timetable.jpg、after_BUG001_list.jpg。
- **狀態**：已修復並驗證。

### BUG-002 PDF 第二頁「修別」欄位位置不正確
- **根本原因**：修別標籤是行內元素，使用 `padding` 加上預設行高。html2canvas 依字型的 ascent 繪字，思源宋體的 ascent 較大，截圖時文字會往下偏，看起來比課名低。
- **修復方式**：標籤改為固定高度 26px 的 `inline-flex`，`line-height: 1` 並垂直置中；卡片標題的行高也固定為 26px，標籤和課名第一行對齊。課名換行時標籤仍與第一行對齊。沒有使用固定座標。
- **驗證**：4 倍放大比對 before_BUG002_tag.jpg 與 after_BUG002_tag.jpg。
- **狀態**：已修復並驗證。

### BUG-003 PDF 跨頁時文字被切成兩半
- **根本原因**：`capturePdfPages` 先把整份內容截成一張長圖，再由 `splitPages` 每隔 A4 高度切一刀，完全不考慮內容邊界，所以卡片、文字行與表格列都可能被切開，續頁也沒有頁首。
- **修改檔案**：`src/new001/exportPaginate.js`（新）、`src/new001/exportCapture.js`、`src/new001/exportPages.jsx`。
- **修復方式（DOM 量測分頁）**：
  1. 課程清單與課綱改成「區塊」：每兩張卡片一列、每個表格列、教學目標的每段都是一個區塊。
  2. 先在隱藏容器裡量出每個區塊的高度，以及每頁扣掉頁首、頁尾後可用的高度。
  3. `packBlocks` 把完整的區塊排進每一頁：一般區塊放不下就整塊移到下一頁；表格只在列與列之間分頁，下一頁重複表頭並標示「續上頁」；不會產生空白頁。
  4. 排好後實際畫一次，檢查是否溢出；若因字型或捨入誤差溢出，縮小可用高度重排（最多三次）。
  5. 單一區塊比一整頁還高時，先把長文字依行數與字數切成數列；仍超過時，該區塊獨佔一頁並等比縮進 A4，不裁切。
  6. 每頁頁尾顯示「第 n／N 頁」，每頁的邊距、字型與行高一致。
- **驗證**：實際產生並檢查少量（3 門）、一般（9 門）、大量（24 門）、超長課名與教師、中英混合、詳細版多頁（14 頁與 28 頁）、深色英文版。沒有任何文字、卡片或表格列跨頁被切開。單元測試涵蓋貼齊邊界、空表格、超過一頁的區塊與不產生空白頁。
- **狀態**：已修復並驗證。

### 額外發現：詳細 PDF「課程進度」顯示「產生中 undefined/undefined」
- **根本原因**：翻譯鍵 `exportProgress` 在第一批是文字「課程進度」，第三批又定義為匯出進度的函式，後者覆蓋前者，詳細 PDF 的標題因此變成函式呼叫的結果。
- **修復**：標題改用新的 `exportWeeklyPlan`，移除被覆蓋的舊值；`test/i18nLayers.test.js` 檢查各批次同名鍵的型別一致。
- **狀態**：已修復並驗證（before_detailed_undefined_label.jpg）。

### 額外發現：背景分頁匯出會卡住
- **根本原因**：`requestAnimationFrame` 在背景分頁不會觸發。
- **修復**：最多等 50ms 就繼續。

### BUG-004 退選後仍顯示已選上，無法重新排程
- **根本原因**：機器人選上某組後，組代碼永久存在 `doneGroups`，之後從不比對學校的課程清單。`pendingGroups` 會略過這一組，執行一輪時也直接停止；「立即執行」更以「所有組都已完成」拒絕。本地狀態因此被當成永久事實，而不是以學校系統為準。
- **修改檔案**：`cloud/botLogic.js`、`cloud/botPortal.js`、`cloud/seatService.js`、`src/new001/Assistant.jsx`、`src/new001/assistant.js`、`src/new001/seats.js`、`src/new001/i18nV7.js`、`src/new001/new001.css`。
- **修復方式**：
  - **事實來源**：每一輪加選前先讀「課程清單」（`readEnrollment`，讀不到一定丟出錯誤）。`reconcileEnrollment` 比對清單與目標課程：
    - 曾經選上但清單裡已經沒有 → 標示 `dropped`，保留 `lastSelectedAt`（歷史成功不會被誤認為目前仍選上），移出 `doneGroups`。
    - 在學校系統自己選上的課 → 標示已選上，不重複送出加選。
  - **重新排程**：預設放進 `heldGroups`，等使用者按「重新排程」，避免把使用者自己退掉的課又加回去。開啟新選項「被退選時自動重新加選」時，直接回到待加選，全部完成後每 15 分鐘監看一次。
  - **暫停與取消**：使用者暫停（`stopReason=paused`）或取消（`cancelled`）的排程不會被自動恢復；只有因全部完成而停止（`completed`）的才會在重新排程或偵測到退選時恢復。
  - **錯誤處理**：網路錯誤、登入逾時、系統關閉時不改任何選課狀態，只記錄錯誤，畫面顯示「同步失敗（沿用上次的結果）」。
  - **新 API**：
    - `POST /api/seats/bot/sync`：只讀課程清單、每分鐘一次；進入頁面時自動同步，距離上次 10 分鐘以上才執行，可關閉。
    - `POST /api/seats/bot/reschedule`、`POST /api/seats/bot/cancel`。
  - **競態防護**：儲存設定、重新排程、取消、同步與退選都和執行中的一輪共用 Firestore 交易鎖；冷卻在鎖內再檢查一次；鎖內使用最新資料。
  - **畫面**：分開顯示排程狀態（執行中、已暫停、已全部完成、已取消、尚未啟動、持續監看）、下次預計執行、實際選課狀態（在課程清單中、不在、無法確認）、最後同步時間、已嘗試次數、最近一次結果與失敗原因、同步、重新排程、暫停、取消按鈕，以及歷史紀錄。
  - **Portal 課表**：同步移除已退選的課。
- **驗證**：學校選課系統目前關閉，沒有登入、也沒有送出任何真實的加退選請求。`test/botEnrollmentSync.test.js` 以模擬的選課系統（合成 HTML）驗證以下情境：
  - 選上 → 退選 → 同步 → 重新排程 → 再次加選
  - 選上 → 退選 → 已授權的有效排程重新執行
  - 在學校系統自己加選
  - 網路中斷與登入逾時（不判定為退選）
  - 重複加選請求
  - 暫停與取消不被恢復
  - 在本站退選
  - 嘗試次數
  - Portal 移除已退選的課

  畫面以 `test/visual/bot-harness.html`（模擬 API）實測：自動同步、重新排程、同步失敗與手機版面。
- **狀態**：已修復；正式環境的實際學校互動要等選課系統開放後才能驗證。

## B. 新功能（FEATURE-001 選課公告與時程管理）

- **管理後台**：/admin「選課公告」分頁，沿用現有管理頁的設計語言。
- **儀表板**：目前學期、公告來源數、已啟用、自動監控中、待審核版本、失敗來源、時程與規則版本（或「內建資料」）、最後與下次執行、最近更新的公告與歷史快照、爬蟲執行日誌（含失敗）、版本歷史。
- **公告來源欄位**：名稱、官方網址、學年度、學期、類別、資料來源類型（詳細頁、列表、PDF）、啟用、自動監控、排程、最後爬取、最後成功、下次預計、最近結果、錯誤訊息、管理員備註。
- **公告來源操作**：新增、編輯、啟用或停用、封存（封存後才能刪除，已擷取的資料保留）、立即執行。
- **排程**：
  - 頻率可選每天、每週、每隔 1–168 小時、指定日期時間、只手動，時區為 Asia/Taipei。
  - 可全域暫停與恢復。
  - 失敗時指數退避（5、10、20…分鐘，最長 24 小時），連續 3 次失敗以管理員 Telegram 通知。
  - 由 `yzu-seats` 的每輪排程在剩餘時間內執行一個到期來源，以 Firestore 交易佔用，多個執行個體不會重複爬取。
- **擷取**：
  - HTML 詳細頁取純文字。
  - 公告列表依關鍵字挑出選課相關連結，每次最多追 5 則新公告。
  - PDF 只記錄雜湊做異動偵測，不解析內容。
  - 異動偵測用內容 SHA-256；不同網址但內容相同的公告視為重複並略過；每次變動保存純文字快照。
- **結構化**：可擷取學期、各階段日期與時刻（第一、二、三階段、加退選、抽籤、停修、減修、結果公布、清單確認、開學）、學分上下限、公告日期，支援民國與西元日期，只有月日時依學期推算年份。
- **審核與版本**：
  - 擷取結果與目前發布的版本比較，有差異才建立「待審核」版本。
  - 管理員可檢視差異、編輯（時程表格、規則、學分、停課日、進階 JSON）、核准發布、拒絕（附原因），也可以手動建立新版本。
  - 「回復至舊版本」會複製舊內容成為新版本並發布，舊版本不會被改動。
  - 所有發布、拒絕與回復都寫入稽核紀錄。
- **生效方式**：發布的版本存在 `registrationPublished/{學期}`，網站（即時訂閱）與 Cloud Run（選課時段、截止提醒、機器人時段，每 5 分鐘更新）都會用它覆蓋程式內建資料。
- **資料庫異動**：新增 Firestore 集合 `announceSources`、`announceItems`、`announceSnapshots`、`announceRuns`、`registrationTerms`、`registrationVersions`、`registrationPublished`，不需要遷移既有資料。新的查詢都是單一欄位，不需要複合索引。規則只開放 `registrationPublished` 的單一文件讀取，其餘集合預設拒絕。
- **使用方式**：
  1. 到 /admin →「選課公告」→「新增公告來源」，貼上教務處公告網址並選擇排程。
  2. 可以按「立即執行」先跑一次。
  3. 在「待審核版本」檢查差異，需要時按「編輯」修改，然後「核准發布」。
  4. 發布後網站立即更新。發布有誤時，在「版本歷史」按「回復到這個版本」。

## C. 資安攻防

方法：
- 靜態程式審查（安全代理與人工）、`npm audit`、程式碼與 Git 歷史的金鑰搜尋、CI 的 Gitleaks。
- Semgrep Guardian 在每次寫檔時掃描。它攔下一個寫入時被轉成實體雙向文字字元的正規表示式，已改為以碼位建立。
- 正式環境的回應標頭檢查。
- 以單元測試重現 SSRF 繞過手法。

沒有對學校系統或正式環境做破壞性測試。

| 漏洞 | 嚴重程度 | 受影響範圍 | 重現條件 | 修復 | 修復後測試 | 剩餘風險 |
|---|---|---|---|---|---|---|
| 新功能的 SSRF 風險（管理員可輸入網址） | 高（設計階段預防） | 公告爬蟲 | 輸入內網、Metadata、其他網域，或經轉址、DNS rebinding | 官方網域白名單、只允許 https 與 443、連線時檢查解析位址、逐跳檢查轉址、大小、時間與請求數上限、遵守 robots.txt | `announce.test.js` 的 SSRF 測試全過 | 白名單涵蓋整個 `*.yzu.edu.tw`，若某個子網域被接管，可讀取該子網域的公開內容（不會連到內網） |
| SSRF 位址黑名單缺口（6to4、Teredo、`100::/64`、`192.88.99.0/24`） | 低 | 公告爬蟲 | 需要控制某個 `*.yzu.edu.tw` 的 DNS | 加入拒絕清單 | 測試涵蓋 | 無 |
| 冷卻檢查在取得鎖之前（競態） | 低 | 同步實際選課狀態、退選 | 兩個同時送出的請求 | 鎖內再檢查並先寫入時間 | 程式審查 | 無 |
| 退選與同步在鎖內使用舊資料 | 中 | 機器人狀態 | 退選時剛好跑完一輪 | 鎖內重讀 | 程式審查、測試 | 無 |
| HSTS 沒有 `includeSubDomains`、靜態檔沒有 `nosniff` | 低 | 網站 | — | 全站加上 | 部署後以 curl 檢查 | 尚未提交 HSTS preload |
| CSP `frame-src *.firebaseapp.com` 過寬 | 低 | 網站 | — | 縮小為本專案 | 部署後檢查登入 | `script-src` 仍需 `apis.google.com`（Google 登入） |
| 管理員 ID token 撤銷後仍有效（最長 1 小時） | 低 | /admin API | 管理員帳號被停用或登出 | 1.7.0 曾加上撤銷檢查，但服務帳戶沒有 Firebase Auth 權限，造成事故（見 I 節），已移除 | `test/seatAuth.test.js` | token 效期內（最長 1 小時）仍有效；如需撤銷檢查，要先授與服務帳戶 Firebase Auth 檢視權限 |
| 記憶體內的速率限制 | 低 | 學校登入、測試信 | 多執行個體 | 不需修改：服務設定 `max-instances=1` | 已確認部署設定 | 若日後調高執行個體數，需改用 Firestore 計數 |
| 外部公告造成 Prompt Injection | — | 公告擷取 | 公告內含指令文字 | 不使用 AI，只以正規表示式擷取；內容只以純文字保存與顯示；發布前驗證格式 | 測試以「忽略以上所有指示…」文字驗證不受影響 | 無 |
| 套件漏洞 | — | 全專案 | — | — | `npm audit` 0 個 | 無 |
| Git 歷史中的密鑰 | — | 全專案 | — | — | 沒有發現；Gitleaks CI 通過 | 無 |

確認沒有問題的項目：
- 每個 `/api/seats` 路由都有身分驗證；管理路由都檢查最高管理員；機器人資料一律以自己的 uid 存取，沒有 IDOR。
- Telegram webhook 以 `timingSafeEqual` 驗證 secret；排程端點以 OIDC 驗證；只用 Bearer token，CSRF 不適用。
- 沒有 `dangerouslySetInnerHTML`；外部連結限官方網域並加上 `noopener`。
- Firestore 規則預設拒絕；帳密以 AES-256-GCM 加密並以 uid 為 AAD。

## D. 測試

- **自動化測試**：260 個，通過 260、失敗 0、跳過 0（63 個 suite）。新增：
  - `test/exportLayout.test.js`：分頁與列高，14 個
  - `test/i18nLayers.test.js`：翻譯字典，4 個
  - `test/botEnrollmentSync.test.js`：機器人狀態同步，9 個
  - `test/announce.test.js`：爬蟲、排程、擷取、驗證、完整發布與回復流程，19 個
- **Firestore 規則驗收**：`test/siteRulesAcceptance.mjs` 新增 2 個，由 CI 的 Emulator 執行並通過。
- **Lint**：oxlint 0 個錯誤（只有既有的 `only-export-components` 警告）。專案是 JavaScript，沒有 Type Check。
- **Production Build**：`vite build` 成功；CI 的「Lint, test, build」通過。
- **PDF 與圖片匯出**：實際產生並轉成圖片檢查，見 A 節與 `docs/evidence/2026-11-30/`。
- **手機與桌面**：課表（375px、768px、1366px）、選課機器人（375px、1100px）、/admin 選課公告（1280px）。

## E. GitHub

- Branch：`claude/export-bot-sync-crawler-security`
- Pull Request：https://github.com/linyh465/YZU_Class_Schedule/pull/10
- Code Review：
  - 安全審查：0 個 Critical 或 High，Low 項目已修。
  - 程式碼審查：1 個 HIGH、2 個 MEDIUM、4 個 LOW，全部已修（commit `d7fb001`）。
- CI/CD：Lint／test／build、Firestore rules（emulator）、Secret scan 都通過。
- Merge：PR #10 以 merge commit 合併到 `main`，正式版本 commit `3f2d24a`（Merge pull request #10）。分支保護要求的三個檢查都通過，沒有繞過任何保護。

## F. 部署

| 項目 | 結果 |
|---|---|
| 正式網站 | https://yzu-class.piyou.me（Firebase Hosting `inventory-app-486605`，`version.json`：`gcp-1796041475`，2026-11-30 12:24 UTC） |
| Firestore 規則 | 已發布（編譯成功；新增 `registrationPublished` 唯讀規則） |
| Cloud Run `yzu-seats` | revision `yzu-seats-00040-zfn`（映像 `seats:20261130-122137`，Cloud Build `47eb12ce…` SUCCESS），100% 流量 |
| 資料庫 Migration | 不需要：新增的集合由伺服器建立，舊資料欄位相容（`heldGroups`、`history`、`stopReason` 缺少時視為空） |
| 部署前備份 | 網站：`firebase hosting:clone live → pre-170`（https://inventory-app-486605--pre-170-lpiuckj5.web.app，預設保留 7 天）；Cloud Run 前一版 revision `yzu-seats-00038-7m9` |
| Health Check | `/`、`/admin`、`/version.json`、`/data/current_term.json` 200；`/api/seats/public-stats` 200；排程 `/api/seats/tick` 每分鐘 200；部署後沒有 ERROR 等級的日誌 |
| API 權限 | 未登入或偽造 token 呼叫 `bot`、`bot/sync`、`bot/reschedule`、`bot/cancel`、`admin/announce`（GET／POST）都是 401；沒有 OIDC 的 tick 403；沒有 secret 的 Telegram webhook 403 |
| 正式環境功能 | 以分享連結匯入 8 門課，週課表 8 個區塊沒有任何被裁切；從網站介面匯出 PDF（2 頁、約 0.9 MB）與圖片（2240×3168）成功；瀏覽器主控台沒有錯誤；公開讀取 `registrationPublished` 沒有權限錯誤 |
| 未能驗證 | /admin「選課公告」與選課機器人新畫面需要以管理員或有機器人權限的 Google 帳號登入，我無法代為登入，請登入後確認；學校選課系統關閉中，無法做實際的同步與加選 |

Rollback：
- 網站：`firebase hosting:clone inventory-app-486605:pre-170 inventory-app-486605:live --project inventory-app-486605`，或在 Firebase Console → Hosting → 版本紀錄按「回復」。
- Cloud Run：`gcloud run services update-traffic yzu-seats --region asia-east1 --to-revisions yzu-seats-00038-7m9=100 --project inventory-app-486605`。
- Firestore 規則：Firebase Console → Firestore → 規則 → 歷史記錄，選前一版發布。

## G. Cloudflare

完整紀錄、原始設定與回復方法見 `docs/ops/cloudflare-2026-11-30.md`。

- 帳號與方案：`piyou.me` zone，Free 方案。原本 `yzu-class` 是灰雲，流量完全沒有經過 Cloudflare。
- **已啟用的安全功能**：
  - DNS 改為 Proxied。
  - WAF 自訂規則：只對「瀏覽器開啟頁面」做 Managed Challenge（顯示「正在執行安全驗證」）。
  - Rate limiting：`/api/` 同 IP 每 10 秒 60 次。
  - Bot Fight Mode：原本已開啟，維持不變。
- **方案限制**：Super Bot Fight Mode 需要 Pro 以上方案，無法啟用。
- **例外規則與原因**：
  - `/api/`：網頁用 fetch 呼叫，無法完成驗證；本身有 Firebase token 驗證與伺服器端限流。
  - `/__/`：Google 登入的彈出視窗與 iframe。
  - `/.well-known/`：Firebase 憑證續約。
  - 課程資料與靜態檔：`/catalog/`、`/data/`、`/assets/`、`/icons/`、`sw.js`、`version.json`、`manifest`。
  - 已驗證的搜尋引擎爬蟲。
  - Telegram webhook：改直接指向 Cloud Run，因為 Free 方案的 Bot Fight Mode 無法用規則略過。
  - Cloud Scheduler 與爬蟲本來就不經過網站網域。
- **不使用 Under Attack Mode**：它會對網頁的 API 請求也顯示驗證頁，網站會無法使用。
- **相容性測試**：見 F 節與紀錄文件。頁面導覽會被 Challenge，API、登入、憑證續約、靜態檔不受影響；沒有轉址迴圈；排程與 Telegram 正常。
- **還原方式**：DNS 改回灰雲，即可立即停用全部 Cloudflare 防護；或停用、刪除上述兩條規則。

## H. 尚未完成與限制

**需要你確認的事項**
- 用平常的瀏覽器開啟 https://yzu-class.piyou.me ，確認能通過 Cloudflare 安全驗證。自動化瀏覽器被要求勾選驗證碼，依規範我不能代為完成。
- 以管理員帳號登入 /admin，確認「選課公告」分頁，並新增第一個公告來源。目前還沒有任何公告來源，網站使用程式內建的 115-2 時程。
- 選課系統開放後，實際操作一次「同步實際選課狀態」與「退選 → 重新排程」。目前只用模擬的選課系統測試過，沒有送出任何真實的加退選請求。

**技術限制**
- PDF 公告只做異動偵測，不擷取文字（避免解析惡意 PDF；需要的話可以改在隔離環境解析）。
- 結構化擷取以正規表示式為主，遇到格式特殊的公告可能抓不到，需要管理員在審核時補上。
- 舊版介面（/classic）的匯出程式沒有改，仍是舊的截圖切頁方式。這次的修正只套用在目前的主介面。
- 選課機器人的「實際選課狀態」只涵蓋機器人的目標課程，不會列出你在學校系統的所有課程。

**剩餘的資安風險（皆為低風險）**
- 速率限制存在記憶體中，目前靠 Cloud Run `max-instances=1` 才有效；若調高執行個體數，需要改用 Firestore 計數。
- 一般使用者的 ID token 在撤銷後的效期內（最長 1 小時）仍然有效。
- CSP 仍需 `apis.google.com`（Google 登入）與 `style-src 'unsafe-inline'`。
- HSTS 尚未提交 preload 清單。
- 課程評論的投票文件以 uid 為 ID，登入的使用者可以列出。
- 短網址、回饋與共編邀請沒有每人數量上限（建議日後加上 App Check）。

**Cloudflare 的注意事項**
- 改為 Proxied 後，Firebase Hosting 的憑證續約要經過 Cloudflare（`/.well-known/` 已排除驗證）。建議約兩個月後到 Firebase Console 確認自訂網域的憑證狀態。
- SSL 模式維持 `full`（整個 zone 共用），未改成 `full (strict)`。

**後續改善建議**
- 新增 Playwright 視覺回歸測試，把 `test/visual` 的匯出工具接到 CI，自動比對截圖。
- 評估讓管理員以 Firestore 設定機器人監看間隔與 `/api/` 速率上限。
- 公告列表擷取可依實際的教務處網站結構，再調整連結的選取規則。

## I. 部署後事故與後續修正（2026-12-01）

### 事故：網頁一直顯示 seats/unauthenticated（P0）
- **影響**：1.7.0 部署後（2026-11-30 21:05 起），最高管理員的所有 `/api/seats/*` 請求都回 401。選課助手與 /admin 無法使用。
- **根本原因**：資安強化時在 `authenticate()` 對最高管理員加上 `verifyIdToken(token, true)`（撤銷檢查）。這個檢查要呼叫 Firebase Auth API，但 `yzu-seats-run` 服務帳戶只有 `roles/datastore.user`，呼叫失敗後被當成未登入。部署前的測試只用了未登入的請求（預期就是 401），沒有實際以管理員登入驗證，所以沒有發現。
- **確認**：Cloud Run 日誌中管理員的 `bot`、`admin/overview`、`admin/audit` 自部署後全部 401；`gcloud projects get-iam-policy` 確認服務帳戶沒有 Firebase Auth 權限。
- **修正**：PR #12（merge `1824e38`）移除撤銷檢查，不擴大服務帳戶權限；新增 `test/seatAuth.test.js`，舊程式碼會被這個測試擋下。
- **部署與驗證**：`yzu-seats-00042-btk` 上線後，日誌顯示管理員的 `/api/seats/bot` 回 200（2026-12-01 07:48 台北時間）。
- **事故時間**：約 10.7 小時（2026-11-30 21:05 – 2026-12-01 07:48）。
- **教訓**：與權限有關的修改，部署後必須以實際帳號登入驗證，不能只用未登入的請求測試。

### PDF 圓角標籤文字仍跑版
- **原因**：html2canvas 依字型的 ascent 畫字，和瀏覽器排版有 1–2px 落差，且隨裝置與字型不同（使用者的 Android 偏差更大），1.7.0 固定的 CSS 無法一次修正。
- **修正**：PR #13。匯出前先截一個樣本標籤，從像素量出文字偏移，再以 `--pill-shift` 反向校正。本機實測校正前偏低 1.5px，校正後 0。

### Codex 回饋（PR #13）
- **換班**：同一組在學校系統換成另一班時，舊班也標示已退選，Portal 課表不會兩班都留著。
- **重新加選失敗**：Portal 課表改以歷史紀錄判斷，重新加選失敗時，已退選的課仍會被移除。
- **公告更正**：列表型來源的詳細頁會輪流重新檢查（超過 24 小時），同一網址的內容更正也會建立待審核版本。
