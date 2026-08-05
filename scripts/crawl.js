import fs from 'fs';
import path from 'path';
import * as cheerio from 'cheerio';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 讀取 src/data.js 檔案並利用 regex 取出 courseDatabase_115 陣列內容
// 因為如果在 node 直營 import data.js，若其中有 JSX 或 Vite 的特殊語法可能會錯，但這裡只是純 JS，可以直接 import。
import { courseDatabase_115, getSyllabusLink } from '../src/data.js';

async function crawlCourse(course) {
  const url = getSyllabusLink(course.baseId, course.classCode);
  console.log(`Crawling ${course.id}: ${url}`);
  try {
    const res = await fetch(url);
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
        if (item) { // 只有當項目名稱有值時才加入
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
      id: course.id,
      url,
      deptClass,
      schedule,
      fixedGrading,
      customGrading
    };
  } catch (error) {
    console.error(`Error crawling ${course.id}:`, error.message);
    return null;
  }
}

async function main() {
  console.log(`Starting crawler for ${courseDatabase_115.length} courses...`);
  const results = {};
  
  // 使用 for loop 以免併發太多導致目標網站阻擋
  for (const course of courseDatabase_115) {
    const data = await crawlCourse(course);
    if (data) {
      results[course.id] = data;
    }
    // 稍微暫停 100ms
    await new Promise(r => setTimeout(r, 100));
  }

  const outPath = path.join(__dirname, '..', 'src', 'courseDetails.json');
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf-8');
  console.log(`\nCrawling finished! Data saved to ${outPath}`);
}

main();
