import fs from 'fs';
import path from 'path';
import { parseSyllabusHtml } from './syllabusParser.js';
import { fileURLToPath } from 'url';
import { buildCourseMetadata } from './courseDataVersioning.js';
import { readSyllabusHtml, writeSyllabusHtml } from './syllabusHtmlCache.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getOption(name, fallback) {
  const equalPrefix = `--${name}=`;
  const equalArg = process.argv.find(arg => arg.startsWith(equalPrefix));
  if (equalArg) return equalArg.slice(equalPrefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) return process.argv[index + 1];
  return fallback;
}

const YEAR = getOption('year', process.env.YZU_YEAR || '115');
const SMTR = getOption('semester', process.env.YZU_SEMESTER || '1');
const requestedDelayMs = Number.parseInt(getOption('delay', '1500'), 10);
const REQUEST_DELAY_MS = Number.isFinite(requestedDelayMs) ? Math.max(1000, requestedDelayMs) : 1500;
const suffix = `${YEAR}_${SMTR}`;
const dataDir = path.resolve(getOption('data-dir', path.join(__dirname, '..', 'public', 'data')));
const cacheDir = path.resolve(getOption('cache-dir', dataDir));
const htmlCacheOption = getOption('html-cache-dir', '');
const htmlCacheDir = htmlCacheOption ? path.resolve(htmlCacheOption) : '';
// 定期更新（雲端排程）：
//   --refresh-all：所有課程的課綱都重抓（課綱、成績計算、指定用書、教師聯絡方式與 Office hour 都可能改），最久沒抓的優先。
//   --refresh-incomplete：只重抓還沒有每週進度的課綱。
//   兩者都最多 --max-refresh 門；重抓失敗時保留舊資料。
const REFRESH_ALL = process.argv.includes('--refresh-all');
const REFRESH_INCOMPLETE = REFRESH_ALL || process.argv.includes('--refresh-incomplete');
const requestedMaxRefresh = Number.parseInt(getOption('max-refresh', REFRESH_ALL ? '3000' : '400'), 10);
const MAX_REFRESH = Number.isFinite(requestedMaxRefresh) ? Math.min(3000, Math.max(0, requestedMaxRefresh)) : 400;
let officialRequestCount = 0;
let htmlCacheHitCount = 0;
const coursesPath = path.join(dataDir, `courses_${suffix}.json`);
const outPath = path.join(dataDir, `allCourseDetails_${suffix}.json`);
const cachePath = path.join(cacheDir, `allCourseDetails_${suffix}.json`);
const metadataPath = path.join(dataDir, `course_metadata_${suffix}.json`);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getSyllabusLink(baseId, classCode) {
  const c = classCode === 'AB' ? 'A' : (classCode || 'A');
  return `https://portalfun.yzu.edu.tw/cosSelect/Cos_Plan.aspx?y=${YEAR}&s=${SMTR}&id=${baseId}&c=${c}`;
}

async function crawlCourse(course, { fresh = false } = {}) {
  const baseId = course.cos_id || course.baseId;
  const classCode = course.cos_class || course.classCode || 'A';
  const courseId = `${baseId}_${classCode}`;
  const url = getSyllabusLink(baseId, classCode);

  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      let html = fresh ? '' : readSyllabusHtml(htmlCacheDir, url);
      if (html) htmlCacheHitCount += 1;
      else {
        await delay(REQUEST_DELAY_MS);
        officialRequestCount += 1;
        const res = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; YZU-Class-Schedule/1.1; +https://github.com/linyh465/YZU_Class_Schedule)'
          },
          signal: AbortSignal.timeout(10000)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        html = await res.text();
        writeSyllabusHtml(htmlCacheDir, url, html);
      }
      const parsed = parseSyllabusHtml(html);

      return {
        id: courseId,
        baseId,
        classCode,
        name: course.cos_cname || course.name,
        teacher: course.teacher_name || course.teacher,
        url,
        ...parsed,
        fetchedAt: new Date().toISOString()
      };
    } catch (error) {
      lastError = error;
      if (attempt < 3) console.warn(`${courseId} 第 ${attempt} 次失敗，將節流後重試：${error.message}`);
    }
  }
  throw new Error(`${courseId} 課綱擷取失敗：${lastError?.message || '未知錯誤'}`);
}

