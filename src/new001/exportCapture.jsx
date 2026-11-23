// src/new001/exportCapture.jsx
// 存成圖片／PDF：另外畫一份 A4 直式（1:√2）的頁面再截圖，不依賴畫面上目前顯示的內容（手機上也能匯出）。
// - 每一頁都是滿版：背景鋪滿整頁，PDF 不留白邊。
// - 可選淺色或深色；PDF 可選「建議」（課表＋課程清單）或「詳細」（再附每門課的課綱），參照舊版的匯出內容。
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { WeekGrid } from './Timetable.jsx';
import { I18nContext, translator } from './i18n.js';
import { courseKey, courseName, courseTypeLabel, credits, deptLabel, formatTimes, roomLabel, roomsByCode, shareUrl, teacherName, termLabel } from './model.js';
import { termKey } from '../lib/termScheduleStore.js';
import { courseColorVars, readCourseColors } from './colors.js';

/** A4 直式的頁面寬度（CSS px）；高度 = 寬 × √2。 */
export const PAGE_WIDTH = 1120;
export const PAGE_HEIGHT = Math.round(PAGE_WIDTH * Math.SQRT2);
const BACKGROUND = { day: '#FFFDF8', night: '#121822' };
const PAGE_STYLE = { width: PAGE_WIDTH, minHeight: PAGE_HEIGHT };

function Head({ ws, lang, title, right = null }) {
  const sep = lang === 'en' ? ' · ' : '・';
  return (
    <div className="export-head">
      <div style={{ minWidth: 0 }}>
        <div className="kicker gold">{termLabel(ws.term, lang)}{sep}{termKey(ws.term)}</div>
        <div className="export-title">{title}</div>
      </div>
      {right}
    </div>
  );
}

function Foot({ lang, page }) {
  const t = translator(lang);
  return (
    <div className="export-foot">
      <span>{t('exportDisclaimer')}</span>
      <span>{t('brandName')}{page ? ` · ${page}` : ''}</span>
    </div>
  );
}

/** 第 1 頁：週課表，列高撐滿整頁。 */
function TimetablePage({ ws, lang, rowHeight, measuring = false }) {
  const t = translator(lang);
  // 量測時不設最小高度，才量得到內容本身的高度。
  return (
    <div className="export-page" style={measuring ? { width: PAGE_WIDTH } : PAGE_STYLE}>
      <Head ws={ws} lang={lang} title={ws.activeSheet.name} right={(
        <div className="export-stats">
          <span><b>{ws.courses.length}</b>{t('statCourses')}</span>
          <span><b>{ws.totalCredits}</b>{t('statCredits')}</span>
        </div>
      )} />
      <div className="export-grid">
        <WeekGrid courses={ws.courses} conflicts={ws.conflicts} onOpen={() => {}} rowHeight={rowHeight} />
      </div>
      <div className="legend">
        <span><i className="req" />{t('legendReq')}</span><span><i className="ele" />{t('legendEle')}</span><span><i className="ge" />{t('legendGe')}</span>
      </div>
      <Foot lang={lang} />
    </div>
  );
}

function roomsOf(course, lang) {
  const rooms = [...new Set(Object.values(roomsByCode(course)).filter((room) => room && room !== '地點未定'))];
  return rooms.length ? rooms.join(lang === 'en' ? ', ' : '、') : roomLabel('', lang);
}

/** 第 2 頁：已選課程清單與純文字代碼（方便到選課系統輸入與核對）。 */
function CourseListPage({ ws, lang, qr = '' }) {
  const t = translator(lang);
  const codes = ws.courses.map((course) => {
    const deptNo = course.deptNo || course.dept_no || '';
    return `${deptNo ? `${deptNo},` : ''}${courseKey(course).replace('_', '')}`;
  });
  return (
    <div className="export-page" style={PAGE_STYLE}>
      <Head ws={ws} lang={lang} title={t('exportListTitle', ws.courses.length)} right={<div className="export-stats"><span><b>{ws.totalCredits}</b>{t('statCredits')}</span></div>} />
      <div className="export-cards">
        {ws.courses.map((course) => (
          <div key={courseKey(course)} className="export-card">
            <div className="export-card-head"><b>{courseName(course, lang)}</b><span className="export-tag">{courseTypeLabel(course, lang)}</span></div>
            <dl>
              <dt>{t('teacher')}</dt><dd>{teacherName(course, lang)}</dd>
              <dt>{t('exportCredits')}</dt><dd>{credits(course)}</dd>
              <dt>{t('exportCode')}</dt><dd className="mono">{courseKey(course).replace('_', ' ')}</dd>
              <dt>{t('exportRoom')}</dt><dd>{roomsOf(course, lang)}</dd>
              <dt>{t('time')}</dt><dd>{formatTimes(course, lang)}</dd>
            </dl>
          </div>
        ))}
      </div>
      <div className="export-codes">
        <div className="label">{t('exportCodesTitle')}</div>
        <div className="export-codes-row">
          <pre className="mono">{codes.join('\n')}</pre>
          {qr && <figure className="export-qr"><img src={qr} alt="" /><figcaption>{t('exportQrCaption')}</figcaption></figure>}
        </div>
      </div>
      <Foot lang={lang} />
    </div>
  );
}

