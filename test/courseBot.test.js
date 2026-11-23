import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  alertMessage, classifySelection, createBotClient, decodeHtml, loginOutcome, parseCourseButtons, selectionType,
} from '../cloud/botPortal.js';
import {
  BOT_MIN_INTERVAL_MIN, SEAT_SYNC_COOLDOWN_MS, appendLog, applyBotResults, isBotDue, isFresh, normalizeBotConfig, pendingGroups, planCatalogSync,
} from '../cloud/botLogic.js';
import { parseDepartmentOptions } from '../cloud/seatPortal.js';

// 以下頁面都是依 yzuCourseBot 的解析方式手寫的合成 HTML，不是學校的真實頁面。
const hidden = (state) => `<input type="hidden" name="__VIEWSTATE" value="${state}"><input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN"><input type="hidden" name="__EVENTVALIDATION" value="EV-${state}">`;
const LOGIN_PAGE = `<form>${hidden('login')}<select id="DPL_SelCosType"><option value="0">請選擇</option><option value="1">加退選</option></select><input name="Txt_User"></form>`;
const BUTTON = 'SelCos,CS354,A,1,F,3,Y,Chinese,CS354,A,3 電腦與網路安全概論';
const LIST_PAGE = `<form>${hidden('list')}<table id="CosListTable"><tr><td><input type="image" name="${BUTTON}"></td></tr><tr><td><input type="image" name="SelCos,EE101,B,1,F,3,Y,Chinese,EE101,B,3 電路學"></td></tr></table></form>`;

describe('選課系統頁面解析', () => {
  it('登入結果分類', () => {
    assert.equal(loginOutcome(`<script>parent.location ='SelCurr.aspx?Culture=zh-tw';</script>`), 'ok');
    assert.equal(loginOutcome('資料庫發生異常'), 'credentials');
    assert.equal(loginOutcome('您未在此階段選課時程之內!請於時程內選課!!'), 'out-of-period');
    assert.equal(loginOutcome('選課系統尚未開放!'), 'closed');
    assert.equal(loginOutcome('<html>驗證碼錯誤</html>'), 'retry');
  });

  it('選課類別取第二個選項', () => {
    assert.equal(selectionType(LOGIN_PAGE), '1');
  });

  it('課程按鈕名稱轉成課號_班別', () => {
    assert.deepEqual(Object.keys(parseCourseButtons(LIST_PAGE)), ['CS354_A', 'EE101_B']);
    assert.equal(parseCourseButtons(LIST_PAGE).CS354_A, BUTTON);
  });

  it('讀出 alert 訊息並分類', () => {
    assert.equal(alertMessage(`<script>alert('加選訊息：CS354 A 加選成功');window.close();</script>`), '加選訊息：CS354 A 加選成功');
    assert.equal(classifySelection('加選訊息：加選成功'), 'selected');
    assert.equal(classifySelection('此課程您已選過'), 'selected');
    assert.equal(classifySelection('Time out, please log on again!'), 'relogin');
    assert.equal(classifySelection('異常登入'), 'abnormal');
    assert.equal(classifySelection('人數已滿'), 'other');
  });

  it('依 charset 解碼 Big5', () => {
    const big5 = Buffer.from([0xa5, 0x5b, 0xbf, 0xef]); // 「加選」
    assert.equal(decodeHtml(big5, 'text/html; charset=big5'), '加選');
  });

  it('查詢頁的系所清單', () => {
    const html = '<select id="DDL_Dept"><option value="">請選擇</option><option value="304">304 資工系</option><option value="901">901 通識</option><option value="304">重複</option></select>';
    assert.deepEqual(parseDepartmentOptions(html), ['304', '901']);
  });
});

