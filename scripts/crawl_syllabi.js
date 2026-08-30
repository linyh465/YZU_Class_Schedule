import fs from 'fs';
import path from 'path';
import * as cheerio from 'cheerio';
import { fileURLToPath } from 'url';
import { buildCourseMetadata } from './courseDataVersioning.js';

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
const suffix = `${YEAR}_${SMTR}`;
const dataDir = path.join(__dirname, '..', 'public', 'data');
const coursesPath = path.join(dataDir, `courses_${suffix}.json`);
const outPath = path.join(dataDir, `allCourseDetails_${suffix}.json`);
const metadataPath = path.join(dataDir, `course_metadata_${suffix}.json`);

function getSyllabusLink(baseId, classCode) {
  const c = classCode === 'AB' ? 'A' : (classCode || 'A');
  return `https://portalfun.yzu.edu.tw/cosSelect/Cos_Plan.aspx?y=${YEAR}&s=${SMTR}&id=${baseId}&c=${c}`;
}

async function crawlCourse(course) {
  const baseId = course.cos_id || course.baseId;
  const classCode = course.cos_class || course.classCode || 'A';
  const courseId = `${baseId}_${classCode}`;
  const url = getSyllabusLink(baseId, classCode);

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      signal: AbortSignal.timeout(10000)
    });
    
    if (!res.ok) return null;
    const html = await res.text();
    const $ = cheerio.load(html);

    // 1. 開課系所班級
    let deptClass = '';
    const cosInfoRow = $('#Cos_info table tr').eq(1);
    if (cosInfoRow.length > 0) {
      deptClass = cosInfoRow.find('td').eq(0).html()?.replace(/<br\s*\/?>/ig, ' ')?.trim() || '';
    }

    // 2. 課程進度 (#Table5)
    const schedule = [];
    $('#Table5 tr').each((i, el) => {
      if (i === 0) return; // skip header
      const cols = $(el).find('td');
      if (cols.length >= 2) {
        schedule.push({
          week: $(cols[0]).text().trim(),
          content: $(cols[1]).text().trim()
        });
      }
    });

    // 3. 固定項目成績計算 (#Table6)
    const fixedGrading = [];
    $('#Table6 tr').each((i, el) => {
      if ($(el).hasClass('title_line')) return; // skip title
      const cols = $(el).find('td');
      if (cols.length >= 4) {
        fixedGrading.push({
          no: $(cols[0]).text().trim(),
          item: $(cols[1]).text().trim(),
          midtermWeight: $(cols[2]).text().trim(),
          finalWeight: $(cols[3]).text().trim()
        });
      }
    });

    // 4. 自訂項目成績計算 (#Table7)
    const customGrading = [];
    $('#Table7 tr').each((i, el) => {
      if ($(el).hasClass('title_line')) return; // skip title
      const cols = $(el).find('td');
      if (cols.length >= 4) {
        const item = $(cols[1]).text().trim();
        if (item) {
          customGrading.push({
            no: $(cols[0]).text().trim(),
            item,
            midtermWeight: $(cols[2]).text().trim(),
            finalWeight: $(cols[3]).text().trim()
          });
        }
      }
    });

    return {
      id: courseId,
      baseId,
      classCode,
      name: course.cos_cname || course.name,
      teacher: course.teacher_name || course.teacher,
      url,
      deptClass,
      schedule,
      fixedGrading,
      customGrading
    };
  } catch {
    return null;
  }
}

async function main() {
  if (!fs.existsSync(coursesPath)) {
    console.error('courses_115_1.json not found!');
    return;
  }

  const raw = fs.readFileSync(coursesPath, 'utf-8');
  const courses = JSON.parse(raw);
  console.log(`Starting ${YEAR}-${SMTR} syllabus crawler for ${courses.length} courses...`);

  // 讀取既有快取 (若已有部分抓好的資料，直接保留免重複抓)
  let results = {};
  if (fs.existsSync(outPath)) {
    try {
      results = JSON.parse(fs.readFileSync(outPath, 'utf-8'));
      console.log(`Loaded ${Object.keys(results).length} existing cached syllabi.`);
    } catch {}
  }

  const BATCH_SIZE = 15;
  let successCount = Object.keys(results).length;

  for (let i = 0; i < courses.length; i += BATCH_SIZE) {
    const batch = courses.slice(i, i + BATCH_SIZE);
    
    // 過濾出尚未抓取過的課程
    const toFetch = batch.filter(c => {
      const key = `${c.cos_id || c.baseId}_${c.cos_class || c.classCode || 'A'}`;
      return !results[key];
    });

    if (toFetch.length > 0) {
      const batchPromises = toFetch.map(c => crawlCourse(c));
      const batchResults = await Promise.all(batchPromises);

      batchResults.forEach((res) => {
        if (res) {
          results[res.id] = res;
          successCount++;
        }
      });
    }

    if ((i + BATCH_SIZE) % 150 === 0 || i + BATCH_SIZE >= courses.length) {
      console.log(`Progress: ${Math.min(i + BATCH_SIZE, courses.length)}/${courses.length} courses processed. Total syllabi cached: ${successCount}`);
      // 定期寫入硬碟避免中斷損失
      fs.writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf-8');
    }

    await new Promise(r => setTimeout(r, 120));
  }

  fs.writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf-8');
  const metadata = buildCourseMetadata({
    academicYear: YEAR,
    semester: SMTR,
    courses,
    syllabusCount: Object.keys(results).length,
    source: {
      courseApi: 'https://yzcourse.mhy.app/api/yzu',
      syllabusBaseUrl: 'https://portalfun.yzu.edu.tw/cosSelect/'
    }
  });
  fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2) + '\n', 'utf-8');
  
  console.log(`\nSyllabus crawling complete! Total ${Object.keys(results).length} syllabi saved to ${outPath}`);
}

main();
