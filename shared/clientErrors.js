// shared/clientErrors.js
// 前端錯誤監控（1.9.0）的共用邏輯：瀏覽器送出前、伺服器收到後都用同一套規則整理，
// 伺服器不相信瀏覽器送來的內容，會再整理一次（遮掉個人資料、限制長度、重新計算指紋）。

export const CLIENT_ERROR_LIMITS = Object.freeze({ message: 300, stack: 2000, path: 120, release: 40, build: 60 });
export const CLIENT_ERROR_KINDS = Object.freeze(['error', 'rejection', 'react']);

/** 瀏覽器擴充功能、跨網域腳本與已知無害的錯誤不收。 */
export const IGNORED_CLIENT_ERRORS = Object.freeze([
  /^Script error\.?$/i,
  /ResizeObserver loop/i,
  /chrome-extension:|moz-extension:|safari-(web-)?extension:/i,
  /^Non-Error promise rejection captured/i,
]);

/** 遮掉可能是個人資料的內容：網址只留 origin＋路徑（去掉 ?… 與 #…）、email、7 位以上數字（學號）、32 字以上的代碼（token）。 */
export function scrub(text, max = CLIENT_ERROR_LIMITS.message) {
  return String(text || '')
    .replace(/\b(https?:\/\/[^\s/?#)'"]+)([^\s?#)'"]*)[^\s)'"]*/g, '$1$2')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b\d{7,}\b/g, '[number]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]')
    .slice(0, max);
}

/** 錯誤的指紋：訊息加上第一個程式位置。只有小寫英數字，可以直接當文件代碼。 */
export function fingerprint(message, stack) {
  const frame = String(stack || '').split('\n').map((line) => line.trim()).find((line) => /\.(js|jsx|mjs)\b/.test(line)) || '';
  const text = `${String(message || '').slice(0, 120)}|${frame}`;
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) | 0;
  return `e${(hash >>> 0).toString(36)}`;
}

/** 整理一筆錯誤；應該忽略或格式不對時回傳 null。 */
export function normalizeClientError(input) {
  if (!input || typeof input !== 'object') return null;
  const message = scrub(input.message, CLIENT_ERROR_LIMITS.message).trim();
  const stack = scrub(input.stack, CLIENT_ERROR_LIMITS.stack);
  if (!message || IGNORED_CLIENT_ERRORS.some((pattern) => pattern.test(message) || pattern.test(stack))) return null;
  // 版本、建置與路徑只留安全的字元（英數字與 . _ : + - / 空白）。
  const clip = (value, max) => String(value || '').replace(/[^\w.:+\- /]/g, '').slice(0, max);
  return {
    kind: CLIENT_ERROR_KINDS.includes(input.kind) ? input.kind : 'error',
    message,
    stack,
    release: clip(input.release, CLIENT_ERROR_LIMITS.release),
    build: clip(input.build, CLIENT_ERROR_LIMITS.build),
    path: clip(String(input.path || '/').split(/[?#]/)[0], CLIENT_ERROR_LIMITS.path) || '/',
    fp: fingerprint(message, stack),
  };
}
