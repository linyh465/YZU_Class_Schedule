// test/laterOpening.test.js
// 1.9.1：第二階段大四、研究生 12/17 12:00 先開放，大三以下 12/18 12:00 才開放。
// 大二的機器人在 12/17 登入會被學校回「不在此階段選課時程之內」，要等到 12/18 12:00 再試。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isBotDue, laterOpeningInWindow, windowState, selectionWindows } from '../cloud/botLogic.js';
import { REGISTRATION_115_2 } from '../shared/registrationInfo.js';
import { sheetPickList } from '../src/new001/assistant.js';

const at = (text) => new Date(`${text}+08:00`);

describe('較晚開放的年級（laterOpeningInWindow）', () => {
  it('第二階段：12/17 19:00 時，下一批是 12/18 12:00', () => {
    const now = at('2026-12-17T19:00:00');
    assert.equal(windowState(selectionWindows(REGISTRATION_115_2), now), 'open');
    assert.equal(laterOpeningInWindow(REGISTRATION_115_2, now), at('2026-12-18T12:00:00').getTime());
  });

  it('12/18 12:00 之後沒有較晚的一批（照原本的間隔重試）', () => {
    assert.equal(laterOpeningInWindow(REGISTRATION_115_2, at('2026-12-18T12:00:01')), null);
  });

  it('第一階段只有一批；不在選課時段時也回傳 null', () => {
    assert.equal(laterOpeningInWindow(REGISTRATION_115_2, at('2026-11-20T09:00:00')), null);
    assert.equal(laterOpeningInWindow(REGISTRATION_115_2, at('2026-12-10T09:00:00')), null);
    assert.equal(laterOpeningInWindow(null, at('2026-12-17T19:00:00')), null);
  });

  it('暫停到 12:00 整：11:59:59 不執行，12:00:00 之後執行', () => {
    const bot = { active: true, credentialsSet: true, intervalMin: 1, lastRunAt: at('2026-12-17T19:00:00').getTime(), pausedUntil: at('2026-12-18T12:00:00').getTime() };
    assert.equal(isBotDue(bot, at('2026-12-18T11:59:59')), false);
    assert.equal(isBotDue(bot, at('2026-12-18T12:00:00')), true);
    assert.equal(isBotDue(bot, at('2026-12-18T12:00:02')), true);
  });
});

describe('從工作表挑選（sheetPickList）', () => {
  const ws = { courses: [
    { cos_id: 'CS101', cos_class: 'A', dept_no: '304', name: '計概' },
    { cos_id: 'CS202', cos_class: 'B', dept_no: '304', name: '資結' },
    { cos_id: 'EE101', cos_class: 'A', dept_no: '311', name: '電路' },
  ] };
  it('略過已在清單裡的課，已選上的課標示出來', () => {
    const list = sheetPickList(ws, [{ key: 'CS101_A' }], new Set(['EE101_A']), (course) => course.name);
    assert.deepEqual(list.map((item) => [item.row.key, item.enrolled]), [['CS202_B', false], ['EE101_A', true]]);
    assert.equal(list[0].row.deptNo, '304');
  });
});

describe('開放瞬間（isOpeningMoment）', async () => {
  const { isOpeningMoment } = await import('../cloud/botLogic.js');
  it('12/18 12:00:00–12:02:59 是開放瞬間，之前之後都不是', () => {
    assert.equal(isOpeningMoment(REGISTRATION_115_2, at('2026-12-18T11:59:59')), false);
    assert.equal(isOpeningMoment(REGISTRATION_115_2, at('2026-12-18T12:00:00')), true);
    assert.equal(isOpeningMoment(REGISTRATION_115_2, at('2026-12-18T12:02:59')), true);
    assert.equal(isOpeningMoment(REGISTRATION_115_2, at('2026-12-18T12:03:00')), false);
    assert.equal(isOpeningMoment(REGISTRATION_115_2, at('2026-12-17T19:00:00')), false);
  });
});

describe('整組上移／下移（moveGroup）', async () => {
  const { moveGroup, autoGroups } = await import('../src/new001/assistant.js');
  const rows = [
    { key: 'A101_A', name: 'A' }, { key: 'B202_A', name: 'B1' }, { key: 'B202_B', name: 'B2' }, { key: 'C303_A', name: 'C' },
  ];
  const groups = autoGroups(rows, () => ({ times: [] }));
  it('同課號不同班是一組，共三組', () => {
    assert.deepEqual(groups.map((group) => group.courses.map((course) => course.key)), [['A101_A'], ['B202_A', 'B202_B'], ['C303_A']]);
  });
  it('第 3 組往前移：組內順序不變', () => {
    const next = moveGroup(rows, groups, 2, -1);
    assert.deepEqual(next.map((row) => row.key), ['A101_A', 'C303_A', 'B202_A', 'B202_B']);
    assert.deepEqual(autoGroups(next, () => ({ times: [] })).map((group) => group.courses[0].key), ['A101_A', 'C303_A', 'B202_A']);
  });
  it('第 1 組不能再往前，最後一組不能再往後', () => {
    assert.equal(moveGroup(rows, groups, 0, -1), rows);
    assert.equal(moveGroup(rows, groups, 2, 1), rows);
  });
});

describe('1.9.3 重新比對衝堂與手動加入退選列', async () => {
  const { conflictDrops, redetectDrops, manualDrop, mergeDrops } = await import('../src/new001/assistant.js');
  const catalog = new Map([
    ['CS354_A', { times: [{ schd_time: '203' }, { schd_time: '204' }] }],
    ['EE101_B', { times: [{ schd_time: '203' }] }],
    ['GE200_A', { times: [{ schd_time: '501' }] }],
    ['MA101_A', { times: [{ schd_time: '101' }] }],
  ]);
  const lookup = (key) => catalog.get(key);
  const rows = [{ key: 'CS354_A', name: '資安' }];
  const enrolled = [{ key: 'EE101_B', deptNo: '311', name: '電路', times: [] }, { key: 'GE200_A', deptNo: '901', name: '通識', times: [] }];
  const suggested = conflictDrops(rows, enrolled, lookup);

  it('衝堂的已選課程會被建議連動', () => {
    assert.deepEqual(suggested.map((item) => [item.key, item.forKeys]), [['EE101_B', ['CS354_A']]]);
  });
  it('按過移除（dismissed）的課不會自動加回來，這是原本的行為', () => {
    assert.deepEqual(mergeDrops([], suggested, rows, new Set(['EE101_B'])).drops, []);
  });
  it('重新比對：被移除、解除連動的衝堂課改回連動；其他手動加入的課保留', () => {
    const current = [
      { key: 'EE101_B', deptNo: '311', name: '電路', forKeys: [], auto: false },
      { key: 'MA101_A', deptNo: '304', name: '微積分', forKeys: [], auto: false },
    ];
    const next = redetectDrops(current, suggested, rows);
    assert.deepEqual(next.map((item) => [item.key, item.forKeys, item.auto]), [['EE101_B', ['CS354_A'], true], ['MA101_A', [], false]]);
  });
  it('手動加入：衝堂就連動，不衝堂才是單獨退選', () => {
    assert.deepEqual(manualDrop({ key: 'EE101_B', deptNo: '311', name: '電路' }, suggested).forKeys, ['CS354_A']);
    assert.deepEqual(manualDrop({ key: 'GE200_A', deptNo: '901', name: '通識' }, suggested).forKeys, []);
  });
});
