// 退選列（和加選分開、但會連動）：先退一堂、再加一堂；只有加選的課有名額才退選；失敗時把退掉的課加回來。
// 頁面都是合成的 HTML，不是學校的真實頁面。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createBotClient } from '../cloud/botPortal.js';
import { attachDrops, normalizeBotConfig, seatAvailability, standaloneDrops } from '../cloud/botLogic.js';
import { conflictDrops, dropsFromBot, dropsPayload, mergeDrops } from '../src/new001/assistant.js';

const hidden = (state) => `<input type="hidden" name="__VIEWSTATE" value="${state}"><input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN"><input type="hidden" name="__EVENTVALIDATION" value="EV-${state}">`;
const deptSelect = (selected = '') => `<select id="DPL_DeptName" name="DPL_DeptName"><option value="311"${selected === '311' ? ' selected="selected"' : ''}>311 電機系甲組</option></select><select id="DPL_Degree" name="DPL_Degree"><option value="6">全部</option></select>`;

/** 模擬選課系統：enrolled 已選、offered 開放加選、full 額滿；calls 依序記錄退選（drop:課號）與加選（add:課號）。 */
function site({ enrolled = [], offered = [], full = [], dropFails = [] } = {}) {
  const state = new Set(enrolled);
  const calls = [];
  const html = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  const table = () => `<form>${hidden('t')}<table id="CosDataListTB"><tr><td>${[...state].map((k) => {
    const [id, cls] = k.split('_');
    return `<a onclick="javascript:TmpDelCos('DelCos,${id},${cls},1,B,1,0,2,O,N,N,Chinese,課,04,N')">x</a>${id},${cls} `;
  }).join('')}</td></tr></table><span id="LabT_SelCredit">${state.size}</span></form>`;
  const fetchImpl = async (url, init) => {
    const body = init.body ? Object.fromEntries(new URLSearchParams(init.body.toString())) : null;
    if (url.includes('CosTable.aspx')) return html(table());
    if (url.includes('mSelType=DelCos')) {
      const [, id, cls] = new URL(url).searchParams.get('mUrl').split(',');
      calls.push(`drop:${id}_${cls}`);
      if (!dropFails.includes(`${id}_${cls}`)) state.delete(`${id}_${cls}`);
      return html(`<script>alert('完成退選！');</script>`);
    }
    if (url.includes('mSelType=SelCos')) {
      const [, id, cls] = new URL(url).searchParams.get('mUrl').split(',');
      calls.push(`add:${id}_${cls}`);
      if ([...state].some((k) => k.startsWith(`${id}_`))) return html(`<script>alert('此課程本學期已選過!(r)');</script>`);
      if (full.includes(`${id}_${cls}`)) return html(`<script>alert('人數已滿');</script>`);
      state.add(`${id}_${cls}`);
      return html(`<script>alert('完成加選！');</script>`);
    }
    if (url.endsWith('CosList.aspx') && init.method === 'GET') return html(`<form>${hidden('base')}${deptSelect()}</form>`);
    if (url.endsWith('CosList.aspx')) {
      return html(`<form>${hidden('list')}${deptSelect(body.DPL_DeptName)}<table id="CosListTable">${offered.map((k) => {
        const [id, cls] = k.split('_');
        return `<tr><td><input type="image" name="SelCos,${id},${cls},1,F,3,Y,Chinese,${id},${cls},3 課"></td></tr>`;
      }).join('')}</table></form>`);
    }
    return new Response('not found', { status: 404 });
  };
  return { state, calls, client: createBotClient({ readCaptcha: () => 'AB12', fetchImpl, throttle: async () => {}, sleep: async () => {} }) };
}

const course = (key, extra = {}) => ({ key, deptNo: '311', ...extra });

