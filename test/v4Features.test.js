import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { courseColorVars } from '../src/new001/colors.js';
import { calendarEvents } from '../src/new001/googleCalendar.js';
import { ratingId, shortcutAction, summarizeRatings } from '../src/new001/insights.js';
import { LANGS, STRINGS, baseLang, translator } from '../src/new001/i18n.js';
import { MORE_STRINGS } from '../src/new001/i18nMore.js';

const course = { cos_id: 'CS354', cos_class: 'A', cos_cname: '網路安全', cos_name: 'Network Security', teacher_name: '王老師', credit: '3', times: [{ schd_time: '101', room_id: '1101' }, { schd_time: '102', room_id: '1101' }] };

describe('F10 課表配色', () => {
  it('只接受 #RRGGBB，產生三組變數', () => {
    const vars = courseColorVars({ req: '#123456', ele: 'red', ge: '#ABCDEF' });
    assert.deepEqual(Object.keys(vars).sort(), ['--geBg', '--geInk', '--geLine', '--reqBg', '--reqInk', '--reqLine']);
    assert.match(vars['--reqInk'], /#123456/);
  });
});

describe('F11 Google 日曆', () => {
  it('每段連續節次一個活動，每週重複 18 週並排除假日', () => {
    const [event, ...rest] = calendarEvents([course], { academicYear: '115', semester: '2' }, new Date('2027-02-22T00:00:00+08:00'), ['2027-03-01', '2027-03-03']);
    assert.equal(rest.length, 0);
    assert.equal(event.start.dateTime.slice(0, 10), '2027-02-22');
    assert.equal(event.start.timeZone, 'Asia/Taipei');
    assert.equal(event.recurrence[0], 'RRULE:FREQ=WEEKLY;COUNT=18');
    assert.match(event.recurrence[1], /^EXDATE;TZID=Asia\/Taipei:20270301T\d{6}$/);
    assert.equal(event.extendedProperties.private.yzuClass, '115-2');
    assert.equal(event.location, '1101');
  });
});

describe('F13 課程評價', () => {
  it('平均與標籤統計，忽略不合法的分數', () => {
    const summary = summarizeRatings([{ score: 5, tags: ['interesting'] }, { score: 3, tags: ['interesting', 'loadHeavy', 'bogus'] }, { score: 9 }]);
    assert.equal(summary.count, 2);
    assert.equal(summary.average, 4);
    assert.deepEqual(summary.tags, { interesting: 2, loadHeavy: 1 });
    assert.equal(ratingId(course), 'CS354_A');
  });
});

describe('F16 快捷鍵', () => {
  const target = { closest: () => null };
  it('輸入框或有修飾鍵時不觸發', () => {
    assert.equal(shortcutAction({ key: '/', target }), 'search');
    assert.equal(shortcutAction({ key: 'N', target }), 'newSheet');
    assert.equal(shortcutAction({ key: 'p', ctrlKey: true, target }), null);
    assert.equal(shortcutAction({ key: 'p', target: { closest: () => ({}) } }), null);
    assert.equal(shortcutAction({ key: 'x', target }), null);
  });
});

describe('F19 多語系', () => {
  it('十種語言，沒翻的文字用英文，課程內容用英文', () => {
    assert.deepEqual(LANGS, ['zh', 'en', 'ja', 'vi', 'hi', 'th', 'de', 'fr', 'fil', 'id']);
    for (const code of Object.keys(MORE_STRINGS)) {
      assert.ok(Object.keys(MORE_STRINGS[code]).length >= 120, code);
      assert.equal(baseLang(code), 'en');
      assert.equal(translator(code)('portalConfirmTitle'), STRINGS.en.portalConfirmTitle);
    }
    assert.equal(translator('ja')('navSearch'), '検索');
    assert.equal(translator('de')('navSchedule'), 'Stundenplan');
    assert.equal(baseLang('zh'), 'zh');
    // 每種語言都翻了相同的一組鍵。
    const keys = Object.keys(MORE_STRINGS.ja).sort().join();
    for (const code of Object.keys(MORE_STRINGS)) assert.equal(Object.keys(MORE_STRINGS[code]).sort().join(), keys, code);
  });
});