function GradingTable({ title, rows, t }) {
  return (
    <section>
      <div className="label">{title}</div>
      <table className="export-table">
        <thead><tr><th>{t('exportGradeItem')}</th><th>{t('exportMidterm')}</th><th>{t('exportFinal')}</th></tr></thead>
        <tbody>
          {rows.length ? rows.map((row, index) => (
            <tr key={index}><td>{row.item}</td><td className="mono">{row.midtermWeight || '-'}</td><td className="mono">{row.finalWeight || '-'}</td></tr>
          )) : <tr><td colSpan={3} className="muted">{t('exportNoData')}</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

/** 第 3 頁起（詳細版）：每門課一頁課綱，內容太長時自動分到下一頁。 */
function SyllabusPage({ ws, lang, course, details }) {
  const t = translator(lang);
  const deptNo = course.deptNo || course.dept_no || '';
  const schedule = (details?.schedule || []).filter((item) => String(item.content || '').trim());
  const sep = lang === 'en' ? ' · ' : '・';
  return (
    <div className="export-page" style={PAGE_STYLE}>
      <Head ws={ws} lang={lang} title={courseName(course, lang)} right={<span className="export-tag">{t('exportSyllabus')}</span>} />
      <p className="muted" style={{ margin: 0 }}>
        {[courseKey(course).replace('_', ' '), deptNo ? deptLabel(deptNo, details?.deptClass || course.dept_name_s || '', lang) : details?.deptClass, teacherName(course, lang), `${credits(course)} ${t('statCredits')}`, formatTimes(course, lang)].filter(Boolean).join(sep)}
      </p>
      {!details ? <p className="muted">{t('exportNoSyllabus')}</p> : (
        <div className="export-columns">
          <section>
            <div className="label">{t('exportProgress')}</div>
            <table className="export-table">
              <thead><tr><th style={{ width: 64 }}>{t('exportWeek')}</th><th>{t('exportTopic')}</th></tr></thead>
              <tbody>
                {schedule.length ? schedule.map((item, index) => (
                  <tr key={index}><td className="mono">{item.week}</td><td style={{ whiteSpace: 'pre-wrap' }}>{item.content}</td></tr>
                )) : <tr><td colSpan={2} className="muted">{t('exportNoProgress')}</td></tr>}
              </tbody>
            </table>
          </section>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <GradingTable title={t('exportFixedGrading')} rows={details.fixedGrading || []} t={t} />
            {(details.customGrading || []).length > 0 && <GradingTable title={t('exportCustomGrading')} rows={details.customGrading} t={t} />}
            {details.url && <p className="muted" style={{ margin: 0, wordBreak: 'break-all' }}>{t('exportSyllabusSource')}{details.url}</p>}
          </div>
        </div>
      )}
      <Foot lang={lang} />
    </div>
  );
}

/** 建立一個看不到的匯出容器；fn(render) 內可重複畫不同頁面並截圖。 */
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
  const render = (element) => {
    flushSync(() => root.render(<I18nContext.Provider value={value}>{element}</I18nContext.Provider>));
    return host.querySelector('.export-page');
  };
  try {
    await document.fonts?.ready?.catch?.(() => {});
    const { default: html2canvas } = await import('html2canvas');
    const snap = (node) => html2canvas(node, {
      backgroundColor: BACKGROUND[theme] || BACKGROUND.day,
      scale: Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)),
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

/** 課表頁：先量出格線以外的高度，再把列高撐滿一整頁 A4。 */
async function timetableCanvas(ws, { render, snap }, lang) {
  let node = render(<TimetablePage ws={ws} lang={lang} rowHeight={58} measuring />);
  const rows = Math.max(1, node.querySelectorAll('.grid .period').length);
  const spare = PAGE_HEIGHT - node.getBoundingClientRect().height;
  const rowHeight = Math.max(40, Math.floor(58 + spare / rows));
  node = render(<TimetablePage ws={ws} lang={lang} rowHeight={rowHeight} />);
  return snap(node);
}

/** 把一張可能比 A4 高的 canvas 切成數頁 A4（不足一頁的部分補背景色，保持滿版）。 */
export function splitPages(canvas, color) {
  const pageHeight = Math.round(canvas.width * Math.SQRT2);
  const count = Math.max(1, Math.ceil((canvas.height - 2) / pageHeight));
  return Array.from({ length: count }, (_, index) => {
    const page = document.createElement('canvas');
    page.width = canvas.width;
    page.height = pageHeight;
    const context = page.getContext('2d');
    context.fillStyle = color;
    context.fillRect(0, 0, page.width, page.height);
    context.drawImage(canvas, 0, index * pageHeight, canvas.width, Math.min(pageHeight, canvas.height - index * pageHeight), 0, 0, canvas.width, Math.min(pageHeight, canvas.height - index * pageHeight));
    return page;
  });
}

/** 存成圖片：一頁 A4 直式的課表。 */
export async function captureSchedule(ws, theme, lang) {
  return withHost(theme, lang, async (tools) => splitPages(await timetableCanvas(ws, tools, lang), BACKGROUND[theme] || BACKGROUND.day)[0]);
}

/**
 * PDF 的所有頁面（canvas 陣列，每張都是 A4 直式）。
 * mode：'suggested'（課表＋課程清單）或 'detailed'（再附每門課的課綱，details 為課綱資料）。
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
    const pages = [];
    const total = 2 + (mode === 'detailed' ? ws.courses.length : 0);
    let done = 0;
    // R9：有 onPage 時逐頁交出去（呼叫端加入 PDF 後釋放），不保留在記憶體裡。
    const emit = (canvases) => {
      done += 1;
      for (const canvas of canvases) {
        if (onPage) onPage(canvas, done, total);
        else pages.push(canvas);
      }
    };
    emit(splitPages(await timetableCanvas(ws, tools, lang), color));
    emit(splitPages(await tools.snap(tools.render(<CourseListPage ws={ws} lang={lang} qr={qr} />)), color));
    if (mode === 'detailed') {
      for (const course of ws.courses) {
        const node = tools.render(<SyllabusPage ws={ws} lang={lang} course={course} details={details?.[courseKey(course)] || null} />);
        emit(splitPages(await tools.snap(node), color));
      }
    }
    return pages;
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
