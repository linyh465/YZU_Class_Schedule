import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { createCaptchaReader, decodeImage, trimImage } from '../cloud/captchaOcr.js';
import { listPayload } from '../cloud/botPortal.js';
import { captchaFromCookies } from '../cloud/seatPortal.js';
import {
  OFF_PERIOD_SYNC_MIN, applyBotResults, boardUnchanged, formatBotFailure, planCatalogSync, seatSignature, shouldKeepAlive, syncIntervals, tickMetric,
} from '../cloud/botLogic.js';
import { parseCustomTags, summarizeRatings } from '../src/new001/insights.js';

describe('驗證碼：圖片後面接了整頁 HTML', () => {
  const buffer = fs.readFileSync(new URL('./fixtures/isdna1-captcha-with-html.png', import.meta.url));
  it('切掉 IEND 之後的資料再解碼', () => {
    assert.ok(buffer.includes(Buffer.from('</html>')));
    const trimmed = trimImage(buffer);
    assert.ok(trimmed.length < buffer.length);
    assert.equal(trimmed.subarray(-8, -4).toString('ascii'), 'IEND');
    const image = decodeImage(buffer);
    assert.deepEqual([image.width, image.height], [60, 20]);
  });
  it('辨識結果與圖片相同（OFUQ）', () => {
    assert.equal(createCaptchaReader()(buffer), 'OFUQ');
  });
});

describe('選課機器人', () => {
  it('課程清單表單帶上所有隱藏欄位與下拉選單，年級沒有「全部」時用第一個', () => {
    const html = `<form><input type="hidden" name="__VIEWSTATE" value="v1"><input type="hidden" name="Hid_SchTime" value="x">
      <select name="DPL_DeptName" id="DPL_DeptName"><option value="300" selected>300</option><option value="311">311</option></select>
      <select name="DPL_Degree" id="DPL_Degree"><option value="1">一</option><option value="2">二</option></select>
      <select name="DPL_Other"><option value="a">a</option><option value="b" selected>b</option></select></form>`;
    const { base, depts } = listPayload(html, '311');
    assert.deepEqual(depts, ['300', '311']);
    assert.equal(base.__VIEWSTATE, 'v1');
    assert.equal(base.Hid_SchTime, 'x');
    assert.equal(base.DPL_DeptName, '311');
    assert.equal(base.DPL_Degree, '1');
    assert.equal(base.DPL_Other, 'b');
    assert.equal(base.__EVENTTARGET, 'DPL_Degree');
    assert.equal(listPayload(html.replace('<option value="1">', '<option value="6">'), '311').base.DPL_Degree, '6');
  });
  it('失敗訊息改變時才通知', () => {
    const now = new Date('2026-11-24T04:00:00Z');
    const first = applyBotResults({}, [{ groupId: 'g1', key: 'FC003_R', status: 'failed', message: '選課訊息：無法選擇' }], now);
    assert.equal(first.failedChanged.length, 1);
    const again = applyBotResults({ status: first.status }, [{ groupId: 'g1', key: 'FC003_R', status: 'failed', message: '選課訊息：無法選擇' }], now);
    assert.equal(again.failedChanged.length, 0);
    const changed = applyBotResults({ status: first.status }, [{ groupId: 'g1', key: 'FC003_R', status: 'failed', message: '人數已滿' }], now);
    assert.equal(changed.failedChanged.length, 1);
    // 排程重複同樣的失敗：不通知；儲存設定後（failureNotices 清空）或手動「立即執行」：通知。
    const repeat = applyBotResults({ status: first.status, failureNotices: first.failureNotices }, [{ groupId: 'g1', key: 'FC003_R', status: 'failed', message: '選課訊息：無法選擇' }], now);
    assert.equal(repeat.failedChanged.length, 0);
    const afterSave = applyBotResults({ status: first.status, failureNotices: {} }, [{ groupId: 'g1', key: 'FC003_R', status: 'failed', message: '選課訊息：無法選擇' }], now);
    assert.equal(afterSave.failedChanged.length, 1);
    const manual = applyBotResults({ status: first.status, failureNotices: first.failureNotices }, [{ groupId: 'g1', key: 'FC003_R', status: 'failed', message: '選課訊息：無法選擇' }], now, { force: true });
    assert.equal(manual.failedChanged.length, 1);
    assert.match(formatBotFailure({ key: 'FC003_R', message: '人數已滿' }, { name: '經典選讀' }, '115-2'), /經典選讀.*FC003 R.*未選上[\s\S]*人數已滿/);
  });
});

