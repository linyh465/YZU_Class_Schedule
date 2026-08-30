import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { buildCourseChangeReport, buildCourseMetadata, courseKey } from './courseDataVersioning.js';
import { buildAvailableTermCatalog } from './termCatalog.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORTAL_URL = 'https://portalfun.yzu.edu.tw/cosSelect/index.aspx?D=G';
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

function getTermValue($, year, semester) {
  const expected = `${year},${semester}`;
  const option = $('#DDL_YM option').toArray().find((element) => String($(element).attr('value') || '').trim() === expected);
  if (!option) throw new Error(`官方選課系統沒有 ${year}-${semester} 學期。`);
  return String($(option).attr('value'));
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
  return compactText(value).replace(/^選課訊息\s*[：:]\s*/, '').trim();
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

/**
 * Parses the official result table.  Only direct table cells are considered so
 * the page's nested layout tables cannot be mistaken for course rows.
 */
export function parseCourseMessages(html) {
  const $ = cheerio.load(html);
  const messages = new Map();
  const missingMessageRows = [];

  $('tr').each((index, row) => {
    const identity = parseCourseIdentity(directCells($, row));
    if (!identity) return;

    const nextRow = $(row).next('tr');
    const rawMessage = directCells($, nextRow)[0] || '';
    const message = /^選課訊息\s*[：:]/.test(rawMessage) ? normalizeSelectionMessage(rawMessage) : '';
    const key = courseKey(identity);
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
  constructor({ year, semester }) {
    this.year = String(year);
    this.semester = String(semester);
    this.cookies = new Map();
    this.hiddenFields = null;
    this.termValue = null;
    this.departments = [];
  }

  get cookieHeader() {
    return Array.from(this.cookies.entries()).map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async request(method = 'GET', fields = null) {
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
    const missingMessageRows = [];
    for (const degree of queryDegrees) {
      const { html } = await this.request('POST', {
        ...this.hiddenFields,
        ...commonFields,
        DDL_Degree: degree,
        Button1: '確定',
      });
      const parsed = parseCourseMessages(html);
      parsed.messages.forEach((message, key) => {
        const previous = result.get(key);
        if (!previous || message.length > previous.length) result.set(key, message);
      });
      missingMessageRows.push(...parsed.missingMessageRows);
    }
    return { messages: result, missingMessageRows };
  }
}

export async function collectCourseMessages({ year, semester, delayMs = 1000, limit = 0, departmentValue = '' } = {}) {
  let session = await new PortalSession({ year, semester }).initialize();
  let departments = session.departments;
  if (departmentValue) departments = departments.filter((department) => department.value === departmentValue);
  if (limit > 0) departments = departments.slice(0, limit);
  if (departments.length === 0) throw new Error('沒有符合條件的開課系所可查詢。');

  const messages = new Map();
  const failures = [];
  let queryCount = 0;

  for (let index = 0; index < departments.length; index += 1) {
    const department = departments[index];
    if (index > 0 && delayMs > 0) await delay(delayMs);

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
          await delay(Math.max(delayMs, 500) * attempt);
          session = await new PortalSession({ year, semester }).initialize();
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
    console.log(`[${index + 1}/${departments.length}] ${department.name}：${result.messages.size} 筆選課訊息。`);
  }

  return { messages, failures, departmentCount: departments.length, queryCount };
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
  const delayMs = toPositiveInteger(getOption('delay', process.env.YZU_MESSAGE_DELAY || '1000'), 1000);
  const limit = toPositiveInteger(getOption('limit', '0'), 0);
  const departmentValue = getOption('department', '');
  const dryRun = process.argv.includes('--dry-run');
  const sourceDir = path.resolve(getOption('source-dir', path.join(__dirname, '../public/data')));
  const promote = process.argv.includes('--promote');
  const defaultOutputDir = promote ? sourceDir : path.join(__dirname, '../public/test-data');
  const outputDir = path.resolve(getOption('output-dir', defaultOutputDir));
  const suffix = `${year}_${semester}`;
  const sourceCourseFile = path.join(sourceDir, `courses_${suffix}.json`);
  const sourceCourses = readJson(sourceCourseFile);
  if (!Array.isArray(sourceCourses) || sourceCourses.length === 0) {
    throw new Error(`找不到可擴充的課程資料：${sourceCourseFile}`);
  }
  if (promote && (limit > 0 || departmentValue)) {
    throw new Error('不可用部分系所結果更新正式資料；請移除 --limit／--department 後再使用 --promote。');
  }

  console.log(`開始擷取 ${year}-${semester} 官方選課訊息（每系所間隔 ${delayMs}ms）。`);
  const collected = await collectCourseMessages({ year, semester, delayMs, limit, departmentValue });
  const enrichedCourses = sourceCourses.map((course) => {
    const message = collected.messages.get(courseKey(course));
    return message ? { ...course, selection_message: message } : { ...course };
  });
  const matchedCount = enrichedCourses.filter((course) => course.selection_message).length;
  const partial = limit > 0 || Boolean(departmentValue);

  console.log(`官方訊息 ${collected.messages.size} 筆；與網站課程資料匹配 ${matchedCount}/${sourceCourses.length} 筆。`);
  if (!partial && collected.failures.length > 0) {
    throw new Error(`${collected.failures.length} 個系所擷取失敗，未寫入不完整的正式測試資料。`);
  }
  if (!partial && matchedCount === 0) throw new Error('沒有任何選課訊息與課程資料匹配，未寫入結果。');
  if (dryRun) return;

  fs.mkdirSync(outputDir, { recursive: true });
  const previousCourses = readJson(path.join(outputDir, `courses_${suffix}.json`), []);
  const generatedAt = new Date().toISOString();
  const sourceMetadata = readJson(path.join(sourceDir, `course_metadata_${suffix}.json`), {});
  const source = {
    ...(sourceMetadata.source || {}),
    selectionMessageSource: PORTAL_URL,
    selectionMessageFetchedAt: generatedAt,
    selectionMessageDepartmentCount: collected.departmentCount,
  };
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
