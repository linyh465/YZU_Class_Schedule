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

/**
 * 書籤小工具的版本（1.9.0 起）。書籤的程式存在使用者的瀏覽器裡，網站更新後不會跟著更新，
 * 所以書籤送回的資料帶著自己的版本（bv）；比這個版本舊（或沒有 bv）時提醒使用者刪掉舊書籤、重新加入。
 * 每次改了 portalBookmarklet 的行為就把這個數字加一。
 *   1–3：1.9.0 以前的書籤（沒有 bv）。4：1.9.0（1.8.3 的「任何一頁都能開到課表」＋送回版本）。
 */
export const BOOKMARKLET_VERSION = 4;

/** 書籤送回的資料是不是舊版書籤產生的（沒有 bv 也算舊版）。 */
export function isOutdatedBookmarklet(payload, current = BOOKMARKLET_VERSION) {
  const version = Number(payload?.bv);
  return !Number.isInteger(version) || version < current;
}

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
 * payload v1：{ label, rows }；v2：{ terms: [{ label, rows }] }（課表頁的學期下拉選單逐一取回）；
 * v3：每個學期再加上 courses: ['115-1 EEA224 A1', …]（課的連結裡的學期、課號、班別），有的話不送 rows。
 * fallbackTerm：課表頁看不出學期時使用。
 * 回傳 { kind: 'history'|'schedule', terms: { '115-2': { text, rows, exact? } } }；rows 只有課表格（schedule）才保留，用來依星期節次對班別；
 * exact 是 [{ id, c }]（v3 的精確課號班別）。
 */
const EXACT_COURSE = /^(\d{2,3})-([123]) ([A-Z]{2,5}\d{3}[A-Z0-9]{0,3}) ([A-Z0-9]{1,3})$/;

