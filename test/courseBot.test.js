import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  alertMessage, classifySelection, createBotClient, decodeHtml, loginOutcome, parseCourseButtons, selectionType, departmentOptions, departmentBase, siblingDepartments, isDepartmentList, responseHint, parseDropButtons, dropUrl, enrolledKeys,
} from '../cloud/botPortal.js';
import {
  BOT_MIN_INTERVAL_MIN, SEAT_SYNC_COOLDOWN_MS, needsFastTick, tickDue, syncIntervals, appendLog, applyBotResults, isBotDue, isFresh, normalizeBotConfig, pendingGroups, planCatalogSync,
} from '../cloud/botLogic.js';
import { parseDepartmentOptions } from '../cloud/seatPortal.js';

// 以下頁面都是依 yzuCourseBot 的解析方式手寫的合成 HTML，不是學校的真實頁面。
const hidden = (state) => `<input type="hidden" name="__VIEWSTATE" value="${state}"><input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN"><input type="hidden" name="__EVENTVALIDATION" value="EV-${state}">`;
const LOGIN_PAGE = `<form>${hidden('login')}<select id="DPL_SelCosType"><option value="0">請選擇</option><option value="1">加退選</option></select><input name="Txt_User"></form>`;
const BUTTON = 'SelCos,CS354,A,1,F,3,Y,Chinese,CS354,A,3 電腦與網路安全概論';
const LIST_PAGE = `<form>${hidden('list')}<table id="CosListTable"><tr><td><input type="image" name="${BUTTON}"></td></tr><tr><td><input type="image" name="SelCos,EE101,B,1,F,3,Y,Chinese,EE101,B,3 電路學"></td></tr></table></form>`;
const DEPTS = [['304', '304 資工系'], ['311', '311 電機系甲組'], ['312', '312 電機系乙組']];
const deptSelect = (selected = '') => `<select id="DPL_DeptName" name="DPL_DeptName">${DEPTS.map(([value, text]) => `<option value="${value}"${value === selected ? ' selected="selected"' : ''}>${text}</option>`).join('')}</select><select id="DPL_Degree" name="DPL_Degree"><option value="1">一年級</option><option value="6">全部</option></select>`;
/** 課程清單頁：選中的系所、清單裡的課（[課號, 班別]）。 */
const listPage = (dept, courses = [['CS354', 'A'], ['EE101', 'B']]) => `<form>${hidden('list')}${deptSelect(dept)}<table id="CosListTable">${courses.map(([id, cls]) => `<tr><td><input type="image" name="${id === 'CS354' && cls === 'A' ? BUTTON : `SelCos,${id},${cls},1,F,3,Y,Chinese,${id},${cls},3 課`}"></td></tr>`).join('')}</table></form>`;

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
    // 選課系統實際的訊息（2026-11-24）。
    assert.equal(classifySelection('完成加選！'), 'selected');
    assert.equal(classifySelection('此課程本學期已選過!(r)'), 'already');
    assert.equal(classifySelection('此課程僅開放大學部及二技生4至6年級加選!(r)'), 'other');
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
  function fakeSite(selectAlert = '加選訊息：加選成功', { listFor = (dept) => listPage(dept), oneStepFails = false, redirectPost = false } = {}) {
    const calls = [];
    const fetchImpl = async (url, init) => {
      const body = init.body ? Object.fromEntries(new URLSearchParams(init.body.toString())) : null;
      calls.push({ url, method: init.method, body, cookie: init.headers.Cookie || '' });
      const html = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'ASP.NET_SessionId=abc; path=/' } });
      if (url.includes('SelRandomImage')) return new Response(Buffer.from([0x89, 0x50]), { status: 200, headers: { 'content-type': 'image/png' } });
      if (url.endsWith('Index.aspx') && init.method === 'GET') return html(LOGIN_PAGE);
      if (url.endsWith('Index.aspx')) return html(`<script>parent.location ='SelCurr.aspx?Culture=zh-tw';</script>`);
      if (url.includes('SelCurr.aspx')) return html('<frameset></frameset>');
      if (url.endsWith('CosList.aspx') && init.method === 'GET') return html(`<form>${hidden('base')}${deptSelect()}</form>`);
      if (url.endsWith('CosList.aspx')) {
        // 學校在送出表單後轉址（瀏覽器會改用 GET 讀 CosList.aspx?done）。
        if (redirectPost && body.__EVENTTARGET === 'DPL_Degree') return new Response('', { status: 302, headers: { location: 'CosList.aspx?done=' + body.DPL_DeptName } });
        if (oneStepFails && body.__EVENTTARGET === 'DPL_Degree' && !calls.some((call) => call.body?.__EVENTTARGET === 'DPL_DeptName')) return html(`<form>${hidden('x')}${deptSelect('304')}</form>`);
        if (body.__EVENTTARGET === 'DPL_DeptName') return html(`<form>${hidden('step')}${deptSelect(body.DPL_DeptName)}</form>`);
        return html(listFor(body.DPL_DeptName));
      }
      if (url.includes('CosList.aspx?done=')) return html(listFor(url.split('done=')[1]));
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

  const quiet = (site) => createBotClient({ readCaptcha: () => 'AB12', fetchImpl: site.fetchImpl, throttle: async () => {}, sleep: async () => {} });

  it('一次送出系所與年級沒切換到時，改成先切系所、再選年級', async () => {
    const site = fakeSite('加選訊息：加選成功', { oneStepFails: true });
    const results = await quiet(site).selectCourses({}, [{ id: 'g1', courses: [{ key: 'CS354_A', deptNo: '311' }] }]);
    assert.deepEqual(results.map((r) => r.status), ['selected']);
    assert.ok(site.calls.some((call) => call.body?.__EVENTTARGET === 'DPL_DeptName' && call.body.DPL_DeptName === '311'));
  });

  it('送出表單後被轉址時跟著讀新的網址', async () => {
    const site = fakeSite('加選訊息：加選成功', { redirectPost: true });
    const results = await quiet(site).selectCourses({}, [{ id: 'g1', courses: [{ key: 'CS354_A', deptNo: '304' }] }]);
    assert.deepEqual(results.map((r) => r.status), ['selected']);
    assert.ok(site.calls.some((call) => call.url.includes('CosList.aspx?done=304') && call.method === 'GET'));
  });

  it('甲組清單沒有這個班時試同系的乙組，用乙組的頁面按下按鈕', async () => {
    const site = fakeSite('加選訊息：加選成功', { listFor: (dept) => listPage(dept, dept === '312' ? [['EEA232', 'B']] : [['EEA232', 'A']]) });
    const client = quiet(site);
    const checked = await client.checkCourses({}, [{ key: 'EEA232_B', deptNo: '311' }, { key: 'ZZ999_A', deptNo: '311' }]);
    assert.deepEqual(checked.map((r) => [r.key, r.status, r.deptNo]), [['EEA232_B', 'found', '312'], ['ZZ999_A', 'missing', '311']]);
    assert.match(checked[1].message, /311、312/);
    // 只檢查不加選：沒有呼叫加選網址。
    assert.ok(!site.calls.some((call) => call.url.includes('CurrMainTrans.aspx')));
    const results = await client.selectCourses({}, [{ id: 'g1', courses: [{ key: 'EEA232_B', deptNo: '311' }] }]);
    assert.deepEqual(results.map((r) => r.status), ['selected']);
    const click = site.calls.find((call) => call.body && Object.keys(call.body).some((name) => name.startsWith('SelCos,EEA232,B')));
    assert.equal(click.body.DPL_DeptName, '312');
  });

  it('查不到課程清單時，訊息附上學校的回應摘要', async () => {
    const site = fakeSite('加選訊息：加選成功', { listFor: () => '<html><head><title>系統訊息</title></head><script>alert(\'請由正常管道進入\');</script></html>' });
    const results = await quiet(site).selectCourses({}, [{ id: 'g1', courses: [{ key: 'CS354_A', deptNo: '304' }] }]);
    assert.equal(results[0].status, 'missing');
    assert.match(results[0].message, /HTTP 200/);
    assert.match(results[0].message, /請由正常管道進入/);
  });
});

