// src/new001/exportCapture.js
// 存成圖片／PDF：另外畫一份 A4 直式（1:√2）的頁面再截圖，不依賴畫面上目前顯示的內容（手機上也能匯出）。
// - 每一頁都是滿版：背景鋪滿整頁，PDF 不留白邊。
// - 可選淺色或深色；PDF 可選「建議」（課表＋課程清單）或「詳細」（再附每門課的課綱），參照舊版的匯出內容。
// - BUG-001：課表的列高依課名、教師實際需要的高度計算，文字不會被裁切。
// - BUG-003：課程清單與課綱先量出每個區塊的高度、用 exportPaginate.packBlocks 排頁，再一頁一頁截圖，
//   卡片、文字行與表格列不會被切成兩半；表格跨頁時重複表頭。
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { I18nContext, translator } from './i18n.js';
import { courseKey, shareUrl } from './model.js';
import { courseColorVars, readCourseColors } from './colors.js';
import { FlowBlocks, PageFrame, TimetablePage, courseListDoc, syllabusDoc } from './exportPages.jsx';
import { BACKGROUND, PAGE_HEIGHT, PAGE_WIDTH } from './exportLayout.js';
import { packBlocks } from './exportPaginate.js';
import { blockNeeds } from './Timetable.jsx';
import { measurePillOffset, pillShift } from './exportCalibrate.js';
import { fitRows, spreadRows } from './gridRows.js';

export { PAGE_HEIGHT, PAGE_WIDTH };
const h = React.createElement;
/** 截圖倍率：固定 2 倍（A4 約 2240×3168 像素），PDF 與圖片一樣清楚；手機記憶體也負擔得起。 */
export const CAPTURE_SCALE = 2;
/** 課表的最小列高（再小字會擠在一起）。 */
const MIN_ROW = 40;
const BASE_ROW = 58;

/** 等字型載入完成（含這次 render 才開始下載的字型）再量測或截圖，避免用替代字型排版。 */
async function fontsReady() {
  try { await document.fonts?.ready; } catch { /* 不支援時照常進行 */ }
  // 背景分頁不會觸發 requestAnimationFrame：最多等 50ms，使用者切到別的分頁時匯出也不會卡住。
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 50);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
  });
}

/**
 * 圓角標籤文字的校正量（px）：截一個黑框黑字的樣本標籤，量出 html2canvas 畫出的文字偏離中心多少。
 * 不同裝置、字型的偏差不同，所以每次匯出都量一次；量不到時不校正。
 */
async function calibratePills(theme, html2canvas) {
  const box = document.createElement('div');
  box.className = 'n1 n1-export-host n1-pill-calibrate';
  box.dataset.theme = theme;
  box.style.cssText = `position:fixed;left:0;top:0;z-index:-1;width:${PAGE_WIDTH}px;padding:8px;pointer-events:none;`;
  box.setAttribute('aria-hidden', 'true');
  const tag = document.createElement('span');
  tag.className = 'export-tag';
  const text = document.createElement('span');
  text.className = 'pill-text';
  text.textContent = '院必修課綱';
  tag.append(text);
  box.append(tag);
  document.body.appendChild(box);
  try {
    await fontsReady();
    const canvas = await html2canvas(tag, {
      scale: CAPTURE_SCALE, backgroundColor: '#ffffff', logging: false,
      onclone: (doc) => { const clone = doc.querySelector('.n1-pill-calibrate'); if (clone) clone.style.zIndex = '0'; },
    });
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return pillShift(measurePillOffset(data, canvas.width, canvas.height, CAPTURE_SCALE));
  } catch {
    return 0;
  } finally {
    box.remove();
  }
}

/** 建立一個看不到的匯出容器；fn(tools) 內可重複畫不同頁面並截圖。 */
async function withHost(theme, lang, fn) {
  const host = document.createElement('div');
  host.className = 'n1 n1-export-host';
  host.dataset.theme = theme;
  // 放在畫面左上角、疊在頁面底下（z-index -1），使用者看不到；html2canvas 只畫指定的節點。
  host.style.cssText = `position:fixed;left:0;top:0;z-index:-1;width:${PAGE_WIDTH}px;min-height:0;pointer-events:none;`;
  host.setAttribute('aria-hidden', 'true');
  // F10：匯出也套用使用者的課表配色。
  for (const [name, value] of Object.entries(courseColorVars(readCourseColors()))) host.style.setProperty(name, value);
  document.body.appendChild(host);
  const root = createRoot(host);
  const value = { lang, setLang: () => {}, t: translator(lang) };
  const render = async (element) => {
    flushSync(() => root.render(h(I18nContext.Provider, { value }, element)));
    await fontsReady();
    return host.querySelector('.export-page');
  };
  try {
    await fontsReady();
    const { default: html2canvas } = await import('html2canvas');
    // BUG-002：標籤文字依這台裝置實際的截圖偏差校正（只影響匯出，不影響畫面）。
    host.style.setProperty('--pill-shift', `${await calibratePills(theme, html2canvas)}px`);
    const snap = (node) => html2canvas(node, {
      backgroundColor: BACKGROUND[theme] || BACKGROUND.day,
      scale: CAPTURE_SCALE,
      useCORS: false,
      logging: false,
      // 截圖時用電腦版寬度排版，手機的 media query 不會套用到匯出的頁面。
      windowWidth: PAGE_WIDTH + 80,
      windowHeight: Math.max(window.innerHeight, Math.ceil(node.getBoundingClientRect().height) + 200),
      onclone: (doc) => {
        const clone = doc.querySelector('.n1-export-host');
        if (clone) clone.style.zIndex = '0';
      },
    });
    return await fn({ render, snap });
  } finally {
    root.unmount();
    host.remove();
  }
}

