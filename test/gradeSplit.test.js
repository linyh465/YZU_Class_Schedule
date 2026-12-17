// 1.9.5：公告爬蟲辨識分年級開放（「首日僅大四…」），拆成 selection-N-senior 與 selection-N(-all) 兩個時程。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractRegistration, parseAnnouncementHtml, proposeRegistration } from '../cloud/announceLogic.js';
import { laterOpeningInWindow, selectionWindows } from '../cloud/botLogic.js';
import { normalizeRegistration } from '../shared/registrationSchema.js';
import { REGISTRATION_115_2 } from '../shared/registrationInfo.js';

const byId = (extracted) => Object.fromEntries(extracted.dates.map(({ line: _line, ...item }) => [item.id, item]));

describe('公告擷取：分年級開放的選課階段', () => {
  it('同一行：「首日僅開放大四…，大三以下自 12/18 12:00 起」', () => {
    const dates = byId(extractRegistration('115學年度第2學期選課時間表\n第二階段：115/12/17(四)12:00 ~ 115/12/23(三)12:00，首日僅開放大四、大五、延修生、研究所及研修生，大三以下自12/18(五)12:00起'));
    assert.deepEqual(dates['selection-2-senior'], { id: 'selection-2-senior', title: '第二階段優先選課開放', startDate: '2026-12-17', startTime: '12:00', audience: '首日僅開放大四、大五、延修生、研究所及研修生。' });
    assert.deepEqual(dates['selection-2-all'], { id: 'selection-2-all', title: '第二階段全校選課', startDate: '2026-12-18', startTime: '12:00', endDate: '2026-12-23', endTime: '12:00', audience: '大三以下自 12/18 12:00 起加入。' });
  });

  it('說明寫在下一行（公告表格或附註），也不會被誤當成「選課清單確認」等其他時程', () => {
    const text = parseAnnouncementHtml(`<article><h1>115學年度第2學期選課時間</h1>
      <p>第二階段全校選課 115/12/17(四)中午12:00 至 115/12/23(三)中午12:00</p>
      <p>※首日（12/17）僅開放大四、大五、延修生、研究所及研修生選課，同步確認選課清單；大三以下學生於12/18(五)12:00起開始選課。</p>
      <p>第三階段加退選 116/2/18 12:00 ~ 116/3/2 12:00 首日僅大四、大五、延修生、研究所及研修生</p>
      <p>選課清單確認截止：116/3/16 16:00</p></article>`, 'https://www.yzu.edu.tw/').text;
    const dates = byId(extractRegistration(text));
    assert.equal(dates['selection-2-senior'].startDate, '2026-12-17');
    assert.deepEqual([dates['selection-2-all'].startDate, dates['selection-2-all'].startTime, dates['selection-2-all'].endDate], ['2026-12-18', '12:00', '2026-12-23']);
    // 第三階段沒寫大三以下何時開始：依「首日」推算隔天，並提醒管理員核對。
    assert.equal(dates['selection-3-senior'].startDate, '2027-02-18');
    assert.equal(dates['selection-3-all'].startDate, '2027-02-19');
    assert.match(dates['selection-3-all'].audience, /依「首日」推算/);
    assert.equal(dates.confirmation.startDate, '2027-03-16', '附註裡的「確認選課清單」不會搶走確認截止日');
  });

  it('兩行分開寫（各自標明年級）', () => {
    const dates = byId(extractRegistration('115學年度第2學期\n第二階段（大四、大五、延修生、研究所）：12/17(四) 12:00 ~ 12/23(三) 12:00\n第二階段（大三以下）：12/18(五) 12:00 ~ 12/23(三) 12:00'));
    assert.equal(dates['selection-2-senior'].startDate, '2026-12-17');
    assert.deepEqual([dates['selection-2-all'].startDate, dates['selection-2-all'].endDate], ['2026-12-18', '2026-12-23']);
  });

  it('沒有分年級（或只是順帶提到研究生）：維持原本的單一時程', () => {
    let dates = byId(extractRegistration('115學年度第2學期\n第一階段選課：115/11/19(四)中午12:00 至 115/11/25(三)中午12:00'));
    assert.deepEqual(Object.keys(dates), ['selection-1']);
    dates = byId(extractRegistration('115學年度第2學期\n第三階段加退選：2/19 12:00 ~ 3/2 12:00，研究生請另洽研究所辦公室'));
    assert.deepEqual(Object.keys(dates), ['selection-3-all']);
    assert.equal(dates['selection-3-all'].startDate, '2027-02-19');
    assert.equal(dates['selection-3-all'].audience, undefined);
  });

  it('待審核版本：舊資料沒有分年級時新增「優先選課開放」、全校選課改從隔天開始；選課機器人看得到大三以下較晚開放', () => {
    // 模擬舊資料把第二階段整段寫成 12/17 開始、沒有 senior 時程（爬蟲以前的結果）。
    const old = normalizeRegistration({
      ...REGISTRATION_115_2,
      events: REGISTRATION_115_2.events
        .filter((event) => event.id !== 'selection-2-senior')
        .map((event) => (event.id === 'selection-2-all' ? { ...event, startDate: '2026-12-17', audience: '全校學生。' } : event)),
    });
    assert.equal(laterOpeningInWindow(old, new Date('2026-12-17T05:00:00Z')), null, '舊資料：機器人以為全校都已開放');
    const extracted = extractRegistration('115學年度第2學期\n第二階段：115/12/17(四)12:00 ~ 115/12/23(三)12:00，首日僅開放大四、大五、延修生、研究所及研修生，大三以下自12/18(五)12:00起');
    const { data, changed } = proposeRegistration(old, extracted, { term: '115-2', sourceUrl: 'https://www.yzu.edu.tw/admin/aa/news/2', sourceTitle: '選課時間' });
    assert.deepEqual(changed.sort(), ['selection-2-all', 'selection-2-senior']);
    const all = data.events.find((event) => event.id === 'selection-2-all');
    assert.equal(all.startDate, '2026-12-18');
    assert.equal(all.audience, '大三以下自 12/18 12:00 起加入。', '舊說明沒寫年級時改用擷取到的說明');
    assert.equal(data.events.find((event) => event.id === 'selection-2-senior').source, 'crawl1');
    // 機器人邏輯（未修改）：12/17 13:00 在第二階段時段內，大三以下要等到 12/18 12:00。
    const window = selectionWindows(data).find((item) => item.phase === 2);
    assert.equal(window.start, Date.parse('2026-12-17T04:00:00Z'));
    assert.equal(laterOpeningInWindow(data, new Date('2026-12-17T05:00:00Z')), Date.parse('2026-12-18T04:00:00Z'));
  });

  it('既有時程的年級說明（內建或管理員寫的）保留原文', () => {
    const extracted = extractRegistration('115學年度第2學期\n第二階段：115/12/17(四)12:00 ~ 115/12/23(三)12:00，首日僅開放大四、大五、延修生、研究所及研修生，大三以下自12/18(五)12:00起');
    const { data, changed } = proposeRegistration(normalizeRegistration(REGISTRATION_115_2), extracted, { term: '115-2' });
    assert.deepEqual(changed.sort(), ['selection-2-all', 'selection-2-senior']);
    const builtin = Object.fromEntries(REGISTRATION_115_2.events.map((event) => [event.id, event]));
    for (const id of ['selection-2-all', 'selection-2-senior']) {
      const event = data.events.find((item) => item.id === id);
      assert.equal(event.audience, builtin[id].audience);
      assert.equal(event.startDate, builtin[id].startDate);
    }
  });
});
