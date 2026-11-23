// src/new001/exportCapture.jsx
// 存成圖片／PDF：另外畫一份固定寬度的週課表再截圖，不依賴畫面上目前顯示的內容。
// 手機版預設是日檢視、按鈕又在「工具」分頁，畫面上根本沒有週課表，所以以前在手機上一定失敗。
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { WeekGrid } from './Timetable.jsx';
import { I18nContext, translator } from './i18n.js';
import { termLabel } from './model.js';
import { termKey } from '../lib/termScheduleStore.js';

const EXPORT_WIDTH = 1120;

function ExportSheet({ ws, lang }) {
  const t = translator(lang);
  const sep = lang === 'en' ? ' · ' : '・';
  return (
    <div className="export-sheet">
      <div className="export-head">
        <div>
          <div className="kicker gold">{termLabel(ws.term, lang)}{sep}{termKey(ws.term)}</div>
          <div className="export-title">{ws.activeSheet.name}</div>
        </div>
        <div className="export-stats">
          <span><b>{ws.courses.length}</b>{t('statCourses')}</span>
          <span><b>{ws.totalCredits}</b>{t('statCredits')}</span>
        </div>
      </div>
      <WeekGrid courses={ws.courses} conflicts={ws.conflicts} onOpen={() => {}} />
      <div className="export-foot">{t('brandName')}</div>
    </div>
  );
}

/** 畫出匯出用的課表並轉成 canvas；結束後一定移除暫時的節點。 */
export async function captureSchedule(ws, theme, lang) {
  const host = document.createElement('div');
  host.className = 'n1 n1-export-host';
  host.dataset.theme = theme;
  // 放在畫面左上角、疊在頁面底下（z-index -1），使用者看不到；html2canvas 只畫這個節點。
  host.style.cssText = `position:fixed;left:0;top:0;z-index:-1;width:${EXPORT_WIDTH}px;min-height:0;pointer-events:none;`;
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    const value = { lang, setLang: () => {}, t: translator(lang) };
    flushSync(() => root.render(<I18nContext.Provider value={value}><ExportSheet ws={ws} lang={lang} /></I18nContext.Provider>));
    await document.fonts?.ready?.catch?.(() => {});
    const node = host.querySelector('.export-sheet');
    const { default: html2canvas } = await import('html2canvas');
    return await html2canvas(node, {
      backgroundColor: theme === 'night' ? '#121822' : '#FFFDF8',
      scale: Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)),
      useCORS: false,
      logging: false,
      // 截圖時用電腦版寬度排版，手機的 media query 不會套用到匯出的課表。
      windowWidth: EXPORT_WIDTH + 80,
      windowHeight: Math.max(window.innerHeight, Math.ceil(node.getBoundingClientRect().height) + 200),
      onclone: (doc) => {
        const clone = doc.querySelector('.n1-export-host');
        if (clone) clone.style.zIndex = '0';
      },
    });
  } finally {
    root.unmount();
    host.remove();
  }
}

/** canvas 轉 Blob（toBlob 在記憶體不足時會給 null）。 */
export function canvasBlob(canvas, type = 'image/png') {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas/empty'))), type);
  });
}

const isTouchDevice = () => window.matchMedia?.('(pointer: coarse)').matches;

/**
 * 手機優先用系統分享面板（iOS 可「儲存影像」到相簿），不支援或被拒絕時改成一般下載。
 * 回傳 'shared'、'downloaded' 或 'cancelled'。
 */
export async function saveFile(filename, blob, download) {
  const file = typeof File === 'function' ? new File([blob], filename, { type: blob.type }) : null;
  if (file && isTouchDevice() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled';
      // NotAllowedError（距離點擊太久）等：退回一般下載。
    }
  }
  download(filename, blob);
  return 'downloaded';
}
