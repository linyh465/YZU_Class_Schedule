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

const cleanRows = (rows) => (Array.isArray(rows) ? rows : []).slice(0, MAX_PORTAL_ROWS)
  .map((row) => (Array.isArray(row) ? row.slice(0, 30).map((cell) => String(cell ?? '').slice(0, MAX_PORTAL_CELL)) : []));

/** 標籤（Label1 或學期下拉選單的文字，例如「115學年 第1 學期(1151)」）裡的學期。 */
export function termOfLabel(label) {
  const text = String(label || '');
  return normalizeTermText(text.match(/\d{2,3}\s*學年(?:度)?\s*第?\s*[123一二三]\s*學期/)?.[0] || '')
    || normalizeTermText(text.match(/\((\d{4})\)/)?.[1] || '')
    || normalizeTermText(text.match(/\b(\d{3}[123])\s*Semester/i)?.[1] || '');
}

/**
 * 書籤送來的資料 → 依學期分組（之後在前端用該學期的課程目錄比對課號）。
 * payload v1：{ label, rows }；v2：{ terms: [{ label, rows }] }（課表頁的學期下拉選單逐一取回）。
 * fallbackTerm：課表頁看不出學期時使用。
 * 回傳 { kind: 'history'|'schedule', terms: { '115-2': { text, rows } } }；rows 只有課表格（schedule）才保留，用來依星期節次對班別。
 */
export function groupPortalPayload(payload, fallbackTerm) {
  const sources = Array.isArray(payload?.terms) ? payload.terms : [{ label: payload?.label, rows: payload?.rows }];
  const terms = {};
  let kind = 'schedule';
  for (const source of sources.slice(0, 40)) {
    const rows = cleanRows(source?.rows);
    const withTerm = rows.map((cells) => ({ cells, term: termOfRow(cells) }));
    if (withTerm.filter((row) => row.term).length >= 2) {
      kind = 'history';
      for (const { cells, term } of withTerm) {
        if (!term) continue;
        const entry = terms[term] || (terms[term] = { text: '', rows: null });
        entry.text += `\n${cells.join(' ')}`;
      }
      continue;
    }
    const term = termOfLabel(source?.label) || (sources.length === 1 ? fallbackTerm : '');
    if (!term || !rows.length) continue;
    terms[term] = { text: rows.map((cells) => cells.join(' ')).join('\n'), rows };
  }
  return { kind, terms };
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
  if (!value || typeof value !== 'object' || !(Array.isArray(value.rows) || Array.isArray(value.terms))) throw new Error('portal/bad-payload');
  return value;
}

/** 讀網址的 #portal=...；沒有時回傳 null。 */
export function parsePortalHash(hash) {
  const match = String(hash || '').match(new RegExp(`[#&]${PORTAL_HASH_KEY}=([A-Za-z0-9_-]+)`));
  if (!match) return null;
  try { return decodePortalPayload(match[1]); } catch { return null; }
}

/**
 * 書籤小工具（在使用者自己的瀏覽器、Portal 的頁面上執行）：
 * 1. 在目前頁面或同網域的框架裡找課表／成績表；都沒有時開啟課表所在的框架網址（再點一次書籤）。
 * 2. 頁面有「學年 學期」下拉選單時，逐一切換（同網域的表單送出）取回每個學期的課表。
 * 3. 只帶回表格文字，經網址的 #portal=... 送回本站，由使用者確認後才寫入。
 * 這個函式會被轉成字串放進書籤，不能引用外部變數。
 */
function portalBookmarklet(target, maxRows, maxCell) {
  const d = document;
  const cellText = (c) => String(c.innerHTML || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, maxCell);
  const grab = (doc) => {
    const code = /[A-Z]{2,5}\d{3}/;
    const first = doc.getElementById('Table1');
    const tables = [...doc.querySelectorAll('table')].filter((t) => code.test(t.textContent || ''));
    const t = first && code.test(first.textContent || '') ? first : tables.sort((a, b) => b.rows.length - a.rows.length)[0];
    return t ? [...t.rows].slice(0, maxRows).map((r) => [...r.cells].map(cellText)) : null;
  };
  let doc = d;
  if (!grab(doc)) {
    for (const f of d.querySelectorAll('iframe,frame')) {
      try { if (f.contentDocument && grab(f.contentDocument)) { doc = f.contentDocument; break; } } catch { /* 不同網域的框架 */ }
    }
  }
  if (!grab(doc)) {
    const src = [...d.querySelectorAll('iframe,frame')].map((x) => x.src).find((u) => /portalfun|FFB_Login|Score|Schedule|IFrame/i.test(u || ''));
    if (src) { alert('即將開啟課表／成績頁，載入完成後請再點一次書籤。'); location.href = src; } else alert('找不到課表。請先在 Portal 點「課表」或「學習檔案 → 歷年成績」，再點這個書籤。');
    return;
  }
  const w = window.open('about:blank', '_blank');
  const send = (terms) => {
    const b = btoa(unescape(encodeURIComponent(JSON.stringify({ v: 2, terms })))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (w) w.location.href = target + b; else location.href = target + b;
  };
  const label = ((doc.getElementById('Label1') || {}).textContent || '').slice(0, 200);
  const sel = [...doc.querySelectorAll('select')].find((s) => [...s.options].some((o) => /學年|Semester/i.test(o.text)));
  if (!sel || !sel.form || sel.options.length < 2) { send([{ label, rows: grab(doc) }]); return; }
  if (w) w.document.write('<p style="font:16px sans-serif;padding:24px">正在讀取 Portal 的每個學期課表，請稍候…</p>');
  (async () => {
    const terms = [];
    for (const o of [...sel.options].slice(0, 20)) {
      try {
        const fd = new FormData(sel.form);
        fd.set(sel.name, o.value);
        fd.set('__EVENTTARGET', sel.name);
        fd.set('__EVENTARGUMENT', '');
        const res = await fetch(sel.form.action || location.href, { method: 'POST', body: new URLSearchParams(fd), credentials: 'include' });
        const rows = grab(new DOMParser().parseFromString(await res.text(), 'text/html'));
        if (rows) terms.push({ label: o.text, rows });
      } catch { /* 這個學期讀不到就略過 */ }
    }
    if (!terms.length) terms.push({ label: `${sel.options[sel.selectedIndex].text} ${label}`, rows: grab(doc) });
    send(terms);
  })();
}

export function bookmarkletSource(siteOrigin) {
  const target = `${String(siteOrigin).replace(/\/+$/, '')}/#${PORTAL_HASH_KEY}=`;
  return `javascript:(${portalBookmarklet.toString()})(${JSON.stringify(target)},${MAX_PORTAL_ROWS},${MAX_PORTAL_CELL})`;
}

/** 這張工作表是不是 Portal 課表（唯讀、固定在第一個）。 */
export const isPortalSheet = (sheet) => sheet?.source === 'portal' || sheet?.id === PORTAL_SHEET_ID;
