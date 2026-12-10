// cloud/botPortal.js
// 選課系統（isdna1.yzu.edu.tw/CnStdSel）的最小客戶端，流程與 yzuCourseBot 相同：
// 驗證碼 → 登入頁的 WebForms 欄位 → 登入；依系所取得課程按鈕名稱 → 模擬點擊 → 送出加選並讀取系統訊息。
// 只供管理員（已取得學校同意）以自己的帳號使用；每次請求之間至少間隔 1 秒，每輪之間至少 5 分鐘（由排程控制）。
import * as cheerio from 'cheerio';
import { cookieHeader, createThrottle, parseSetCookies } from './seatPortal.js';

export const BOT_ORIGIN = 'https://isdna1.yzu.edu.tw';
export const BOT_LOGIN_URL = `${BOT_ORIGIN}/CnStdSel/Index.aspx`;
export const BOT_CAPTCHA_URL = `${BOT_ORIGIN}/CnStdSel/SelRandomImage.aspx`;
export const BOT_HOME_URL = `${BOT_ORIGIN}/CnStdSel/SelCurr.aspx?Culture=zh-tw`;
export const BOT_LIST_URL = `${BOT_ORIGIN}/CnStdSel/SelCurr/CosList.aspx`;
export const BOT_TABLE_URL = `${BOT_ORIGIN}/CnStdSel/SelCurr/CosTable.aspx`;
export const BOT_SELECT_URL = `${BOT_ORIGIN}/CnStdSel/SelCurr/CurrMainTrans.aspx?mSelType=SelCos&mUrl=`;
export const BOT_TRANS_URL = `${BOT_ORIGIN}/CnStdSel/SelCurr/CurrMainTrans.aspx`;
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
export function listPayload(html, deptNo, { eventTarget = 'DPL_Degree', keepDegree = false } = {}) {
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
    __EVENTTARGET: eventTarget, __EVENTARGUMENT: '', __LASTFOCUS: '',
    DPL_DeptName: String(deptNo),
    ...(keepDegree ? {} : { DPL_Degree: degrees.includes(ALL_DEGREES) ? ALL_DEGREES : degrees[0] || ALL_DEGREES }),
  });
  return { base, depts };
}

/** 課程清單頁的系所選項：[{ value, text, selected }]。 */
export function departmentOptions(html) {
  const $ = cheerio.load(html);
  return $('#DPL_DeptName option').map((index, option) => ({
    value: String($(option).attr('value') || '').trim(),
    text: $(option).text().replace(/\s+/g, ' ').trim(),
    selected: $(option).attr('selected') != null,
  })).get().filter((option) => option.value);
}

/** 系所名稱去掉代碼與組別：「311 電機系甲組」→「電機系」。 */
export function departmentBase(text) {
  return String(text || '').replace(/\s+/g, '').replace(/^\d+/, '').replace(/[甲乙丙丁戊]組$/, '');
}

/** 同一系的其他組（例如甲組的清單裡沒有乙班時試乙組），最多 limit 個。 */
export function siblingDepartments(options, deptNo, limit = 2) {
  const own = (options || []).find((option) => option.value === String(deptNo));
  const base = own ? departmentBase(own.text) : '';
  if (!base) return [];
  return options.filter((option) => option.value !== String(deptNo) && departmentBase(option.text) === base).slice(0, limit).map((option) => option.value);
}

/** 這一頁是不是指定系所的課程清單（有系所選單，且選中的就是這個系所）。 */
export function isDepartmentList(html, deptNo) {
  const $ = cheerio.load(html);
  if (!$('#DPL_DeptName').length) return false;
  const selected = $('#DPL_DeptName option[selected]').attr('value');
  return selected == null || String(selected).trim() === String(deptNo);
}