/**
 * 頁面畫布不是 A4 比例時（極少數內容比一整頁還高），等比縮小放進 A4，不裁切任何內容。
 * 剛好是 A4 的畫布原樣回傳。
 */
export function fitToPage(canvas, color) {
  const pageHeight = Math.round(canvas.width * Math.SQRT2);
  if (Math.abs(canvas.height - pageHeight) <= 2) return canvas;
  const page = document.createElement('canvas');
  page.width = canvas.width;
  page.height = pageHeight;
  const context = page.getContext('2d');
  context.fillStyle = color;
  context.fillRect(0, 0, page.width, page.height);
  const scale = Math.min(1, pageHeight / canvas.height);
  const width = canvas.width * scale;
  context.drawImage(canvas, (page.width - width) / 2, 0, width, canvas.height * scale);
  return page;
}

/**
 * 課表頁每一節的列高：先讓每個區塊的課名、教師、課號完整顯示（blockNeeds＋fitRows，只加高需要的那幾節），
 * 再把一頁 A4 剩下的空間平均分給每一節（spreadRows）。字級不會因為課名長而縮小。
 */
async function timetableLayout(ws, { render }, lang) {
  const node = await render(h(TimetablePage, { ws, lang, rowHeight: BASE_ROW, measuring: true }));
  const count = Math.max(1, node.querySelectorAll('.grid .period').length);
  const fixed = node.getBoundingClientRect().height - count * BASE_ROW;
  const rows = fitRows(blockNeeds(node.querySelector('.grid')), count, MIN_ROW);
  return spreadRows(rows, PAGE_HEIGHT - fixed);
}

async function timetableCanvas(ws, tools, lang, color, page = 0, total = 0) {
  const rowHeights = await timetableLayout(ws, tools, lang);
  const node = await tools.render(h(TimetablePage, { ws, lang, rowHeights, page, total }));
  return fitToPage(await tools.snap(node), color);
}

/** 量出一份文件每個區塊的高度與每頁可用的高度。 */
async function measureDoc(ws, doc, lang, { render }) {
  const frame = (children = null) => h(PageFrame, { ws, lang, title: doc.title, right: doc.right, measuring: true, page: 1, total: 1 }, children);
  const empty = await render(frame());
  const flowGap = parseFloat(getComputedStyle(empty.querySelector('.export-flow')).rowGap) || 0;
  // 空白頁的高度 = 頁首＋頁尾＋上下留白；剩下的就是每頁能放內容的高度（預留 4px 誤差）。
  const available = PAGE_HEIGHT - empty.getBoundingClientRect().height - 4;
  const full = await render(frame(h(FlowBlocks, { doc, lang })));
  const measured = [...full.querySelectorAll('.export-block')].map((element, index) => {
    const height = element.getBoundingClientRect().height;
    if (!doc.blocks[index].table) return { kind: 'atomic', height };
    const rows = [...element.querySelectorAll('tr[data-row]')].map((row) => row.getBoundingClientRect().height);
    return { kind: 'table', header: height - rows.reduce((sum, value) => sum + value, 0), rows };
  });
  return { measured, available, flowGap };
}

/** 依量測結果排頁；畫出來若仍超出（字型或捨入誤差），縮小可用高度重排，最多三次。 */
async function planDoc(ws, doc, lang, tools) {
  const { measured, available, flowGap } = await measureDoc(ws, doc, lang, tools);
  let limit = available;
  let pages = packBlocks(measured, limit, flowGap);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let overflow = 0;
    for (const [index, segments] of pages.entries()) {
      if (segments.some((segment) => segment.oversize)) continue;
      const node = await tools.render(h(PageFrame, { ws, lang, title: doc.title, right: doc.right, cont: index > 0, page: 1, total: 1 }, h(FlowBlocks, { doc, segments, lang })));
      const flow = node.querySelector('.export-flow');
      overflow = Math.max(overflow, flow.scrollHeight - flow.clientHeight);
    }
    if (overflow <= 0) break;
    limit -= overflow + 4;
    pages = packBlocks(measured, limit, flowGap);
  }
  return pages;
}

