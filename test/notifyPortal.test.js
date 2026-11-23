import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NOTIFY_KINDS, allowedNotifyKinds, normalizeNotifyPrefs, wantsEmail } from '../shared/notifyKinds.js';
import { WATCH_HISTORY_LIMIT, appendWatchHistory, watchListChanges } from '../cloud/seatLogic.js';
import { composeMail, createMailer, isEmailAddress } from '../cloud/mailer.js';
import { parsePortalCourses } from '../src/new001/model.js';

describe('email 通知種類與權限', () => {
  it('沒有權限的種類不出現', () => {
    // 選課截止提醒（F3）所有人都可以設定。
    assert.deepEqual(allowedNotifyKinds({}, false), ['deadline']);
    assert.deepEqual(allowedNotifyKinds({ seatQuery: true }, false), ['watchError', 'loginOk', 'loginFail', 'deadline']);
    assert.deepEqual(allowedNotifyKinds({ seatQuery: true, notify: true, courseBot: true }, false),
      ['seatOpen', 'watchError', 'loginOk', 'loginFail', 'botSelected', 'botFailed', 'deadline']);
    assert.deepEqual(allowedNotifyKinds({}, true), NOTIFY_KINDS.map(({ key }) => key));
  });

  it('預設值與使用者設定', () => {
    const prefs = normalizeNotifyPrefs(null);
    assert.equal(prefs.enabled, true);
    assert.equal(prefs.kinds.seatOpen, true);
    assert.equal(prefs.kinds.syncOk, false);
    const allowed = ['seatOpen', 'loginOk'];
    assert.equal(wantsEmail(null, 'seatOpen', allowed), true);
    assert.equal(wantsEmail({ kinds: { seatOpen: false } }, 'seatOpen', allowed), false);
    assert.equal(wantsEmail({ enabled: false }, 'seatOpen', allowed), false);
    assert.equal(wantsEmail(null, 'botSelected', allowed), false);
    assert.equal(normalizeNotifyPrefs({ kinds: { seatOpen: 'yes' } }).kinds.seatOpen, true);
  });
});

describe('寄信', () => {
  it('信件主旨與結尾', () => {
    const mail = composeMail({ subject: '測試', text: '內容' });
    assert.equal(mail.subject, '［YZU Classes］測試');
    assert.match(mail.text, /^內容\n/);
    assert.match(mail.text, /通知設定/);
  });

  it('沒有設定 SMTP 時停用；地址不正確不寄', async () => {
    assert.equal(createMailer({ url: '' }).enabled, false);
    const sent = [];
    const mailer = createMailer({ transport: { sendMail: async (mail) => { sent.push(mail); } } });
    assert.equal(mailer.enabled, true);
    assert.equal(await mailer.send({ to: 'not-an-email', subject: 'x', text: 'y' }), false);
    assert.equal(await mailer.send({ to: 'someone@example.test', subject: 'x', text: 'y' }), true);
    assert.equal(sent[0].from, 'YZU Classes <yzu_class@piyou.me>');
    assert.equal(isEmailAddress('a@b.c'), true);
    const failing = createMailer({ transport: { sendMail: async () => { throw new Error('smtp down'); } } });
    assert.equal(await failing.send({ to: 'someone@example.test', subject: 'x', text: 'y' }), false);
  });
});

describe('追蹤歷史', () => {
  it('新的在前、有上限', () => {
    const at = new Date('2026-11-23T08:00:00Z');
    const first = appendWatchHistory([], [{ type: 'start', key: 'CS354_A', name: '網路安全' }, { type: 'loginOk' }], at);
    assert.deepEqual(first.map((item) => item.type), ['loginOk', 'start']);
    let long = first;
    for (let i = 0; i < 80; i += 1) long = appendWatchHistory(long, { type: 'notified', key: 'CS354_A' }, at);
    assert.equal(long.length, WATCH_HISTORY_LIMIT);
  });

  it('比對新舊清單產生開始／停止紀錄', () => {
    const changes = watchListChanges(
      [{ key: 'A1_A', name: '甲', intervalMin: 10 }, { key: 'B1_A', name: '乙', intervalMin: 10 }],
      [{ key: 'B1_A', name: '乙', intervalMin: 10 }, { key: 'C1_A', name: '丙', intervalMin: 15 }],
    );
    assert.deepEqual(changes.map(({ type, key }) => `${type}:${key}`), ['start:C1_A', 'stop:A1_A']);
  });
});

describe('匯入 Portal 課表', () => {
  const catalog = [
    { cos_id: 'CS354', cos_class: 'A' }, { cos_id: 'CS354', cos_class: 'B' },
    { cos_id: 'EG014', cos_class: 'A' }, { cos_id: 'EE101A', cos_class: 'A' },
    { cos_id: 'IM200', cos_class: 'A1' }, { cos_id: 'IM200', cos_class: 'B' },
  ];
  it('認得各種寫法的課號與班別', () => {
    const { found, ambiguous } = parsePortalCourses('CS354 B 電腦網路\nEG014 AI程式\n300,EE101AA\n<td>IM200A1</td>', catalog);
    assert.deepEqual(found.map((course) => `${course.cos_id}_${course.cos_class}`), ['CS354_B', 'EG014_A', 'EE101A_A', 'IM200_A1']);
    assert.deepEqual(ambiguous, []);
  });

  it('多個班別又沒寫班別時列為無法判斷', () => {
    const { found, ambiguous } = parsePortalCourses('CS354 電腦網路', catalog);
    assert.equal(found.length, 0);
    assert.deepEqual(ambiguous, ['CS354']);
  });
});
