// BUG-004 回歸測試：選上 → 在學校系統退選 → 同步 → 重新排程 → 再次加選。
// 全部使用模擬的選課系統（合成 HTML），不會連到學校、不會送出真實的加退選請求。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createBotClient } from '../cloud/botPortal.js';
import {
  MONITOR_INTERVAL_MIN, applyBotResults, appendHistory, effectiveIntervalMin, isBotDue, markDropped, nextBotRunMs, pendingGroups,
  reconcileEnrollment, rescheduleGroup, scheduleState,
} from '../cloud/botLogic.js';
import { portalChangesFromBot } from '../src/new001/assistant.js';

const hidden = (state) => `<input type="hidden" name="__VIEWSTATE" value="${state}"><input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN"><input type="hidden" name="__EVENTVALIDATION" value="EV-${state}">`;
const deptSelect = (selected = '') => `<select id="DPL_DeptName" name="DPL_DeptName"><option value="311"${selected === '311' ? ' selected="selected"' : ''}>311 電機系甲組</option></select><select id="DPL_Degree" name="DPL_Degree"><option value="6">全部</option></select>`;

/** 模擬選課系統：課程清單頁、系所課程頁、加選與退選。offline 為 true 時連線失敗；expired 為 true 時課程清單回逾時頁。 */
function school({ enrolled = [] } = {}) {
  const state = { enrolled: new Set(enrolled), offline: false, expired: false, adds: 0 };
  const html = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  const table = () => `<form>${hidden('t')}<table id="CosDataListTB"><tr><td>${[...state.enrolled].map((key) => {
    const [id, cls] = key.split('_');
    return `<a onclick="javascript:TmpDelCos('DelCos,${id},${cls},1,B,1,0,2,O,N,N,Chinese,課,04,N')">x</a>${id},${cls} `;
  }).join('')}</td></tr></table><span id="LabT_SelCredit">${state.enrolled.size}</span></form>`;
  const fetchImpl = async (url, init) => {
    if (state.offline) throw new TypeError('fetch failed');
    const body = init.body ? Object.fromEntries(new URLSearchParams(init.body.toString())) : null;
    if (url.includes('CosTable.aspx')) return html(state.expired ? '<script>alert("已經逾時");</script><input name="Txt_User">' : table());
    if (url.includes('mSelType=SelCos')) {
      const [, id, cls] = new URL(url).searchParams.get('mUrl').split(',');
      state.adds += 1;
      state.enrolled.add(`${id}_${cls}`);
      return html(`<script>alert('完成加選！');</script>`);
    }
    if (url.endsWith('CosList.aspx') && init.method === 'GET') return html(`<form>${hidden('base')}${deptSelect()}</form>`);
    if (url.endsWith('CosList.aspx')) {
      if (body.__EVENTTARGET === 'DPL_DeptName') return html(`<form>${hidden('step')}${deptSelect(body.DPL_DeptName)}</form>`);
      return html(`<form>${hidden('list')}${deptSelect('311')}<table id="CosListTable"><tr><td><input type="image" name="SelCos,EEA232,A,1,F,3,Y,Chinese,EEA232,A,3 課"></td></tr></table></form>`);
    }
    return new Response('not found', { status: 404 });
  };
  return { state, client: createBotClient({ readCaptcha: () => 'AB12', fetchImpl, throttle: async () => {}, sleep: async () => {} }) };
}

const GROUP = { id: 'g1', courses: [{ key: 'EEA232_A', deptNo: '311', name: '電子電路實驗' }] };
const baseBot = (extra = {}) => ({ active: true, credentialsSet: true, sealedCredentials: 'x', term: '115-2', intervalMin: 5, groups: [GROUP], ...extra });
const at = (minutes) => new Date(Date.parse('2026-12-18T04:00:00Z') + minutes * 60_000);

/** 和 seatService.runBotCycleLocked 相同的順序：先讀課程清單、比對，再加選還沒完成的組。 */
async function cycle(bot, site, now) {
  let next = { ...bot };
  let enrolled = null;
  try {
    enrolled = await site.client.readEnrollment({});
  } catch (error) {
    if (error?.code === 'bot/session-expired') return { bot: next, error: 'session-expired' };
    return { bot: next, error: 'network' };
  }
  const reconciled = reconcileEnrollment(next, enrolled, now);
  next = { ...next, status: reconciled.status, doneGroups: reconciled.doneGroups, heldGroups: reconciled.heldGroups, history: reconciled.history };
  const groups = pendingGroups(next);
  if (!groups.length) {
    if (next.rearmOnDrop !== true) next = { ...next, active: false, stopReason: 'completed' };
    return { bot: next, changes: reconciled.changes };
  }
  const results = await site.client.selectCourses({}, groups, { enrolled });
  const applied = applyBotResults(next, results, now);
  next = { ...next, status: applied.status, doneGroups: applied.doneGroups, history: appendHistory(next.history, applied.history), lastRunAt: now.getTime() };
  if (!pendingGroups(next).length && next.rearmOnDrop !== true) next = { ...next, active: false, stopReason: 'completed' };
  return { bot: next, changes: reconciled.changes, results };
}