describe('選課系統客戶端（模擬 HTTP）', () => {
  function fakeSite(selectAlert = '加選訊息：加選成功') {
    const calls = [];
    const fetchImpl = async (url, init) => {
      const body = init.body ? Object.fromEntries(new URLSearchParams(init.body.toString())) : null;
      calls.push({ url, method: init.method, body, cookie: init.headers.Cookie || '' });
      const html = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'ASP.NET_SessionId=abc; path=/' } });
      if (url.includes('SelRandomImage')) return new Response(Buffer.from([0x89, 0x50]), { status: 200, headers: { 'content-type': 'image/png' } });
      if (url.endsWith('Index.aspx') && init.method === 'GET') return html(LOGIN_PAGE);
      if (url.endsWith('Index.aspx')) return html(`<script>parent.location ='SelCurr.aspx?Culture=zh-tw';</script>`);
      if (url.endsWith('CosList.aspx') && init.method === 'GET') return html(`<form>${hidden('base')}</form>`);
      if (url.endsWith('CosList.aspx')) return html(LIST_PAGE);
      if (url.includes('CurrMainTrans.aspx')) return html(`<script>alert('${selectAlert}');</script>`);
      return new Response('not found', { status: 404 });
    };
    return { calls, fetchImpl };
  }

  it('登入：先取驗證碼，再送出帳密與辨識結果', async () => {
    const site = fakeSite();
    const client = createBotClient({ readCaptcha: () => 'AB12', fetchImpl: site.fetchImpl, throttle: async () => {}, sleep: async () => {} });
    const jar = await client.login({ account: 's1234567', password: 'secret' });
    assert.equal(jar['ASP.NET_SessionId'], 'abc');
    assert.ok(site.calls[0].url.includes('SelRandomImage'));
    const post = site.calls.find((call) => call.method === 'POST');
    assert.equal(post.body.Txt_CheckCode, 'AB12');
    assert.equal(post.body.DPL_SelCosType, '1');
    assert.equal(post.body.__VIEWSTATE, 'login');
  });

  it('加選：模擬點擊課程按鈕後送出加選，選上就略過同組其他課', async () => {
    const site = fakeSite();
    const client = createBotClient({ readCaptcha: () => 'AB12', fetchImpl: site.fetchImpl, throttle: async () => {}, sleep: async () => {} });
    const results = await client.selectCourses({ 'ASP.NET_SessionId': 'abc' }, [
      { id: 'g1', courses: [{ key: 'CS354_A', deptNo: '304' }, { key: 'EE101_B', deptNo: '311' }] },
    ]);
    assert.deepEqual(results.map((r) => [r.key, r.status]), [['CS354_A', 'selected']]);
    const click = site.calls.find((call) => call.body && `${BUTTON}.x` in call.body);
    assert.equal(click.body.__VIEWSTATE, 'list');
    assert.equal(click.body.DPL_DeptName, '304');
    const select = site.calls.find((call) => call.url.includes('CurrMainTrans.aspx'));
    assert.ok(decodeURIComponent(select.url).endsWith(`${BUTTON} ,B,`));
  });

  it('清單找不到的課標成 missing；失敗時繼續試同組下一門', async () => {
    const site = fakeSite('人數已滿');
    const client = createBotClient({ readCaptcha: () => 'AB12', fetchImpl: site.fetchImpl, throttle: async () => {}, sleep: async () => {} });
    const results = await client.selectCourses({}, [{ id: 'g1', courses: [{ key: 'XX999_A', deptNo: '304' }, { key: 'CS354_A', deptNo: '304' }] }]);
    assert.deepEqual(results.map((r) => r.status), ['missing', 'failed']);
  });
});

