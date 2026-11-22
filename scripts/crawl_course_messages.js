import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { buildCourseChangeReport, buildCourseMetadata, courseKey } from './courseDataVersioning.js';
import { formatDepartmentName } from './departmentNames.js';
import { buildAvailableTermCatalog } from './termCatalog.js';
import { readSyllabusHtml, writeSyllabusHtml } from './syllabusHtmlCache.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORTAL_URL = 'https://portalfun.yzu.edu.tw/cosSelect/index.aspx?D=G';
const SYLLABUS_BASE_URL = 'https://portalfun.yzu.edu.tw/cosSelect/Cos_Plan.aspx';
const USER_AGENT = 'Mozilla/5.0 (compatible; YZU-Class-Schedule/1.1; +https://github.com/linyh465/YZU_Class_Schedule)';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getOption(name, fallback) {
  const equalPrefix = `--${name}=`;
  const equalArg = process.argv.find((arg) => arg.startsWith(equalPrefix));
  if (equalArg) return equalArg.slice(equalPrefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) return process.argv[index + 1];
  return fallback;
}

function toPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function compactText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function getHiddenFields($) {
  const fields = Object.fromEntries(
    ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'].map((name) => [name, String($(`#${name}`).val() || '')]),
  );
  if (!fields.__VIEWSTATE || !fields.__EVENTVALIDATION) {
    throw new Error('官方頁面未回傳完整 WebForms 狀態欄位。');
  }
  return fields;
}

function parseSetCookies(response) {
  const values = response.headers.getSetCookie?.() || [response.headers.get('set-cookie') || ''];
  return values
    .map((value) => String(value || '').match(/^\s*([^=;\s]+)=([^;]*)/))
    .filter(Boolean)
    .map((match) => [match[1], match[2]]);
}

function readTermOptions($) {
  return $('#DDL_YM option').toArray().map((element) => ({
    raw: String($(element).attr('value') ?? ''),
    label: compactText($(element).text()),
  }));
}

function getTermValue($, year, semester) {
  const expected = `${year},${semester}`;
  const option = readTermOptions($).find(({ raw }) => raw.trim() === expected);
  if (!option) throw new Error(`官方選課系統沒有 ${year}-${semester} 學期。`);
  return option.raw;
}

const OFFICIAL_TERM_VALUE = /^(\d{2,3}),([1-3])$/;

const compareTerms = (a, b) => (Number(b.year) - Number(a.year)) || (Number(b.semester) - Number(a.semester));

/**
 * Reads the official 學期 (DDL_YM) options offline from a fetched portal page.
 * Blank options are skipped, malformed values are reported, duplicates are kept once,
 * and the result is sorted newest first regardless of the page's option order.
 */
export function parseOfficialTermOptions(html) {
  const $ = cheerio.load(String(html ?? ''));
  const terms = [];
  const invalid = [];
  const duplicates = [];
  const seen = new Set();
  let blank = 0;
  for (const { raw, label } of readTermOptions($)) {
    const value = raw.trim();
    if (!value) { blank += 1; continue; }
    const match = value.match(OFFICIAL_TERM_VALUE);
    if (!match) { invalid.push(value); continue; }
    if (seen.has(value)) { duplicates.push(value); continue; }
    seen.add(value);
    terms.push({ year: match[1], semester: match[2], value, label });
  }
  terms.sort(compareTerms);
  return { terms, invalid, duplicates, blank };
}

/**
 * Compares the official term list with the currently published term. Pure: it only
 * reports; switching the published term is left to the caller.
 */
export function detectOfficialTermChange({ officialTerms = [], publishedTerm } = {}) {
  const published = publishedTerm
    ? { year: String(publishedTerm.year ?? publishedTerm.academicYear ?? ''), semester: String(publishedTerm.semester ?? '') }
    : null;
  const latest = officialTerms.length ? [...officialTerms].sort(compareTerms)[0] : null;
  const publishedListed = Boolean(published) && officialTerms.some(
    (term) => term.year === published.year && term.semester === published.semester,
  );
  const hasNewerTerm = Boolean(latest) && (!published || compareTerms(latest, published) < 0);
  return { latest, publishedListed, hasNewerTerm };
}

function getDepartments($) {
  return $('#DDL_Dept option').toArray()
    .map((element) => ({
      value: String($(element).attr('value') || '').trim(),
      name: compactText($(element).text()),
    }))
    .filter((department) => department.value && department.name);
}

