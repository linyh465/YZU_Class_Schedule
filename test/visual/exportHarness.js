// test/visual/exportHarness.js
// 匯出（PDF／圖片）的視覺測試工具：只在 vite dev 使用。
// window.runExport({ scenario, kind: 'pdf'|'image'|'story', theme, lang, mode, save }) 會用與網站相同的程式產生檔案，
// save 為 true 時把檔案 POST 到本機的 http://127.0.0.1:5199/save（由測試者自行啟動的存檔伺服器），方便轉成 PNG 檢查。
import '../../src/new001/new001.css';
import * as capture from '../../src/new001/exportCapture.js';
import { conflictsIn, courseKey, credits } from '../../src/new001/model.js';

const BASE = import.meta.env.BASE_URL || '/';
const TERM = { academicYear: '115', semester: '2' };

async function loadCatalog() {
  const response = await fetch(`${BASE}data/courses_115_2.json`);
  const data = await response.json();
  return Array.isArray(data) ? data : data.courses;
}

async function loadDetails() {
  const response = await fetch(`${BASE}data/allCourseDetails_115_2.json`);
  return response.json();
}

const pick = (catalog, keys) => keys.map((key) => catalog.find((course) => courseKey(course) === key)).filter(Boolean);
const withTimes = (catalog) => catalog.filter((course) => Array.isArray(course.times) ? course.times.length : course.times);

/** 測試情境：課程數量少、一般、大量、超長課名、超長教師名、中英混合。 */
function scenarioCourses(name, catalog) {
  const timed = withTimes(catalog);
  const longest = [...timed].sort((a, b) => String(b.cos_cname).length - String(a.cos_cname).length);
  // 每個時段只取一門，避免整張課表都衝堂（「大量」情境例外）。
  const noClash = (list, count) => {
    const chosen = [];
    for (const course of list) {
      if (chosen.length >= count) break;
      if (!conflictsIn([...chosen, course]).length) chosen.push(course);
    }
    return chosen;
  };
  if (name === 'few') return noClash(timed.slice(200), 3);
  if (name === 'normal') return noClash(timed.slice(400), 9);
  if (name === 'many') return noClash(timed, 24);
  if (name === 'long') {
    return noClash(longest, 10).map((course, index) => (index === 0 ? {
      ...course,
      cos_cname: `${course.cos_cname}：跨領域人工智慧與永續發展專題實作（英語授課）Advanced Interdisciplinary AI`,
      teacher_name: '歐陽志明、司馬相如、諸葛孔明、Alexander Christopher Montgomery',
    } : index === 1 ? {
      ...course,
      cos_cname: 'Introduction to Computational Thinking and Programming for Engineers',
      teacher_name: 'Maximilian Bartholomew Featherstonehaugh',
    } : course));
  }
  if (name === 'mixed') return noClash(timed.filter((course) => /[A-Za-z]{4,}/.test(course.cos_cname)), 8);
  throw new Error(`unknown scenario ${name}`);
}

function workspace(courses) {
  const sheet = { id: 'harness', name: '視覺測試課表' };
  return {
    term: TERM,
    sheets: [sheet],
    activeSheet: sheet,
    courses,
    conflicts: conflictsIn(courses),
    totalCredits: courses.reduce((sum, course) => sum + credits(course), 0),
    exportBackup: () => ({ format: 'harness', courses: courses.map(courseKey) }),
  };
}

async function save(name, blob) {
  const response = await fetch(`http://127.0.0.1:5199/save?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
  if (!response.ok) throw new Error(`save failed ${response.status}`);
}

function show(canvasOrBlob, label) {
  const out = document.getElementById('out');
  const figure = document.createElement('figure');
  figure.style.cssText = 'margin:0;font:12px monospace';
  const img = document.createElement('img');
  img.style.cssText = 'width:300px;border:1px solid #999;display:block';
  img.src = canvasOrBlob instanceof Blob ? URL.createObjectURL(canvasOrBlob) : canvasOrBlob.toDataURL('image/jpeg', 0.8);
  figure.append(img, Object.assign(document.createElement('figcaption'), { textContent: label }));
  out.append(figure);
}

let catalogPromise = null;
let detailsPromise = null;

window.runExport = async ({ scenario = 'normal', kind = 'pdf', theme = 'day', lang = 'zh', mode = 'suggested', saveFile = true, showPages = false } = {}) => {
  catalogPromise ??= loadCatalog();
  const courses = scenarioCourses(scenario, await catalogPromise);
  const ws = workspace(courses);
  const name = `${scenario}_${kind}_${theme}_${lang}${kind === 'pdf' ? `_${mode}` : ''}`;
  if (kind === 'pdf') {
    let details = null;
    if (mode === 'detailed') {
      detailsPromise ??= loadDetails();
      const all = await detailsPromise;
      details = Object.fromEntries(courses.map((course) => [courseKey(course), all[courseKey(course)] || null]));
    }
    const pages = [];
    const blob = await capture.buildPdf(ws, theme, lang, mode, details, { onPage: showPages ? (page) => pages.push(page) : null });
    if (showPages) pages.forEach((page, index) => show(page, `${name} p${index + 1}`));
    if (saveFile) await save(`${name}.pdf`, blob);
    return { name, courses: courses.length, bytes: blob.size };
  }
  const canvas = kind === 'story' ? await capture.captureStory(ws, theme, lang) : await capture.captureSchedule(ws, theme, lang);
  const blob = await capture.canvasBlob(canvas);
  if (showPages) show(canvas, name);
  if (saveFile) await save(`${name}.png`, blob);
  return { name, courses: courses.length, width: canvas.width, height: canvas.height };
};

window.harnessReady = true;