describe('機器人設定與排程', () => {
  const groups = [{ id: 'g1', courses: [{ key: 'CS354_A', deptNo: '304', name: '網安' }] }];

  it('輪詢間隔至少 5 分鐘、以 5 分鐘為單位', () => {
    assert.equal(BOT_MIN_INTERVAL_MIN, 5);
    assert.throws(() => normalizeBotConfig({ term: '115-2', intervalMin: 1, groups }), { code: 'bot/bad-interval' });
    assert.throws(() => normalizeBotConfig({ term: '115-2', intervalMin: 7, groups }), { code: 'bot/bad-interval' });
    assert.equal(normalizeBotConfig({ term: '115-2', intervalMin: 5, groups }).intervalMin, 5);
  });

  it('拒絕重複或格式錯誤的課程', () => {
    assert.throws(() => normalizeBotConfig({ term: '115-2', intervalMin: 5, groups: [...groups, ...groups] }), { code: 'bot/bad-request' });
    assert.throws(() => normalizeBotConfig({ term: '115-2', intervalMin: 5, groups: [{ courses: [{ key: 'bad', deptNo: '304' }] }] }), { code: 'bot/bad-request' });
  });

  it('isBotDue：啟用、有帳密、不在暫停期間、距上次至少一個間隔', () => {
    const now = new Date('2026-11-23T10:00:00Z');
    const base = { active: true, credentialsSet: true, intervalMin: 5 };
    assert.equal(isBotDue({ ...base, lastRunAt: null }, now), true);
    assert.equal(isBotDue({ ...base, lastRunAt: now.getTime() - 4 * 60_000 }, now), false);
    assert.equal(isBotDue({ ...base, lastRunAt: now.getTime() - 5 * 60_000 }, now), true);
    assert.equal(isBotDue({ ...base, intervalMin: 1, lastRunAt: now.getTime() - 2 * 60_000 }, now), false);
    assert.equal(isBotDue({ ...base, pausedUntil: now.getTime() + 1000 }, now), false);
    assert.equal(isBotDue({ ...base, credentialsSet: false }, now), false);
  });

  it('選上後該組標成完成，其他組繼續', () => {
    const now = new Date('2026-11-23T10:00:00Z');
    const bot = { groups: [{ id: 'g1', courses: [] }, { id: 'g2', courses: [] }], doneGroups: [] };
    const applied = applyBotResults(bot, [{ groupId: 'g1', key: 'CS354_A', status: 'selected', message: '加選訊息：成功' }], now);
    assert.deepEqual(applied.doneGroups, ['g1']);
    assert.equal(applied.status.CS354_A.state, 'selected');
    assert.deepEqual(pendingGroups({ ...bot, doneGroups: applied.doneGroups }).map((g) => g.id), ['g2']);
  });

  it('紀錄只保留最近 30 筆', () => {
    let log = [];
    for (let i = 0; i < 40; i += 1) log = appendLog(log, `line ${i}`, new Date());
    assert.equal(log.length, 30);
    assert.equal(log.at(-1).text, 'line 39');
  });
});

describe('全校人數同步', () => {
  const now = new Date('2026-11-23T10:00:00Z');

  it('同一個系所一分鐘內最多同步一次', () => {
    assert.equal(SEAT_SYNC_COOLDOWN_MS, 60_000);
    assert.equal(isFresh(now.getTime() - 59_000, now), true);
    assert.equal(isFresh(now.getTime() - 60_000, now), false);
    assert.equal(isFresh(0, now), false);
  });

  it('優先系所先查，其餘依最久沒同步排序，略過一分鐘內同步過的', () => {
    const synced = { 301: now.getTime() - 10 * 60_000, 302: now.getTime() - 30_000, 303: now.getTime() - 20 * 60_000 };
    const plan = planCatalogSync({ depts: ['301', '302', '303', '304'], synced, priority: ['301'], now, max: 3 });
    assert.deepEqual(plan, ['301', '304', '303']);
  });

  it('剛同步過的優先系所也要等滿一分鐘', () => {
    const plan = planCatalogSync({ depts: ['301'], synced: { 301: now.getTime() - 5_000 }, priority: ['301'], now });
    assert.deepEqual(plan, []);
  });
});

describe('審查修正：佔位還原與組別輪替', () => {
  it('查詢失敗時還原同步佔位', async () => {
    const { reserveSync } = await import('../cloud/botLogic.js');
    const map = new Map([['115-2|304', 100]]);
    const release = reserveSync(map, '115-2|304', 999);
    assert.equal(map.get('115-2|304'), 999);
    release();
    assert.equal(map.get('115-2|304'), 100);
    const releaseNew = reserveSync(map, '115-2|901', 5);
    releaseNew();
    assert.equal(map.has('115-2|901'), false);
  });

  it('下一輪從沒試到或試到一半的組開始', async () => {
    const { nextResumeGroup, rotateGroups } = await import('../cloud/botLogic.js');
    const groups = [{ id: 'g1', courses: [{}, {}] }, { id: 'g2', courses: [{}] }, { id: 'g3', courses: [{}] }];
    assert.equal(nextResumeGroup(groups, [{ groupId: 'g1', status: 'failed' }]), 'g1');
    assert.equal(nextResumeGroup(groups, [{ groupId: 'g1', status: 'failed' }, { groupId: 'g1', status: 'failed' }]), 'g2');
    assert.equal(nextResumeGroup(groups, groups.map((g) => ({ groupId: g.id, status: 'selected' }))), null);
    assert.deepEqual(rotateGroups(groups, 'g3').map((g) => g.id), ['g3', 'g1', 'g2']);
    assert.deepEqual(rotateGroups(groups, 'gone').map((g) => g.id), ['g1', 'g2', 'g3']);
  });
});
