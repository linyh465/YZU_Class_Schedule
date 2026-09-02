import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { buildCourseChangeReport, buildCourseMetadata, courseKey } from './courseDataVersioning.js';
import { normalizeSelectionMessage, normalizeTeacherName } from './crawl_course_messages.js';
import { formatDepartmentName } from './departmentNames.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGLISH_SYLLABUS_URL = 'https://portalfun.yzu.edu.tw/cosSelect/Cos_Plan_En.aspx';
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

function readJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function compactText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function offeringKey(course) {
  return `${String(course.dept_no || '').trim()}_${courseKey(course)}_${String(course.degree || '0').trim()}`;
}

export function parseEnglishCourseName(html) {
  const $ = cheerio.load(html);
  const rows = $('#Cos_info table tr');
  const headers = rows.eq(0).children('td, th').map((index, cell) => compactText($(cell).text())).get();
  const values = rows.eq(1).children('td, th').map((index, cell) => compactText($(cell).text())).get();
  const nameIndex = headers.findIndex((header) => /course\s*name/i.test(header));
  return nameIndex >= 0 ? values[nameIndex] : '';
}

async function fetchEnglishCourseName(course, { year, semester, delayMs }) {
  const url = new URL(ENGLISH_SYLLABUS_URL);
  url.searchParams.set('y', String(year));
  url.searchParams.set('s', String(semester));
  url.searchParams.set('id', course.cos_id);
  url.searchParams.set('c', course.cos_class || 'A');

  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await delay(delayMs);
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'manual',
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const name = parseEnglishCourseName(await response.text());
      if (!name) throw new Error('英文課綱頁未回傳課名');
      return name;
    } catch (error) {
      lastError = error;
      if (attempt < 3) console.warn(`${courseKey(course)} 英文課名擷取失敗，將節流後重試：${error.message}`);
    }
  }
  throw new Error(`無法取得 ${courseKey(course)} 官方英文課名：${lastError?.message || '未知錯誤'}`);
}

async function main() {
  const year = getOption('year', process.env.YZU_YEAR || '115');
  const semester = getOption('semester', process.env.YZU_SEMESTER || '1');
  const requestedDelayMs = Number.parseInt(getOption('delay', '1500'), 10);
  const delayMs = Number.isFinite(requestedDelayMs) ? Math.max(1000, requestedDelayMs) : 1500;
  const sourceDir = path.resolve(getOption('source-dir', path.join(__dirname, '../public/data')));
  const candidateDir = path.resolve(getOption('candidate-dir', path.join(__dirname, '../public/test-data')));
  const suffix = `${year}_${semester}`;
  const sourceCourses = readJson(path.join(sourceDir, `courses_${suffix}.json`), []);
  const candidateFile = path.join(candidateDir, `courses_${suffix}.json`);
  const candidateCourses = readJson(candidateFile, []);
  const candidateMetadataFile = path.join(candidateDir, `course_metadata_${suffix}.json`);
  const candidateMetadata = readJson(candidateMetadataFile, {});
  const previousMetadata = readJson(path.join(sourceDir, `course_metadata_${suffix}.json`), {});
  if (!sourceCourses.length || !candidateCourses.length) throw new Error('找不到正式資料或候選資料，無法完成正規化。');

  const sourceByOffering = new Map(sourceCourses.map((course) => [offeringKey(course), course]));
  let englishSupplementRequestCount = 0;
  let repeatedMessageCleanupCount = 0;
  let teacherCleanupCount = 0;
  for (const course of candidateCourses) {
    const previous = sourceByOffering.get(offeringKey(course));
    if (previous?.cos_name) course.cos_name = previous.cos_name;
    course.dept_name_s = formatDepartmentName(course.dept_no, course.dept_name_s);

    if (course.selection_message) {
      const normalizedMessage = normalizeSelectionMessage(course.selection_message);
      if (normalizedMessage !== course.selection_message) repeatedMessageCleanupCount += 1;
      if (normalizedMessage) course.selection_message = normalizedMessage;
      else delete course.selection_message;
    }

    const normalizedTeacher = normalizeTeacherName(course.teacher_name);
    if (normalizedTeacher !== course.teacher_name) teacherCleanupCount += 1;
    course.teacher_name = normalizedTeacher;

    if (!previous && (!course.cos_name || course.cos_name === course.cos_cname)) {
      course.cos_name = await fetchEnglishCourseName(course, { year, semester, delayMs });
      englishSupplementRequestCount += 1;
      console.log(`已補齊 ${courseKey(course)} 官方英文課名：${course.cos_name}`);
    }
  }

  const missingRequiredFields = candidateCourses.filter((course) => (
    !course.cos_cname || !course.cos_name || !course.teacher_name
    || course.credit === undefined || course.credit === null || course.credit === ''
    || !Array.isArray(course.times) || course.times.length === 0
  ));
  if (missingRequiredFields.length > 0) {
    throw new Error(`${missingRequiredFields.length} 門候選課程仍缺少必要欄位，未寫入結果。`);
  }

  const generatedAt = new Date().toISOString();
  const previousEnglishSupplementCount = Number(candidateMetadata.source?.officialEnglishSupplementRequestCount || 0);
  const inferredEnglishSupplementCount = candidateCourses.filter((course) => (
    !sourceByOffering.has(offeringKey(course)) && course.cos_name && course.cos_name !== course.cos_cname
  )).length;
  const source = {
    ...(candidateMetadata.source || {}),
    officialRequestCount: Number(candidateMetadata.source?.officialRequestCount || 0) + englishSupplementRequestCount,
    officialEnglishSupplementRequestCount: Math.max(
      previousEnglishSupplementCount + englishSupplementRequestCount,
      inferredEnglishSupplementCount,
    ),
    candidateNormalizedAt: generatedAt,
  };
  const metadata = buildCourseMetadata({
    academicYear: year,
    semester,
    courses: candidateCourses,
    syllabusCount: candidateMetadata.statistics?.syllabusCount || 0,
    generatedAt,
    source,
  });
  if (candidateMetadata.statistics?.syllabusContentIncompleteCount !== undefined) {
    metadata.statistics.syllabusContentIncompleteCount = candidateMetadata.statistics.syllabusContentIncompleteCount;
  }
  const changes = buildCourseChangeReport({
    academicYear: year,
    semester,
    previousCourses: sourceCourses,
    currentCourses: candidateCourses,
    comparedTo: previousMetadata.dataVersion || path.basename(path.join(sourceDir, `courses_${suffix}.json`)),
    generatedAt,
  });

  writeJson(candidateFile, candidateCourses);
  writeJson(candidateMetadataFile, metadata);
  writeJson(path.join(candidateDir, `course_changes_${suffix}.json`), changes);
  console.log(`候選資料正規化完成：補查 ${englishSupplementRequestCount} 門英文課名、清理 ${repeatedMessageCleanupCount} 筆完全重複訊息與 ${teacherCleanupCount} 筆教師格式。`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
