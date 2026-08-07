# 元智大學 模擬排課系統 (YZU Class Schedule Simulator)

## 只有主要給115-1電機甲組二年級而已，沒什麼用……
這是一個專為元智大學學生設計的「模擬排課系統」。透過本系統，學生可以輕鬆地拖曳、安排自己的課表，並能快速查看課程大綱、成績評量標準等詳細資訊，有助於選課前的規劃與評估。

## ✨ 主要功能 (Features)

- **直覺式排課體驗**：支援點擊與拖曳，快速將課程加入或移除課表。
- **課程詳細資訊**：整合課程大綱、教學進度、成績計算方式（固定項目與自訂項目），所有資訊一目了然。
- **多元匯出格式**：
  - **PNG / PDF**：可將排好的課表匯出為高畫質圖片或 PDF 文件，方便儲存或列印。
  - **JSON**：將排課資料匯出為 JSON 格式，方便備份或分享。
- **資料匯入**：支援匯入先前存檔的 JSON 格式課表，或是本系統匯出的 PDF 檔（內嵌排課資料）。
- **課程統整清單**：PDF 匯出文件內附詳細課程清單與總學分計算，並會列出「系所代碼 + 原始課程代碼」，方便直接對照選課系統。
- **選課時間表連結**：內建快捷按鈕，一鍵開啟當學期選課時間表 PDF。

## 🛠️ 技術堆疊 (Tech Stack)

- **前端框架**：[React 18](https://react.dev/) + [Vite](https://vitejs.dev/)
- **樣式與 UI**：[Tailwind CSS](https://tailwindcss.com/)
- **圖示庫**：[Lucide React](https://lucide.dev/)
- **匯出工具**：
  - [html2canvas](https://html2canvas.hertzen.com/) (PNG/PDF 畫面擷取)
  - [jsPDF](https://parall.ax/products/jspdf) (PDF 產製)

## 🚀 本地端運行 (Getting Started)

請先確保您的環境已安裝 [Node.js](https://nodejs.org/) (建議 v18 以上)。

1. **複製專案 (Clone the repository)**
   ```bash
   git clone https://github.com/yourusername/YZU_Class_Schedule.git
   cd YZU_Class_Schedule
   ```

2. **安裝依賴套件 (Install dependencies)**
   ```bash
   npm install
   ```

3. **啟動開發伺服器 (Start development server)**
   ```bash
   npm run dev
   ```

4. 打開瀏覽器並前往終端機顯示的本地網址（通常為 `http://localhost:5173/`）。

## 📁 專案結構 (Project Structure)

- `src/components/` - React UI 元件（如課表、標題列、匯出版型等）。
- `src/data.js` - 課程基本資料、時間槽設定與全域常數。
- `src/courseDetails.json` - 課程的詳細大綱與評分標準資料。

## 📝 授權條款 (License)

本專案僅供學術交流與排課參考使用。實際課程資訊請以**元智大學教務處及 Portal 選課系統**最新公告為準。
