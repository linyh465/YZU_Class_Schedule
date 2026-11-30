// cloud/announceLogic.js
// FEATURE-001：選課公告來源、爬蟲排程與結構化擷取的純邏輯（不碰網路與資料庫，方便測試）。
// 流程：官方公告擷取 → 異動偵測（內容雜湊）→ 結構化（日期、學分上下限）→ 產生待審核版本 → 管理員審核 → 發布。
// 擷取結果只用正規表示式比對，不使用 AI、不執行公告內的任何文字；所有欄位都會再經 shared/registrationSchema.js 驗證。
import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';
import { cleanText, isOfficialUrl, normalizeRegistration } from '../shared/registrationSchema.js';

export const SOURCE_CATEGORIES = Object.freeze({ timetable: '選課時程', rules: '選課規則', lottery: '抽籤', priority: '優選資格', news: '一般公告', other: '其他' });
export const SOURCE_TYPES = Object.freeze({ page: '公告詳細頁面', list: '公告列表', pdf: 'PDF 附件' });
export const SCHEDULE_MODES = Object.freeze({ manual: '只手動執行', interval: '每隔幾小時', daily: '每天', weekly: '每週', once: '指定日期時間' });
export const MAX_SOURCES = 50;
/** 每次執行最多追蹤公告列表裡幾則新公告的詳細頁（避免無限爬取）。 */
export const MAX_DETAILS_PER_RUN = 5;
const TAIPEI_OFFSET_MS = 8 * 3_600_000;
const RELEVANT = /選課|加退選|加選|退選|初選|停修|抽籤|優選|課程|學分|減修|開學|行事曆/;

const fail = (message) => Object.assign(new Error(message), { code: 'announce/invalid' });

/** 驗證管理員送來的公告來源設定。 */
export function normalizeSource(input) {
  const name = cleanText(input?.name, 60);
  if (!name) throw fail('請輸入公告來源名稱。');
  const url = String(input?.url || '').trim();
  if (url.length > 500 || !isOfficialUrl(url)) throw fail('網址必須是元智大學官方網域（*.yzu.edu.tw）的 https 網址。');
  const year = String(input?.year || '').trim();
  if (year && !/^\d{3}$/.test(year)) throw fail('學年度格式錯誤（例如 115）。');
  const semester = String(input?.semester || '').trim();
  if (semester && !/^[1-3]$/.test(semester)) throw fail('學期必須是 1、2 或 3。');
  const category = Object.hasOwn(SOURCE_CATEGORIES, input?.category) ? input.category : 'other';
  const type = Object.hasOwn(SOURCE_TYPES, input?.type) ? input.type : 'page';
  return {
    name, url, year, semester, category, type,
    enabled: input?.enabled !== false,
    autoMonitor: input?.autoMonitor === true,
    schedule: normalizeSchedule(input?.schedule),
    notes: cleanText(input?.notes, 500),
  };
}

export function normalizeSchedule(input) {
  const mode = Object.hasOwn(SCHEDULE_MODES, input?.mode) ? input.mode : 'daily';
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(input?.time || '')) ? input.time : '08:00';
  const weekday = Number.isInteger(Number(input?.weekday)) && Number(input.weekday) >= 0 && Number(input.weekday) <= 6 ? Number(input.weekday) : 1;
  const intervalHours = Math.min(168, Math.max(1, Math.round(Number(input?.intervalHours) || 24)));
  let at = null;
  if (mode === 'once') {
    const ms = Date.parse(String(input?.at || ''));
    if (!Number.isFinite(ms)) throw fail('請選擇執行的日期與時間。');
    at = new Date(ms).toISOString();
  }
  return { mode, time, weekday, intervalHours, at };
}

/**
 * 下次預計爬取的時間（毫秒；Asia/Taipei，台灣沒有日光節約時間，固定 UTC+8）。
 * lastMs：上次成功或嘗試的時間（interval 模式用）；不排程時回傳 null。
 */
