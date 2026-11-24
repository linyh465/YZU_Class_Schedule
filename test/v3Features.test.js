import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import {
  bookmarkletSource, decodePortalPayload, encodePortalPayload, groupPortalPayload, isPortalSheet, normalizeTermText, parsePortalHash,
} from '../shared/portalSchedule.js';
import { parseCourseTable } from '../cloud/botPortal.js';
import { CAPTCHA_FAIL_LIMIT, appendSeatHistory, dueReminder, nextWindow, selectionWindows, windowState } from '../cloud/botLogic.js';
import { REGISTRATION_115_2 } from '../shared/registrationInfo.js';
import { allowAlert, alertLevelOf, inQuietHours, normalizeAlertPolicy } from '../shared/alertPolicy.js';
import { buildIcs, filterCourses, gradesByKey, matchPortalExact, parsePortalCourses, parsePortalGrid } from '../src/new001/model.js';
import { alternativesFor, buildingOf, commonFree, deadlineSoon, estimateFull, sumCredits, termSheets } from '../src/new001/insights.js';
import { fallbackSeatError } from '../src/new001/seats.js';
import { pageTitle } from '../cloud/seatPortal.js';

const catalog = [
  { cos_id: 'CS354', cos_class: 'A', cos_cname: '網路安全', cos_type_name: '選修', dept_no: '304', degree: '3', credit: '3', times: [{ schd_time: '201', room_id: '1101' }, { schd_time: '202', room_id: '1101' }] },
  { cos_id: 'CS354', cos_class: 'A', cos_cname: '網路安全', cos_type_name: '選修', dept_no: '304', degree: '4', credit: '3', times: [{ schd_time: '201', room_id: '1101' }, { schd_time: '202', room_id: '1101' }] },
  { cos_id: 'CS354', cos_class: 'B', cos_cname: '網路安全', cos_type_name: '選修', dept_no: '304', degree: '3', credit: '3', times: [{ schd_time: '401', room_id: '70304' }] },
  { cos_id: 'CS101', cos_class: 'A', cos_cname: '程式設計', cos_type_name: '必修', dept_no: '304', degree: '1', credit: '3', times: [{ schd_time: '201', room_id: '3101' }] },
  { cos_id: 'GS200', cos_class: 'A', cos_cname: '通識', cos_type_name: '通識', dept_no: '901', degree: '1', credit: '2', times: [{ schd_time: '501', room_id: '2601' }] },
];

