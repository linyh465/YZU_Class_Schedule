// 1.9.0：自訂行程、自動排課、退選列預演、書籤版本、本版新功能、前端錯誤監控。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTermScheduleState, getWorkspace, normalizeEvents, updateWorkspace } from '../src/lib/termScheduleStore.js';
import { mergeWorkspaceBackup, validateWorkspaceState } from '../src/lib/workspaceBackup.js';
import { conflictsIn, conflictsWith, courseKey, courseName, eventAsCourse, eventSlots } from '../src/new001/model.js';
import { buildGroups, planMetrics, planPenalty, planSchedules } from '../src/new001/planner.js';
import { previewRound, previewSeat } from '../src/new001/assistant.js';
import { BOOKMARKLET_VERSION, bookmarkletSource, isOutdatedBookmarklet } from '../shared/portalSchedule.js';
import { parseWhatsNew } from '../scripts/whatsNew.js';
import { bundledWhatsNew, compareVersions, unseenEntries } from '../src/new001/whatsNew.js';
import { fingerprint, normalizeClientError, scrub } from '../shared/clientErrors.js';
import { buildReport, installErrorReporter, resetErrorReporterForTests } from '../src/lib/errorReporter.js';

const TERM = { academicYear: '115', semester: '2' };
const course = (id, cls, times, extra = {}) => ({ cos_id: id, cos_class: cls, cos_cname: `${id} 課`, dept_no: '311', times: times.map((code) => ({ schd_time: String(code) })), ...extra });

describe('自訂行程：資料格式', () => {
  it('整理格式：去掉錯誤的時段、空名稱、重複代碼，最多 20 筆', () => {
    const list = normalizeEvents([
      { id: 'a', name: ' 家教 ', slots: [503, '502', 502, 999, 100, 614], note: '中壢' },
      { id: 'a', name: '重複', slots: [101] },
      { id: 'b', name: '', slots: [101] },
      { id: 'bad id', name: 'x', slots: [101] },
      { id: 'c', name: '沒有時段', slots: [] },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, name: `n${i}`, slots: [201] })),
    ]);
    assert.deepEqual(list[0], { id: 'a', name: '家教', slots: [502, 503], note: '中壢' });
    assert.equal(list.length, 20);
    assert.ok(!list.some((item) => item.id === 'b' || item.id === 'c' || item.id === 'bad id'));
  });

  it('沒有自訂行程時，工作區格式和以前完全相同', () => {
    const state = createTermScheduleState({ '115-2': { sheets: [{ id: 's', name: 'A', courses: [] }], activeSheetId: 's' } });
    assert.deepEqual(Object.keys(state.workspaces['115-2']).sort(), ['activeSheetId', 'sheets']);
  });

  it('只改工作表的更新（包括舊版介面）不會清掉自訂行程；明確傳 events: [] 才會清空', () => {
    let state = createTermScheduleState({ '115-2': { sheets: [{ id: 's', name: 'A', courses: [] }], activeSheetId: 's', events: [{ id: 'e1', name: '社團', slots: [301] }] } });
    state = updateWorkspace(state, TERM, (ws) => ({ sheets: [...ws.sheets, { id: 't', name: 'B', courses: [] }], activeSheetId: ws.activeSheetId }));
    assert.equal(getWorkspace(state, TERM).events.length, 1);
    assert.equal(getWorkspace(state, TERM).sheets.length, 2);
    state = updateWorkspace(state, TERM, (ws) => ({ ...ws, events: [] }));
    assert.equal(getWorkspace(state, TERM).events, undefined);
  });

  it('JSON 備份會帶著自訂行程，合併時不重複', () => {
    const state = createTermScheduleState({ '115-2': { sheets: [{ id: 's', name: 'A', courses: [{ cos_id: 'X' }] }], activeSheetId: 's', events: [{ id: 'e1', name: '社團', slots: [301] }] } });
    const restored = validateWorkspaceState(JSON.parse(JSON.stringify(state)));
    assert.deepEqual(restored.workspaces['115-2'].events, [{ id: 'e1', name: '社團', slots: [301], note: '' }]);
    const merged = mergeWorkspaceBackup(state, createTermScheduleState({ '115-2': { sheets: [{ id: 'x', name: 'B', courses: [{ cos_id: 'Y' }] }], events: [{ id: 'e1', name: '社團', slots: [301] }, { id: 'e2', name: '打工', slots: [501] }] } }));
    assert.deepEqual(merged.workspaces['115-2'].events.map((item) => item.id), ['e1', 'e2']);
  });

  it('自訂行程轉成課表項目：一起檢查衝堂，名稱原樣顯示，課號不會和真的課重複', () => {
    const event = { id: 'e1', name: '打工, 便利商店 夜班', slots: eventSlots([2, 4], 3, 4), note: '' };
    assert.deepEqual(event.slots, [203, 204, 403, 404]);
    const item = eventAsCourse(event);
    assert.equal(item.custom, true);
    assert.equal(courseName(item), '打工, 便利商店 夜班');
    assert.equal(courseKey(item), 'EVT-e1_E');
    const math = course('MAT101', 'A', [204, 205]);
    assert.deepEqual(conflictsWith(math, [item]).map(courseKey), ['EVT-e1_E']);
    assert.equal(conflictsIn([math, item]).length, 1);
    assert.deepEqual(eventSlots([6, 6, 9], 13, 12), [612, 613]);
  });
});

