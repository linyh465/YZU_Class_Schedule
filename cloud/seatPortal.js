// cloud/seatPortal.js
// 元智全校課程查詢系統（登入版）的最小客戶端：代為登入（驗證碼由使用者本人輸入）與依系所查「選課人數/人數上限」。
// 只送出與官方網頁相同的表單；不讀取、不解碼任何與驗證碼答案相關的 cookie，也不儲存密碼。
import * as cheerio from 'cheerio';

export const PORTAL_ORIGIN = 'https://portalfun.yzu.edu.tw';
export const LOGIN_URL = `${PORTAL_ORIGIN}/cosSelect/login.aspx?Lang=TW`;
export const CAPTCHA_URL = `${PORTAL_ORIGIN}/cosSelect/ImageCode.aspx`;
export const QUERY_URL = `${PORTAL_ORIGIN}/cosSelect/index.aspx`;
const USER_AGENT = 'Mozilla/5.0 (compatible; YZU-Class-Schedule-Seats/1.0; +https://yzu-class.piyou.me/)';
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const MAX_CAPTCHA_BYTES = 200 * 1024;

export class PortalError extends Error {
  constructor(code, message, detail = '') {
    super(message || code);
    this.code = code;
    // 除錯用：頁面標題等不含個資的摘要（R21）。
    this.detail = String(detail || '').slice(0, 120);
  }
}

/** 頁面標題（除錯用，不含個資）。 */
export function pageTitle(html) {
  return compact(String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').slice(0, 80);
}

const compact = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

// ---------- cookie jar（只在記憶體與加密後的 Firestore 文件中存在） ----------

export function parseSetCookies(headers) {
  const values = headers.getSetCookie?.() || [headers.get('set-cookie') || ''];
  return values
    .map((value) => String(value || '').match(/^\s*([^=;\s]+)=([^;]*)/))
    .filter(Boolean)
    .map((match) => [match[1], match[2]]);
}

export function cookieHeader(jar) {
  return Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; ');
}

// ---------- 解析 ----------

export function hiddenFields(html) {
  const $ = cheerio.load(html);
  const fields = {};
  $('input[type=hidden]').each((index, input) => {
    const name = $(input).attr('name');
    if (name && name.startsWith('__')) fields[name] = String($(input).attr('value') ?? '');
  });
  if (!fields.__VIEWSTATE) throw new PortalError('portal/unexpected-page', '官方頁面缺少 WebForms 狀態欄位。', pageTitle(html));
  return fields;
}

function submitValue($, id, fallback) {
  const value = $(`#${id}`).attr('value');
  return value == null ? fallback : String(value);
}

/** 登入後的頁面才有「登出」連結；登入頁與訪客頁都沒有。 */
export function isSignedInPage(html) {
  return /logout\.aspx/i.test(html);
}

export function loginFailureReason(html) {
  const text = compact(cheerio.load(html)('body').text());
  if (/驗證碼|校驗碼|check\s*code/i.test(text) && /錯誤|不正確|incorrect|wrong/i.test(text)) return 'captcha';
  if (/帳號|密碼|password|account/i.test(text) && /錯誤|不正確|incorrect|wrong|失敗/i.test(text)) return 'credentials';
  return 'unknown';
}

/** 「14/70」→ { enrolled: 14, limit: 70 }；無法解讀時回傳 null。 */
export function parseSeatCell(value) {
  const match = compact(value).match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) return null;
  return { enrolled: Number(match[1]), limit: Number(match[2]) };
}

/** 解析登入版查詢結果：只取直接儲存格，第 2 欄為「課號 班別」，最後一欄為人數。 */
export function parseSeatRows(html) {
  const $ = cheerio.load(html);
  const header = $('tr').toArray().find((row) => /選課人數/.test($(row).text()));
  if (!header) throw new PortalError('portal/no-seat-column', '查詢結果沒有「選課人數/人數上限」欄位，可能未登入。');
  const seats = {};
  $('tr').each((index, row) => {
    const cells = $(row).children('td').map((cellIndex, cell) => compact($(cell).text())).get();
    if (cells.length < 8 || !/^\d+$/.test(cells[0])) return;
    const identity = cells[1].match(/^([A-Za-z0-9_-]+)\s+(\S+)$/);
    const seat = parseSeatCell(cells.at(-1));
    if (!identity || !seat) return;
    seats[`${identity[1]}_${identity[2]}`] = seat;
  });
  return seats;
}

