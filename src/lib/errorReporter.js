// src/lib/errorReporter.js
// 前端錯誤監控（1.9.0，稽核建議 #94）：把瀏覽器裡沒被處理的錯誤送到 /api/seats/client-error，
// 伺服器寫進 Cloud Logging（Error Reporting 會自動歸類）並在 /admin 顯示次數最多的錯誤。
// 只送錯誤訊息與程式位置：網址只留路徑（去掉 ?… 與 #…，#portal= 與分享連結的課表資料不會送出），
// email、長數字（學號）、長代碼（token）都會遮掉。不送使用者帳號、課表或 cookie。
import { normalizeClientError } from '../../shared/clientErrors.js';

const ENDPOINT = '/api/seats/client-error';
/** 每次開頁最多送幾筆（同一個錯誤只送一次）。 */
export const MAX_REPORTS_PER_PAGE = 5;

/** 整理成要送出的內容；應該忽略的錯誤回傳 null。 */
export function buildReport(error, { kind = 'error', release = '', build = '', path = '/' } = {}) {
  const message = error?.message || (typeof error === 'string' ? error : String(error ?? ''));
  return normalizeClientError({ kind, message, stack: error?.stack || '', release, build, path });
}

let installed = false;
let reporter = () => {};

/** 給 ErrorBoundary 用：React 畫面錯誤（被攔下、沒有冒到 window）。沒有啟用監控時什麼都不做。 */
export function reportError(error, kind = 'react') {
  reporter(error, kind);
}

/** 啟用監控（只在雲端正式站：正式建置而且 VITE_CLOUD_CATALOG=true）。send 可以換掉（測試用）。 */
export function installErrorReporter({ env = import.meta.env, send = null, release = '', build = '', target = typeof window === 'undefined' ? null : window } = {}) {
  if (installed || !target || !env?.PROD || env?.VITE_CLOUD_CATALOG !== 'true') return false;
  installed = true;
  const sent = new Set();
  const post = send || ((body) => {
    const text = JSON.stringify(body);
    try {
      if (navigator.sendBeacon?.(ENDPOINT, new Blob([text], { type: 'application/json' }))) return;
    } catch { /* 改用 fetch */ }
    fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text, keepalive: true, credentials: 'omit' }).catch(() => {});
  });
  reporter = (error, kind) => {
    const report = buildReport(error, { kind, release, build, path: target.location?.pathname || '/' });
    if (!report || sent.has(report.fp) || sent.size >= MAX_REPORTS_PER_PAGE) return;
    sent.add(report.fp);
    post(report);
  };
  target.addEventListener('error', (event) => reporter(event.error || { message: event.message, stack: event.filename ? `at ${event.filename}:${event.lineno}:${event.colno}` : '' }, 'error'));
  target.addEventListener('unhandledrejection', (event) => reporter(event.reason instanceof Error ? event.reason : { message: String(event.reason ?? '') }, 'rejection'));
  return true;
}

/** 測試用：回到還沒啟用的狀態。 */
export function resetErrorReporterForTests() {
  installed = false;
  reporter = () => {};
}