export function nextCrawlMs(schedule, fromMs, lastMs = 0) {
  const plan = schedule || {};
  if (plan.mode === 'manual') return null;
  if (plan.mode === 'once') {
    const at = Date.parse(plan.at || '');
    return Number.isFinite(at) && at > Math.max(fromMs - 60_000, lastMs) ? at : null;
  }
  if (plan.mode === 'interval') {
    const every = Math.max(1, Number(plan.intervalHours) || 24) * 3_600_000;
    return lastMs ? Math.max(fromMs, lastMs + every) : fromMs;
  }
  const [hour, minute] = String(plan.time || '08:00').split(':').map(Number);
  const local = new Date(fromMs + TAIPEI_OFFSET_MS);
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  let candidate = day + (hour * 60 + minute) * 60_000 - TAIPEI_OFFSET_MS;
  if (plan.mode === 'weekly') {
    const weekday = Number(plan.weekday) || 0;
    const shift = (weekday - local.getUTCDay() + 7) % 7;
    candidate += shift * 86_400_000;
    if (candidate <= fromMs) candidate += 7 * 86_400_000;
    return candidate;
  }
  if (candidate <= fromMs) candidate += 86_400_000;
  return candidate;
}

/** 失敗後的指數退避：5、10、20、40…分鐘，最多 24 小時。 */
export function backoffMs(failCount) {
  const n = Math.max(1, Number(failCount) || 1);
  return Math.min(24 * 3_600_000, 5 * 60_000 * 2 ** Math.min(n - 1, 12));
}

/** 這個來源現在要不要自動爬取。 */
export function isSourceDue(source, nowMs, paused = false) {
  if (paused || !source || source.archived || !source.enabled || !source.autoMonitor) return false;
  const next = Number(source.nextCrawlMs) || 0;
  return Boolean(next) && next <= nowMs;
}

export function contentHash(text) {
  return createHash('sha256').update(String(text || '').replace(/\s+/g, ' ').trim()).digest('hex');
}

export function urlId(url) {
  return createHash('sha256').update(String(url)).digest('hex').slice(0, 32);
}

/** 公告頁面轉成純文字：移除 script、style 等，取標題、內文、同網域的連結。 */
export function parseAnnouncementHtml(html, baseUrl) {
  const $ = cheerio.load(String(html || ''));
  $('script, style, noscript, iframe, object, embed, svg, form, nav, header, footer').remove();
  const title = cleanText($('h1').first().text() || $('title').first().text(), 200);
  const main = $('main, article, .item-page, .content, #content').first();
  const root = main.length ? main : $('body');
  // 區塊元素換行，保留原本的段落。
  root.find('br').replaceWith('\n');
  root.find('p, div, li, tr, h1, h2, h3, h4, h5, h6, table').each((_, element) => { $(element).append('\n'); });
  const text = cleanText(root.text().replace(/[ \t 　]+/g, ' ').replace(/\n\s*\n+/g, '\n'), 20_000);
  const links = [];
  const seen = new Set();
  root.find('a[href]').each((_, element) => {
    let href;
    try { href = new URL($(element).attr('href'), baseUrl).toString(); } catch { return; }
    href = href.split('#')[0];
    if (!isOfficialUrl(href) || seen.has(href)) return;
    seen.add(href);
    links.push({ title: cleanText($(element).text().replace(/\s+/g, ' '), 200), url: href.slice(0, 500) });
  });
  const published = /(?:發布|發佈|公告|更新)(?:日期|時間)?[：:\s]*((?:\d{3,4})[/.\-年]\d{1,2}[/.\-月]\d{1,2})/.exec(text)?.[1] || '';
  return { title, text, links: links.slice(0, 200), publishedAt: parseDate(published, null) || null };
}

/** 已擷取過的公告詳細頁，多久後重新檢查一次內容是否被更正（同一網址的內容異動）。 */
export const DETAIL_REFRESH_MS = 24 * 3_600_000;

/**
 * 公告列表這一次要抓哪些詳細頁：先抓新出現的網址，剩下的名額輪流重新檢查最久沒檢查、且超過 refreshMs 的舊網址，
 * 學校在原網址更正日期或規則時也偵測得到；總數不超過 max（避免無限爬取）。
 * known：Map(網址 → 上次檢查的毫秒時間)。
 */