describe('退選列：伺服器執行', () => {
  it('一退一加：先退擋住第一門的課、加選它，再退擋住第二門的課、加選它', async () => {
    const s = site({ enrolled: ['OLD1_A', 'OLD2_A'], offered: ['NEW1_A', 'NEW2_A', 'OLD1_A', 'OLD2_A'] });
    const groups = attachDrops([{ id: 'g1', courses: [course('NEW1_A')] }, { id: 'g2', courses: [course('NEW2_A')] }], [
      { key: 'OLD1_A', deptNo: '311', forKeys: ['NEW1_A'] }, { key: 'OLD2_A', deptNo: '311', forKeys: ['NEW2_A'] },
    ]);
    const results = await s.client.selectCourses({}, groups, { seatState: () => true });
    assert.deepEqual(results.map((r) => r.status), ['selected', 'selected']);
    assert.deepEqual(s.calls, ['drop:OLD1_A', 'add:NEW1_A', 'drop:OLD2_A', 'add:NEW2_A']);
    assert.deepEqual(results[0].dropped, ['OLD1_A']);
    assert.deepEqual([...s.state].sort(), ['NEW1_A', 'NEW2_A']);
  });

  it('沒有名額或名額不明：不退選、不加選，狀態是 waiting', async () => {
    for (const seat of [false, null]) {
      const s = site({ enrolled: ['OLD1_A'], offered: ['NEW1_A'] });
      const groups = attachDrops([{ id: 'g1', courses: [course('NEW1_A')] }], [{ key: 'OLD1_A', deptNo: '311', forKeys: ['NEW1_A'] }]);
      const [result] = await s.client.selectCourses({}, groups, { seatState: () => seat });
      assert.equal(result.status, 'waiting');
      assert.match(result.message, seat === false ? /沒有名額/ : /查不到/);
      assert.deepEqual(s.calls, []);
      assert.deepEqual([...s.state], ['OLD1_A']);
    }
  });

  it('預設（沒給名額資料）不會退選', async () => {
    const s = site({ enrolled: ['OLD1_A'], offered: ['NEW1_A'] });
    const [result] = await s.client.selectCourses({}, attachDrops([{ id: 'g1', courses: [course('NEW1_A')] }], [{ key: 'OLD1_A', deptNo: '311', forKeys: ['NEW1_A'] }]));
    assert.equal(result.status, 'waiting');
    assert.deepEqual(s.calls, []);
  });

  it('一門課擋住兩門已選的課：兩門都退掉再加選；加選失敗就兩門都加回', async () => {
    const s = site({ enrolled: ['OLD1_A', 'OLD2_A'], offered: ['NEW1_A', 'OLD1_A', 'OLD2_A'], full: ['NEW1_A'] });
    const groups = attachDrops([{ id: 'g1', courses: [course('NEW1_A')] }], [
      { key: 'OLD1_A', deptNo: '311', forKeys: ['NEW1_A'] }, { key: 'OLD2_A', deptNo: '311', forKeys: ['NEW1_A'] },
    ]);
    const [result] = await s.client.selectCourses({}, groups, { seatState: () => true });
    assert.equal(result.status, 'failed');
    assert.equal(result.restore, 'restored');
    assert.equal(result.dropped, undefined);
    assert.deepEqual(s.calls, ['drop:OLD1_A', 'drop:OLD2_A', 'add:NEW1_A', 'add:OLD1_A', 'add:OLD2_A']);
    assert.deepEqual([...s.state].sort(), ['OLD1_A', 'OLD2_A']);
  });

  it('第二門退選失敗：把第一門加回，不加選', async () => {
    const s = site({ enrolled: ['OLD1_A', 'OLD2_A'], offered: ['NEW1_A', 'OLD1_A', 'OLD2_A'], dropFails: ['OLD2_A'] });
    const groups = attachDrops([{ id: 'g1', courses: [course('NEW1_A')] }], [
      { key: 'OLD1_A', deptNo: '311', forKeys: ['NEW1_A'] }, { key: 'OLD2_A', deptNo: '311', forKeys: ['NEW1_A'] },
    ]);
    const [result] = await s.client.selectCourses({}, groups, { seatState: () => true });
    assert.equal(result.status, 'failed');
    assert.equal(result.restore, 'restored');
    assert.ok(!s.calls.includes('add:NEW1_A'));
    assert.deepEqual([...s.state].sort(), ['OLD1_A', 'OLD2_A']);
  });

  it('擋住的課已經不在清單裡：不必等名額，直接加選', async () => {
    const s = site({ enrolled: [], offered: ['NEW1_A'] });
    const groups = attachDrops([{ id: 'g1', courses: [course('NEW1_A')] }], [{ key: 'OLD1_A', deptNo: '311', forKeys: ['NEW1_A'] }]);
    const [result] = await s.client.selectCourses({}, groups, { seatState: () => null });
    assert.equal(result.status, 'selected');
    assert.deepEqual(s.calls, ['add:NEW1_A']);
  });
});

