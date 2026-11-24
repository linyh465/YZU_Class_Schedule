// cloud/botPortal.js
// 選課系統（isdna1.yzu.edu.tw/CnStdSel）的最小客戶端，流程與 yzuCourseBot 相同：
// 驗證碼 → 登入頁的 WebForms 欄位 → 登入；依系所取得課程按鈕名稱 → 模擬點擊 → 送出加選並讀取系統訊息。
// 只供管理員（已取得學校同意）以自己的帳號使用；每次請求之間至少間隔 1 秒，每輪之間至少 5 分鐘（由排程控制）。
import * as cheerio from 'cheerio';
import { cookieHeader, createThrottle, parseSetCookies } from './seatPortal.js';

export const BOT_ORIGIN = 'https://isdna1.yzu.edu.tw';
export const BOT_LOGIN_URL = `${BOT_ORIGIN}/CnStdSel/Index.aspx`;
export const BOT_CAPTCHA_URL = `${BOT_ORIGIN}/CnStdSel/SelRandomImage.aspx`;
export const BOT_LIST_URL = `${BOT_ORIGIN}/CnStdSel/SelCurr/CosList.aspx`;
export const BOT_TABLE_URL = `${BOT_ORIGIN}/CnStdSel/SelCurr/CosTable.aspx`;
export const BOT_SELECT_URL = `${BOT_ORIGIN}/CnStdSel/SelCurr/CurrMainTrans.aspx?mSelType=SelCos&mUrl=`;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const MAX_CAPTCHA_BYTES = 200 * 1024;
const ALL_DEGREES = '6';

export class BotError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

// ---------- 解析（純函式，方便測試） ----------

