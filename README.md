# 🎓 元智大學 模擬排課系統 (YZU Class Schedule Simulator)

> 專為元智大學學生設計的現代化模擬排課、選課評估與課綱整合工具。

[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/TailwindCSS-3.4-38B2AC?logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)
[![License](https://img.shields.io/badge/License-Academic-lightgrey.svg)]()

---

## ✨ 核心特色 (Key Features)

### 📊 多工作表排課 (Multi-Sheet Scheduling)
- 支援建立多個獨立排課方案（如：方案 A、備選方案 B、雙主修方案）。
- 支援工作表**新增、複製、重新命名、刪除**，資料即時保存在本機 `localStorage`。

### 🔍 全校課程資料庫 (All Courses Database)
- 收錄 115-1 全校全系所、各年級超過 **1,500+ 門完整課程**。
- 支援依**開課系所**、**年級**、**修別（必修/選修/通識/必選修）**多維度篩選。
- 即時搜尋課名、課號、授課教師。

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

---

## 🕷️ 課程資料爬蟲腳本 (Data Crawlers)

若需更新當學期課程或課綱資料，可執行內建爬蟲腳本：

```bash
# 1. 爬取全校系所課程資料與時間教室（可指定學年與學期）
npm run data:courses -- --year 115 --semester 1 --activate

# 2. 爬取所有課程之 18 週大綱與成績評量比重
npm run data:syllabi -- --year 115 --semester 1

# 3. 只重新產製目前資料的 metadata；若有前一份課程 JSON 可產生異動報告
npm run data:metadata -- --year 115 --semester 1 --previous path/to/previous-courses.json

# 4. 擷取官方「選課訊息」並寫入 /test 專用資料（預設每系所間隔 1 秒）
npm run data:messages -- --year 115 --semester 1
```

爬蟲會保留既有資料直到新結果達到基本筆數門檻，並針對 API 失敗自動重試三次。每次成功更新後，會同步產生 `course_metadata_<學年>_<學期>.json` 與 `course_changes_<學年>_<學期>.json`；加上 `--activate` 才會更新網站目前使用的 `current_term.json`。

`data:messages` 預設只更新 `public/test-data/`，供 `/test/` 測試站使用，避免影響正式首頁。審核通過後，才以完整結果明確執行 `npm run data:messages -- --year 115 --semester 1 --promote` 將訊息欄位寫入正式資料。

## ✅ 品質檢查與發布

```bash
npm run lint
npm test
npm run build
```

推送至 `main` 後，GitHub Pages 工作流程會自動使用該次工作流程的遞增序號建立部署版本（例如 `v42`），並產生 `version.json`。前端會在載入、恢復連線、回到前景及每 5 分鐘檢查一次；偵測到較新的部署時會顯示「立即更新」，且在「資料狀態」中列出目前版本、最新版本與更新時間。Service Worker 的快取鍵也會隨每次部署更新，因此不需要手動調整快取版本或 Git tag。

---

## 📁 專案結構 (Project Structure)

```
YZU_Class_Schedule/
├── public/data/            # 全校課程 JSON 與課綱資料
├── scripts/                # 課程與課綱爬蟲腳本
├── src/
│   ├── components/         # 課表網格、匯出版型、QR Code 彈窗
│   ├── App.jsx             # 經典版主程式
│   ├── NewApp.jsx          # 115-1 全校版主程式
│   └── data.js             # 預設資料與常數
├── index.html              # 經典版入口
├── new.html                # 全校版入口
└── vite.config.js          # Vite 多頁面建置設定
```

---

## 📝 授權與聲明 (Disclaimer)

- 本專案為學生排課與規劃輔助工具，課程資訊、上課時間與教室請以**元智大學教務處及 Portal 選課系統**最新公告為準。