describe('選課系統頁面解析（系所）', () => {
  it('同系的其他組、系所名稱去掉代碼與組別、回應摘要', () => {
    const options = departmentOptions(deptSelect('311'));
    assert.deepEqual(options.map((o) => o.value), ['304', '311', '312']);
    assert.equal(options[1].selected, true);
    assert.equal(departmentBase('311 電機系甲組'), '電機系');
    assert.deepEqual(siblingDepartments(options, '311'), ['312']);
    assert.deepEqual(siblingDepartments(options, '304'), []);
    assert.equal(isDepartmentList(listPage('311'), '311'), true);
    assert.equal(isDepartmentList(listPage('304'), '311'), false);
    assert.equal(isDepartmentList('<html></html>', '311'), false);
    assert.equal(responseHint({ status: 302, body: '', url: 'https://x/CnStdSel/Index.aspx' }), 'HTTP 302 → Index.aspx （空白回應）');
  });
});

describe('機器人設定與排程', () => {
  const groups = [{ id: 'g1', courses: [{ key: 'CS354_A', deptNo: '304', name: '網安' }] }];

  it('輪詢間隔最短 1 分鐘：1–4 分鐘或 5 的倍數', () => {
    assert.equal(BOT_MIN_INTERVAL_MIN, 1);
    assert.equal(normalizeBotConfig({ term: '115-2', intervalMin: 1, groups }).intervalMin, 1);
    assert.throws(() => normalizeBotConfig({ term: '115-2', intervalMin: 0, groups }), { code: 'bot/bad-interval' });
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
    assert.equal(isBotDue({ ...base, intervalMin: 1, lastRunAt: now.getTime() - 2 * 60_000 }, now), true);
    // 沒存間隔的舊資料用 5 分鐘。
    assert.equal(isBotDue({ ...base, intervalMin: undefined, lastRunAt: now.getTime() - 2 * 60_000 }, now), false);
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
    assert.equal(SEAT_SYNC_COOLDOWN_MS, 45_000);
    assert.equal(isFresh(now.getTime() - 44_000, now), true);
    assert.equal(isFresh(now.getTime() - 45_000, now), false);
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

describe('每分鐘排程（最短 1 分鐘）', () => {
  it('沒有人用 5 分鐘以下時，未滿 4.5 分鐘的排程直接略過', () => {
    const now = Date.parse('2026-11-24T10:00:00Z');
    assert.equal(tickDue({ fastTick: false, lastTickMs: now - 60_000 }, now), false);
    assert.equal(tickDue({ fastTick: false, lastTickMs: now - 4.5 * 60_000 }, now), true);
    assert.equal(tickDue({ fastTick: true, lastTickMs: now - 60_000 }, now), true);
    assert.equal(tickDue({}, now), true);
  });

  it('機器人、追蹤或熱門系所設成 5 分鐘以下才需要每分鐘跑', () => {
    assert.equal(needsFastTick({}), false);
    assert.equal(needsFastTick({ bots: [{ active: true, intervalMin: 5 }], watches: [{ courses: [{ intervalMin: 10 }] }] }), false);
    assert.equal(needsFastTick({ bots: [{ active: true, intervalMin: 1 }] }), true);
    assert.equal(needsFastTick({ bots: [{ active: false, intervalMin: 1 }] }), false);
    assert.equal(needsFastTick({ watches: [{ courses: [{ intervalMin: 2 }] }] }), true);
    assert.equal(needsFastTick({ priorityMin: 1 }), true);
    assert.equal(needsFastTick({ priorityMin: 1, windowOpen: false }), false);
  });

  it('熱門系所的同步間隔可設 1–5 分鐘，非選課期間仍是 60 分鐘', () => {
    assert.equal(syncIntervals('open', 15, 1).priorityMin, 1);
    assert.equal(syncIntervals('open', 15).priorityMin, 5);
    assert.equal(syncIntervals('open', 15, 30).priorityMin, 5);
    assert.equal(syncIntervals('closed', 15, 1).priorityMin, 60);
  });
});

describe('退選與換班（先退選舊班、再加選新班，失敗自動加回）', () => {
  const OBSERVED = 'https://isdna1.yzu.edu.tw/CnStdSel/SelCurr/CurrMainTrans.aspx?mSelType=DelCos&mUrl=DelCos,EEA232,A,1,B,1,0,2,O,N,N,Chinese,%E9%9B%BB%E5%AD%90%E9%9B%BB%E8%B7%AF%E5%AF%A6%E9%A9%97%EF%BC%88%E4%BA%8C%EF%BC%89,04,N';

  /**
   * 模擬選課系統（訊息與規則照實測）：同課號已選任一班 →「此課程本學期已選過!(r)」不加選；
   * full 裡的班 →「人數已滿」；其他 →「完成加選！」。退選 →「完成退選！」。
   */
  function swapSite({ full = [], dropWorks = true, enrolled = ['EEA232_A'] } = {}) {
    const state = new Set(enrolled);
    const calls = [];
    const html = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    const table = () => `<form>${hidden('t')}<table id="CosDataListTB"><tr><td>${[...state].map((k) => {
      const [id, cls] = k.split('_');
      return `<a title="退選：${id},${cls},1" onclick="javascript:TmpDelCos('DelCos,${id},${cls},1,B,1,0,2,O,N,N,Chinese,電子電路實驗（二）,04,N')">x</a>${id},${cls} `;
    }).join('')}</td></tr></table><span id="LabT_SelCredit">${state.size}</span></form>`;
    const fetchImpl = async (url, init) => {
      const body = init.body ? Object.fromEntries(new URLSearchParams(init.body.toString())) : null;
      calls.push({ url, method: init.method, body });
      if (url.includes('CosTable.aspx')) return html(table());
      if (url.includes('mSelType=DelCos')) {
        const [, id, cls] = new URL(url).searchParams.get('mUrl').split(',');
        if (dropWorks) state.delete(`${id}_${cls}`);
        return html(`<script>alert('完成退選！');</script>`);
      }
      if (url.includes('mSelType=SelCos')) {
        const [, id, cls] = new URL(url).searchParams.get('mUrl').split(',');
        if ([...state].some((k) => k.startsWith(`${id}_`))) return html(`<script>alert('此課程本學期已選過!(r)');</script>`);
        if (full.includes(`${id}_${cls}`)) return html(`<script>alert('人數已滿');</script>`);
        state.add(`${id}_${cls}`);
        return html(`<script>alert('完成加選！');</script>`);
      }
      if (url.endsWith('CosList.aspx') && init.method === 'GET') return html(`<form>${hidden('base')}${deptSelect()}</form>`);
      if (url.endsWith('CosList.aspx')) return html(listPage(body.DPL_DeptName, [['EEA232', 'A'], ['EEA232', 'B']]));
      return new Response('not found', { status: 404 });
    };
    return { state, calls, client: createBotClient({ readCaptcha: () => 'AB12', fetchImpl, throttle: async () => {}, sleep: async () => {} }) };
  }
  const swap = [{ id: 'g1', courses: [{ key: 'EEA232_B', deptNo: '311', dropKey: 'EEA232_A', dropDeptNo: '311' }] }];
  const only = (key) => [{ id: 'g1', courses: [{ key, deptNo: '311' }] }];

  it('退選按鈕與網址和瀏覽器實際送出的一樣', () => {
    const buttons = parseDropButtons(`<a onclick="javascript:TmpDelCos('DelCos,EEA232,A,1,B,1,0,2,O,N,N,Chinese,電子電路實驗（二）,04,N')">x</a>`);
    assert.deepEqual(Object.keys(buttons), ['EEA232_A']);
    assert.equal(dropUrl(buttons.EEA232_A), OBSERVED);
  });

  it('退選後讀課程清單確認；不在清單裡的課回報 not-enrolled', async () => {
    const site = swapSite();
    assert.equal((await site.client.dropCourse({}, 'EEA232_A')).status, 'dropped');
    assert.equal(site.state.has('EEA232_A'), false);
    assert.equal((await site.client.dropCourse({}, 'EEA232_A')).status, 'not-enrolled');
    const stuck = swapSite({ dropWorks: false });
    assert.equal((await stuck.client.dropCourse({}, 'EEA232_A')).status, 'failed');
  });

  it('換班成功：先退選 A、再加選 B', async () => {
    const site = swapSite();
    const [result] = await site.client.selectCourses({}, swap, { seatState: () => true });
    assert.equal(result.status, 'selected');
    assert.deepEqual(result.dropped, ['EEA232_A']);
    assert.match(result.message, /已先退選 EEA232 A/);
    assert.deepEqual([...site.state], ['EEA232_B']);
    // 先確認找得到 B，才送出退選。
    const firstDrop = site.calls.findIndex((call) => call.url.includes('mSelType=DelCos'));
    const firstList = site.calls.findIndex((call) => call.url.endsWith('CosList.aspx') && call.method === 'POST');
    assert.ok(firstList >= 0 && firstList < firstDrop);
  });

  it('換班時 B 加選失敗：自動把 A 加回，並以課程清單確認', async () => {
    const site = swapSite({ full: ['EEA232_B'] });
    const [result] = await site.client.selectCourses({}, swap, { seatState: () => true });
    assert.equal(result.status, 'failed');
    assert.equal(result.restore, 'restored');
    assert.match(result.message, /已把 EEA232 A 加回/);
    assert.deepEqual([...site.state], ['EEA232_A']);
  });

  it('換班時 B 失敗、A 也加不回來：回報 lost', async () => {
    const site = swapSite({ full: ['EEA232_B', 'EEA232_A'] });
    const [result] = await site.client.selectCourses({}, swap, { seatState: () => true });
    assert.equal(result.status, 'failed');
    assert.equal(result.restore, 'lost');
    assert.match(result.message, /加回 EEA232 A 也失敗/);
  });

  // 以下是 2026-11-24 實測回報的情況。
  it('實測：系統回「完成加選！」就是選上（以前誤報未選上）', async () => {
    const site = swapSite({ enrolled: [] });
    const [result] = await site.client.selectCourses({}, only('EEA232_B'));
    assert.equal(result.status, 'selected');
    assert.equal(result.verified, true);
    assert.match(result.message, /完成加選/);
  });

  it('實測：已有 A 時加選 B，系統回「已選過」= 沒選上（以前誤報選上）', async () => {
    const site = swapSite({ enrolled: ['EEA232_A'] });
    const [result] = await site.client.selectCourses({}, only('EEA232_B'));
    assert.equal(result.status, 'failed');
    assert.equal(result.verified, false);
    assert.match(result.message, /已選了同課號的其他班/);
    assert.deepEqual([...site.state], ['EEA232_A']);
  });

  it('實測：已有 A 時目標是 A，直接算已選上、不送出加選（以前誤報「清單裡找不到」）', async () => {
    const site = swapSite({ enrolled: ['EEA232_A'] });
    const [result] = await site.client.selectCourses({}, only('EEA232_A'));
    assert.equal(result.status, 'selected');
    assert.equal(result.verified, true);
    assert.ok(!site.calls.some((call) => call.url.includes('mSelType=SelCos')));
  });

  it('實測：換班（有 B、要換成 A）退選 B 再加選 A 成功，不會再去加回 B', async () => {
    const site = swapSite({ enrolled: ['EEA232_B'] });
    const [result] = await site.client.selectCourses({}, [{ id: 'g1', courses: [{ key: 'EEA232_A', deptNo: '311', dropKey: 'EEA232_B', dropDeptNo: '311' }] }], { seatState: () => true });
    assert.equal(result.status, 'selected');
    assert.equal(result.restore, undefined);
    assert.match(result.message, /完成加選.*已先退選 EEA232 B/);
    assert.deepEqual([...site.state], ['EEA232_A']);
    assert.equal(site.calls.filter((call) => call.url.includes('mSelType=SelCos')).length, 1);
  });

  it('課程清單的已選課：退選按鈕與課程資訊連結', () => {
    const keys = enrolledKeys(`<a onclick="javascript:TmpDelCos('DelCos,EEA232,B,1,B,1,0,2,O,N,N,Chinese,x,04,N')">x</a><a onclick="javascript:GetCosInfoData('1,MT114,A')">MT114,A</a>`);
    assert.deepEqual([...keys].sort(), ['EEA232_B', 'MT114_A']);
  });

  it('新的班找不到時不退選', async () => {
    const site = swapSite();
    const [result] = await site.client.selectCourses({}, [{ id: 'g1', courses: [{ key: 'EEA232_C', deptNo: '311', dropKey: 'EEA232_A' }] }]);
    assert.equal(result.status, 'missing');
    assert.ok(!site.calls.some((call) => call.url.includes('mSelType=DelCos')));
    assert.deepEqual([...site.state], ['EEA232_A']);
  });

  it('設定：換班的課要格式正確、不能和要加選的課相同', () => {
    const base = { term: '115-2', intervalMin: 5 };
    assert.equal(normalizeBotConfig({ ...base, groups: swap }).groups[0].courses[0].dropKey, 'EEA232_A');
    assert.throws(() => normalizeBotConfig({ ...base, groups: [{ courses: [{ key: 'EEA232_B', deptNo: '311', dropKey: 'EEA232_B' }] }] }), { code: 'bot/bad-request' });
    assert.throws(() => normalizeBotConfig({ ...base, groups: [{ courses: [{ key: 'EEA232_B', deptNo: '311', dropKey: 'bad key' }] }] }), { code: 'bot/bad-request' });
    assert.equal(normalizeBotConfig({ ...base, groups: [{ courses: [{ key: 'EEA232_B', deptNo: '311' }] }] }).groups[0].courses[0].dropKey, undefined);
  });

  it('檢查課程：已選的課與同課號其他班的提醒', async () => {
    const site = swapSite({ enrolled: ['EEA232_A'] });
    const checked = await site.client.checkCourses({}, [{ key: 'EEA232_A', deptNo: '311' }, { key: 'EEA232_B', deptNo: '311' }, { key: 'EEA232_B', deptNo: '311', dropKey: 'EEA232_A' }]);
    assert.deepEqual(checked.map((r) => r.status), ['found', 'missing', 'found']);
    assert.match(checked[0].message, /已在你的選課清單裡/);
    assert.match(checked[1].message, /換班/);
    assert.ok(!site.calls.some((call) => call.url.includes('mSelType=')));
  });
});