describe('退選列：設定與名額', () => {
  const base = { term: '115-2', intervalMin: 5, groups: [{ id: 'g1', courses: [course('NEW1_A')] }] };

  it('設定驗證：課號格式、不能同時是加選的課、連動只能指向加選的課', () => {
    const config = normalizeBotConfig({ ...base, drops: [{ key: 'OLD1_A', deptNo: '311', name: '舊課', forKeys: ['NEW1_A'], auto: true }, { key: 'OLD2_A', deptNo: '311' }] });
    assert.deepEqual(config.drops, [
      { key: 'OLD1_A', deptNo: '311', name: '舊課', forKeys: ['NEW1_A'], auto: true },
      { key: 'OLD2_A', deptNo: '311', name: 'OLD2_A', forKeys: [], auto: false },
    ]);
    assert.deepEqual(normalizeBotConfig(base).drops, []);
    for (const drops of [
      [{ key: 'bad key', deptNo: '311' }],
      [{ key: 'NEW1_A', deptNo: '311' }],
      [{ key: 'OLD1_A', deptNo: '311', forKeys: ['XX999_A'] }],
      [{ key: 'OLD1_A', deptNo: '311' }, { key: 'OLD1_A', deptNo: '311' }],
      Array.from({ length: 13 }, (_, i) => ({ key: `OLD${i}_A`, deptNo: '311' })),
    ]) assert.throws(() => normalizeBotConfig({ ...base, drops }), { code: 'bot/bad-request' });
  });

  it('舊設定的換班（dropKey）也會變成連動退選', () => {
    const [group] = attachDrops([{ id: 'g1', courses: [course('EEA232_B', { dropKey: 'EEA232_A', dropDeptNo: '311' })] }], []);
    assert.deepEqual(group.courses[0].drops, [{ key: 'EEA232_A', deptNo: '311' }]);
  });

  it('單獨退選：沒有連動、還沒退掉的課', () => {
    const bot = { drops: [{ key: 'A_A', forKeys: [] }, { key: 'B_A', forKeys: ['X_A'] }, { key: 'C_A', forKeys: [] }], dropStatus: { C_A: { state: 'dropped' } } };
    assert.deepEqual(standaloneDrops(bot).map((d) => d.key), ['A_A']);
  });

  it('名額：看板 30 分鐘內的人數才算數', () => {
    const now = Date.parse('2026-12-10T08:00:00Z');
    const at = (minutes) => new Date(now - minutes * 60_000);
    assert.equal(seatAvailability({ X_A: { e: 9, l: 10, at: at(5) } }, 'X_A', now), true);
    assert.equal(seatAvailability({ X_A: { e: 10, l: 10, at: at(5) } }, 'X_A', now), false);
    assert.equal(seatAvailability({ X_A: { e: 1, l: 10, at: at(45) } }, 'X_A', now), null);
    assert.equal(seatAvailability({}, 'X_A', now), null);
  });
});

describe('退選列：畫面邏輯', () => {
  const catalog = new Map([
    ['NEW1_A', { times: ['101', '102'] }], ['NEW2_A', { times: ['301'] }],
    ['OLD1_A', { times: ['102'] }], ['OLD2_A', { times: ['501'] }], ['NEW2_B', { times: ['401'] }],
  ]);
  const lookup = (key) => catalog.get(key);
  const rows = [{ key: 'NEW1_A' }, { key: 'NEW2_A' }];

  it('衝堂或同課號不同班的已選課程會被找出來，並連動到被擋住的課', () => {
    const enrolled = [{ key: 'OLD1_A', deptNo: '311', name: '舊一' }, { key: 'OLD2_A', deptNo: '311', name: '舊二' }, { key: 'NEW2_B', deptNo: '311', name: '新二 B 班' }];
    assert.deepEqual(conflictDrops(rows, enrolled, lookup), [
      { key: 'OLD1_A', deptNo: '311', name: '舊一', forKeys: ['NEW1_A'], auto: true },
      { key: 'NEW2_B', deptNo: '311', name: '新二 B 班', forKeys: ['NEW2_A'], auto: true },
    ]);
  });

  it('合併：自動的課跟著衝堂更新；使用者解除連動的保留；移除過的不再加回', () => {
    const suggested = [{ key: 'OLD1_A', deptNo: '311', name: '舊一', forKeys: ['NEW1_A'], auto: true }, { key: 'OLD3_A', deptNo: '311', name: '舊三', forKeys: ['NEW2_A'], auto: true }];
    const current = [
      { key: 'GONE_A', deptNo: '311', name: '不再衝堂', forKeys: ['NEW1_A'], auto: true },
      { key: 'MINE_A', deptNo: '311', name: '手動', forKeys: [], auto: false },
    ];
    const { drops, added } = mergeDrops(current, suggested, rows, new Set(['OLD3_A']));
    assert.deepEqual(drops.map((d) => d.key), ['MINE_A', 'OLD1_A']);
    assert.deepEqual(added, ['OLD1_A']);
    assert.deepEqual(mergeDrops(drops, suggested, rows, new Set(['OLD3_A'])).added, []);
  });

  it('讀回伺服器設定：舊的換班轉成連動，送出時不含畫面欄位以外的東西', () => {
    const bot = { drops: [{ key: 'OLD1_A', deptNo: '311', name: '舊一', forKeys: ['NEW1_A'], auto: true }], groups: [{ courses: [{ key: 'EEA232_B', deptNo: '311', dropKey: 'EEA232_A' }] }] };
    const drops = dropsFromBot(bot);
    assert.deepEqual(drops.map((d) => [d.key, d.forKeys]), [['OLD1_A', ['NEW1_A']], ['EEA232_A', ['EEA232_B']]]);
    assert.deepEqual(Object.keys(dropsPayload(drops)[0]).sort(), ['auto', 'deptNo', 'forKeys', 'key', 'name']);
  });
});