describe('自動排課', () => {
  const catalog = [
    course('AAA101', 'A', [101, 102]), course('AAA101', 'B', [301, 302]), course('AAA101', 'C', [503, 504], { dept_no: '999' }),
    course('BBB201', 'A', [101, 102]), course('BBB201', 'B', [303, 304]),
    course('CCC301', 'A', [303, 304]),
  ];

  it('統計：到校天數、早八、空堂、中午、晚上', () => {
    assert.deepEqual(planMetrics([101, 102, 105, 111, 203]), { days: 2, early: 1, evening: 1, gaps: 7, lunch: 1 });
    assert.equal(planPenalty({ days: 2, early: 1, evening: 0, gaps: 0, lunch: 0 }, { early: 3, days: 0, gaps: 0, lunch: 0, evening: 0 }), 9);
  });

  it('依課號分組；預設只用同系所的班；可以鎖定某一班', () => {
    const groups = buildGroups([catalog[0], catalog[3]], catalog);
    assert.deepEqual(groups.map((group) => group.options.map(courseKey)), [['AAA101_A', 'AAA101_B'], ['BBB201_A', 'BBB201_B']]);
    assert.equal(buildGroups([catalog[0]], catalog, { sameDept: false })[0].options.length, 3);
    const locked = buildGroups([catalog[0]], catalog, { locked: { AAA101: 'AAA101_B' } })[0];
    assert.equal(locked.locked, true);
    assert.deepEqual(locked.options.map(courseKey), ['AAA101_B']);
  });

  it('找出不衝堂的組合，依偏好排名（避開早八）', () => {
    const groups = buildGroups([catalog[0], catalog[3], catalog[5]], catalog);
    const { plans, complete } = planSchedules(groups, { prefs: { early: 3, days: 0, gaps: 0, lunch: 0, evening: 0, daysOff: [] } });
    assert.equal(complete, true);
    for (const plan of plans) assert.equal(conflictsIn(plan.courses).length, 0);
    // CCC301 只有 303–304，BBB201 只能選 A（101–102），AAA101 只能選 B。
    assert.deepEqual(plans[0].courses.map(courseKey).sort(), ['AAA101_B', 'BBB201_A', 'CCC301_A']);
    assert.deepEqual(plans[0].missing, []);
  });

  it('避開自訂行程與不排課的日子；排不進去的課列在 missing', () => {
    const groups = buildGroups([catalog[0], catalog[3]], catalog);
    const { plans } = planSchedules(groups, { busy: [301], prefs: { early: 0, days: 0, gaps: 0, lunch: 0, evening: 0, daysOff: [1] } });
    // 週一不排課、週三第 1 節有行程：AAA101 沒有班可選，BBB201 只剩 B。
    assert.deepEqual(plans[0].courses.map(courseKey), ['BBB201_B']);
    assert.deepEqual(plans[0].missing, ['AAA101 課']);
  });

  it('節點上限：組合太多時停下來並回報沒有試完', () => {
    const many = Array.from({ length: 8 }, (_, g) => Array.from({ length: 6 }, (_, s) => course(`G${g}X${100 + g}`, String.fromCharCode(65 + s), [(s % 5 + 1) * 100 + g + 1]))).flat()
      .map((item) => ({ ...item, cos_id: item.cos_id.slice(0, 2) + String(100 + Number(item.cos_id[1])) }));
    const groups = buildGroups(many.filter((item) => item.cos_class === 'A'), many);
    const { plans, complete } = planSchedules(groups, { maxNodes: 50 });
    assert.equal(complete, false);
    assert.ok(plans.length >= 1);
  });
});