export function normalizeSelectionMessage(value) {
  const normalized = compactText(value).replace(/^選課訊息\s*[：:]\s*/, '').trim();
  for (let repetitions = 5; repetitions >= 2; repetitions -= 1) {
    if (normalized.length % repetitions !== 0) continue;
    const unit = normalized.slice(0, normalized.length / repetitions);
    if (unit.length >= 8 && unit.repeat(repetitions) === normalized) return unit;
  }
  return normalized;
}

function directCells($, row) {
  return $(row).children('td').map((index, cell) => compactText($(cell).text())).get();
}

function parseCourseIdentity(cells) {
  if (cells.length < 6 || !/^\d+$/.test(cells[0] || '')) return null;
  const match = String(cells[1] || '').match(/^([A-Za-z0-9_-]+)\s+(.+)$/);
  if (!match) return null;
  return { cos_id: match[1], cos_class: match[2].trim() };
}

export function normalizeTeacherName(value) {
  const teachers = compactText(value)
    .replace(/\(\s*\)/g, '')
    .replace(/(\([^()]+\))\1/g, '$1')
    .replace(/^(.+?)\(([^()]+)\(\2\)$/, '$1($2)')
    .replace(/\)(?=[\p{Script=Han}A-Z])/gu, ')、')
    .split('、')
    .map((teacher) => teacher.trim())
    .filter(Boolean);
  return [...new Set(teachers)].join('、') || '教師未定';
}

function parseTeacherCell($, cell) {
  const linkedTeachers = $(cell).find('a').map((index, link) => normalizeTeacherName($(link).text())).get();
  return linkedTeachers.length > 0
    ? [...new Set(linkedTeachers)].join('、')
    : normalizeTeacherName($(cell).text());
}

function parseDepartmentAndDegree(value, fallbackDepartmentName = '', fallbackDegree = '0') {
  const text = compactText(value);
  const match = text.match(/\s+(\d+)\s*年級\s*$/);
  return {
    departmentName: match ? text.slice(0, match.index).trim() : (fallbackDepartmentName || text),
    degree: match?.[1] || String(fallbackDegree || '0'),
  };
}

function parseCourseTimes($, cell) {
  const rawHtml = String($(cell).html() || '').replace(/<br\s*\/?>/gi, '\n');
  const fragment = cheerio.load(`<div id="course-times">${rawHtml}</div>`);
  const lines = fragment('#course-times').text().split(/\n+/).map(compactText).filter(Boolean);
  const times = lines.map((line) => {
    const commaIndex = line.indexOf(',');
    if (commaIndex < 0) {
      return { schd_time: line || '時間未定', room_id: '地點未定' };
    }
    return {
      schd_time: compactText(line.slice(0, commaIndex)) || '時間未定',
      room_id: compactText(line.slice(commaIndex + 1)) || '地點未定',
    };
  });
  return times.length > 0 ? times : [{ schd_time: '時間未定', room_id: '地點未定' }];
}

function parseCourseNames($, cell) {
  const chineseName = compactText($(cell).find('a').first().text()) || compactText($(cell).text());
  const rawHtml = String($(cell).html() || '').replace(/<br\s*\/?>/gi, '\n');
  const fragment = cheerio.load(`<div id="course-name">${rawHtml}</div>`);
  const lines = fragment('#course-name').text().split(/\n+/).map(compactText).filter(Boolean);
  const englishName = lines.find((line, index) => index > 0 && !line.startsWith('*')) || '';
  return { chineseName, englishName };
}

function offeringKey(course) {
  return `${String(course.dept_no || '').trim()}_${courseKey(course)}_${String(course.degree || '0').trim()}`;
}

/**
 * Parses the authoritative course fields exposed by the official Portal result
 * table. Credits are read from the same-term official syllabus when there is
 * no previous snapshot; the downloaded HTML can also serve the syllabus crawl.
 */
export function parseOfficialCourses(html, {
  departmentValue = '',
  departmentName = '',
  fallbackDegree = '0',
} = {}) {
  const $ = cheerio.load(html);
  const courses = [];

  $('tr').each((index, row) => {
    const cells = directCells($, row);
    const identity = parseCourseIdentity(cells);
    if (!identity) return;

    const directCellNodes = $(row).children('td');
    const department = parseDepartmentAndDegree(cells[2], departmentName, fallbackDegree);
    const names = parseCourseNames($, directCellNodes.eq(3));
    const nextRowText = directCells($, $(row).next('tr'))[0] || '';
    const selectionMessage = /^選課訊息\s*[：:]/.test(nextRowText)
      ? normalizeSelectionMessage(nextRowText)
      : '';

    courses.push({
      ...identity,
      cos_cname: names.chineseName,
      cos_name: names.englishName || names.chineseName,
      teacher_name: parseTeacherCell($, directCellNodes.eq(6)),
      cos_type_name: compactText(cells[4]),
      dept_no: String(departmentValue || '').trim(),
      dept_name_s: formatDepartmentName(departmentValue, department.departmentName),
      degree: department.degree,
      times: parseCourseTimes($, directCellNodes.eq(5)),
      selection_message: selectionMessage,
    });
  });

  return courses;
}