export function pickDetailLinks(links, known, nowMs, { max = MAX_DETAILS_PER_RUN, refreshMs = DETAIL_REFRESH_MS } = {}) {
  const fresh = [];
  const stale = [];
  for (const link of links || []) {
    if (!known?.has(link.url)) fresh.push(link);
    else if (nowMs - (Number(known.get(link.url)) || 0) >= refreshMs) stale.push(link);
  }
  stale.sort((a, b) => (Number(known.get(a.url)) || 0) - (Number(known.get(b.url)) || 0));
  return [...fresh, ...stale].slice(0, Math.max(0, max));
}

/** 公告列表中和選課相關的連結（依標題關鍵字）。 */
export function relevantLinks(links) {
  return (links || []).filter((link) => RELEVANT.test(link.title || '') || /\.pdf($|\?)/i.test(link.url));
}

const pad = (n) => String(n).padStart(2, '0');

/** 西元或民國日期（115/11/19、115年11月19日、2026-11-19、11/19 配合學期推算年份）轉成 YYYY-MM-DD。 */
export function parseDate(text, term) {
  const value = String(text || '').trim();
  let match = /^(\d{3,4})\s*[/.\-年]\s*(\d{1,2})\s*[/.\-月]\s*(\d{1,2})/.exec(value);
  let year;
  let month;
  let day;
  if (match) {
    year = Number(match[1]);
    if (year < 1911) year += 1911;
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    match = /^(\d{1,2})\s*[/月]\s*(\d{1,2})/.exec(value);
    if (!match || !term?.year) return null;
    month = Number(match[1]);
    day = Number(match[2]);
    // 學年度 Y：上學期（8–12 月在 Y+1911，1–7 月在隔年）；下學期的選課從前一年 11 月開始。
    const base = Number(term.year) + 1911;
    year = month >= 8 ? base : base + 1;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || year < 2000 || year > 2100) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

function parseTime(text) {
  const match = /(上午|中午|下午|晚上)?\s*(\d{1,2})\s*[:：時點]\s*(\d{2})?/.exec(String(text || ''));
  if (!match) return null;
  let hour = Number(match[2]);
  const minute = Number(match[3] || 0);
  if ((match[1] === '下午' || match[1] === '晚上') && hour < 12) hour += 12;
  if (hour > 23 || minute > 59) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

/** 依關鍵字判斷是哪一個時程（對應網站使用的時程代碼）。 */
export const EVENT_KINDS = Object.freeze([
  { id: 'withdrawal', title: '停修申請', test: /停修/ },
  { id: 'reduced-load', title: '減修申請', test: /減修/ },
  { id: 'confirmation', title: '選課清單確認截止', test: /確認/ },
  { id: 'lottery-1', title: '第一階段電腦抽籤', test: /第一階段.*抽籤|抽籤.*第一階段/ },
  { id: 'lottery-2', title: '第二階段電腦抽籤', test: /第二階段.*抽籤|抽籤.*第二階段/ },
  { id: 'result', title: '選課結果公布', test: /結果.*公[布佈告]|公[布佈告].*結果/ },
  { id: 'selection-1', title: '第一階段選課', test: /初選|第一階段/ },
  { id: 'selection-2-all', title: '第二階段全校選課', test: /第二階段/ },
  { id: 'selection-3-all', title: '第三階段全校選課', test: /第三階段|加退選/ },
  { id: 'classes-start', title: '開始上課', test: /開學|開始上課/ },
]);

const DATE_TOKEN = /(\d{3,4}\s*[/.\-年]\s*\d{1,2}\s*[/.\-月]\s*\d{1,2}\s*日?|\d{1,2}\s*[/月]\s*\d{1,2}\s*日?)\s*(?:[(（][一二三四五六日][)）])?\s*((?:上午|中午|下午|晚上)?\s*\d{1,2}\s*[:：時點]\s*(?:\d{2})?\s*分?)?/g;

/**
 * 從公告純文字擷取結構化的選課資訊（候選值，一律要管理員審核）：
 * { term: { year, semester } | null, dates: [{ id, title, startDate, endDate?, startTime?, endTime?, line }], credits: { min, max } | null }
 */
export function extractRegistration(text, hint = {}) {
  const source = String(text || '');
  const termMatch = /(\d{3})\s*學年度?\s*第?\s*([一二三12])\s*學期/.exec(source);
  const term = termMatch ? { year: termMatch[1], semester: { 一: '1', 二: '2', 三: '3' }[termMatch[2]] || termMatch[2] } : (hint.year ? { year: String(hint.year), semester: String(hint.semester || '') } : null);
  const dates = [];
  const used = new Set();
  for (const rawLine of source.split(/\n+/)) {
    const line = rawLine.trim();
    if (!line || line.length > 400) continue;
    const kind = EVENT_KINDS.find((item) => item.test.test(line));
    if (!kind || used.has(kind.id)) continue;
    const tokens = [...line.matchAll(DATE_TOKEN)].map((match) => ({ date: parseDate(match[1], term), time: match[2] ? parseTime(match[2]) : null })).filter((token) => token.date);
    if (!tokens.length) continue;
    const [start, end] = tokens;
    const entry = { id: kind.id, title: kind.title, startDate: start.date, line: line.slice(0, 200) };
    if (start.time) entry.startTime = start.time;
    if (end && end.date >= start.date) {
      entry.endDate = end.date;
      if (end.time) entry.endTime = end.time;
    }
    used.add(kind.id);
    dates.push(entry);
  }
  const creditMatch = /(\d{1,2})\s*[~～\-－至到]\s*(\d{1,2})\s*學分/.exec(source);
  const credits = creditMatch && Number(creditMatch[1]) <= Number(creditMatch[2]) ? { min: Number(creditMatch[1]), max: Number(creditMatch[2]) } : null;
  return { term, dates, credits };
}

/**
 * 依擷取結果產生「待審核」的新版本內容：以目前發布的版本為底，只更新或新增擷取到的時程與學分，
 * 並把公告網址加入來源。結果一定通過 normalizeRegistration 驗證（擷取到不合理的值會被略過）。
 */
export function proposeRegistration(current, extracted, { term, sourceUrl, sourceTitle } = {}) {
  const base = current ? structuredClone(current) : { term, sources: {}, events: [], rules: [], holidays: [] };
  base.term = term;
  base.sources = { ...(base.sources || {}) };
  let sourceKey = '';
  if (sourceUrl && isOfficialUrl(sourceUrl)) {
    sourceKey = Object.entries(base.sources).find(([, item]) => item.url === sourceUrl)?.[0] || '';
    if (!sourceKey && Object.keys(base.sources).length < 20) {
      let index = 1;
      while (base.sources[`crawl${index}`]) index += 1;
      sourceKey = `crawl${index}`;
      base.sources[sourceKey] = { title: cleanText(sourceTitle || '官方公告', 80) || '官方公告', url: sourceUrl };
    }
  }
  const events = [...(base.events || [])];
  const changed = [];
  for (const item of extracted?.dates || []) {
    const index = events.findIndex((event) => event.id === item.id);
    const next = { ...(index >= 0 ? events[index] : { id: item.id, title: item.title }), startDate: item.startDate };
    if (item.endDate) next.endDate = item.endDate; else delete next.endDate;
    if (item.startTime) next.startTime = item.startTime;
    if (item.endTime) next.endTime = item.endTime;
    if (sourceKey) next.source = sourceKey;
    if (index >= 0) events[index] = next; else events.push(next);
    changed.push(item.id);
  }
  events.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
  base.events = events;
  if (extracted?.credits) base.credits = { ...(base.credits || {}), min: extracted.credits.min, max: extracted.credits.max };
  base.checkedAt = new Date().toISOString().slice(0, 10);
  return { data: normalizeRegistration(base), changed };
}
