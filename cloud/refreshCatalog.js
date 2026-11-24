import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CATALOG_FILE_PATTERN,
  catalogBucket,
  catalogObjectName,
  publishHead,
  readHead,
} from './catalogStore.js';

const baselineDirectory = fileURLToPath(new URL('../public/data/', import.meta.url));
const portalCrawler = fileURLToPath(new URL('../scripts/crawl_course_messages.js', import.meta.url));
const syllabusCrawler = fileURLToPath(new URL('../scripts/crawl_syllabi.js', import.meta.url));
// 兩種工作（同一個映像檔、兩個 Cloud Run Job）：
//   預設：全校課程清單與選課訊息，接著只補「新出現的課」的課綱。
//   --syllabi：重抓所有課程的課綱（每週進度、成績計算、指定用書、教師聯絡方式與 Office hour），最多 SYLLABUS_MAX_REFRESH 門。
// 由 yzu-seats 依管理員在 /admin「課程資料排程」的設定觸發；每個請求之間至少間隔 1.5 秒。
export const SYLLABUS_MODE = process.argv.includes('--syllabi');

function runNode(script, args, label) {
  return new Promise((fulfill, reject) => {
    const child = spawn(process.execPath, [script, ...args], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) fulfill();
      else reject(new Error(`${label} exited with status ${code}`));
    });
  });
}

function runOfficialCrawler(directory, year, semester) {
  return runNode(portalCrawler, ['--year', year, '--semester', semester,
    '--delay', '1500', '--source-dir', directory, '--output-dir', directory], 'Official crawler');
}

function runSyllabusCrawler(directory, year, semester, refresh) {
  const max = String(Math.min(3000, Math.max(0, Number.parseInt(process.env.SYLLABUS_MAX_REFRESH || '3000', 10) || 0)));
  return runNode(syllabusCrawler, ['--year', year, '--semester', semester, '--delay', '1500', '--data-dir', directory,
    ...(refresh ? ['--refresh-all', '--max-refresh', max] : [])], 'Syllabus crawler');
}

export async function inspectCatalog(directory, year, semester) {
  const files = (await readdir(directory)).filter((name) => CATALOG_FILE_PATTERN.test(name)).sort();
  const read = async (name) => JSON.parse(await readFile(join(directory, name), 'utf8'));
  const current = await read('current_term.json');
  const catalog = await read('available_terms.json');
  if (current.academicYear !== year || current.semester !== semester
    || catalog.defaultTerm?.academicYear !== year || catalog.defaultTerm?.semester !== semester
    || !catalog.terms?.some((term) => term.academicYear === year && term.semester === semester)) {
    throw new Error('Publication would point at an unexpected term');
  }
  for (const term of catalog.terms) {
    const suffix = `${term.academicYear}_${term.semester}`;
    if (!/^\d{3}_[1-3]$/.test(suffix) || !['courses', 'course_metadata', 'course_changes'].every((prefix) => (
      files.includes(`${prefix}_${suffix}.json`)
    ))) throw new Error('Publication would expose an incomplete term');
  }
  const suffix = `${year}_${semester}.json`;
  const courses = await read(`courses_${suffix}`);
  const metadata = await read(`course_metadata_${suffix}`);
  const changes = await read(`course_changes_${suffix}`);
  if (!Array.isArray(courses) || courses.length < 200 || metadata.statistics?.courseCount !== courses.length
    || metadata.academicYear !== year || metadata.semester !== semester || !changes.summary) {
    throw new Error('Publication failed current-term validation');
  }
  return { files, courseCount: courses.length };
}

async function main() {
  const year = process.env.YZU_YEAR || '115';
  const semester = process.env.YZU_SEMESTER || '2';
  if (!/^\d{3}$/.test(year) || !/^[1-3]$/.test(semester)) throw new Error('Invalid configured YZU term');

  const bucket = catalogBucket();
  const { head, generation } = await readHead(bucket);
  const directory = await mkdtemp(join(tmpdir(), 'yzu-catalog-'));
  if (head) {
    for (const name of head.files) {
      const [bytes] = await bucket.file(catalogObjectName(head.version, name)).download();
      await writeFile(join(directory, name), bytes);
    }
  } else {
    for (const name of (await readdir(baselineDirectory)).filter((entry) => CATALOG_FILE_PATTERN.test(entry))) {
      await copyFile(join(baselineDirectory, name), join(directory, name));
    }
  }

  if (SYLLABUS_MODE) {
    await runSyllabusCrawler(directory, year, semester, true);
  } else {
    await runOfficialCrawler(directory, year, semester);
    // 新出現的課補上課綱（已有的課綱不重抓）。
    await runSyllabusCrawler(directory, year, semester, false);
  }
  const { files, courseCount } = await inspectCatalog(directory, year, semester);
  const version = randomUUID();
  for (const name of files) {
    await bucket.upload(join(directory, name), {
      destination: catalogObjectName(version, name),
      contentType: 'application/json',
      resumable: false,
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  }

  await publishHead(bucket, {
    schemaVersion: 1,
    version,
    files,
    term: `${year}-${semester}`,
    courseCount,
    mode: SYLLABUS_MODE ? 'syllabi' : 'courses',
    publishedAt: new Date().toISOString(),
  }, generation);
  console.log(JSON.stringify({ severity: 'INFO', message: 'Official catalog published', version, courseCount, mode: SYLLABUS_MODE ? 'syllabi' : 'courses', term: `${year}-${semester}` }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(JSON.stringify({ severity: 'ERROR', message: 'Catalog publication failed', detail: error.message }));
    process.exitCode = 1;
  });
}
