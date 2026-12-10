// scripts/smoke.mjs
// 部署後冒煙測試（1.9.0）：確認正式站真的可以用，只讀、不登入、不寫入任何資料。
//   node scripts/smoke.mjs [網址] [--release 1.9.0|auto] [--no-browser]
// 網址預設 https://yzu-class.piyou.me。
// 1. HTTP：首頁、資安標頭（CSP、HSTS、nosniff）、version.json（給 --release 時比對版本）、課程目錄（Cloud Run yzu-catalog）、
//    餘額服務（Cloud Run yzu-seats 的 public-stats）。只用 Node 內建的 fetch。
// 2. 瀏覽器（有安裝 playwright 時；--no-browser 可略過）：1440 寬度打開首頁，找課搜尋得到課、
//    「時間」篩選彈窗在最上層（F1 的回歸測試）、工具 → 自動排課打得開，而且整個過程沒有頁面錯誤。
// 任何一項失敗 exit code 為 1。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : ''; };
const base = (args.find((value, index) => !value.startsWith('--') && args[index - 1] !== '--release') || process.env.SMOKE_URL || 'https://yzu-class.piyou.me').replace(/\/+$/, '');
// --release auto：比對 package.json 的版本（部署腳本用）。
const releaseOption = option('release');
const expectRelease = releaseOption === 'auto' ? JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version : releaseOption;
if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(base)) throw new Error(`網址格式不對：${base}`);

const results = [];
const check = async (name, task) => {
  const started = Date.now();
  try {
    const detail = await task();
    results.push({ name, ok: true, detail: detail || '', ms: Date.now() - started });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message, ms: Date.now() - started });
  }
};
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const get = async (path, init = {}) => {
  const response = await fetch(`${base}${path}`, { redirect: 'follow', signal: AbortSignal.timeout(20_000), ...init });
  return response;
};

let firstCourse = null;

await check('首頁可以打開', async () => {
  const response = await get('/');
  assert(response.ok, `HTTP ${response.status}`);
  const html = await response.text();
  assert(/<div id="root">/.test(html), '找不到 <div id="root">');
  return `HTTP ${response.status}`;
});

await check('資安標頭（CSP、HSTS、nosniff）', async () => {
  const response = await get('/');
  const missing = ['content-security-policy', 'strict-transport-security', 'x-content-type-options'].filter((name) => !response.headers.get(name));
  // 本機預覽（http://localhost）沒有 Firebase Hosting 的標頭，不算失敗。
  if (base.startsWith('http://')) return missing.length ? `本機預覽，略過（缺 ${missing.join('、')}）` : '';
  assert(!missing.length, `缺少 ${missing.join('、')}`);
  return '';
});

await check('version.json', async () => {
  const response = await get('/version.json', { cache: 'no-store' });
  assert(response.ok, `HTTP ${response.status}`);
  const version = await response.json();
  if (expectRelease) assert(version.release === expectRelease, `正式站是 ${version.release || '（沒有版本）'}，預期 ${expectRelease}`);
  return `${version.release || ''} ${version.version || ''} ${String(version.commit || '').slice(0, 7)}`.trim();
});

await check('課程目錄', async () => {
  let directory = 'data';
  const head = await get('/catalog/v1/head.json', { cache: 'no-store' });
  if (head.ok) {
    // 沒有課程目錄服務時（例如本機預覽）可能回傳首頁 HTML：讀不成 JSON 就改用靜態檔。
    const value = await head.json().catch(() => null);
    if (value?.schemaVersion === 1 && value.version) directory = `catalog/v1/versions/${value.version}`;
  }
  const term = await (await get(`/${directory}/current_term.json`)).json();
  const response = await get(`/${directory}/courses_${term.academicYear}_${term.semester}.json`);
  assert(response.ok, `courses HTTP ${response.status}`);
  const courses = await response.json();
  assert(Array.isArray(courses) && courses.length > 50, `課程數量太少（${courses?.length}）`);
  firstCourse = courses.find((course) => /^[A-Z]{2,5}\d{3}$/.test(String(course.cos_id))) || null;
  return `${term.academicYear}-${term.semester}，${courses.length} 門（${directory === 'data' ? '靜態檔' : 'Cloud Run'}）`;
});