describe('退選列預演', () => {
  const now = Date.parse('2026-12-10T08:00:00Z');
  const board = { 'NEW_A': { enrolled: 10, limit: 40, at: new Date(now - 60_000) }, 'FULL_A': { enrolled: 40, limit: 40, at: new Date(now - 60_000) }, 'OLD_A': { enrolled: 1, limit: 40, at: new Date(now - 3_600_000) } };

  it('名額：有名額、額滿、資料太舊或沒有資料', () => {
    assert.equal(previewSeat(board, 'NEW_A', now), true);
    assert.equal(previewSeat(board, 'FULL_A', now), false);
    assert.equal(previewSeat(board, 'OLD_A', now), null);
    assert.equal(previewSeat(board, 'NONE_A', now), null);
  });

  it('依伺服器的規則模擬一輪：先退沒有連動的課；有名額才換課；額滿等待；已選上的組完成', () => {
    const groups = [
      { id: 'g1', courses: [{ key: 'NEW_A', name: '新課' }, { key: 'NEW_B', name: '新課 B 班' }] },
      { id: 'g2', courses: [{ key: 'FULL_A', name: '額滿課' }] },
      { id: 'g3', courses: [{ key: 'HAVE_A', name: '已選課' }] },
    ];
    const drops = [
      { key: 'OLDX_A', name: '舊課', forKeys: ['NEW_A', 'NEW_B'] },
      { key: 'BLOCK_A', name: '擋路課', forKeys: ['FULL_A'] },
      { key: 'ALONE_A', name: '單獨退', forKeys: [] },
      { key: 'GONE_A', name: '已退', forKeys: [] },
    ];
    const enrolled = [{ key: 'OLDX_A', name: '舊課' }, { key: 'BLOCK_A', name: '擋路課' }, { key: 'ALONE_A', name: '單獨退' }, { key: 'HAVE_A', name: '已選課' }];
    const { steps, warnings } = previewRound({ groups, drops, enrolled, dropStatus: { GONE_A: { state: 'dropped' } }, board, nowMs: now });
    assert.deepEqual(steps.map((step) => `${step.kind}:${step.key}${step.fallback ? '*' : ''}`), [
      'dropAlone:ALONE_A', 'swap:NEW_A', 'wait:NEW_B*', 'wait:FULL_A', 'already:HAVE_A',
    ]);
    assert.equal(steps[3].seat, false);
    assert.equal(steps[2].seat, null);
    assert.deepEqual(steps[1].drops.map((drop) => drop.key), ['OLDX_A']);
    assert.deepEqual(warnings.sort(), ['dropAlone', 'seatUnknown']);
  });

  it('沒有放進退選列、但和已選的課衝堂的加選：提醒學校可能拒絕', () => {
    const lookup = (key) => ({ A_A: { times: [101] }, B_A: { times: [101] } })[key];
    const { steps, warnings } = previewRound({ groups: [{ id: 'g', courses: [{ key: 'A_A', name: 'A' }] }], enrolled: [{ key: 'B_A', name: 'B' }], lookup, nowMs: now });
    assert.deepEqual(steps.map((step) => step.kind), ['add']);
    assert.deepEqual(steps[0].clashWith, ['B']);
    assert.deepEqual(warnings, ['addClash']);
  });
});

describe('書籤版本', () => {
  it('書籤帶著自己的版本；沒有版本或比較舊的算舊版', () => {
    assert.ok(bookmarkletSource('https://yzu-class.piyou.me').endsWith(`,${BOOKMARKLET_VERSION})`));
    assert.match(bookmarkletSource('https://x.example'), /JSON\.stringify\(\{ v: 3, bv, terms \}\)/);
    assert.equal(isOutdatedBookmarklet({ v: 3, terms: [] }), true);
    assert.equal(isOutdatedBookmarklet({ v: 3, bv: BOOKMARKLET_VERSION - 1 }), true);
    assert.equal(isOutdatedBookmarklet({ v: 3, bv: BOOKMARKLET_VERSION }), false);
    assert.equal(isOutdatedBookmarklet({ bv: 'x' }), true);
  });
});

