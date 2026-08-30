import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCourseChangeReport, buildCourseMetadata } from './courseDataVersioning.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getOption(name, fallback) {
  const equalPrefix = `--${name}=`;
  const equalArg = process.argv.find((arg) => arg.startsWith(equalPrefix));
  if (equalArg) return equalArg.slice(equalPrefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) return process.argv[index + 1];
  return fallback;
}

function readJson(file, fallback = null) {
  if (!file || !fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

const academicYear = getOption('year', process.env.YZU_YEAR || '115');
const semester = getOption('semester', process.env.YZU_SEMESTER || '1');
const previousFile = getOption('previous', null);
const dataDir = path.resolve(__dirname, '../public/data');
const suffix = `${academicYear}_${semester}`;
const courses = readJson(path.join(dataDir, `courses_${suffix}.json`), []);
const syllabi = readJson(path.join(dataDir, `allCourseDetails_${suffix}.json`), {});

if (!Array.isArray(courses) || courses.length === 0) {
  throw new Error(`找不到有效的 courses_${suffix}.json`);
}

const generatedAt = new Date().toISOString();
const source = {
  courseApi: 'https://yzcourse.mhy.app/api/yzu',
  syllabusBaseUrl: 'https://portalfun.yzu.edu.tw/cosSelect/',
};
const metadata = buildCourseMetadata({
  academicYear,
  semester,
  courses,
  syllabusCount: Object.keys(syllabi || {}).length,
  generatedAt,
  source,
});
const previousCourses = readJson(previousFile, null);
const changes = buildCourseChangeReport({
  academicYear,
  semester,
  previousCourses,
  currentCourses: courses,
  comparedTo: previousFile ? path.basename(previousFile) : null,
  generatedAt,
});

fs.writeFileSync(path.join(dataDir, `course_metadata_${suffix}.json`), JSON.stringify(metadata, null, 2) + '\n', 'utf-8');
fs.writeFileSync(path.join(dataDir, `course_changes_${suffix}.json`), JSON.stringify(changes, null, 2) + '\n', 'utf-8');
console.log(`Generated metadata for ${academicYear}-${semester}: ${courses.length} courses, ${Object.keys(syllabi || {}).length} syllabi.`);
