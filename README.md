# 🎓 元智大學 模擬排課系統 (YZU Class Schedule Simulator)

> 專為元智大學學生設計的現代化模擬排課、選課評估與課綱整合工具。

[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/TailwindCSS-3.4-38B2AC?logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)
[![License](https://img.shields.io/badge/License-Academic-lightgrey.svg)]()

---

## GCP 部署與維運

正式站使用 Firebase Hosting、Google 登入與台灣區 Firestore。未登入仍可在瀏覽器排課。個人課表以 Google 帳號的 Firebase UID 隔離，使用者可以在新站匯入舊站下載的所有學期備份。個人課表和私密憑證應保留在雲端服務與使用者裝置上。

在已授權的 Cloud Shell 執行 `bash cloud/deploy.sh PROJECT_ID` 可建立或更新公開課程讀取服務、私有快照儲存桶與 Cloud Run Job。Cloud Scheduler 以獨立服務帳戶在每週一 03:30（台灣時間）觸發全校課程抓取。預設抓取 115-2，換學期時以 `YZU_YEAR`、`YZU_SEMESTER` 指定。課程使用元智大學官方查詢頁，檢查各系所涵蓋率與課程量後才切換快照。爬蟲失敗時網站繼續提供上一版課程。

在指定專案建立 Firebase Web App，在 Authentication 啟用 Google，加入正式網域與 `https://<正式網域>/__/auth/handler` 回呼。使用 Firebase CLI 取得公開 Web SDK 設定後進行建置和部署。

```sh
npm ci
npm run lint
npm test
firebase apps:sdkconfig WEB "$YZU_FIREBASE_APP_ID" --project "$YZU_GCP_PROJECT" --json > /tmp/yzu-web-sdk.json
node scripts/buildCloud.js /tmp/yzu-web-sdk.json yzu-class.piyou.me
firebase deploy --only firestore,hosting --project "$YZU_GCP_PROJECT"
```

驗收正式網址、登入同步、跨帳號拒絕與首批發布後，將 GitHub Actions 的 `ENABLE_GCP_REDIRECT` 設為 `true` 並執行 Pages 部署。舊站有本機課表時，彈窗會提供所有學期的下載。若要恢復舊站，將該變數改回 `false` 並重跑 Pages 部署。

### 資安設定（2026-12 起）

依序完成，前一步沒做完不要做下一步：

1. **設定管理員 claim**：管理員改以 Firebase custom claim（`admin: true`）判斷，程式裡不再有管理員 email。
   ```sh
   gcloud auth application-default login
   node scripts/set_admin_claim.js --project "$YZU_GCP_PROJECT" 管理員的email
   ```
2. **部署 yzu-seats**：第一次要帶 `SUPER_ADMIN_EMAIL`（只放在伺服器環境變數，之後沿用）。腳本會建立 Cloud KMS 金鑰、包好的資料金鑰（`seat-wrapped-keys`），並給服務帳戶 `roles/firebaseauth.viewer`。
   ```sh
   SUPER_ADMIN_EMAIL=管理員的email bash cloud/deploy_seats.sh "$YZU_GCP_PROJECT"
   ```
3. **部署 Firestore 規則與網站**：`firebase deploy --only firestore,hosting`（新的規則看 admin claim，並限制每小時建立的邀請與短網址數量）。
4. **重新加密**：到 /admin「帳密保存」按「重新加密到目前金鑰」，直到「需重新加密」為 0。之後要換金鑰時用 `ROTATE_SEAT_KEY=1 bash cloud/deploy_seats.sh …` 再按一次。
5. **App Check（1.9.0 起預設監測模式）**：
   ```sh
   node scripts/setup_appcheck.mjs --project "$YZU_GCP_PROJECT"   # 只需一次：啟用 API、建立或沿用 reCAPTCHA Enterprise 金鑰、寫入 .env.production.local
   ```
   之後的網站建置會自動帶上 `VITE_APPCHECK_SITE_KEY`。`cloud/deploy_seats.sh` 沿用服務目前的 `APPCHECK_MODE`，沒有設定時用 `monitor`：只記錄缺少或無效 token 的請求（紀錄搜尋 `App Check`），不擋任何人。觀察一段時間、確認幾乎沒有缺 token 的正常請求後，再以 `APPCHECK_MODE=enforce bash cloud/deploy_seats.sh …` 改成強制，最後才到主控台對 Firestore 開啟強制驗證。
6. **CSP**：目前另外送一份不含 `style-src 'unsafe-inline'` 的 Report-Only 政策，違規會記在 yzu-seats 的紀錄（`CSP report`）。確認匯出 PDF／圖片以外沒有違規後再收緊正式政策。

選課機器人帳密：使用者必須勾選同意才會保存；到了「學校登入清除時間」，只有管理員在「帳密保存」核准這個時間後才會自動刪除，未核准時會提醒管理員並繼續保留；過了刪除時間不再接受新的帳密。

## 🛡️ 管理員控制台（/admin）

只有最高管理員能進入，各分頁：

| 分頁 | 內容 |
|---|---|
| 總覽 | 使用人數（24 小時／7 天／30 天）、服務狀態、對學校系統的請求與成功率、常見錯誤 |
| 公告與維護 | 公告排程（最多 10 則，可設開始與結束）、維護頁、全站功能開關、緊急停止（暫停所有對學校系統的連線） |
| 權限設定 | 表格與卡片檢視、批次套用、每個帳號的功能與餘額追蹤設定 |
| 輪詢狀態 | 全校同步、選課機器人、每位使用者的追蹤；暫停、改間隔、設定結束時間；餘額服務設定與管理員通知分級 |
| 系統紀錄 | 永久保存的查詢與登入紀錄，可搜尋、往前翻頁、下載 CSV |
| 選課公告 | 官方公告來源（網址、學年度學期、類別、類型、啟用、自動監控、排程）、爬蟲執行日誌與歷史快照；擷取結果成為「待審核」版本，比較差異、編輯、核准發布、拒絕，所有版本保留可回復 |
| 回饋 | 使用者回報的問題與建議，可標記狀態與回信 |
| 系統運行 | 目前的同步模式（選課時段、熱門／其他系所間隔）、已套用的降載方案、最近 24 小時與 30 天的實際排程資料、資源用量 |
| 系統運行 → 前端錯誤 | 正式站網頁自動回報的錯誤（依指紋合併計數，顯示版本、路徑、最後發生時間）；回報前移除網址參數、email、長數字與金鑰樣式字串，30 天未再發生自動刪除 |
| 帳密保存 | 選課機器人目前保存的帳密份數、預定刪除時間、核准狀態、刪除後預計剩餘份數與刪除紀錄；核准／撤回、立即刪除、重新加密到目前金鑰 |

### 選課公告與時程（不必改程式就能更新每學期的選課規則）

流程：官方公告擷取 → 異動偵測（內容雜湊）→ 結構化（各階段日期、學分上下限）→ 新舊版本比較 → 管理員審核 → 發布 → 歷史版本保存。

- 爬蟲由 `yzu-seats` 的每輪排程執行（每輪最多一個到期來源，Asia/Taipei 每天／每週／每隔幾小時／指定時間），失敗以 5 分鐘起的指數退避重試，連續 3 次失敗通知管理員。
- 只連 `https://*.yzu.edu.tw` 的公開頁面：連線時檢查解析出的位址（擋內網、雲端 Metadata、CGNAT、IPv6 私有與轉換位址，防 DNS rebinding），每次轉址重新檢查，3 MB、15 秒、每次 8 個請求、同主機間隔 3 秒，遵守 robots.txt，不登入、不繞過驗證碼。PDF 只做異動偵測，不解析內容。
- 公告文字只以純文字保存與顯示；擷取只用正規表示式，不使用 AI、不執行公告中的任何文字。發布前以 `shared/registrationSchema.js` 驗證（官方網址、日期、長度，移除控制與雙向文字字元）。
- 發布的版本存在 `registrationPublished/{學期}`（任何人可讀），網站與 Cloud Run 會以它覆蓋程式內建的時程；沒有發布版本時沿用內建資料。
- 分年級開放（1.9.6）：公告寫「首日僅開放大四、大五、延修生、研究所及研修生」「大三以下自 12/18 12:00 起」時，擷取結果拆成 `selection-N-senior`（高年級與研究生先開放）與 `selection-N(-all)`（大三以下加入到階段結束）。只寫「首日僅…」時推算大三以下隔天同一時間開始，並註明請核對公告。
- 目前學期（網站課程資料的學期）沒有核准的時程、也沒有內建資料時，排程會通知管理員（同一學期每 3 天最多一次，核准後停止），管理頁也會顯示提醒。

### 選課機器人的實際選課狀態

以學校選課系統的「課程清單」為準：每一輪加選前、進入選課機器人時（10 分鐘內最多一次）與按「同步實際選課狀態」時讀取課程清單，曾經選上但已退選的課標示為「已退選」並保留歷史紀錄。預設等使用者按「重新排程」才再加選；可開啟「被退選時自動重新加選」。網路錯誤、登入逾時或系統關閉時顯示「無法確認」，不會把課當成已退選。

### 餘額追蹤：需要時才保持登入與自動重新連線（1.9.5）

- 學校系統閒置約 20 分鐘就會登出。需要時才保持登入：正在追蹤課（或沒有儲存帳密、需要做全校同步的管理員）時，排程每 5 分鐘執行一次，學校登入閒置滿 10 分鐘就送一次保持登入。
- 沒有需要時不保持登入、也不連學校。閒置滿 20 分鐘後，有儲存帳密的人只刪掉 cookie（仍顯示已連線），下次追蹤、查詢或全校同步要用時才自動登入（`sessionFor`）；沒有儲存帳密的人標記為已登出。判斷在 `keepAlivePlan`。
- 登入仍然逾時時，如果有在選課助手儲存帳密，伺服器會自動重新連線，並在同一輪用新的登入繼續查詢。成功後 5 分鐘內不再自動登入。
- 重新連線失敗時保留追蹤清單，依 5、10、20、40、60 分鐘退避重試；連續失敗 6 次或帳號密碼錯誤就停止並通知使用者手動連線。狀態存在 `seatWatches/{uid}.reconnect`。
- 沒有在追蹤課時，逾時只寫一筆追蹤歷史，不發錯誤通知。使用者按「登出」後不會被自動登入回去。

### 選課機器人與分年級開放（1.9.1）

- 同一個階段可能分批開放（例如第二階段 12/17 12:00 先開放大四、研究生，大三以下 12/18 12:00 才開放）。網站只知道整個階段的時間，所以較晚那一批的機器人登入時，學校會回「不在此階段選課時程之內」。這時機器人會暫停到同一階段裡下一批開放的時間（12:00 整），在那之前不再登入，選課助手會顯示要等到幾點。
- 這種情況（以及「選課系統尚未開放」）代表驗證碼已辨識成功，所以會把「驗證碼連續失敗」的次數歸零，不會在等待的一整天裡累積到 3 次而自動暫停。
- 每一批剛開放的前 3 分鐘，即使上一輪排程還在跑，或這一分鐘本來不必跑，到時間的機器人也會立刻執行，不會晚 1–4 分鐘才開始。
- 「從工作表挑選」：列出目前工作表上還不在加選清單裡的課，讓你一門一門勾選（已選上的課預設不勾）。
- 加選清單可以整組上移、下移（1.9.2）。機器人依組的順序嘗試，組內則依順序擇一。

### 選課機器人的退選列（一退一加）

退選列和加選清單分開，但會連動：

- 按「啟動」時先用選課系統的課程清單同步一次 Portal 課表，再比對衝堂。和要加選的課衝堂、或同課號不同班的已選課程，會自動放進退選列，並連動到它擋住的那門課。有新的衝堂課時，會先停下來讓使用者確認。
- 執行時依加選的優先順序一門一門處理：先退掉擋住這門課的課，接著立刻加選它，才換下一門。不會先全部退選再全部加選。
- 連動的退選只在要加選的課有名額時才會執行（看板 `seatBoard/{學期}` 30 分鐘內的人數）。沒有名額或資料太舊時，這一輪不退也不加，狀態顯示「等待名額」。
- 加選失敗時，會把剛退掉的課全部加回去，並以課程清單確認。加不回來時機器人會停止並通知使用者。
- 解除連動或手動加入的課，會在每一輪加選之前先退選。啟動前會再確認一次。
- **預演**：退選列有課時，按「啟動」或「立即執行」前先顯示這一輪會怎麼做（先退、換課、等名額，附最近人數與提醒），確認後才開始；不會送出任何請求。
- 在退選列按過「移除」的課，這台裝置之後不會再自動加入；「重新比對衝堂」（1.9.3）會清掉這學期的移除紀錄，衝堂的課全部改回連動。手動加入的課有衝堂時也會直接連動。
- 伺服器驗證退選列：最多 12 門、課號格式正確，連動只能指向加選清單裡的課，同一門課不能同時加選又退選。

### Portal 課表的來源

- **目前學期（自動）**：有選課機器人權限、已儲存帳密的人，網站用選課系統（isdna1）的「課程清單」更新 Portal 課表。只有選課系統開放期間查得到。
- **所有學期（書籤小工具）**：使用者在自己的瀏覽器登入 Portal 後，在任何一頁點書籤，會自動開到課表頁（`portalfun…/VC2/Student/console/My_Schedule_XP.aspx`），再點一次就帶回下拉選單裡的每個學期，確認後才寫入。
- **書籤版本**：書籤程式碼存在使用者的瀏覽器，送回的資料帶有書籤版本（`BOOKMARKLET_VERSION`，見 `shared/portalSchedule.js`）。舊版書籤匯入時會提示重新安裝。改了書籤程式時要把這個數字加一。
- **為什麼不由伺服器登入 Portal**：Portal 的登入頁有 Google reCAPTCHA，伺服器代登入等於繞過防機器人機制。課表頁也只接受 Portal 的單一登入，只登入「全校課程查詢」打不開（2026-12-10 實測），所以不做伺服器自動登入。

## ✨ 核心特色 (Key Features)

### 📊 多工作表排課 (Multi-Sheet Scheduling)
- 支援建立多個獨立排課方案（如：方案 A、備選方案 B、雙主修方案）。
- 支援工作表**新增、複製、重新命名、刪除**，資料即時保存在本機 `localStorage`。

### 🧩 自動排課與自訂行程
- **自動排課**：從想修的課（含同課其他班）找出不衝堂的組合，可鎖定必修班、設定避開早八／晚上、集中天數、減少空堂、保留午休與指定空出的星期，列出最多 5 種排法並存成新工作表。
- **自訂行程**：打工、社團等固定行程最多 20 筆，顯示在課表上並參與衝堂檢查與自動排課，跟著學期同步與備份。
- **新功能通知**：更新後第一次打開會列出錯過的版本改了什麼（來自 CHANGELOG 的使用者說明）。

### 🔍 全校課程資料庫 (All Courses Database)
- 提供 **115-2** 最新課程，並保留 115-1、114-2、114-1 歷史學期與獨立排課工作區。
- 支援依**開課系所**、**年級**、**修別（必修/選修/通識/必選修）**多維度篩選。
- 即時搜尋課名、課號、授課教師。

### 📣 選課資訊、優選資格與規則
- 「選課資訊」整合 115-2 三階段選課、兩階段抽籤、減修、停修與清單確認的日期和時刻。
- 說明優選資格的問卷條件、Portal 查詢路徑、疑義處理期限與官方名單入口。
- 提供本學期選課規則摘要和官方原文連結；歷史課表不會套用 115-2 公告。

### ⚡ 智慧衝堂檢測與彈性開關 (Conflict Engine)
- **防衝堂警示**：加選時自動檢查時段衝突並即時提示。
- **允許衝堂模式**：一鍵開啟/關閉，允許排入備選課程並列展示。
- **安全防護機制**：課表存在衝堂時自動鎖定匯出，確保排課結果正確無誤。

### 📅 動態週六欄位與時間槽 (Adaptive Timetable)
- 預設顯示週一至週五（5 欄），排入週六課程時自動無縫擴展為週一至週六（6 欄）。
- 未排定固定時段之課程獨立列於課表下方，一目了然。

### 📖 深度課綱與評量比重 (Detailed Syllabi & Grading)
- 整合 Portal 課程進度表（18 週每週教學大綱）。
- 拆解**固定評量項目**（期中考、期末考、平時成績）與**自訂評量項目**（專題、作業、報告等）之配分百分比。
- 附帶官方課綱原始連結與各節次詳細上課教室。

### 📲 跨裝置 QR Code 與極簡 URL 同步 (Instant Sync)
- 採用極簡字串編碼（縮減網址長度 90%），一鍵產製超清晰 QR Code。
- 手機/平板隨掃隨開，支援選擇「**合併為新工作表**」或「**覆蓋本機課表**」。

### 💾 多元匯出與備份格式 (Export Options)
- **🖼️ 高畫質圖片 (PNG)**：超清晰莫蘭迪風格課表圖。
- **📄 PDF 排課文件**：
  - **精簡版**：課表網格 + 選課代碼對照表。
  - **完整課綱版**：額外附帶所有課程之 18 週大綱與評分比重明細。
  - **PDF 雙向還原**：PDF 內嵌 JSON Metadata，可將 PDF 直接拖入系統匯入課表。
- **📆 行事曆 (.ics)**：可直接匯入 Google Calendar、Apple 行事曆、Outlook。
- **📦 JSON 備份檔**：匯出與匯入完整工作表資料，包含格式版本、匯出時間與學期資訊。
- **📡 資料異動中心**：顯示課程資料版本、產製時間、未排定課程與最近一次新增／異動／停開比對結果。
- **📲 可安裝 PWA**：可由瀏覽器安裝至裝置；已瀏覽過的網站與課程資料可離線檢視。

---

## 🛠️ 技術堆疊 (Tech Stack)

- **前端框架**：[React 19](https://react.dev/) + [Vite 8](https://vitejs.dev/)
- **樣式與 UI**：[Tailwind CSS](https://tailwindcss.com/) + [Lucide React](https://lucide.dev/)
- **資料爬蟲**：Node.js + [Cheerio](https://cheerio.js.org/) + Fetch API
- **影像與 PDF 產製**：[html2canvas](https://html2canvas.hertzen.com/) + [jsPDF](https://parall.ax/products/jspdf)
- **同步與壓縮**：[qrcode](https://github.com/soldair/node-qrcode) + [lz-string](https://github.com/pieroxy/lz-string)
- **部署環境**：GitHub Actions + GitHub Pages

---

## 🚀 本地端運行 (Getting Started)

請先確保已安裝 [Node.js](https://nodejs.org/) (建議 v20 以上)：

1. **複製專案 (Clone)**
   ```bash
   git clone https://github.com/linyh465/YZU_Class_Schedule.git
   cd YZU_Class_Schedule
   ```

2. **安裝依賴套件 (Install dependencies)**
   ```bash
   npm install
   ```

3. **啟動開發伺服器 (Start Dev Server)**
   ```bash
   npm run dev
   ```

4. **建置生產版本 (Build)**
   ```bash
   npm run build
   ```

## 📚 維運、文件與發展指南

專案另提供可互動的完整維運網站，整合爬蟲交辦產生器、資料來源與發布流程、程式碼架構、SRS、SDD、TPR，以及 0–12 個月發展藍圖：

```text
http://localhost:5173/YZU_Class_Schedule/guide.html
```

匯出與管理畫面的視覺測試工具（只在 `npm run dev` 使用，不會進入正式建置）：

```text
http://localhost:5173/YZU_Class_Schedule/test/visual/export-harness.html     # window.runExport({ scenario, kind, theme, lang, mode })
http://localhost:5173/YZU_Class_Schedule/test/visual/bot-harness.html        # 選課機器人（模擬 API，不連學校）
http://localhost:5173/YZU_Class_Schedule/test/visual/announce-harness.html   # /admin「選課公告」（模擬資料）
```

指南已納入正式多頁面建置；若只需獨立驗證指南，可執行 `npm run build:guide`。

---

## 🕷️ 課程資料爬蟲腳本 (Data Crawlers)

若需更新當學期資料，應以元智官方 Portal 課程查詢為主來源，先寫入 `public/test-data` 審核，再將同一份候選檔升級為正式資料。所有官方請求皆採單線節流；以下指令應逐步執行與審核，不要直接串成無人值守批次：

```bash
# 1. 由官方 Portal 擷取全校課程、教師、時間、教室、修別與選課訊息至候選區
# 新學期尚無前版時，會逐筆查官方課綱取得學分；HTML 可供同批課綱作業共用
npm run data:messages -- --year 115 --semester 2 --delay 1500 --html-cache-dir .crawler-backups/1152-syllabus-html-20261104

# 2. 保留舊版英文課名、清理完全重複訊息，僅補查新課的官方英文課名
node scripts/finalize_official_candidate.js --year 115 --semester 2 --delay 1500

# 3. 沿用正式課綱快取，刪除下架課綱並逐筆補抓新課，不重抓全校課綱
npm run data:syllabi -- --year 115 --semester 2 --data-dir public/test-data --cache-dir public/data --delay 1500 --html-cache-dir .crawler-backups/1152-syllabus-html-20261104

# 4. 檢查候選 metadata、changes、課程數與課綱數一致後，先備份再升級正式檔案
```

官方課程爬蟲有課程筆數、系所失敗、學分缺漏與選課訊息匹配等安全門檻；任何完整爬取失敗都不會寫入候選檔。新課若沒有前版學分，會逐筆查官方課綱補齊。每次更新會同步產生 `course_metadata_<學年>_<學期>.json` 與 `course_changes_<學年>_<學期>.json`，其中 metadata 保留官方請求次數、節流間隔與來源時間。

`--html-cache-dir` 僅供同一批次更新共用與中斷後重試；不同更新批次請更換目錄名稱。快取依完整 URL（包含學期與班別）隔離，避免使用其他學期內容。課綱官方未填寫的每週進度會保持空白，並在資料更新中心顯示未完整提供的數量。

`data:courses` 使用的第三方備援 API 可能晚於官方 Portal 更新（本次 115-2 僅回傳 13 門，已由安全門檻拒絕寫入）；首次建檔應直接用上述官方爬蟲，不需先執行備援 API。

`data:messages` 預設只更新 `public/test-data/`，供 `/test/` 測試站使用。不要使用 `--promote` 重新查詢後直接覆蓋正式資料；應在審核後備份並複製同一份候選的 `courses`、`allCourseDetails`、`course_metadata` 與 `course_changes` 四個檔案，避免發布內容與已審核版本不同，也避免對官方伺服器重複發送請求。

## ✅ 品質檢查與發布

```bash
npm run lint
npm test
npm run build
```

### 部署後冒煙測試

```bash
node scripts/smoke.mjs https://yzu-class.piyou.me --release auto   # 加 --no-browser 只跑 HTTP 檢查
```

檢查首頁、安全標頭、`version.json`、課程資料、餘額服務，並用瀏覽器實際搜尋課程、開啟篩選與自動排課。`scripts/deploy_web.sh` 與 `deploy_web.ps1` 部署完會自動執行（`SKIP_SMOKE=1` 或 `-SkipSmoke` 可略過）；GitHub Actions 的 `smoke.yml` 每天 09:00（台灣時間）跑一次，也可以手動執行；因為 Cloudflare 會擋 GitHub 機房的 IP，它測的是 Firebase 原站 `https://inventory-app-486605.web.app`（手動執行時可以填 `url` 換網址）。

推送至 `main` 後，GitHub Pages 工作流程會自動使用該次工作流程的遞增序號建立部署版本（例如 `v42`），並產生 `version.json`。前端會在載入、恢復連線、回到前景及每 5 分鐘檢查一次；偵測到較新的部署時會顯示「立即更新」，且在「資料狀態」中列出目前版本、最新版本與更新時間。Service Worker 的快取鍵也會隨每次部署更新，因此不需要手動調整快取版本或 Git tag。

---

## 📁 專案結構 (Project Structure)

```
YZU_Class_Schedule/
├── public/data/            # 全校課程 JSON 與課綱資料
├── cloud/                  # Cloud Run 服務（yzu-seats、yzu-catalog）與部署腳本
├── shared/                 # 前後端共用（Portal 書籤、錯誤清理、選課規則驗證）
├── scripts/                # 課程與課綱爬蟲、部署、App Check 設定、冒煙測試
├── src/
│   ├── new001/             # 新版主介面（課表、找課、選課助手、自動排課、自訂行程）
│   ├── lib/                # 學期工作區儲存、備份、錯誤回報
│   ├── components/         # 課表網格、匯出版型、QR Code 彈窗
│   ├── App.jsx             # 經典版主程式
│   ├── NewApp.jsx          # 多學期全校版主程式（預設 115-2）
│   └── data.js             # 預設資料與常數
├── index.html              # 經典版入口
├── new.html                # 全校版入口
└── vite.config.js          # Vite 多頁面建置設定
```

---

## 📝 授權與聲明 (Disclaimer)

- 本專案為學生排課與規劃輔助工具，課程資訊、上課時間與教室請以**元智大學教務處及 Portal 選課系統**最新公告為準。
