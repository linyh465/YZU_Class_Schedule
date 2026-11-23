// shared/portalSchedule.js
// Portal 課表的資料格式與解析（前端與 Cloud Run 共用；純函式）。
// 來源有兩種：
//   A. 選課系統（isdna1）的「課程清單」頁 CosTable.aspx：伺服器用選課機器人的登入讀取，只有目前選課的學期。
//   B. 書籤小工具：使用者自己在 Portal 打開「課表」（本學期）或「歷年成績」（過去學期）後點書籤，
//      把表格的文字送回本站（網址的 #portal=...）。本站只比對課號，不保存成績等其他欄位。

export const PORTAL_SHEET_ID = 'sheet-portal';
export const PORTAL_HASH_KEY = 'portal';
export const MAX_PORTAL_ROWS = 600;
export const MAX_PORTAL_CELL = 200;

/** 把各種學期寫法轉成 "115-2"；認不出來回傳 ''。 */
export function normalizeTermText(raw) {
  const text = String(raw ?? '').normalize('NFKC').replace(/\s+/g, '');
  if (!text) return '';
  let match = text.match(/^(\d{2,3})[/,\-.]([123])$/);
  if (match) return `${match[1]}-${match[2]}`;
  match = text.match(/(\d{2,3})學年(?:度)?第?([123一二三])學期/);
  if (match) return `${match[1]}-${{ 一: 1, 二: 2, 三: 3 }[match[2]] || match[2]}`;
  match = text.match(/^(\d{3})([123])$/);
  if (match) return `${match[1]}-${match[2]}`;
  return '';
}

/** 一列表格裡的學期（任何一格符合就採用）。 */
export function termOfRow(cells) {
  for (const cell of cells) {
    const term = normalizeTermText(cell);
    if (term) return term;
  }
  return '';
}

/**
 * 書籤送來的資料 → 依學期分組的文字（之後在前端用該學期的課程目錄比對課號）。
 * payload：{ v: 1, label, rows: [[cell, ...], ...] }；fallbackTerm：課表頁沒有學期欄時使用（來自 Label1 或目前學期）。
 * 回傳 { kind: 'history'|'schedule', terms: { '115-2': '文字…' } }。
 */
export function groupPortalPayload(payload, fallbackTerm) {
  const rows = (Array.isArray(payload?.rows) ? payload.rows : []).slice(0, MAX_PORTAL_ROWS)
    .map((row) => (Array.isArray(row) ? row.slice(0, 30).map((cell) => String(cell ?? '').slice(0, MAX_PORTAL_CELL)) : []));
  const labelTerm = normalizeTermText(String(payload?.label || '').match(/\d{2,3}\s*學年(?:度)?\s*第?\s*[123一二三]\s*學期/)?.[0] || '');
  const withTerm = rows.map((cells) => ({ cells, term: termOfRow(cells) }));
  const history = withTerm.filter((row) => row.term).length >= 2;
  const terms = {};
  if (history) {
    for (const { cells, term } of withTerm) {
      if (!term) continue;
      terms[term] = `${terms[term] || ''}\n${cells.join(' ')}`;
    }
    return { kind: 'history', terms };
  }
  const term = labelTerm || fallbackTerm;
  if (term) terms[term] = rows.map((cells) => cells.join(' ')).join('\n');
  return { kind: 'schedule', terms };
}

/** 編碼／解碼網址裡的資料（UTF-8 → base64url）。 */
export function encodePortalPayload(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodePortalPayload(text) {
  const clean = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const value = JSON.parse(new TextDecoder().decode(bytes));
  if (!value || typeof value !== 'object' || !Array.isArray(value.rows)) throw new Error('portal/bad-payload');
  return value;
}

/** 讀網址的 #portal=...；沒有時回傳 null。 */
export function parsePortalHash(hash) {
  const match = String(hash || '').match(new RegExp(`[#&]${PORTAL_HASH_KEY}=([A-Za-z0-9_-]+)`));
  if (!match) return null;
  try { return decodePortalPayload(match[1]); } catch { return null; }
}

/**
 * 書籤小工具的程式碼。在 portalx 頁面上：找到課表／成績的 iframe 並開啟它（再點一次書籤）；
 * 在 portalfun 的課表或成績頁上：讀 #Table1 與 #Label1 的文字，開新分頁送回本站。
 */
export function bookmarkletSource(siteOrigin) {
  const target = `${String(siteOrigin).replace(/\/+$/, '')}/#${PORTAL_HASH_KEY}=`;
  const body = `(()=>{const d=document,S=${JSON.stringify(target)};`
    + `if(/portalx\\./i.test(location.host)){const f=[...d.querySelectorAll('iframe')].map(x=>x.src).find(s=>/portalfun|FFB_Login|Score|Schedule/i.test(s||''));`
    + `if(f){alert('即將開啟課表／成績頁，載入完成後請再點一次書籤。');location.href=f;}else alert('請先在 Portal 點「課表」或「學習檔案 → 歷年成績」，再點這個書籤。');return;}`
    + `const t=d.getElementById('Table1')||[...d.querySelectorAll('table')].sort((a,b)=>b.rows.length-a.rows.length)[0];`
    + `if(!t){alert('這個頁面沒有課表或成績表。');return;}`
    + `const rows=[...t.rows].slice(0,${MAX_PORTAL_ROWS}).map(r=>[...r.cells].map(c=>(c.innerText||'').replace(/\\s+/g,' ').trim().slice(0,${MAX_PORTAL_CELL})));`
    + `const l=(d.getElementById('Label1')||{}).innerText||'';const j=JSON.stringify({v:1,label:l.slice(0,200),rows});`
    + `const b=btoa(unescape(encodeURIComponent(j))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');`
    + `window.open(S+b,'_blank');})()`;
  return `javascript:${body}`;
}

/** 這張工作表是不是 Portal 課表（唯讀、固定在第一個）。 */
export const isPortalSheet = (sheet) => sheet?.source === 'portal' || sheet?.id === PORTAL_SHEET_ID;