async function main() {
  if (!fs.existsSync(coursesPath)) {
    throw new Error(`找不到 ${coursesPath}`);
  }

  const raw = fs.readFileSync(coursesPath, 'utf-8');
  const courses = JSON.parse(raw);
  console.log(`Starting ${YEAR}-${SMTR} syllabus crawler for ${courses.length} courses...`);

  // 讀取既有快取，只補新課，避免對官方伺服器做不必要的完整重抓。
  let results = {};
  const initialCachePath = fs.existsSync(outPath) ? outPath : cachePath;
  if (fs.existsSync(initialCachePath)) {
    try {
      results = JSON.parse(fs.readFileSync(initialCachePath, 'utf-8'));
      console.log(`Loaded ${Object.keys(results).length} existing cached syllabi.`);
    } catch (error) {
      throw new Error(`課綱快取損壞，為避免全量重抓已中止：${initialCachePath}（${error.message}）`);
    }
  }

  const currentCourseKeys = new Set(courses.map((course) => (
    `${course.cos_id || course.baseId}_${course.cos_class || course.classCode || 'A'}`
  )));
  const staleKeys = Object.keys(results).filter((key) => !currentCourseKeys.has(key));
  results = Object.fromEntries(Object.entries(results).filter(([key]) => currentCourseKeys.has(key)));
  const uniqueCourses = [...new Map(courses.map((course) => [
    `${course.cos_id || course.baseId}_${course.cos_class || course.classCode || 'A'}`, course,
  ])).values()];
  const toFetch = uniqueCourses.filter((course) => {
    const key = `${course.cos_id || course.baseId}_${course.cos_class || course.classCode || 'A'}`;
    return !results[key];
  });
  console.log(`Pruned ${staleKeys.length} stale syllabi; ${toFetch.length} syllabi require parsing (downloaded HTML is reused when available).`);

  for (let index = 0; index < toFetch.length; index += 1) {
    const result = await crawlCourse(toFetch[index]);
    results[result.id] = result;
    console.log(`[${index + 1}/${toFetch.length}] ${result.id} 課綱完成。`);
  }

  let refreshedCount = 0;
  if (REFRESH_INCOMPLETE && MAX_REFRESH > 0) {
    const hasContent = (detail) => (detail?.schedule || []).some((item) => String(item?.content || '').trim());
    const stale = uniqueCourses
      .map((course) => ({ course, detail: results[`${course.cos_id || course.baseId}_${course.cos_class || course.classCode || 'A'}`] }))
      .filter(({ detail }) => detail && (REFRESH_ALL || !hasContent(detail)))
      .sort((a, b) => String(a.detail.fetchedAt || '').localeCompare(String(b.detail.fetchedAt || '')))
      .slice(0, MAX_REFRESH);
    console.log(`Refreshing ${stale.length} ${REFRESH_ALL ? '' : 'incomplete '}syllabi (max ${MAX_REFRESH}).`);
    for (let index = 0; index < stale.length; index += 1) {
      try {
        const result = await crawlCourse(stale[index].course, { fresh: true });
        results[result.id] = result;
        refreshedCount += 1;
      } catch (error) {
        // 重抓失敗時保留舊的課綱，不讓整批失敗。
        console.warn(`${stale[index].detail.id} 重抓失敗，保留舊資料：${error.message}`);
      }
    }
  }

  let synchronizedHeaderCount = 0;
  let synchronizedDeptClassCount = 0;
  courses.forEach((course) => {
    const key = `${course.cos_id || course.baseId}_${course.cos_class || course.classCode || 'A'}`;
    const detail = results[key];
    if (!detail) return;
    const name = course.cos_cname || course.name;
    const teacher = course.teacher_name || course.teacher;
    const deptClass = `${String(course.dept_name_s || '').trim()} ${String(course.degree || '').trim()}年級`.trim();
    const headerChanged = detail.name !== name || detail.teacher !== teacher;
    const deptClassChanged = detail.deptClass !== deptClass;
    if (!headerChanged && !deptClassChanged) return;
    results[key] = { ...detail, name, teacher, deptClass };
    if (headerChanged) synchronizedHeaderCount += 1;
    if (deptClassChanged) synchronizedDeptClassCount += 1;
  });

  fs.writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf-8');
  const existingMetadata = fs.existsSync(metadataPath)
    ? JSON.parse(fs.readFileSync(metadataPath, 'utf-8'))
    : {};
  const generatedAt = new Date().toISOString();
  const previousSource = existingMetadata.source || {};
  const incompleteSyllabusCount = Object.values(results).filter((detail) => (
    !Array.isArray(detail.schedule)
    || detail.schedule.length === 0
    || detail.schedule.every((item) => !String(item.content || '').trim())
  )).length;
  const metadata = buildCourseMetadata({
    academicYear: YEAR,
    semester: SMTR,
    courses,
    syllabusCount: Object.keys(results).length,
    generatedAt,
    source: {
      ...previousSource,
      officialRequestCount: Number(previousSource.officialRequestCount || 0) + officialRequestCount,
      syllabusBaseUrl: 'https://portalfun.yzu.edu.tw/cosSelect/',
      syllabusFetchedAt: toFetch.length > 0 || refreshedCount > 0 ? generatedAt : previousSource.syllabusFetchedAt,
      syllabusRefreshedCount: refreshedCount,
      // 全部重抓的時間（只有 --refresh-all 會更新；補抓新課的課綱不算），排程依這個判斷下次重抓。
      syllabusFullRefreshAt: REFRESH_ALL && refreshedCount > 0 ? generatedAt : previousSource.syllabusFullRefreshAt || null,
      syllabusRequestCount: Number(previousSource.syllabusRequestCount || 0) + officialRequestCount,
      syllabusHtmlCacheHitCount: htmlCacheHitCount,
      syllabusRequestDelayMs: REQUEST_DELAY_MS,
      prunedSyllabusCount: Number(previousSource.prunedSyllabusCount || 0) + staleKeys.length,
      syllabusCacheNormalizedAt: generatedAt,
      syllabusHeaderSyncCount: Number(previousSource.syllabusHeaderSyncCount || 0) + synchronizedHeaderCount,
      syllabusDeptClassSyncCount: Number(previousSource.syllabusDeptClassSyncCount || 0) + synchronizedDeptClassCount,
    },
  });
  metadata.statistics.syllabusContentIncompleteCount = incompleteSyllabusCount;
  fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2) + '\n', 'utf-8');
  
  console.log(`\nSyllabus crawling complete! Total ${Object.keys(results).length} syllabi saved to ${outPath}; ${officialRequestCount} official requests, ${htmlCacheHitCount} HTML cache hits; synchronized ${synchronizedHeaderCount} name/teacher headers and ${synchronizedDeptClassCount} department/grade headers; ${incompleteSyllabusCount} syllabi have no weekly content.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