/** 查詢頁的系所下拉選單：全校人數同步用這份清單輪替。 */
export function parseDepartmentOptions(html) {
  const $ = cheerio.load(html);
  return [...new Set($('#DDL_Dept option').toArray()
    .map((element) => String($(element).attr('value') || '').trim())
    .filter((value) => /^[0-9A-Za-z]{2,6}$/.test(value)))];
}

export function termOptionValue(html, termKey) {
  const [year, semester] = String(termKey).split('-');
  const $ = cheerio.load(html);
  const option = $('#DDL_YM option').toArray()
    .find((element) => String($(element).attr('value') || '').trim() === `${year},${semester}`);
  if (!option) throw new PortalError('portal/unknown-term', `官方系統沒有 ${termKey} 學期。`);
  return String($(option).attr('value'));
}

// ---------- HTTP ----------

async function readLimited(response, limit) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new PortalError('portal/response-too-large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

/**
 * 每個實例共用一個節流器：對學校的請求間隔至少 minGapMs，避免造成負擔。
 */
/** 驗證碼 cookie（CheckCode）的值；沒有或格式不對時回傳 ''。 */
export function captchaFromCookies(jar) {
  const name = Object.keys(jar || {}).find((key) => key.toLowerCase() === 'checkcode');
  const value = name ? String(jar[name] || '').trim() : '';
  return /^[A-Za-z0-9]{3,8}$/.test(value) ? value : '';
}

export function createThrottle(minGapMs = 1000, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  let next = 0;
  return async () => {
    const wait = Math.max(0, next - now());
    next = Math.max(now(), next) + minGapMs;
    if (wait > 0) await sleep(wait);
  };
}

export function createPortalClient({ fetchImpl = fetch, throttle = createThrottle(1000) } = {}) {
  async function send(url, jar, { method = 'GET', form = null, binary = false, referer = null } = {}) {
    await throttle();
    const headers = { 'User-Agent': USER_AGENT, Accept: binary ? 'image/*' : 'text/html' };
    if (Object.keys(jar).length) headers.Cookie = cookieHeader(jar);
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (referer) headers.Referer = referer;
    const response = await fetchImpl(url, {
      method,
      headers,
      body: form ? new URLSearchParams(form) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    });
    for (const [name, value] of parseSetCookies(response.headers)) jar[name] = value;
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400) {
      return { status: response.status, location, body: binary ? Buffer.alloc(0) : '' };
    }
    if (!response.ok) throw new PortalError('portal/http-error', `官方系統回傳 HTTP ${response.status}。`);
    const bytes = await readLimited(response, binary ? MAX_CAPTCHA_BYTES : MAX_HTML_BYTES);
    const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim();
    return { status: response.status, location, contentType, body: binary ? bytes : bytes.toString('utf8') };
  }

  /** 第一步：取得登入頁狀態與驗證碼圖片。回傳的 state 只放在伺服器記憶體。 */
  async function startLogin() {
    const jar = {};
    const page = await send(LOGIN_URL, jar);
    const fields = hiddenFields(page.body);
    const $ = cheerio.load(page.body);
    const captcha = await send(CAPTCHA_URL, jar, { binary: true, referer: LOGIN_URL });
    if (!captcha.body.length) throw new PortalError('portal/no-captcha', '無法取得驗證碼圖片。');
    return {
      // 驗證碼圖片同時以 CheckCode cookie 回傳給瀏覽器（Coursio 也是讀這個值）；有的話登入時自動帶入，使用者不必再輸入。
      state: { jar, fields, submit: submitValue($, 'Button1', '進入查詢系統'), autoCode: captchaFromCookies(jar) },
      captcha: captcha.body,
      captchaType: /^image\/(gif|png|jpeg|bmp)$/.test(captcha.contentType) ? captcha.contentType : 'image/gif',
    };
  }

  /** 第二步：以使用者輸入的帳號、密碼與驗證碼登入；成功時回傳登入後的 cookie。 */
  async function finishLogin(state, { account, password, code }) {
    const jar = { ...state.jar };
    const result = await send(LOGIN_URL, jar, {
      method: 'POST',
      referer: LOGIN_URL,
      form: { ...state.fields, Code: code, uid: account, pwd: password, Button1: state.submit },
    });
    let html = result.body;
    if (result.status >= 300 && result.status < 400) {
      html = (await send(new URL(result.location || 'index.aspx', LOGIN_URL).href, jar)).body;
    } else if (!isSignedInPage(html)) {
      // 部分版本以 script 導向；直接讀查詢頁確認是否已登入。
      const probe = await send(QUERY_URL, jar);
      if (isSignedInPage(probe.body)) html = probe.body;
    }
    if (!isSignedInPage(html)) throw new PortalError(`portal/login-${loginFailureReason(result.body)}`);
    return jar;
  }

  /** 以登入後的 cookie 查一個系所的全部年級人數。session 失效時丟出 portal/session-expired。 */
  async function departmentSeats(jar, { termKey, deptNo }) {
    const page = await send(QUERY_URL, jar);
    if (page.status >= 300 || !isSignedInPage(page.body)) throw new PortalError('portal/session-expired');
    const term = termOptionValue(page.body, termKey);
    const common = { Q: 'RadioButton1', DDL_YM: term, DDL_Dept: String(deptNo) };
    const changed = await send(QUERY_URL, jar, {
      method: 'POST',
      referer: QUERY_URL,
      form: { ...hiddenFields(page.body), __EVENTTARGET: 'DDL_Dept', __EVENTARGUMENT: '', ...common },
    });
    if (changed.status >= 300 || !isSignedInPage(changed.body)) throw new PortalError('portal/session-expired');
    const $ = cheerio.load(changed.body);
    const degrees = $('#DDL_Degree option').toArray().map((element) => String($(element).attr('value') || '').trim()).filter(Boolean);
    const degree = degrees.includes('0') ? '0' : degrees[0];
    if (!degree) throw new PortalError('portal/no-degree');
    const result = await send(QUERY_URL, jar, {
      method: 'POST',
      referer: QUERY_URL,
      form: { ...hiddenFields(changed.body), ...common, DDL_Degree: degree, Button1: '確定' },
    });
    if (result.status >= 300 || !isSignedInPage(result.body)) throw new PortalError('portal/session-expired');
    // 「全部年級」不存在時，逐一查其他年級。
    const seats = parseSeatRows(result.body);
    if (degree !== '0') {
      for (const other of degrees.slice(1)) {
        const more = await send(QUERY_URL, jar, {
          method: 'POST',
          referer: QUERY_URL,
          form: { ...hiddenFields(result.body), ...common, DDL_Degree: other, Button1: '確定' },
        });
        Object.assign(seats, parseSeatRows(more.body));
      }
    }
    return seats;
  }

  /** 登入後查詢頁上所有系所代碼。session 失效時丟出 portal/session-expired。 */
  async function listDepartments(jar) {
    const page = await send(QUERY_URL, jar);
    if (page.status >= 300 || !isSignedInPage(page.body)) throw new PortalError('portal/session-expired');
    return parseDepartmentOptions(page.body);
  }

  /** 保持登入：讀一次查詢頁（與使用者開著頁面相同），session 失效時丟出 portal/session-expired。 */
  async function keepAlive(jar) {
    const page = await send(QUERY_URL, jar);
    if (page.status >= 300 || !isSignedInPage(page.body)) throw new PortalError('portal/session-expired');
  }

  async function logout(jar) {
    try { await send(`${PORTAL_ORIGIN}/cosSelect/logout.aspx?Lang=TW`, jar); } catch { /* 學校端登出失敗不影響本地刪除 */ }
  }

  return { startLogin, finishLogin, departmentSeats, listDepartments, keepAlive, logout };
}