describe('本版新功能', () => {
  const sample = `# Changelog

## 1.9.0 — 2026-12-10 — Auto-schedule

- Technical bullet that users never see.

### 使用者看得到的變化

- **自動排課**：選想修的課，自動找出不衝堂的方案。
- 自訂行程（\`打工\`）。

### What you'll notice

- Auto-schedule finds conflict-free plans.

### Server

- Not shown.

## 1.8.3 — 2026-12-10 — Bookmarklet

- No user notes here.

## 1.8.2 — 2026-12-10 — Night mode

### 使用者看得到的變化

- 夜間下拉選單看得到字。
`;

  it('只取「使用者看得到的變化」與英文小節，去掉 Markdown 語法', () => {
    const list = parseWhatsNew(sample);
    assert.deepEqual(list.map((entry) => entry.version), ['1.9.0', '1.8.2']);
    assert.deepEqual(list[0].zh, ['自動排課：選想修的課，自動找出不衝堂的方案。', '自訂行程（打工）。']);
    assert.deepEqual(list[0].en, ['Auto-schedule finds conflict-free plans.']);
    assert.equal(list[0].date, '2026-12-10');
    assert.deepEqual(list[1].en, []);
  });

  it('要顯示哪些版本：看過的版本之後到目前版本；第一次只顯示目前版本', () => {
    const list = parseWhatsNew(sample);
    assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
    assert.deepEqual(unseenEntries(list, '1.9.0', '1.8.1').map((entry) => entry.version), ['1.9.0', '1.8.2']);
    assert.deepEqual(unseenEntries(list, '1.9.0', null).map((entry) => entry.version), ['1.9.0']);
    assert.deepEqual(unseenEntries(list, '1.9.0', '1.9.0'), []);
    assert.deepEqual(unseenEntries(list, '1.9.1', '1.8.0'), []);
    assert.deepEqual(bundledWhatsNew({ VITE_WHATS_NEW: JSON.stringify(list) }).length, 2);
    assert.deepEqual(bundledWhatsNew({ VITE_WHATS_NEW: 'not json' }), []);
  });

  it('目前的 CHANGELOG 最新版本有使用者說明', () => {
    const list = parseWhatsNew(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'));
    const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
    assert.equal(list[0]?.version, version);
    assert.ok(list[0].zh.length > 0 && list[0].en.length > 0);
  });
});

describe('前端錯誤監控', () => {
  it('遮掉網址參數、#portal 資料、email、學號與 token', () => {
    const text = scrub('Failed https://yzu-class.piyou.me/app?x=1#portal=eyJhYmMiOiIxMjMifQ at s1142446@mail.yzu.edu.tw 1142446 tok_abcdefghijklmnopqrstuvwxyz0123456789', 500);
    assert.equal(text, 'Failed https://yzu-class.piyou.me/app at [email] [number] [redacted]');
    assert.equal(scrub('at f (https://yzu-class.piyou.me/assets/Root-Cx2.js:12:34)', 500), 'at f (https://yzu-class.piyou.me/assets/Root-Cx2.js:12:34)');
  });

  it('伺服器再整理一次：忽略擴充功能與跨網域錯誤、限制長度與種類、重新計算指紋', () => {
    assert.equal(normalizeClientError({ message: 'Script error.' }), null);
    assert.equal(normalizeClientError({ message: 'x', stack: 'at chrome-extension://abc/x.js:1:1' }), null);
    assert.equal(normalizeClientError(null), null);
    const report = normalizeClientError({ kind: 'evil', message: '錯誤 '.repeat(400), stack: 'b', path: '/new001?q=1#x', release: '1.9.0<script>', fp: '../../x' });
    assert.equal(report.kind, 'error');
    assert.ok(report.message.length <= 300 && report.message.length > 250);
    assert.equal(report.path, '/new001');
    assert.equal(report.release, '1.9.0script');
    assert.match(report.fp, /^e[0-9a-z]+$/);
    assert.equal(report.fp, fingerprint(report.message, report.stack));
  });

  it('只在雲端正式站啟用；同一個錯誤只送一次，每頁最多 5 筆', () => {
    resetErrorReporterForTests();
    const listeners = {};
    const target = { location: { pathname: '/' }, addEventListener: (name, fn) => { listeners[name] = fn; } };
    assert.equal(installErrorReporter({ env: { PROD: false, VITE_CLOUD_CATALOG: 'true' }, target }), false);
    assert.equal(installErrorReporter({ env: { PROD: true }, target }), false);
    const sent = [];
    assert.equal(installErrorReporter({ env: { PROD: true, VITE_CLOUD_CATALOG: 'true' }, target, send: (body) => sent.push(body), release: '1.9.0' }), true);
    const boom = new Error('boom');
    listeners.error({ error: boom });
    listeners.error({ error: boom });
    for (let i = 0; i < 10; i += 1) listeners.unhandledrejection({ reason: new Error(`r${i}`) });
    assert.equal(sent.length, 5);
    assert.equal(sent[0].message, 'boom');
    assert.equal(sent[1].kind, 'rejection');
    assert.equal(buildReport({ message: 'ResizeObserver loop limit exceeded' }), null);
    resetErrorReporterForTests();
  });

  it('伺服器路由：不需要登入、不檢查 App Check，並寫進 Error Reporting 與 clientErrors', () => {
    const source = readFileSync(new URL('../cloud/seatService.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    assert.match(source, /'POST \/api\/seats\/client-error': async \(request\) => clientError\(request\)/);
    assert.match(source, /APPCHECK_EXEMPT = new Set\(\[[^\]]*'\/api\/seats\/client-error'/);
    assert.match(source, /clouderrorreporting\.v1beta1\.ReportedErrorEvent/);
    assert.match(source, /'GET \/api\/seats\/admin\/client-errors': async \(request\) => adminClientErrors\(await authenticate\(request\)\)/);
    assert.match(source, /async function adminClientErrors\(user\) \{\n  requireAdmin\(user\);/);
  });
});