/** 學校回應的摘要（錯誤訊息用）：HTTP 狀態、轉址、標題、alert 文字。 */
export function responseHint({ status = 0, body = '', url = '' } = {}) {
  const $ = cheerio.load(String(body || ''));
  const title = $('title').first().text().replace(/\s+/g, ' ').trim().slice(0, 40);
  const alert = String(body || '').match(/alert\(\s*(['"])([\s\S]{1,120}?)\1/)?.[2]?.replace(/\\n/g, ' ').trim() || '';
  let path = '';
  try { path = url ? new URL(url).pathname.split('/').pop() : ''; } catch { path = ''; }
  return [`HTTP ${status}`, path && `→ ${path}`, title && `「${title}」`, alert && `：${alert}`, !body && '（空白回應）'].filter(Boolean).join(' ');
}

/**
 * 課程清單頁（CosTable.aspx）的退選按鈕：右方課表清單裡每門課前的圖示呼叫
 * TmpDelCos('DelCos,EEA232,A,1,B,1,0,2,O,N,N,Chinese,電子電路實驗（二）,04,N')（2026-11-24 在選課系統實際確認）。
 * 回傳 { 'EEA232_A': 'DelCos,EEA232,A,…' }。
 */
export function parseDropButtons(html) {
  const $ = cheerio.load(String(html || ''));
  const buttons = {};
  $('[onclick]').each((index, element) => {
    const match = String($(element).attr('onclick') || '').match(/TmpDelCos\(\s*(['"])(DelCos,([A-Za-z0-9-]+),([A-Za-z0-9]+),[^'"]*)\1\s*\)/);
    if (match) buttons[`${match[3]}_${match[4]}`] = match[2];
  });
  return buttons;
}

/** 退選網址：和瀏覽器一樣 GET CurrMainTrans.aspx?mSelType=DelCos&mUrl=<按鈕參數>（逗號保留，中文編碼）。 */
export function dropUrl(arg) {
  return `${BOT_TRANS_URL}?mSelType=DelCos&mUrl=${encodeURI(String(arg))}`;
}

/** 頁面裡任何一段 alert 的文字；沒有時回傳 ''。 */
export function alertText(html) {
  return String(html || '').match(/alert\(\s*(['"])([\s\S]*?)\1\s*\)/)?.[2]?.replace(/\\n/g, ' ').replace(/\\'/g, "'").trim().slice(0, 200) || '';
}

/** 加選結果頁第一段 script 的 alert 文字。 */
export function alertMessage(html) {
  const $ = cheerio.load(html);
  const script = $('script').first().html() || '';
  const match = script.match(/alert\(\s*(['"])([\s\S]*?)\1\s*\)/);
  return match ? match[2].replace(/\\n/g, ' ').trim() : script.split(';')[0].trim().slice(0, 200);
}

/**
 * 系統訊息分類（實際看到的訊息：成功「完成加選！」、同課號已選過其他班「此課程本學期已選過!(r)」）。
 * selected：系統說加選成功；already：這門課（任一班）本學期已選過，不一定是目標的班；
 * relogin；abnormal（異常登入，要暫停）；other（其他失敗原因）。
 * 真正的結果以加選後重讀的課程清單為準，這裡只在讀不到清單時備用。
 */
export function classifySelection(message) {
  const text = String(message);
  if (/please log on again/i.test(text) || text.includes('請重新登入')) return 'relogin';
  if (text.includes('異常登入')) return 'abnormal';
  if (text.includes('已選過')) return 'already';
  if (text.includes('完成加選') || text.includes('加選成功') || text.includes('加選訊息：')) return 'selected';
  return 'other';
}

/**
 * 課程清單頁（CosTable.aspx）裡已選的課：Set('EEA232_A', …)。
 * 來源：每門已選課的退選按鈕 TmpDelCos('DelCos,課號,班別,…') 與課程資訊連結 GetCosInfoData('1,課號,班別')。
 */
export function enrolledKeys(html) {
  const keys = new Set(Object.keys(parseDropButtons(html)));
  for (const match of String(html || '').matchAll(/GetCosInfoData\(\s*['"]\d+,([A-Za-z0-9-]+),([A-Za-z0-9]+)['"]\s*\)/g)) keys.add(`${match[1]}_${match[2]}`);
  return keys;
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
const label = (key) => String(key || '').replace('_', ' ');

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
      // 送出表單後被轉址：和瀏覽器一樣改用 GET 讀新的網址。
      if (location && hops < 3) return send(new URL(location, url).href, jar, { binary, referer: url, hops: hops + 1 });
      return { status: response.status, body: binary ? Buffer.alloc(0) : '', url };
    }
    if (!response.ok) throw new BotError('bot/http-error', `選課系統回傳 HTTP ${response.status}。`);
    const bytes = await readLimited(response, binary ? MAX_CAPTCHA_BYTES : MAX_HTML_BYTES);
    return { status: response.status, body: binary ? bytes : decodeHtml(bytes, response.headers.get('content-type')), url };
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
      if (outcome === 'ok') {
        // 和瀏覽器一樣，登入後先開選課主頁（課程清單是它裡面的框架）。
        await send(BOT_HOME_URL, jar, { referer: BOT_LOGIN_URL }).catch(() => null);
        return jar;
      }
      if (outcome === 'credentials') throw new BotError('bot/credentials', '帳號或密碼錯誤。');
      if (outcome === 'out-of-period') throw new BotError('bot/out-of-period', '不在此階段的選課時程內。');
      if (outcome === 'closed') throw new BotError('bot/closed', '選課系統尚未開放。');
    }
    throw new BotError('bot/captcha', '驗證碼辨識多次失敗。');
  }

  async function listPage(jar) {
    const page = await send(BOT_LIST_URL, jar, { referer: BOT_HOME_URL });
    if (page.body.includes('異常登入')) throw new BotError('bot/abnormal', '選課系統回報異常登入。');
    // 被導回登入頁（有帳號欄位）或拿不到表單狀態：登入已失效。
    if (!/__VIEWSTATE/.test(page.body) || /name="Txt_User"/.test(page.body)) throw new BotError('bot/session-expired');
    return page;
  }

  /**
   * 某系所的課程清單頁。先照 yzuCourseBot 一次送出系所與年級；不是該系所的清單時，
   * 改用瀏覽器的順序（先切換系所、再選年級）。都失敗時錯誤訊息附上學校的回應摘要。
   */
  async function departmentPage(jar, deptNo) {
    const page = await listPage(jar);
    const options = departmentOptions(page.body);
    if (options.length && !options.some((option) => option.value === String(deptNo))) throw new BotError('bot/bad-dept', `選課系統沒有系所 ${deptNo}。`);
    let listed = await send(BOT_LIST_URL, jar, { method: 'POST', referer: BOT_LIST_URL, form: listPayload(page.body, deptNo).base });
    if (!isDepartmentList(listed.body, deptNo)) {
      const fresh = await listPage(jar);
      const step = await send(BOT_LIST_URL, jar, { method: 'POST', referer: BOT_LIST_URL, form: listPayload(fresh.body, deptNo, { eventTarget: 'DPL_DeptName', keepDegree: true }).base });
      listed = /DPL_Degree/.test(step.body)
        ? await send(BOT_LIST_URL, jar, { method: 'POST', referer: BOT_LIST_URL, form: listPayload(step.body, deptNo).base })
        : step;
    }
    if (listed.body.includes('異常登入')) throw new BotError('bot/abnormal', '選課系統回報異常登入。');
    if (/name="Txt_User"/.test(listed.body)) throw new BotError('bot/session-expired');
    if (!isDepartmentList(listed.body, deptNo)) throw new BotError('bot/bad-dept', `系所 ${deptNo} 查不到課程清單（學校回應：${responseHint(listed)}）。`);
    return { html: listed.body, options: options.length ? options : departmentOptions(listed.body) };
  }

  /**
   * 找到某門課的加選按鈕：先在它的系所找，找不到再試同系的其他組（最多 2 個）。
   * 回傳 { html, button, deptNo } 或 { missing: 原因 }。
   */
  async function locateCourse(jar, course) {
    let first;
    try { first = await departmentPage(jar, course.deptNo); } catch (error) {
      if (error?.code !== 'bot/bad-dept') throw error;
      return { missing: error.message };
    }
    const button = parseCourseButtons(first.html)[course.key];
    if (button) return { html: first.html, button, deptNo: String(course.deptNo), key: course.key };
    const siblings = siblingDepartments(first.options, course.deptNo);
    for (const other of siblings) {
      let page;
      try { page = await departmentPage(jar, other); } catch (error) {
        if (error?.code !== 'bot/bad-dept') throw error;
        continue;
      }
      const found = parseCourseButtons(page.html)[course.key];
      if (found) return { html: page.html, button: found, deptNo: other, key: course.key };
    }
    const where = [course.deptNo, ...siblings].join('、');
    return { missing: `選課系統的課程清單（系所 ${where}）裡找不到這門課：課號或班別不對，或不開放給你的身分。` };
  }

  /** 在課程清單頁按下某門課的加選按鈕（和 yzuCourseBot 相同：模擬點擊，再讀加選結果頁的訊息）。 */
  async function clickAdd(jar, located) {
    // 用剛取回的清單頁的所有欄位（含最新的 __VIEWSTATE）模擬按下這門課的按鈕。
    const { base: click } = listPayload(located.html, located.deptNo);
    formFields(located.html, ['__VIEWSTATE']);
    await send(BOT_LIST_URL, jar, {
      method: 'POST', referer: BOT_LIST_URL,
      form: { ...click, __EVENTTARGET: '', [`${located.button}.x`]: '0', [`${located.button}.y`]: '0' },
    });
    const page = await send(`${BOT_SELECT_URL}${located.button} ,B,`, jar, { referer: BOT_LIST_URL });
    const message = alertMessage(page.body);
    const kind = classifySelection(message);
    if (kind === 'abnormal' || kind === 'relogin') return { message, kind, enrolled: null, keys: null };
    // 結果以課程清單為準（系統訊息的寫法不固定：成功是「完成加選！」，「已選過」可能是同課號的其他班）。
    const keys = await enrolledNow(jar);
    return { message, kind, enrolled: keys ? keys.has(located.key) : null, keys };
  }

  /** 目前課程清單裡已選的課（Set）；讀不到時回傳 null。 */
  async function enrolledNow(jar) {
    try {
      const page = await send(BOT_TABLE_URL, jar, { referer: BOT_HOME_URL });
      return parseCourseTable(page.body) ? enrolledKeys(page.body) : null;
    } catch {
      return null;
    }
  }

  /** 加選結果：以課程清單為準，讀不到清單時才看系統訊息；並補上看得懂的說明。 */
  function addOutcome({ message, kind, enrolled }, key) {
    const ok = enrolled ?? kind === 'selected';
    let text = message || '（沒有訊息）';
    if (ok && kind === 'already') text = `${text}（這門課已在你的選課清單裡）`;
    else if (!ok && kind === 'already') text = `${text}（你已選了同課號的其他班；要換班請把那一班放進退選列並連動這門課）`;
    else if (!ok && kind === 'selected') text = `${text}（但選課清單裡找不到 ${label(key)}，請到選課系統確認）`;
    return { ok, text, verified: enrolled };
  }

  /**
   * 退選一門課：從課程清單頁找到它的退選按鈕，送出和瀏覽器相同的請求，再讀一次課程清單確認已經不在清單裡。
   * 回傳 { key, status: 'dropped'|'not-enrolled'|'failed', message }。登入失效時丟出 bot/session-expired。
   */
  async function dropCourse(jar, key) {
    const page = await send(BOT_TABLE_URL, jar, { referer: BOT_HOME_URL });
    if (page.body.includes('異常登入')) throw new BotError('bot/abnormal', '選課系統回報異常登入。');
    if (!parseCourseTable(page.body)) throw new BotError('bot/session-expired');
    const arg = parseDropButtons(page.body)[key];
    if (!arg) return { key, status: 'not-enrolled', message: '選課清單裡沒有這門課（可能已經退選）。' };
    const result = await send(dropUrl(arg), jar, { referer: BOT_TABLE_URL });
    const message = alertText(result.body);
    if (classifySelection(message) === 'abnormal') throw new BotError('bot/abnormal', message);
    if (classifySelection(message) === 'relogin') throw new BotError('bot/session-expired');
    const after = await send(BOT_TABLE_URL, jar, { referer: BOT_HOME_URL });
    if (!parseCourseTable(after.body)) throw new BotError('bot/session-expired');
    return parseDropButtons(after.body)[key]
      ? { key, status: 'failed', message: message || '選課系統沒有退掉這門課。' }
      : { key, status: 'dropped', message: message || '已退選。' };
  }

  /**
   * 把剛退掉的課加回來（加選失敗時）。回傳 { lost: [沒加回的課號], keys, text }。
   */
  async function restoreDrops(jar, dropped) {
    const lost = [];
    const parts = [];
    let keys = null;
    for (const drop of dropped) {
      const back = await locateCourse(jar, drop);
      const again = back.missing ? { message: back.missing, kind: 'other', enrolled: null, keys: null } : await clickAdd(jar, back);
      if (again.keys) keys = again.keys;
      if (addOutcome(again, drop.key).ok) parts.push(`已把 ${label(drop.key)} 加回（已在選課清單中確認）`);
      else { lost.push(drop.key); parts.push(`⚠ 加回 ${label(drop.key)} 也失敗：${again.message || '（沒有訊息）'}，請立刻到選課系統處理`); }
    }
    return { lost, keys, text: parts.length ? `；${parts.join('；')}` : '' };
  }

  /**
   * 依序嘗試每一組（同組擇一）：選上任一門就跳過同組其他課。
   * groups：[{ id, courses: [{ key, deptNo }] }]；delayMs：每門課之間的額外間隔。
   * seatState(key)：這門課有沒有名額（true／false／null 不知道）；要先退選別的課時，只有 true 才會退選。
   * 回傳 [{ groupId, key, status: 'selected'|'failed'|'missing'|'waiting'|'relogin', message, dropped?, restore? }]。
   */
  async function selectCourses(jar, groups, { delayMs = 2500, deadline = Infinity, enrolled: known = null, seatState = () => null } = {}) {
    const results = [];
    // 先讀一次課程清單：已經選上的課不再送出加選（這一輪剛同步過就沿用，不重複讀）。
    let enrolled = known instanceof Set ? known : await enrolledNow(jar);
    for (const group of groups) {
      for (const course of group.courses) {
        if (Date.now() > deadline) return results;
        // 已經在課程清單裡：不必再送出加選。
        if (enrolled?.has(course.key)) {
          results.push({ groupId: group.id, key: course.key, status: 'selected', message: '這門課已在你的選課清單裡。', verified: true });
          break;
        }
        // 系所代碼不對或找不到課只影響這門課，其他課照常嘗試。
        let located = await locateCourse(jar, course);
        if (located.missing) {
          results.push({ groupId: group.id, key: course.key, status: 'missing', message: located.missing });
          continue;
        }
        // 退選列連動（含舊的「換班」）：確定新的課找得到、而且有名額，才退掉擋住它的課（一門一門退），
        // 接著立刻加選這門課；加選沒成功就把剛退掉的課全部加回來。不會先全部退選再全部加選。
        const blockers = (course.drops || (course.dropKey ? [{ key: course.dropKey, deptNo: course.dropDeptNo || course.deptNo }] : []))
          .filter((drop) => !enrolled || enrolled.has(drop.key));
        const dropped = [];
        if (blockers.length) {
          const names = blockers.map((drop) => label(drop.key)).join('、');
          const seat = seatState(course.key);
          if (seat !== true) {
            results.push({
              groupId: group.id, key: course.key, status: 'waiting',
              message: seat === false ? `目前沒有名額，先不退選 ${names}。` : `查不到這門課最近的名額，先不退選 ${names}。`,
            });
            continue;
          }
          let failedDrop = null;
          for (const drop of blockers) {
            const outcome = await dropCourse(jar, drop.key);
            if (outcome.status === 'failed') { failedDrop = { drop, outcome }; break; }
            if (outcome.status === 'dropped') dropped.push(drop);
          }
          if (failedDrop) {
            const back = await restoreDrops(jar, dropped);
            if (back.keys) enrolled = back.keys;
            results.push({
              groupId: group.id, key: course.key, status: 'failed',
              message: `退選 ${label(failedDrop.drop.key)} 沒有成功（${failedDrop.outcome.message}），沒有加選。${back.text}`,
              ...(dropped.length ? { restore: back.lost.length ? 'lost' : 'restored' } : {}),
              ...(back.lost.length ? { dropped: back.lost } : {}),
            });
            continue;
          }
          if (dropped.length) located = await locateCourse(jar, course);
        }
        const added = located.missing ? { message: located.missing, kind: 'other', enrolled: null, keys: null } : await clickAdd(jar, located);
        if (added.kind === 'abnormal') throw new BotError('bot/abnormal', added.message);
        if (added.kind === 'relogin' && !dropped.length) {
          results.push({ groupId: group.id, key: course.key, status: 'relogin', message: added.message });
          return results;
        }
        if (added.keys) enrolled = added.keys;
        const outcome = addOutcome(added, course.key);
        let message = outcome.text;
        let restore = null;
        let stillDropped = dropped.map((drop) => drop.key);
        if (dropped.length && !outcome.ok) {
          const back = await restoreDrops(jar, dropped);
          if (back.keys) enrolled = back.keys;
          restore = back.lost.length ? 'lost' : 'restored';
          stillDropped = back.lost;
          message = `${message}${back.text}`;
        } else if (dropped.length) {
          message = `${message}（已先退選 ${dropped.map((drop) => label(drop.key)).join('、')}）`;
        }
        results.push({
          groupId: group.id, key: course.key, status: outcome.ok ? 'selected' : 'failed', message, verified: outcome.verified,
          ...(restore ? { restore } : {}), ...(stillDropped.length ? { dropped: stillDropped } : {}),
        });
        if (outcome.ok) break;
        await sleep(delayMs);
      }
    }
    return results;
  }

  /**
   * BUG-004：目前課程清單裡已選的課（Set）。和 enrolledNow 不同，讀不到時一定丟出錯誤
   * （登入失效 bot/session-expired、異常登入 bot/abnormal、網路錯誤照原樣），
   * 呼叫端才不會把「讀不到」誤當成「已退選」。
   */
  async function readEnrollment(jar) {
    const page = await send(BOT_TABLE_URL, jar, { referer: BOT_HOME_URL });
    if (page.body.includes('異常登入')) throw new BotError('bot/abnormal', '選課系統回報異常登入。');
    if (!parseCourseTable(page.body)) throw new BotError('bot/session-expired');
    return enrolledKeys(page.body);
  }

  /** 讀取已選課程（課程清單頁）。登入失效時丟出 bot/session-expired。 */
  async function courseTable(jar) {
    const page = await send(BOT_TABLE_URL, jar, { referer: BOT_LIST_URL });
    if (page.body.includes('異常登入')) throw new BotError('bot/abnormal', '選課系統回報異常登入。');
    const parsed = parseCourseTable(page.body);
    if (!parsed) throw new BotError('bot/session-expired');
    return parsed;
  }

  /**
   * 只檢查（不加選）：每門課在選課系統的課程清單裡找不找得到。
   * 回傳 [{ key, status: 'found'|'missing', deptNo, message }]。
   */
  async function checkCourses(jar, courses, { deadline = Infinity } = {}) {
    const results = [];
    const enrolled = await enrolledNow(jar);
    for (const course of courses) {
      if (Date.now() > deadline) break;
      if (enrolled?.has(course.key)) {
        results.push({ key: course.key, status: 'found', deptNo: String(course.deptNo), message: '已在你的選課清單裡。' });
        continue;
      }
      // 同課號的其他班已選：直接加選會被擋（「此課程本學期已選過」），提醒用換班。
      const sibling = enrolled && !course.dropKey ? [...enrolled].find((key) => key.split('_')[0] === course.key.split('_')[0]) : null;
      const located = await locateCourse(jar, course);
      if (sibling && !located.missing) {
        results.push({ key: course.key, status: 'missing', deptNo: located.deptNo, message: `找得到，但你已選了 ${label(sibling)}，直接加選會被擋（此課程本學期已選過）；要換班請把 ${label(sibling)} 放進退選列並連動這門課。` });
        continue;
      }
      results.push(located.missing
        ? { key: course.key, status: 'missing', deptNo: String(course.deptNo), message: located.missing }
        : { key: course.key, status: 'found', deptNo: located.deptNo, message: located.deptNo === String(course.deptNo) ? '找得到，可以加選。' : `在系所 ${located.deptNo} 找到，可以加選。` });
    }
    return results;
  }

  return { login, selectCourses, courseTable, checkCourses, dropCourse, readEnrollment };
}