export function groupPortalPayload(payload, fallbackTerm) {
  const sources = Array.isArray(payload?.terms) ? payload.terms : [{ label: payload?.label, rows: payload?.rows }];
  const terms = {};
  let kind = 'schedule';
  for (const source of sources.slice(0, 40)) {
    // v3：課的連結帶有學期、課號與班別，直接採用（最準）。
    const exact = (Array.isArray(source?.courses) ? source.courses : []).slice(0, 200)
      .map((item) => String(item ?? '').trim().toUpperCase().match(EXACT_COURSE)).filter(Boolean);
    if (exact.length) {
      for (const [, year, semester, id, cls] of exact) {
        const entry = terms[`${year}-${semester}`] || (terms[`${year}-${semester}`] = { text: '', rows: null });
        entry.exact = entry.exact || [];
        if (!entry.exact.some((item) => item.id === id && item.c === cls)) entry.exact.push({ id, c: cls });
        entry.text += `
${id} ${cls}`;
      }
      continue;
    }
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
 *    在 Portal（portalx）的其他頁面，則和選單的「課表」一樣記錄點選（S5）後開單一登入頁，轉到課表頁（再點一次書籤）。
 * 2. 頁面有「學年 學期」下拉選單時，逐一切換（同網域的表單送出）取回每個學期的課表。
 * 3. 只帶回表格文字，經網址的 #portal=... 送回本站，由使用者確認後才寫入。
 * 這個函式會被轉成字串放進書籤，不能引用外部變數。
 */
function portalBookmarklet(target, maxRows, maxCell, bv) {
  const d = document;
  const code = /[A-Z]{2,5}\d{3}/;
  const say = (msg) => {
    const box = d.createElement('div');
    box.textContent = msg;
    box.style.cssText = 'position:fixed;z-index:2147483647;top:16px;left:50%;transform:translateX(-50%);max-width:90vw;padding:12px 18px;border-radius:10px;background:#1b2333;color:#fff;font:15px/1.5 sans-serif;box-shadow:0 8px 30px #0006';
    (d.body || d.documentElement).appendChild(box);
    setTimeout(() => box.remove(), 7000);
  };
  const cellText = (c) => String(c.innerHTML || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, maxCell);
  // 課的連結帶有學期、課號與班別（…?y=115&s=1&id=EEA224&c=A1），有的話直接用，最準。
  const links = (doc) => [...new Set([...doc.querySelectorAll('a[href]')].map((a) => {
    try {
      const q = new URL(a.getAttribute('href'), location.href).searchParams;
      const id = q.get('id'), c = q.get('c'), y = q.get('y'), s = q.get('s');
      return id && c && y && s && code.test(id) ? `${y}-${s} ${id} ${c}` : '';
    } catch { return ''; }
  }).filter(Boolean))].slice(0, 200);
  // 課表或成績表：Table1，或至少兩列有課號的表格（不會選到包住整頁的排版表格）。
  const grab = (doc) => {
    const hits = (t) => [...t.rows].filter((r) => code.test(r.textContent || '')).length;
    const first = doc.getElementById('Table1');
    const t = first && hits(first) ? first : [...doc.querySelectorAll('table')].filter((x) => hits(x) >= 2).sort((a, b) => hits(b) - hits(a))[0];
    const courses = links(doc);
    if (!t && !courses.length) return null;
    return { courses, rows: courses.length || !t ? [] : [...t.rows].slice(0, maxRows).map((r) => [...r.cells].map(cellText)) };
  };
  let doc = d;
  if (!grab(doc)) {
    for (const f of d.querySelectorAll('iframe,frame')) {
      try { if (f.contentDocument && grab(f.contentDocument)) { doc = f.contentDocument; break; } } catch { /* 不同網域的框架 */ }
    }
  }
  if (!grab(doc)) {
    // Portal 的課表在另一個網域（portalfun）的框架裡，書籤讀不到；改開框架本身的網址（單一登入頁），載入後再點一次。
    const px = /(^|\.)portalx\.yzu\.edu\.tw$/i.test(location.hostname);
    const f = [...d.querySelectorAll('iframe,frame')].filter((x) => x.src && !/^about:/.test(x.src)).sort((a, b) => b.offsetHeight - a.offsetHeight)[0];
    if (f && (!px || /IFrameSub|portalfun/i.test(f.src))) { say('正在開啟課表頁，載入完成後請再點一次書籤。'); setTimeout(() => { location.href = f.src; }, 1200); return; }
    // 在 Portal 的其他頁面：和左側選單的「課表」相同，先記錄點選（S5），再開單一登入頁，它會轉到 portalfun 的課表頁。
    if (px && !/login/i.test(location.pathname)) {
      say('正在開啟課表頁，載入完成後請再點一次書籤。');
      const go = () => { location.href = '/PortalSocialVB/IFrameSub.aspx'; };
      fetch('/PortalSocialVB/FMain/ClickMenuLog.aspx?type=App_&SysCode=S5', { credentials: 'include' }).then(() => setTimeout(go, 300), go);
      return;
    }
    say(px ? '請先登入 Portal，再點這個書籤。' : '找不到課表。請先在 Portal 點「課表」或「學習檔案 → 歷年成績」，再點這個書籤。');
    return;
  }
  const w = window.open('about:blank', '_blank');
  // S6：切斷新分頁與 Portal 分頁的關聯（新分頁拿不到 window.opener）。
  if (w) { try { w.opener = null; } catch { /* 部分瀏覽器不允許，忽略 */ } }
  const send = (terms) => {
    const b = btoa(unescape(encodeURIComponent(JSON.stringify({ v: 3, bv, terms })))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (w) w.location.href = target + b; else location.href = target + b;
  };
  const label = ((doc.getElementById('Label1') || {}).textContent || '').slice(0, 200);
  const sel = [...doc.querySelectorAll('select')].find((s) => [...s.options].some((o) => /學年|Semester/i.test(o.text)));
  if (!sel || !sel.form || sel.options.length < 2) { send([{ label, ...grab(doc) }]); return; }
  say('正在讀取每個學期的課表，請稍候…');
  if (w) w.document.write('<p style="font:16px sans-serif;padding:24px">正在讀取 Portal 的每個學期課表，請稍候…</p>');
  (async () => {
    const terms = [];
    for (const o of [...sel.options].slice(0, 12)) {
      try {
        if (o.selected) { terms.push({ label: o.text, ...grab(doc) }); continue; }
        const fd = new FormData(sel.form);
        fd.set(sel.name, o.value);
        fd.set('__EVENTTARGET', sel.name);
        fd.set('__EVENTARGUMENT', '');
        const res = await fetch(sel.form.action || location.href, { method: 'POST', body: new URLSearchParams(fd), credentials: 'include' });
        const got = grab(new DOMParser().parseFromString(await res.text(), 'text/html'));
        if (got) terms.push({ label: o.text, ...got });
        await new Promise((r) => setTimeout(r, 300));
      } catch { /* 這個學期讀不到就略過 */ }
    }
    send(terms);
  })();
}

export function bookmarkletSource(siteOrigin) {
  const target = `${String(siteOrigin).replace(/\/+$/, '')}/#${PORTAL_HASH_KEY}=`;
  return `javascript:(${portalBookmarklet.toString()})(${JSON.stringify(target)},${MAX_PORTAL_ROWS},${MAX_PORTAL_CELL},${BOOKMARKLET_VERSION})`;
}

/** 這張工作表是不是 Portal 課表（唯讀、固定在第一個）。 */
export const isPortalSheet = (sheet) => sheet?.source === 'portal' || sheet?.id === PORTAL_SHEET_ID;