describe('Portal 課表（F1）', () => {
  it('學期寫法都能辨識', () => {
    for (const [raw, term] of [['114/1', '114-1'], ['114,2', '114-2'], ['1141', '114-1'], ['114學年第2學期', '114-2'], ['115 學年度 第一學期', '115-1'], ['abc', '']]) {
      assert.equal(normalizeTermText(raw), term, raw);
    }
  });

  it('歷年成績依學期分組；課表頁用 Label1 或目前學期', () => {
    const history = groupPortalPayload({ rows: [['序號', '學年期', '課號'], ['1', '1141', 'CS354 A 網路安全 90'], ['2', '1142', 'CS101 A 程式設計 85'], ['3', '1142', 'GS200 A 通識 88']] }, '115-2');
    assert.equal(history.kind, 'history');
    assert.deepEqual(Object.keys(history.terms).sort(), ['114-1', '114-2']);
    assert.match(history.terms['114-2'].text, /CS101/);
    const schedule = groupPortalPayload({ label: '115學年第2學期學分小計：20', rows: [['', 'CS354A 網路安全']] }, '115-1');
    assert.deepEqual(Object.keys(schedule.terms), ['115-2']);
    assert.deepEqual(Object.keys(groupPortalPayload({ rows: [['CS354A']] }, '115-1').terms), ['115-1']);
    // v2：課表頁的學期下拉選單逐一取回。
    const multi = groupPortalPayload({ v: 2, terms: [{ label: '115學年 第1 學期(1151)', rows: [['x', 'CS354A']] }, { label: '114學年 第2 學期(1142)', rows: [['y', 'CS101A']] }] }, '115-2');
    assert.deepEqual(Object.keys(multi.terms).sort(), ['114-2', '115-1']);
    assert.deepEqual(multi.terms['115-1'].rows, [['x', 'CS354A']]);
  });

  it('v3：課的連結帶學期、課號、班別時直接精確比對', () => {
    const grouped = groupPortalPayload({ v: 3, terms: [
      { label: '115學年 第2 學期(1152 Semester)', rows: [], courses: ['115-2 CS354 B', '115-2 CS101 A', '115-2 CS354 B', 'bad'] },
      { label: '115學年 第1 學期(1151 Semester)', rows: [], courses: ['115-1 CS354 A'] },
    ] }, '115-2');
    assert.deepEqual(Object.keys(grouped.terms).sort(), ['115-1', '115-2']);
    assert.deepEqual(grouped.terms['115-2'].exact, [{ id: 'CS354', c: 'B' }, { id: 'CS101', c: 'A' }]);
    const { found, missing } = matchPortalExact([...grouped.terms['115-2'].exact, { id: 'ZZ999', c: 'A' }], catalog);
    assert.deepEqual(found.map((c) => `${c.cos_id}${c.cos_class}`).sort(), ['CS101A', 'CS354B']);
    assert.deepEqual(missing, ['ZZ999 A']);
  });

  it('課表格依星期節次對班別（括號是學分，不是班別）', () => {
    const grid = [
      ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      ['第 1 節 08:10~09:00', '', 'CS354(3) 網路安全 R1101', '', '', '', '', ''],
      ['第 1 節', 'CS101(3) 程式設計', '', '', '', '', '', ''],
      ['第 1 節', '', '', '', 'CS354(3) 網路安全 R70304', '', '', ''],
    ];
    const { found } = parsePortalGrid(grid, catalog);
    // 週二第 1 節的 CS354 是 A 班（201），週四第 1 節的是 B 班（401）；CS101 只有一班。
    assert.deepEqual(found.map((c) => `${c.cos_id}${c.cos_class}`).sort(), ['CS101A', 'CS354A', 'CS354B']);
    assert.equal(parsePortalGrid([['a', 'b']], catalog), null);
  });

  it('網址資料可來回編碼，含中文', () => {
    const payload = { v: 1, label: '課表', rows: [['週一', 'CS354A 網路安全']] };
    assert.deepEqual(decodePortalPayload(encodePortalPayload(payload)), payload);
    assert.deepEqual(parsePortalHash(`#portal=${encodePortalPayload(payload)}`), payload);
    assert.equal(parsePortalHash('#portal=!!!'), null);
    assert.equal(parsePortalHash('#t=115-2'), null);
  });

  it('書籤程式碼送回本站並限制大小', () => {
    const code = bookmarkletSource('https://yzu-class.piyou.me/');
    assert.match(code, /^javascript:/);
    assert.match(code, /https:\/\/yzu-class\.piyou\.me\/#portal=/);
    assert.match(code, /Table1/);
    assert.match(code, /DOMParser/);
    assert.ok(code.length < 6000);
    assert.doesNotThrow(() => new Function(code.slice('javascript:'.length)));
  });

  it('選課系統課程清單：未登入頁回傳 null，有課時取出文字與學分', () => {
    const loggedOut = fs.readFileSync(new URL('./fixtures/isdna1-costable-loggedout.html', import.meta.url), 'utf8');
    assert.equal(parseCourseTable(loggedOut), null);
    const page = '<table id="CosDataListTB"><tr><td>CS354 A 網路安全</td></tr><tr><td>CS101 A 程式設計</td></tr></table><span id="LabT_SelCredit">6</span>';
    const parsed = parseCourseTable(page);
    assert.equal(parsed.credits, 6);
    assert.deepEqual(parsePortalCourses(parsed.text, catalog).found.map((c) => `${c.cos_id}${c.cos_class}`).sort(), ['CS101A', 'CS354A']);
  });

  it('Portal 工作表的判斷', () => {
    assert.equal(isPortalSheet({ id: 'sheet-portal' }), true);
    assert.equal(isPortalSheet({ id: 'x', source: 'portal' }), true);
    assert.equal(isPortalSheet({ id: 'x' }), false);
  });
});

describe('選課時段（F2）、截止提醒（F3）、人數歷史（F8）、驗證碼上限（R1）', () => {
  const windows = selectionWindows(REGISTRATION_115_2);
  it('同一階段的優先開放與全校選課合併', () => {
    assert.equal(windows.length, 3);
    assert.equal(new Date(windows[1].start).toISOString(), '2026-12-17T04:00:00.000Z');
    assert.equal(new Date(windows[1].end).toISOString(), '2026-12-23T04:00:00.000Z');
  });
  it('開放中、即將開放、關閉', () => {
    assert.equal(windowState(windows, new Date('2026-12-20T06:00:00Z')), 'open');
    assert.equal(windowState(windows, new Date('2026-12-17T03:56:00Z')), 'soon');
    assert.equal(windowState(windows, new Date('2026-12-01T00:00:00Z')), 'closed');
    assert.equal(windowState([], new Date()), 'unknown');
    assert.equal(nextWindow(windows, new Date('2026-12-01T00:00:00Z')).phase, 2);
  });
  it('截止前 24 小時與 1 小時各提醒一次', () => {
    const deadline = Date.parse('2027-03-16T08:00:00Z');
    assert.equal(dueReminder(deadline, new Date(deadline - 30 * 3_600_000)), null);
    assert.equal(dueReminder(deadline, new Date(deadline - 20 * 3_600_000)), '24h');
    assert.equal(dueReminder(deadline, new Date(deadline - 20 * 3_600_000), { '24h': true }), null);
    assert.equal(dueReminder(deadline, new Date(deadline - 30 * 60_000), { '24h': true }), '1h');
    assert.equal(dueReminder(deadline, new Date(deadline + 1)), null);
    assert.ok(deadlineSoon(REGISTRATION_115_2, new Date('2027-03-16T00:00:00Z')));
    assert.equal(deadlineSoon(REGISTRATION_115_2, new Date('2027-03-10T00:00:00Z')), null);
  });
  it('人數沒變不加點，最多保留 limit 點', () => {
    let points = appendSeatHistory([], { enrolled: 10, limit: 50 }, 1000);
    points = appendSeatHistory(points, { enrolled: 10, limit: 50 }, 2000);
    assert.equal(points.length, 1);
    for (let i = 0; i < 5; i += 1) points = appendSeatHistory(points, { enrolled: 11 + i, limit: 50 }, 3000 + i * 1000, 3);
    assert.equal(points.length, 3);
    assert.equal(points.at(-1)[1], 15);
    assert.equal(CAPTCHA_FAIL_LIMIT, 3);
  });
  it('依趨勢估計額滿時間', () => {
    const now = Math.round(Date.now() / 1000);
    const rising = [0, 1, 2, 3].map((i) => [now - (3 - i) * 3600, 40 + i * 2, 50]);
    assert.ok(estimateFull(rising) > Date.now());
    assert.equal(estimateFull(rising.map((p) => [p[0], 40, 50])), null);
    assert.equal(estimateFull([[now, 50, 50]]), null);
  });
});

describe('管理員通知分級（R17）', () => {
  it('always / paused / schedule', () => {
    const night = new Date('2026-11-23T16:00:00Z'); // 台北 00:00
    const day = new Date('2026-11-23T04:00:00Z'); // 台北 12:00
    assert.equal(allowAlert({ mode: 'always' }, 'info', night), true);
    assert.equal(allowAlert({ mode: 'always', levels: ['error'] }, 'info', day), false);
    assert.equal(allowAlert({ mode: 'paused' }, 'error', day), false);
    const policy = { mode: 'schedule', quietStart: '23:00', quietEnd: '07:00', quietLevels: ['error'] };
    assert.equal(inQuietHours(normalizeAlertPolicy(policy), night), true);
    assert.equal(allowAlert(policy, 'warn', night), false);
    assert.equal(allowAlert(policy, 'error', night), true);
    assert.equal(allowAlert(policy, 'warn', day), true);
    assert.deepEqual(normalizeAlertPolicy({ mode: 'x', quietStart: '25:00', levels: ['info', 'bogus'] }).levels, ['info']);
    assert.equal(alertLevelOf('botSelected'), 'info');
    assert.equal(alertLevelOf('syncFail'), 'warn');
    assert.equal(alertLevelOf('tick:internal'), 'error');
  });
});

describe('找課與課程（R13、R14、F4、F6、F12）', () => {
  it('跨年級合開的課在任一年級都找得到', () => {
    const grades = gradesByKey(catalog);
    assert.deepEqual([...grades.get('CS354_A')].sort(), ['3', '4']);
    assert.equal(filterCourses(catalog, { grade: '4', grades }).filter((c) => c.cos_id === 'CS354' && c.cos_class === 'A').length, 2);
  });
  it('只要不衝堂與收藏', () => {
    const mine = [catalog[3]];
    const ids = filterCourses(catalog, { noConflictWith: mine }).map((c) => `${c.cos_id}${c.cos_class}`);
    assert.ok(!ids.includes('CS354A'));
    assert.ok(ids.includes('CS101A'));
    assert.deepEqual(filterCourses(catalog, { favorites: new Set(['GS200_A']) }).map((c) => c.cos_id), ['GS200']);
  });
  it('其他班別依不衝堂排序', () => {
    const list = alternativesFor(catalog[0], catalog, [catalog[3]]);
    assert.deepEqual(list.map((item) => `${item.course.cos_class}:${item.clashes.length}`), ['B:0']);
  });
  it('教室代碼對應館別', () => {
    assert.equal(buildingOf('1101'), 1);
    assert.equal(buildingOf('70304'), 7);
    assert.equal(buildingOf('體育場地'), null);
  });
});

describe('學分試算、空堂比對（F5、F7、F18）', () => {
  const state = { workspaces: {
    '114-1': { sheets: [{ id: 'sheet-portal', source: 'portal', name: 'Portal', courses: [{ ...catalog[3], credits: 3, type: '必修' }] }, { id: 's', name: 'x', courses: [] }] },
    '115-2': { sheets: [{ id: 's2', name: '規劃', courses: [{ ...catalog[4], credits: 2, type: '通識' }] }] },
    '115-1': { sheets: [{ id: 'e', name: '空', courses: [] }] },
  } };
  it('每學期用 Portal 課表，沒有時用第一張有課的工作表', () => {
    const rows = termSheets(state);
    assert.deepEqual(rows.map((row) => `${row.term}:${row.actual}`), ['114-1:true', '115-2:false']);
    const sum = sumCredits(rows.flatMap((row) => row.sheet.courses));
    assert.equal(sum.total, 5);
    assert.equal(sum.req, 3);
    assert.equal(sum.ge, 2);
  });
  it('共同空堂', () => {
    const free = commonFree([catalog[0]], [catalog[2]], [2, 4]);
    assert.ok(!free.find((row) => row.day === 2).periods.includes(1));
    assert.ok(!free.find((row) => row.day === 4).periods.includes(1));
    assert.ok(free.find((row) => row.day === 2).periods.includes(3));
  });
});

describe('其他（R15、R21、R26）', () => {
  it('伺服器錯誤依狀態給明確訊息', () => {
    assert.equal(fallbackSeatError(401)[0], 'seats/unauthenticated');
    assert.equal(fallbackSeatError(503)[0], 'seats/maintenance');
    assert.equal(fallbackSeatError(500)[0], 'seats/internal');
  });
  it('頁面標題摘要', () => {
    assert.equal(pageTitle('<html><title>\n 系統維護中 </title></html>'), '系統維護中');
  });
  it('行事曆排除國定假日', () => {
    const course = { ...catalog[0], times: [{ schd_time: '101', room_id: '1101' }] }; // 週一
    const ics = buildIcs([course], { academicYear: '115', semester: '2' }, new Date('2027-02-22T00:00:00+08:00'), 'zh', ['2027-03-01', '2027-04-05', '2027-06-09']);
    assert.match(ics, /EXDATE;TZID=Asia\/Taipei:20270301T/);
    assert.match(ics, /EXDATE;TZID=Asia\/Taipei:20270405T/);
    assert.doesNotMatch(ics, /20270609/); // 6/9 是週三，不影響週一的課
  });
});
