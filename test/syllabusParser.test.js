import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import * as cheerio from 'cheerio';
import { parseSyllabusHtml } from '../scripts/syllabusParser.js';
import { parseTeacherLinks } from '../scripts/crawl_course_messages.js';

const html = fs.readFileSync(new URL('./fixtures/syllabus-sample.html', import.meta.url), 'utf8');

describe('課綱頁解析（全部重抓用）', () => {
  const parsed = parseSyllabusHtml(html);

  it('每位授課教師的辦公室、電話、Email 與 Office hour', () => {
    assert.deepEqual(parsed.contacts, [
      { name: 'Test Teacher', office: 'R1234', phone: '03-463-8800 Ext. 1234', email: 'teacher@saturn.yzu.edu.tw', hours: 'Monday 10:00-12:00' },
      { name: 'Second Teacher', office: '', phone: '', email: 'second@saturn.yzu.edu.tw', hours: '' },
    ]);
  });

  it('課程目標、先修、大綱（中英分開，Office hour 的表格不算）', () => {
    assert.deepEqual(parsed.info.objective, { zh: '學會\n測試。', en: 'Learn testing.' });
    assert.deepEqual(parsed.info.prerequisite, { zh: '無', en: 'None' });
    assert.deepEqual(parsed.info.outline, { zh: '1.單元一\n2.單元二' });
  });

  it('指定用書：只保留圖書館網域的連結並改成 https', () => {
    assert.deepEqual(parsed.books, [
      { type: 'Textbook', lang: 'English', kind: 'Book', title: 'Testing 101', link: 'https://lib.yzu.edu.tw/ajaxYZlib/Search/Holding.aspx?BiblioSNo=1' },
      { type: 'Reference', lang: '中文', kind: 'Book', title: '壞連結', link: '' },
    ]);
  });

  it('每週進度、成績計算與開課班級沿用原本的欄位', () => {
    assert.equal(parsed.deptClass, '測試學系 1年級');
    assert.deepEqual(parsed.schedule, [{ week: '1', content: '導論' }, { week: '2', content: '' }]);
    assert.deepEqual(parsed.fixedGrading, [{ no: '1', item: '作業成績', midtermWeight: '20%', finalWeight: '30%' }]);
    assert.deepEqual(parsed.customGrading, []);
  });

  it('沒設定 Office hour 時聯絡方式是空的', () => {
    const empty = parseSyllabusHtml('<div id="Office_hour">本授課教師未設定 Office HourThis teacher did not setup his/her office hour</div><table id="Table8"><tr><td>1</td><td>Reference Book</td><td>中文</td><td>Book</td><td>無</td><td></td></tr></table>');
    assert.deepEqual(empty.contacts, []);
    assert.deepEqual(empty.books, []);
  });

  it('課程清單上的教師介紹頁連結（只留元智網域，逗號串接的網址取第一個）', () => {
    const $ = cheerio.load('<table><tr><td id="t"><a href="https://eea.ee.yzu.edu.tw/teacher_detail/a">王老師(WANG)</a>、<a href="https://eea.ee.yzu.edu.tw/b,https://x.example/c">李老師()</a><a href="https://evil.example/">壞</a></td></tr></table>');
    assert.deepEqual(parseTeacherLinks($, $('#t')), [
      { name: '王老師', url: 'https://eea.ee.yzu.edu.tw/teacher_detail/a' },
      { name: '李老師', url: 'https://eea.ee.yzu.edu.tw/b' },
    ]);
  });
});