describe('BUG-004：退選後可重新排程加選', () => {
  it('選上 → 學校系統退選 → 同步 → 重新排程 → 再次加選', async () => {
    const site = school();
    let { bot } = await cycle(baseBot(), site, at(0));
    assert.equal(bot.status.EEA232_A.state, 'selected');
    assert.deepEqual(bot.doneGroups, ['g1']);
    assert.equal(scheduleState(bot), 'completed');

    // 使用者在學校系統退選
    site.state.enrolled.delete('EEA232_A');
    const synced = reconcileEnrollment(bot, await site.client.readEnrollment({}), at(10));
    bot = { ...bot, ...synced };
    assert.equal(bot.status.EEA232_A.state, 'dropped', '不再顯示已選上');
    assert.ok(bot.status.EEA232_A.lastSelectedAt, '保留歷史成功紀錄');
    assert.deepEqual(bot.doneGroups, []);
    assert.deepEqual(bot.heldGroups, ['g1'], '預設不自動加回，等使用者重新排程');
    assert.deepEqual(pendingGroups(bot), [], '還沒重新排程前不會自動加選');
    assert.deepEqual(synced.changes, [{ key: 'EEA232_A', groupId: 'g1', from: 'selected', to: 'dropped' }]);

    // 重新排程（伺服器在 stopReason 為 completed 時會恢復執行）
    bot = { ...bot, ...rescheduleGroup(bot, 'g1', at(11)), active: true, stopReason: undefined };
    assert.equal(bot.status.EEA232_A.state, 'pending');
    assert.equal(pendingGroups(bot).length, 1);
    const before = site.state.adds;
    ({ bot } = await cycle(bot, site, at(20)));
    assert.equal(site.state.adds, before + 1, '重新送出加選');
    assert.equal(bot.status.EEA232_A.state, 'selected');
    assert.deepEqual(bot.history.map((entry) => entry.event), ['selected', 'dropped', 'rescheduled', 'selected']);
  });

  it('選上 → 退選 → 開啟「被退選時自動重新加選」的有效排程直接再執行', async () => {
    const site = school();
    let { bot } = await cycle(baseBot({ rearmOnDrop: true }), site, at(0));
    assert.equal(bot.active, true, '全部完成但持續監看');
    assert.equal(scheduleState(bot), 'monitoring');
    assert.equal(effectiveIntervalMin(bot), MONITOR_INTERVAL_MIN, '只監看時降低頻率');
    site.state.enrolled.delete('EEA232_A');
    ({ bot } = await cycle(bot, site, at(20)));
    assert.equal(bot.status.EEA232_A.state, 'selected');
    assert.ok(site.state.enrolled.has('EEA232_A'));
  });

  it('使用者在學校系統自己加選：標示為已選上，不重複送出加選', async () => {
    const site = school({ enrolled: ['EEA232_A'] });
    const { bot } = await cycle(baseBot(), site, at(0));
    assert.equal(site.state.adds, 0);
    assert.equal(bot.status.EEA232_A.state, 'selected');
    assert.equal(bot.history.at(-1).event, 'external');
  });

  it('網路中斷、登入逾時：不判定為退選，維持原狀態', async () => {
    const site = school({ enrolled: ['EEA232_A'] });
    let { bot } = await cycle(baseBot(), site, at(0));
    site.state.enrolled.clear();
    site.state.offline = true;
    let result = await cycle(bot, site, at(10));
    assert.equal(result.error, 'network');
    assert.equal(result.bot.status.EEA232_A.state, 'selected');
    site.state.offline = false;
    site.state.expired = true;
    result = await cycle(bot, site, at(20));
    assert.equal(result.error, 'session-expired');
    assert.deepEqual(result.bot.doneGroups, ['g1']);
    await assert.rejects(site.client.readEnrollment({}), (error) => error.code === 'bot/session-expired');
    bot = result.bot;
    assert.equal(bot.status.EEA232_A.state, 'selected');
  });

  it('重複加選請求：已在清單中的課不送出；同一輪用已讀到的清單，不重複讀', async () => {
    const site = school({ enrolled: ['EEA232_A'] });
    const results = await site.client.selectCourses({}, [GROUP], { enrolled: new Set(['EEA232_A']) });
    assert.equal(results[0].status, 'selected');
    assert.equal(site.state.adds, 0);
  });

  it('暫停、取消的任務不會被自動恢復；排程狀態與下次執行時間', () => {
    const paused = baseBot({ active: false, stopReason: 'paused', lastRunAt: at(0).getTime() });
    assert.equal(scheduleState(paused), 'paused');
    assert.equal(isBotDue(paused, at(60)), false);
    assert.equal(nextBotRunMs(paused, at(1).getTime()), null);
    assert.equal(scheduleState({ ...paused, stopReason: 'cancelled', groups: [] }), 'cancelled');
    assert.equal(scheduleState(baseBot({ active: false, groups: [] })), 'idle');
    const active = baseBot({ lastRunAt: at(0).getTime() });
    assert.equal(nextBotRunMs(active, at(1).getTime()), at(5).getTime());
    assert.equal(nextBotRunMs(active, at(1).getTime(), { state: 'closed', start: at(120).toISOString() }), at(120).getTime());
    assert.equal(nextBotRunMs(active, at(1).getTime(), { state: 'open' }), at(5).getTime());
  });

  it('在本站退選：標示已退選、移到等待重新排程', () => {
    const bot = baseBot({ status: { EEA232_A: { state: 'selected', at: at(0).toISOString() } }, doneGroups: ['g1'] });
    const marked = markDropped(bot, 'EEA232_A', at(5));
    assert.equal(marked.status.EEA232_A.state, 'dropped');
    assert.deepEqual(marked.doneGroups, []);
    assert.deepEqual(marked.heldGroups, ['g1']);
    assert.equal(markDropped(bot, 'XX999_A', at(5)), null);
  });

  it('嘗試次數累加；重新排程歸零；找不到的組回傳 null', () => {
    let bot = baseBot();
    for (let index = 0; index < 3; index += 1) {
      const applied = applyBotResults(bot, [{ groupId: 'g1', key: 'EEA232_A', status: 'failed', message: '人數已滿' }], at(index));
      bot = { ...bot, status: applied.status };
    }
    assert.equal(bot.status.EEA232_A.attempts, 3);
    assert.equal(rescheduleGroup(bot, 'g1', at(9)).status.EEA232_A.attempts, 0);
    assert.equal(rescheduleGroup(bot, 'nope', at(9)), null);
  });

  it('Portal 課表：已退選的課會移除', () => {
    const bot = { groups: [GROUP], status: { EEA232_A: { state: 'dropped', at: at(5).toISOString() } } };
    const changes = portalChangesFromBot(bot, at(0).toISOString());
    assert.deepEqual(changes.drop, ['EEA232_A']);
    assert.deepEqual(changes.add, []);
  });
});