describe('降載方案 S1、S2、S4、S6', () => {
  const now = new Date('2026-11-24T04:00:00Z');
  it('S1／S2：熱門系所 5 分鐘、其他至少 15 分鐘；非選課期間全部 60 分鐘', () => {
    assert.deepEqual(syncIntervals('open', 5), { priorityMin: 5, othersMin: 15, offPeriod: false });
    assert.deepEqual(syncIntervals('open', 30), { priorityMin: 5, othersMin: 30, offPeriod: false });
    assert.equal(syncIntervals('closed', 5).othersMin, OFF_PERIOD_SYNC_MIN);
    const synced = { 304: now.getTime() - 6 * 60_000, 311: now.getTime() - 6 * 60_000, 901: now.getTime() - 20 * 60_000 };
    const plan = planCatalogSync({ depts: ['304', '311', '901'], synced, priority: ['304'], now, priorityStaleMs: 5 * 60_000, othersStaleMs: 15 * 60_000 });
    assert.deepEqual(plan, ['304', '901']);
  });
  it('S4：只替有在追蹤或 24 小時內用過的人保持登入', () => {
    assert.equal(shouldKeepAlive({ isAdmin: true }, now), true);
    assert.equal(shouldKeepAlive({ watchingCourses: 2 }, now), true);
    assert.equal(shouldKeepAlive({ lastSeenMs: now.getTime() - 3_600_000 }, now), true);
    assert.equal(shouldKeepAlive({ lastSeenMs: now.getTime() - 30 * 3_600_000 }, now), false);
  });
  it('S6：人數沒變且 30 分鐘內寫過就略過', () => {
    const seats = { CS354_A: { enrolled: 10, limit: 50 } };
    const previous = { at: now.getTime() - 60_000, signature: seatSignature(seats) };
    assert.equal(boardUnchanged(previous, seats, now.getTime()), true);
    assert.equal(boardUnchanged(previous, { CS354_A: { enrolled: 11, limit: 50 } }, now.getTime()), false);
    assert.equal(boardUnchanged({ ...previous, at: now.getTime() - 31 * 60_000 }, seats, now.getTime()), false);
  });
  it('每輪的運行紀錄', () => {
    const metric = tickMetric({ catalogDepts: 4, watchDepts: 1, kept: 2, bots: 1, notified: 3, durationMs: 1234.6 }, now.getTime());
    assert.equal(metric.r, 4 * 3 + 1 * 3 + 2 + 6);
    assert.equal(metric.d, 1235);
    assert.equal(metric.t, Math.round(now.getTime() / 1000));
  });
});

describe('課程評論與自訂標籤', () => {
  it('自訂標籤去重、限 3 個、每個 12 字', () => {
    assert.deepEqual(parseCustomTags('#好過、作業多, 好過  老師很好 超級無敵長的標籤名稱一二三四'), ['好過', '作業多', '老師很好']);
  });
  it('評論依時間排序，自訂標籤計數', () => {
    const summary = summarizeRatings([
      { uid: 'a', score: 4, comment: ' 不錯 ', custom: ['好過'], at: 1 },
      { uid: 'b', score: 2, comment: '', custom: ['好過', '作業多'], at: 2 },
      { uid: 'c', score: 5, comment: '推', at: 3 },
    ]);
    assert.deepEqual(summary.custom, { 好過: 2, 作業多: 1 });
    assert.deepEqual(summary.comments.map((item) => item.uid), ['c', 'a']);
    assert.equal(summary.comments[1].comment, '不錯');
  });
});

describe('匯入：新增為新的工作表（R43）', () => {
  it('新的 id，名稱重複時加上編號，原本的保留', async () => {
    const { appendSheets } = await import('../src/new001/model.js');
    const list = [{ id: 's1', name: '主修', courses: [] }];
    const result = appendSheets(list, [{ id: 's1', name: '主修', courses: [1] }, { id: 's2', name: '主修', courses: [] }, { id: 'x', name: '通識', courses: [] }], 42);
    assert.deepEqual(result.map((sheet) => sheet.name), ['主修', '主修 (2)', '主修 (3)', '通識']);
    assert.deepEqual(result.slice(1).map((sheet) => sheet.id), ['sheet-import-42-0', 'sheet-import-42-1', 'sheet-import-42-2']);
    assert.equal(result[0], list[0]);
  });
});

describe('餘額查詢登入：驗證碼自動帶入', () => {
  it('讀 CheckCode cookie（大小寫不拘），格式不對或沒有時回傳空字串', () => {
    assert.equal(captchaFromCookies({ 'ASP.NET_SessionId': 'x', CheckCode: 'A1B2' }), 'A1B2');
    assert.equal(captchaFromCookies({ checkcode: ' 7Q9Z ' }), '7Q9Z');
    assert.equal(captchaFromCookies({ CheckCode: 'bad code!' }), '');
    assert.equal(captchaFromCookies({}), '');
  });
});