/**
 * Parses the official result table.  Only direct table cells are considered so
 * the page's nested layout tables cannot be mistaken for course rows.
 */
export function parseCourseMessages(html) {
  const messages = new Map();
  const missingMessageRows = [];

  parseOfficialCourses(html).forEach((course) => {
    const key = courseKey(course);
    const message = course.selection_message;
    if (!message) {
      missingMessageRows.push(key);
      return;
    }

    const previous = messages.get(key);
    // A course can appear twice in an official result.  Prefer the more
    // complete value rather than silently losing useful text.
    if (!previous || message.length > previous.length) messages.set(key, message);
  });

  return { messages, missingMessageRows };
}

class PortalSession {
  constructor({ year, semester, requestDelayMs = 1000, metrics = null }) {
    this.year = String(year);
    this.semester = String(semester);
    this.requestDelayMs = requestDelayMs;
    this.lastRequestStartedAt = 0;
    this.metrics = metrics || { requestCount: 0 };
    this.cookies = new Map();
    this.hiddenFields = null;
    this.termValue = null;
    this.departments = [];
  }

  get cookieHeader() {
    return Array.from(this.cookies.entries()).map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async request(method = 'GET', fields = null) {
    const elapsed = Date.now() - this.lastRequestStartedAt;
    if (this.lastRequestStartedAt > 0 && elapsed < this.requestDelayMs) {
      await delay(this.requestDelayMs - elapsed);
    }
    this.lastRequestStartedAt = Date.now();
    this.metrics.requestCount += 1;

    const headers = { 'User-Agent': USER_AGENT };
    if (this.cookieHeader) headers.Cookie = this.cookieHeader;
    if (fields) headers['Content-Type'] = 'application/x-www-form-urlencoded';

    const response = await fetch(PORTAL_URL, {
      method,
      headers,
      body: fields ? new URLSearchParams(fields) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
    });
    if (response.status >= 300 && response.status < 400) {
      throw new Error(`官方系統回傳重新導向（HTTP ${response.status}），Session 可能已失效。`);
    }
    if (!response.ok) throw new Error(`官方系統回傳 HTTP ${response.status}。`);

    parseSetCookies(response).forEach(([name, value]) => this.cookies.set(name, value));
    const html = await response.text();
    const $ = cheerio.load(html);
    this.hiddenFields = getHiddenFields($);
    return { $, html };
  }

  async initialize() {
    const { $ } = await this.request();
    this.termValue = getTermValue($, this.year, this.semester);
    this.departments = getDepartments($);
    if (this.departments.length === 0) throw new Error('官方系統未回傳開課系所清單。');
    return this;
  }

  async searchDepartment(department) {
    const commonFields = {
      Q: 'RadioButton1',
      DDL_YM: this.termValue,
      DDL_Dept: department.value,
    };
    const departmentResponse = await this.request('POST', {
      ...this.hiddenFields,
      __EVENTTARGET: 'DDL_Dept',
      __EVENTARGUMENT: '',
      ...commonFields,
    });
    const degreeValues = departmentResponse.$('#DDL_Degree option').toArray()
      .map((element) => String(departmentResponse.$(element).attr('value') || '').trim())
      .filter(Boolean);
    const queryDegrees = degreeValues.includes('0') ? ['0'] : degreeValues;
    if (queryDegrees.length === 0) throw new Error(`${department.name} 未回傳可查詢年級。`);

    const result = new Map();
    const courses = new Map();
    const missingMessageRows = [];
    for (const degree of queryDegrees) {
      const { html } = await this.request('POST', {
        ...this.hiddenFields,
        ...commonFields,
        DDL_Degree: degree,
        Button1: '確定',
      });
      const parsedCourses = parseOfficialCourses(html, {
        departmentValue: department.value,
        departmentName: department.name,
        fallbackDegree: degree,
      });
      parsedCourses.forEach((course) => {
        const key = offeringKey(course);
        const previousCourse = courses.get(key);
        if (!previousCourse || course.selection_message.length > previousCourse.selection_message.length) {
          courses.set(key, course);
        }

        const messageKey = courseKey(course);
        if (course.selection_message) {
          const previousMessage = result.get(messageKey);
          if (!previousMessage || course.selection_message.length > previousMessage.length) {
            result.set(messageKey, course.selection_message);
          }
        } else {
          missingMessageRows.push(messageKey);
        }
      });
    }
    return { courses: Array.from(courses.values()), messages: result, missingMessageRows };
  }
}

export async function collectCourseMessages({ year, semester, delayMs = 1000, limit = 0, departmentValue = '' } = {}) {
  const safeDelayMs = Math.max(1000, toPositiveInteger(delayMs, 1000));
  const metrics = { requestCount: 0 };
  let session = await new PortalSession({ year, semester, requestDelayMs: safeDelayMs, metrics }).initialize();
  let departments = session.departments;
  if (departmentValue) departments = departments.filter((department) => department.value === departmentValue);
  if (limit > 0) departments = departments.slice(0, limit);
  if (departments.length === 0) throw new Error('沒有符合條件的開課系所可查詢。');

  const messages = new Map();
  const courses = new Map();
  const failures = [];
  let queryCount = 0;

  for (let index = 0; index < departments.length; index += 1) {
    const department = departments[index];

    let result = null;
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        result = await session.searchDepartment(department);
        queryCount += 1;
        break;
      } catch (error) {
        lastError = error;
        if (attempt < 3) {
          console.warn(`[${department.value}] ${department.name} 第 ${attempt} 次失敗：${error.message}；重建 Session 後重試。`);
          await delay(safeDelayMs * attempt);
          session = await new PortalSession({ year, semester, requestDelayMs: safeDelayMs, metrics }).initialize();
        }
      }
    }