describe('Codex 回饋：換班與重新加選失敗', () => {
  const SWAP = { id: 'g2', courses: [{ key: 'EEA232_A', deptNo: '311' }, { key: 'EEA232_B', deptNo: '311' }] };

  it('同一組在學校系統換成另一班：舊班標示已退選，新班為已選上，組仍完成', () => {
    const bot = { groups: [SWAP], doneGroups: ['g2'], status: { EEA232_A: { state: 'selected', at: at(0).toISOString() } } };
    const result = reconcileEnrollment(bot, new Set(['EEA232_B']), at(10));
    assert.equal(result.status.EEA232_A.state, 'dropped');
    assert.equal(result.status.EEA232_B.state, 'selected');
    assert.deepEqual(result.doneGroups, ['g2']);
    const portal = portalChangesFromBot({ ...bot, ...result }, at(5).toISOString());
    assert.deepEqual(portal.add, ['EEA232_B']);
    assert.deepEqual(portal.drop, ['EEA232_A']);
  });

  it('偵測到退選後重新加選失敗：status 變成 failed，但 Portal 課表仍會移除', () => {
    let bot = { ...baseBot({ rearmOnDrop: true }), status: { EEA232_A: { state: 'selected', at: at(0).toISOString() } }, doneGroups: ['g1'], history: [{ at: at(0).toISOString(), key: 'EEA232_A', event: 'selected' }] };
    const reconciled = reconcileEnrollment(bot, new Set(), at(10));
    bot = { ...bot, ...reconciled };
    const applied = applyBotResults(bot, [{ groupId: 'g1', key: 'EEA232_A', status: 'failed', message: '人數已滿' }], at(10));
    bot = { ...bot, status: applied.status, history: appendHistory(bot.history, applied.history) };
    assert.equal(bot.status.EEA232_A.state, 'failed');
    const portal = portalChangesFromBot(bot, at(5).toISOString());
    assert.deepEqual(portal.drop, ['EEA232_A']);
    assert.deepEqual(portal.add, []);
  });

  it('同一事件同時出現在 status 與歷史紀錄只算一次，舊資料沒有歷史紀錄時看 status', () => {
    const t = at(3).toISOString();
    const both = { groups: [GROUP], status: { EEA232_A: { state: 'selected', at: t } }, history: [{ at: t, key: 'EEA232_A', event: 'selected' }] };
    assert.deepEqual(portalChangesFromBot(both, at(0).toISOString()).add, ['EEA232_A']);
    const legacy = { groups: [GROUP], status: { EEA232_A: { state: 'selected', at: t } } };
    assert.deepEqual(portalChangesFromBot(legacy, at(0).toISOString()).add, ['EEA232_A']);
  });
});