async function docCanvas(ws, doc, segments, index, lang, tools, color, page, total) {
  const oversize = segments.some((segment) => segment.oversize);
  // 單一區塊比一整頁還高：不固定頁高，畫完整內容後再等比縮進 A4（不裁切）。
  const node = await tools.render(h(PageFrame, { ws, lang, title: doc.title, right: doc.right, cont: index > 0, page, total, measuring: oversize }, h(FlowBlocks, { doc, segments, lang })));
  return fitToPage(await tools.snap(node), color);
}

/** 存成圖片：一頁 A4 直式的課表（內容較多時整張等比縮進 A4，不裁切）。 */
export async function captureSchedule(ws, theme, lang) {
  const color = BACKGROUND[theme] || BACKGROUND.day;
  return withHost(theme, lang, async (tools) => timetableCanvas(ws, tools, lang, color));
}

/**
 * PDF 的所有頁面（canvas，每張都是 A4 直式）。
 * mode：'suggested'（課表＋課程清單）或 'detailed'（再附每門課的課綱，details 為課綱資料）。
 * 先排好所有文件的頁數（只量測、不截圖），頁尾才能標示「第 n／N 頁」；之後逐頁截圖交給 onPage。
 */
export async function capturePdfPages(ws, theme, lang, mode = 'suggested', details = null, onPage = null) {
  const color = BACKGROUND[theme] || BACKGROUND.day;
  // R30：代碼清單旁附上分享連結的 QR Code，手機掃描即可匯入。
  let qr = '';
  try {
    const { default: QRCode } = await import('qrcode');
    qr = await QRCode.toDataURL(shareUrl([ws.activeSheet], ws.term, `${window.location.origin}/`), { margin: 1, width: 240, errorCorrectionLevel: 'M' });
  } catch { qr = ''; }
  return withHost(theme, lang, async (tools) => {
    const docs = [courseListDoc(ws, lang, qr)];
    if (mode === 'detailed') for (const course of ws.courses) docs.push(syllabusDoc(ws, lang, course, details?.[courseKey(course)] || null));
    const plans = [];
    for (const doc of docs) plans.push(await planDoc(ws, doc, lang, tools));
    const total = 1 + plans.reduce((sum, pages) => sum + pages.length, 0);
    const result = [];
    let page = 0;
    // R9：有 onPage 時逐頁交出去（呼叫端加入 PDF 後釋放），不保留在記憶體裡。
    const emit = (canvas) => {
      page += 1;
      if (onPage) onPage(canvas, page, total);
      else result.push(canvas);
    };
    emit(await timetableCanvas(ws, tools, lang, color, 1, total));
    for (const [docIndex, doc] of docs.entries()) {
      for (const [index, segments] of plans[docIndex].entries()) emit(await docCanvas(ws, doc, segments, index, lang, tools, color, page + 1, total));
    }
    return result;
  });
}

/** F17：IG 限時動態尺寸（1080×1920）的課表卡片。 */
export async function captureStory(ws, theme, lang) {
  const page = await captureSchedule(ws, theme, lang);
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const context = canvas.getContext('2d');
  const color = BACKGROUND[theme] || BACKGROUND.day;
  context.fillStyle = color;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(1000 / page.width, 1700 / page.height);
  const w = page.width * scale;
  const h = page.height * scale;
  context.drawImage(page, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  return canvas;
}

/**
 * 組成 PDF（每頁 A4 直式滿版），回傳 Blob；結尾附上課表資料，之後可用「匯入課表備份」從 PDF 還原。
 * onProgress(done, total)：進度；onPage(canvas)：測試用，拿到每頁的畫布。
 */
export async function buildPdf(ws, theme, lang, mode = 'suggested', details = null, { onProgress = null, onPage = null, title = '' } = {}) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  let count = 0;
  // R9：逐頁截圖、逐頁加入 PDF 並釋放畫布，詳細 PDF 頁數多時手機也不會一次佔用大量記憶體。
  await capturePdfPages(ws, theme, lang, mode, details, (page, done, total) => {
    if (count > 0) pdf.addPage('a4', 'portrait');
    pdf.addImage(page.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
    if (onPage) onPage(page); else { page.width = 0; page.height = 0; }
    count += 1;
    onProgress?.(done, total);
  });
  if (title) pdf.setProperties({ title });
  const data = JSON.stringify(ws.exportBackup());
  return new Blob([pdf.output('blob'), '\n###YZU_SCHEDULE_DATA###\n', data, '\n###YZU_SCHEDULE_DATA_END###\n'], { type: 'application/pdf' });
}

/** canvas 轉 Blob（toBlob 在記憶體不足時會給 null）。 */
export function canvasBlob(canvas, type = 'image/png') {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas/empty'))), type);
  });
}

/**
 * 一律直接下載檔案（圖片、簡易與詳細 PDF 行為一致，不再跳出系統分享面板）。
 * 回傳 'downloaded'。
 */
export async function saveFile(filename, blob, download) {
  download(filename, blob);
  return 'downloaded';
}