    if (!result) {
      failures.push({ department, error: lastError?.message || '未知錯誤' });
      console.error(`[${department.value}] ${department.name} 擷取失敗：${lastError?.message || '未知錯誤'}`);
      continue;
    }

    result.messages.forEach((message, key) => {
      const previous = messages.get(key);
      if (!previous || message.length > previous.length) messages.set(key, message);
    });
    result.courses.forEach((course) => {
      const key = offeringKey(course);
      const previous = courses.get(key);
      if (!previous || course.selection_message.length > previous.selection_message.length) courses.set(key, course);
    });
    console.log(`[${index + 1}/${departments.length}] ${department.name}：${result.courses.length} 門課，${result.messages.size} 筆選課訊息。`);
  }

  return {
    courses: Array.from(courses.values()),
    messages,
    failures,
    departmentCount: departments.length,
    queryCount,
    requestCount: metrics.requestCount,
  };
}

function mergeOfficialCourses(sourceCourses, officialCourses) {
  const sourceByOffering = new Map(sourceCourses.map((course) => [offeringKey(course), course]));
  const sourceByCourse = new Map();
  sourceCourses.forEach((course) => {
    const key = courseKey(course);
    sourceByCourse.set(key, [...(sourceByCourse.get(key) || []), course]);
  });

  let matchedSourceCount = 0;
  const missingCreditCourses = [];
  const courses = officialCourses.map((officialCourse) => {
    const exactMatch = sourceByOffering.get(offeringKey(officialCourse));
    const looseMatches = sourceByCourse.get(courseKey(officialCourse)) || [];
    const previousCourse = exactMatch || (looseMatches.length === 1 ? looseMatches[0] : null);
    if (previousCourse) matchedSourceCount += 1;

    const merged = { ...(previousCourse || {}), ...officialCourse };
    if (!officialCourse.selection_message) delete merged.selection_message;
    delete merged.selectionMessage;
    if (merged.credit === undefined || merged.credit === null || merged.credit === '') {
      missingCreditCourses.push(merged);
    }
    return merged;
  });

  return { courses, matchedSourceCount, missingCreditCourses };
}

export function parseOfficialCredit(html) {
  const $ = cheerio.load(html);
  const rows = $('#Cos_info table tr');
  const headers = rows.eq(0).children('td, th').map((index, cell) => compactText($(cell).text())).get();
  const values = rows.eq(1).children('td, th').map((index, cell) => compactText($(cell).text())).get();
  const creditIndex = headers.findIndex((header) => header.includes('學分'));
  return creditIndex >= 0 ? values[creditIndex] : '';
}