/** 依 Content-Type 的 charset 解碼（學校系統可能是 Big5）；沒有標示時用 UTF-8。 */
export function decodeHtml(bytes, contentType = '') {
  const charset = String(contentType).match(/charset=([^;]+)/i)?.[1]?.trim().toLowerCase() || 'utf-8';
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

export function formFields(html, names) {
  const $ = cheerio.load(html);
  const fields = {};
  for (const name of names) fields[name] = String($(`input[name="${name}"]`).attr('value') ?? '');
  if (!fields.__VIEWSTATE) throw new BotError('bot/unexpected-page', '選課系統頁面缺少 WebForms 狀態欄位。');
  return fields;
}

/** 登入頁：選課類別下拉選單的第二個選項（與 yzuCourseBot 相同）。 */
export function selectionType(html) {
  const $ = cheerio.load(html);
  const options = $('#DPL_SelCosType option').toArray();
  return String($(options[1] || options[0]).attr('value') ?? '');
}

/** 登入結果分類。 */
export function loginOutcome(html) {
  const text = String(html);
  if (/parent\.location\s*=\s*'SelCurr\.aspx/i.test(text)) return 'ok';
  if (text.includes('選課系統尚未開放')) return 'closed';
  if (text.includes('您未在此階段選課時程之內')) return 'out-of-period';
  if (text.includes('資料庫發生異常')) return 'credentials';
  return 'retry';
}

/** 課程清單：按鈕名稱如「SelCos,CS354,A,1,F,3,Y,Chinese,CS354,A,3 電腦與網路安全概論」→ { 'CS354_A': 名稱 }。 */
export function parseCourseButtons(html) {
  const $ = cheerio.load(html);
  const courses = {};
  $('#CosListTable input').each((index, input) => {
    const name = String($(input).attr('name') || '');
    const tokens = name.split(',');
    if (tokens.length < 3 || !/^[A-Za-z0-9-]+$/.test(tokens[1]) || !/^[A-Za-z0-9]+$/.test(tokens[2])) return;
    courses[`${tokens[1]}_${tokens[2]}`] = name;
  });
  return courses;
}

/**
 * 課程清單頁切換系所的表單（與 yzuCourseBot 相同）：帶上所有隱藏欄位與每個下拉選單目前的值，
 * 再換成指定的系所；年級用「全部」（6），沒有這個選項時用第一個。
 */
export function listPayload(html, deptNo) {
  const $ = cheerio.load(html);
  const base = {};
  $('input[type=hidden][name]').each((index, input) => { base[$(input).attr('name')] = String($(input).attr('value') ?? ''); });
  $('select[name]').each((index, select) => {
    const chosen = $(select).find('option[selected]').first().attr('value') ?? $(select).find('option').first().attr('value');
    if (chosen != null) base[$(select).attr('name')] = String(chosen);
  });
  const degrees = $('#DPL_Degree option').map((index, option) => String($(option).attr('value') || '').trim()).get().filter(Boolean);
  const depts = $('#DPL_DeptName option').map((index, option) => String($(option).attr('value') || '').trim()).get().filter(Boolean);
  Object.assign(base, {
    __EVENTTARGET: 'DPL_Degree', __EVENTARGUMENT: '', __LASTFOCUS: '',
    DPL_DeptName: String(deptNo), DPL_Degree: degrees.includes(ALL_DEGREES) ? ALL_DEGREES : degrees[0] || ALL_DEGREES,
  });
  return { base, depts };
}

/** 加選結果頁第一段 script 的 alert 文字。 */
export function alertMessage(html) {
  const $ = cheerio.load(html);
  const script = $('script').first().html() || '';
  const match = script.match(/alert\(\s*(['"])([\s\S]*?)\1\s*\)/);
  return match ? match[2].replace(/\\n/g, ' ').trim() : script.split(';')[0].trim().slice(0, 200);
}

/** 系統訊息分類：selected（加選成功或已選過）、relogin、abnormal（異常登入，要暫停）、other。 */
export function classifySelection(message) {
  const text = String(message);
  if (text.includes('加選訊息：') || text.includes('已選過')) return 'selected';
  if (/please log on again/i.test(text) || text.includes('請重新登入')) return 'relogin';
  if (text.includes('異常登入')) return 'abnormal';
  return 'other';
}

// ---------- HTTP ----------

/**
 * 選課系統的「課程清單」頁（CosTable.aspx）：已選課程清單與課表的純文字、已選學分。
 * 登入逾時的頁面會跳出「已經逾時」並導回登入頁，此時回傳 null。
 */
export function parseCourseTable(html) {
  if (/name="Txt_User"/.test(html)) return null;
  const $ = cheerio.load(html);
  const text = (selector) => $(selector).text().replace(/\s+/g, ' ').trim();
  const list = text('#CosDataListTB');
  const table = text('#CosHtmlTable');
  const hasCourse = /[A-Za-z]{2,5}\d{2,5}/.test(`${list} ${table}`);
  // 未登入時頁面只有空的表格並跳出「已經逾時」。
  if (/已經逾時|logged off/i.test(html) && !hasCourse) return null;
  const credits = Number(text('#LabT_SelCredit').match(/\d+(?:\.\d+)?/)?.[0]);
  return { text: [list, table].filter(Boolean).join('\n').slice(0, 20_000), credits: Number.isFinite(credits) ? credits : null };
}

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
      throw new BotError('bot/response-too-large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * readCaptcha(buffer) → 4 碼字串（見 captchaOcr.js）。
 * 回傳 { login, selectCourses }；jar 是 cookie 物件，由呼叫端加密保存。
 */
export function createBotClient({ readCaptcha, fetchImpl = fetch, throttle = createThrottle(1000), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  async function send(url, jar, { method = 'GET', form = null, binary = false, referer = null, hops = 0 } = {}) {
    await throttle();
    const headers = { 'User-Agent': USER_AGENT, Accept: binary ? 'image/*' : 'text/html' };
    if (Object.keys(jar).length) headers.Cookie = cookieHeader(jar);
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (referer) headers.Referer = referer;
    const response = await fetchImpl(url, {
      method, headers, body: form ? new URLSearchParams(form) : undefined, redirect: 'manual', signal: AbortSignal.timeout(20_000),
    });
    for (const [name, value] of parseSetCookies(response.headers)) jar[name] = value;
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location && method === 'GET' && hops < 3) return send(new URL(location, url).href, jar, { binary, referer: url, hops: hops + 1 });
      return { status: response.status, body: binary ? Buffer.alloc(0) : '' };
    }
    if (!response.ok) throw new BotError('bot/http-error', `選課系統回傳 HTTP ${response.status}。`);
    const bytes = await readLimited(response, binary ? MAX_CAPTCHA_BYTES : MAX_HTML_BYTES);
    return { status: response.status, body: binary ? bytes : decodeHtml(bytes, response.headers.get('content-type')) };
  }

  /**
   * 登入（驗證碼自動辨識，失敗最多重試 maxAttempts 次）。
   * 成功回傳 jar；否則丟出 bot/closed、bot/out-of-period、bot/credentials 或 bot/captcha。
   */
  async function login({ account, password }, { maxAttempts = 3 } = {}) {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const jar = {};
      // 先取驗證碼讓伺服器建立 session（與 yzuCourseBot 的順序相同）。
      const captcha = await send(BOT_CAPTCHA_URL, jar, { binary: true, referer: BOT_LOGIN_URL });
      const code = readCaptcha(captcha.body);
      const page = await send(BOT_LOGIN_URL, jar);
      if (loginOutcome(page.body) === 'closed') throw new BotError('bot/closed', '選課系統尚未開放。');
      const fields = formFields(page.body, ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION']);
      const result = await send(BOT_LOGIN_URL, jar, {
        method: 'POST',
        referer: BOT_LOGIN_URL,
        form: { ...fields, DPL_SelCosType: selectionType(page.body), Txt_User: account, Txt_Password: password, Txt_CheckCode: code, btnOK: '確定' },
      });
      const outcome = loginOutcome(result.body);
      if (outcome === 'ok') return jar;
      if (outcome === 'credentials') throw new BotError('bot/credentials', '帳號或密碼錯誤。');
      if (outcome === 'out-of-period') throw new BotError('bot/out-of-period', '不在此階段的選課時程內。');
      if (outcome === 'closed') throw new BotError('bot/closed', '選課系統尚未開放。');
    }
    throw new BotError('bot/captcha', '驗證碼辨識多次失敗。');
  }

  async function departmentPage(jar, deptNo) {
    const page = await send(BOT_LIST_URL, jar);
    if (page.body.includes('異常登入')) throw new BotError('bot/abnormal', '選課系統回報異常登入。');
    // 被導回登入頁（有帳號欄位）或拿不到表單狀態：登入已失效。
    if (!/__VIEWSTATE/.test(page.body) || /name="Txt_User"/.test(page.body)) throw new BotError('bot/session-expired');
    const { base, depts } = listPayload(page.body, deptNo);
    if (depts.length && !depts.includes(String(deptNo))) throw new BotError('bot/bad-dept', `選課系統沒有系所 ${deptNo}。`);
    const listed = await send(BOT_LIST_URL, jar, { method: 'POST', referer: BOT_LIST_URL, form: base });
    if (!/CosListTable|DPL_DeptName/.test(listed.body)) throw new BotError('bot/bad-dept', `系所 ${deptNo} 查不到課程清單。`);
    return { html: listed.body, base: { ...base, __EVENTTARGET: '' } };
  }

  /**
   * 依序嘗試每一組（同組擇一）：選上任一門就跳過同組其他課。
   * groups：[{ id, courses: [{ key, deptNo }] }]；delayMs：每門課之間的額外間隔。
   * 回傳 [{ groupId, key, status: 'selected'|'failed'|'missing'|'relogin', message }]。
   */
  async function selectCourses(jar, groups, { delayMs = 2500, deadline = Infinity } = {}) {
    const results = [];
    for (const group of groups) {
      for (const course of group.courses) {
        if (Date.now() > deadline) return results;
        let html;
        try {
          ({ html } = await departmentPage(jar, course.deptNo));
        } catch (error) {
          // 系所代碼不對只影響這門課，其他課照常嘗試。
          if (error?.code !== 'bot/bad-dept') throw error;
          results.push({ groupId: group.id, key: course.key, status: 'missing', message: error.message });
          continue;
        }
        const button = parseCourseButtons(html)[course.key];
        if (!button) {
          results.push({ groupId: group.id, key: course.key, status: 'missing', message: '選課系統的課程清單裡找不到這門課（課號或班別不對，或不開放給你的身分）。' });
          continue;
        }
        // 用剛取回的清單頁的所有欄位（含最新的 __VIEWSTATE）模擬按下這門課的按鈕。
        const { base: click } = listPayload(html, course.deptNo);
        formFields(html, ['__VIEWSTATE']);
        await send(BOT_LIST_URL, jar, {
          method: 'POST', referer: BOT_LIST_URL,
          form: { ...click, __EVENTTARGET: '', [`${button}.x`]: '0', [`${button}.y`]: '0' },
        });
        const page = await send(`${BOT_SELECT_URL}${button} ,B,`, jar, { referer: BOT_LIST_URL });
        const message = alertMessage(page.body);
        const kind = classifySelection(message);
        if (kind === 'abnormal') throw new BotError('bot/abnormal', message);
        if (kind === 'relogin') {
          results.push({ groupId: group.id, key: course.key, status: 'relogin', message });
          return results;
        }
        results.push({ groupId: group.id, key: course.key, status: kind === 'selected' ? 'selected' : 'failed', message });
        if (kind === 'selected') break;
        await sleep(delayMs);
      }
    }
    return results;
  }

  /** 讀取已選課程（課程清單頁）。登入失效時丟出 bot/session-expired。 */
  async function courseTable(jar) {
    const page = await send(BOT_TABLE_URL, jar, { referer: BOT_LIST_URL });
    if (page.body.includes('異常登入')) throw new BotError('bot/abnormal', '選課系統回報異常登入。');
    const parsed = parseCourseTable(page.body);
    if (!parsed) throw new BotError('bot/session-expired');
    return parsed;
  }

  return { login, selectCourses, courseTable };
}