if (!base.startsWith('http://')) {
  await check('餘額服務（yzu-seats）', async () => {
    const response = await get('/api/seats/public-stats', { cache: 'no-store' });
    assert(response.ok, `HTTP ${response.status}`);
    await response.json();
    return `HTTP ${response.status}`;
  });
}

if (!flag('no-browser')) {
  let playwright = null;
  try { playwright = await import('playwright'); } catch {
    // 全域安裝的 playwright（NODE_PATH）只有 require 找得到。
    try { playwright = createRequire(import.meta.url)('playwright'); } catch { /* 沒有安裝就略過瀏覽器測試 */ }
  }
  if (!playwright) {
    results.push({ name: '瀏覽器測試', ok: true, detail: '略過：沒有安裝 playwright（npm i --no-save playwright && npx playwright install chromium）', ms: 0 });
  } else {
    await check('瀏覽器：找課、時間篩選、自動排課，沒有頁面錯誤', async () => {
      const browser = await playwright.chromium.launch();
      const pageErrors = [];
      const consoleErrors = [];
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-TW' });
        page.on('pageerror', (error) => pageErrors.push(error.message));
        page.on('console', (message) => {
          // Report-Only CSP 的提醒、瀏覽器擴充、圖示是預期中的，不算錯誤。
          if (message.type() === 'error' && !/Report Only|favicon|ERR_BLOCKED_BY_CLIENT/i.test(message.text())) consoleErrors.push(message.text().slice(0, 200));
        });
        // 第一次來的人會看到歡迎頁；「本版新功能」不會跳出（第一次來的人直接記成看過）。
        await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        const start = page.getByRole('button', { name: /開始使用|Get started/ });
        // isVisible 不會等待；用 waitFor 等歡迎頁出現（已經看過歡迎頁時會等到逾時，然後繼續）。
        if (await start.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false)) await start.click();
        await page.locator('#n1-q').waitFor({ state: 'visible', timeout: 20_000 });
        if (firstCourse) {
          await page.fill('#n1-q', String(firstCourse.cos_id));
          await page.getByText(String(firstCourse.cos_id)).first().waitFor({ state: 'visible', timeout: 15_000 });
        }
        // F1：時間篩選彈窗要在課表上面（彈窗中心點的元素屬於彈窗）。
        await page.locator('.filters').getByRole('button', { name: /^時間|^Time/ }).first().click();
        const dialog = page.getByRole('dialog').last();
        await dialog.waitFor({ state: 'visible', timeout: 5000 });
        const onTop = await dialog.evaluate((node) => {
          const box = node.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(40, box.height / 2));
          return Boolean(hit && node.contains(hit));
        });
        assert(onTop, '時間篩選彈窗被其他元素蓋住');
        await page.keyboard.press('Escape');
        // 工具 → 自動排課。
        await page.locator('.tools-pill').click();
        await page.getByRole('button', { name: /自動排課|Auto-schedule/ }).first().click();
        await page.getByRole('dialog', { name: /自動排課|Auto-schedule/ }).waitFor({ state: 'visible', timeout: 5000 });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      } finally {
        await browser.close();
      }
      assert(!pageErrors.length, `頁面錯誤：${pageErrors.slice(0, 3).join('｜')}`);
      return consoleErrors.length ? `console 錯誤 ${consoleErrors.length} 筆（不算失敗）：${consoleErrors.slice(0, 2).join('｜')}` : '';
    });
  }
}

const width = Math.max(...results.map((item) => item.name.length));
console.log(`\n冒煙測試：${base}${expectRelease ? `（預期版本 ${expectRelease}）` : ''}`);
for (const item of results) console.log(`${item.ok ? '✓' : '✗'} ${item.name.padEnd(width)}  ${item.detail}${item.ms ? `  (${item.ms} ms)` : ''}`);
const failed = results.filter((item) => !item.ok).length;
console.log(failed ? `\n${failed} 項失敗。` : '\n全部通過。');
process.exitCode = failed ? 1 : 0;