async function fetchOfficialCredit(course, { year, semester, delayMs, metrics, htmlCacheDir }) {
  const url = new URL(SYLLABUS_BASE_URL);
  url.searchParams.set('y', String(year));
  url.searchParams.set('s', String(semester));
  url.searchParams.set('id', course.cos_id);
  url.searchParams.set('c', course.cos_class || 'A');

  const cachedHtml = readSyllabusHtml(htmlCacheDir, url);
  if (cachedHtml) {
    const credit = parseOfficialCredit(cachedHtml);
    if (!credit) throw new Error(`課綱快取未包含 ${courseKey(course)} 學分`);
    return credit;
  }

  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await delay(delayMs);
    metrics.requestCount += 1;
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'manual',
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const html = await response.text();
      const credit = parseOfficialCredit(html);
      if (!credit) throw new Error('課綱頁未回傳學分');
      writeSyllabusHtml(htmlCacheDir, url, html);
      return credit;
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        console.warn(`課綱 ${courseKey(course)} 第 ${attempt} 次失敗：${error.message}；將節流後重試。`);
      }
    }
  }
  throw new Error(`無法從官方課綱取得 ${courseKey(course)} 學分：${lastError?.message || '未知錯誤'}`);
}

function readJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function main() {
  const year = getOption('year', process.env.YZU_YEAR || '115');
  const semester = getOption('semester', process.env.YZU_SEMESTER || '1');
  const delayMs = Math.max(1000, toPositiveInteger(getOption('delay', process.env.YZU_MESSAGE_DELAY || '1500'), 1500));
  const limit = toPositiveInteger(getOption('limit', '0'), 0);
  const departmentValue = getOption('department', '');
  const dryRun = process.argv.includes('--dry-run');
  const sourceDir = path.resolve(getOption('source-dir', path.join(__dirname, '../public/data')));
  const htmlCacheOption = getOption('html-cache-dir', '');
  const htmlCacheDir = htmlCacheOption ? path.resolve(htmlCacheOption) : '';
  const promote = process.argv.includes('--promote');
  const defaultOutputDir = promote ? sourceDir : path.join(__dirname, '../public/test-data');
  const outputDir = path.resolve(getOption('output-dir', defaultOutputDir));
  const suffix = `${year}_${semester}`;
  const sourceCourseFile = path.join(sourceDir, `courses_${suffix}.json`);
  const sourceCourses = readJson(sourceCourseFile, []);
  if (!Array.isArray(sourceCourses) || (fs.existsSync(sourceCourseFile) && sourceCourses.length === 0)) {
    throw new Error(`既有課程資料無效：${sourceCourseFile}`);
  }
  if (promote && (limit > 0 || departmentValue)) {
    throw new Error('不可用部分系所結果更新正式資料；請移除 --limit／--department 後再使用 --promote。');
  }

  console.log(`開始擷取 ${year}-${semester} 官方課程與選課訊息（每次官方請求至少間隔 ${delayMs}ms）。`);
  if (sourceCourses.length === 0) console.log('新學期尚無前版資料，將由官方課綱逐筆取得學分。');
  const collected = await collectCourseMessages({ year, semester, delayMs, limit, departmentValue });
  const merged = mergeOfficialCourses(sourceCourses, collected.courses);
  const enrichedCourses = merged.courses;
  const supplementMetrics = { requestCount: 0 };
  for (const course of merged.missingCreditCourses) {
    course.credit = await fetchOfficialCredit(course, {
      year,
      semester,
      delayMs,
      metrics: supplementMetrics,
      htmlCacheDir,
    });
    console.log(`已由官方課綱補齊 ${courseKey(course)}（${course.cos_cname}）學分：${course.credit}`);
  }
  const totalOfficialRequestCount = collected.requestCount + supplementMetrics.requestCount;
  const matchedCount = enrichedCourses.filter((course) => course.selection_message).length;
  const missingCreditCount = enrichedCourses.filter((course) => (
    course.credit === undefined || course.credit === null || course.credit === ''
  )).length;
  const partial = limit > 0 || Boolean(departmentValue);

  console.log(`官方課程 ${collected.courses.length} 門、選課訊息 ${collected.messages.size} 筆；沿用前版學分等補充欄位 ${merged.matchedSourceCount}/${collected.courses.length} 門。`);
  console.log(`共送出 ${totalOfficialRequestCount} 次官方請求；含選課訊息 ${matchedCount}/${enrichedCourses.length} 門。`);
  if (!partial && collected.failures.length > 0) {
    throw new Error(`${collected.failures.length} 個系所擷取失敗，未寫入不完整的正式測試資料。`);
  }
  const minimumCourseCount = Math.max(200, Math.floor(sourceCourses.length * 0.85));
  if (!partial && enrichedCourses.length < minimumCourseCount) {
    throw new Error(`官方僅回傳 ${enrichedCourses.length} 門課（安全門檻 ${minimumCourseCount}），未寫入結果。`);
  }
  const sourceDepartmentCounts = sourceCourses.reduce((counts, course) => {
    const key = String(course.dept_no || '').trim();
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
    return counts;
  }, new Map());
  const officialDepartmentCounts = enrichedCourses.reduce((counts, course) => {
    const key = String(course.dept_no || '').trim();
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
    return counts;
  }, new Map());
  const departmentCoverageIssues = Array.from(sourceDepartmentCounts.entries()).filter(([key, previousCount]) => {
    const currentCount = officialDepartmentCounts.get(key) || 0;
    return previousCount >= 3 && currentCount < Math.floor(previousCount * 0.5);
  });
  if (!partial && departmentCoverageIssues.length > 0) {
    const details = departmentCoverageIssues.map(([key, count]) => (
      `${key}: ${count} → ${officialDepartmentCounts.get(key) || 0}`
    )).join('、');
    throw new Error(`部分系所課程覆蓋率異常（${details}），未寫入結果。`);
  }
  const previousMessageCount = sourceCourses.filter((course) => String(course.selection_message || '').trim()).length;
  const minimumMessageCount = Math.floor(previousMessageCount * 0.5);
  if (!partial && previousMessageCount > 0 && matchedCount < minimumMessageCount) {
    throw new Error(`選課訊息僅剩 ${matchedCount} 筆（安全門檻 ${minimumMessageCount}），未寫入結果。`);
  }
  if (!partial && missingCreditCount > 0) throw new Error(`仍有 ${missingCreditCount} 門課缺少學分，未寫入結果。`);
  if (!partial && matchedCount === 0) throw new Error('沒有任何選課訊息與課程資料匹配，未寫入結果。');
  if (dryRun) return;

  fs.mkdirSync(outputDir, { recursive: true });
  const previousCourses = sourceCourses;
  const generatedAt = new Date().toISOString();
  const sourceMetadata = readJson(path.join(sourceDir, `course_metadata_${suffix}.json`), {});
  const previousCourseApi = sourceMetadata.source?.courseApi;
  const source = {
    ...(sourceMetadata.source || {}),
    courseListSource: PORTAL_URL,
    courseListFetchedAt: generatedAt,
    courseListDepartmentCount: collected.departmentCount,
    officialRequestCount: totalOfficialRequestCount,
    officialSupplementRequestCount: supplementMetrics.requestCount,
    requestDelayMs: delayMs,
    ...(previousCourseApi ? { courseApiCrossCheck: previousCourseApi } : {}),
    selectionMessageSource: PORTAL_URL,
    selectionMessageFetchedAt: generatedAt,
    selectionMessageDepartmentCount: collected.departmentCount,
  };
  delete source.courseApi;
  const metadata = buildCourseMetadata({
    academicYear: year,
    semester,
    courses: enrichedCourses,
    syllabusCount: sourceMetadata.statistics?.syllabusCount || 0,
    generatedAt,
    source,
  });
  const changes = buildCourseChangeReport({
    academicYear: year,
    semester,
    previousCourses,
    currentCourses: enrichedCourses,
    comparedTo: sourceMetadata.dataVersion || sourceMetadata.generatedAt || path.basename(sourceCourseFile),
    generatedAt,
  });

  writeJson(path.join(outputDir, `courses_${suffix}.json`), enrichedCourses);
  writeJson(path.join(outputDir, `course_metadata_${suffix}.json`), metadata);
  writeJson(path.join(outputDir, `course_changes_${suffix}.json`), changes);
  writeJson(path.join(outputDir, 'current_term.json'), {
    academicYear: String(year),
    semester: String(semester),
    activatedAt: generatedAt,
  });
  const catalogFile = path.join(outputDir, 'available_terms.json');
  writeJson(catalogFile, buildAvailableTermCatalog({
    existingCatalog: readJson(catalogFile, {}),
    courseFileNames: fs.readdirSync(outputDir),
    defaultTerm: { academicYear: String(year), semester: String(semester) },
  }));
  console.log(`已更新${promote ? '正式' : '測試'}資料：${outputDir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
