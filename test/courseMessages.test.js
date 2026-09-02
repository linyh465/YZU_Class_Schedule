import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeSelectionMessage,
  normalizeTeacherName,
  parseCourseMessages,
  parseOfficialCredit,
  parseOfficialCourses,
} from '../scripts/crawl_course_messages.js';

test('normalizes official selection-message text', () => {
  assert.equal(normalizeSelectionMessage(' 選課訊息： 英語授課。  '), '英語授課。');
  assert.equal(normalizeSelectionMessage('選課訊息: 第一階段優先。'), '第一階段優先。');
  assert.equal(
    normalizeSelectionMessage('選課訊息： 不納入畢業總學分。不納入畢業總學分。'),
    '不納入畢業總學分。',
  );
});

test('normalizes repeated and concatenated official teacher names', () => {
  assert.equal(
    normalizeTeacherName('莎哈(Sahel Solemanifard)(Sahel Solemanifard)、黃怡錚()'),
    '莎哈(Sahel Solemanifard)、黃怡錚',
  );
  assert.equal(
    normalizeTeacherName('詹德蘭(VAITHEESHWARI RAJENDRAN(VAITHEESHWARI RAJENDRAN)'),
    '詹德蘭(VAITHEESHWARI RAJENDRAN)',
  );
  assert.equal(
    normalizeTeacherName('王仁甫(Jen Fu, Wang)羅天一(TAIN-YI, LUOR)'),
    '王仁甫(Jen Fu, Wang)、羅天一(TAIN-YI, LUOR)',
  );
});

test('parses only direct course rows and their following message rows', () => {
  const html = `
    <table>
      <tr><td><table><tr><td>EEA244 A</td></tr></table></td></tr>
      <tr class="record1"><td>1</td><td>EEA244 A</td><td>電機工程</td><td>數位信號處理</td><td>選修</td><td>102</td><td>教師</td></tr>
      <tr class="record2"><td colspan="7">選課訊息： 英語授課。第三階段開放外系選課。</td></tr>
      <tr class="record1"><td>2</td><td>EEA301 A</td><td>電機工程</td><td>電子學</td><td>選修</td><td>103</td><td>教師</td></tr>
      <tr><td colspan="7">SDG18</td></tr>
    </table>`;
  const result = parseCourseMessages(html);

  assert.equal(result.messages.get('EEA244_A'), '英語授課。第三階段開放外系選課。');
  assert.equal(result.messages.has('EEA301_A'), false);
  assert.deepEqual(result.missingMessageRows, ['EEA301_A']);
});

test('parses authoritative course, teacher, time, room, type, and message fields', () => {
  const html = `
    <table id="Table1">
      <tr class="title_line"><td>序號</td><td>課號班別</td><td>開課系級</td><td>課程名稱</td><td>選別</td><td>時間,教室</td><td>授課教師</td></tr>
      <tr class="record2">
        <td rowspan="2">1</td>
        <td><a href="./Cos_Plan.aspx?y=115&s=1&id=EEA121&c=A">EEA121 A</a></td>
        <td>電機工程學系學士班 1年級</td>
        <td><a>普通物理（一）</a><a> (Syllabus)</a><br>General Physics(I)<br><font>*英語授課</font></td>
        <td><span>系必修</span></td>
        <td><span>409 ,70206<br>410 ,70206</span></td>
        <td><a>莎哈(Sahel Solemanifard)(Sahel Solemanifard)</a><a>黃怡錚()</a></td>
      </tr>
      <tr class="record2"><td colspan="7">選課訊息： 英語授課。1A 配班。</td></tr>
    </table>`;

  const [course] = parseOfficialCourses(html, {
    departmentValue: '311',
    departmentName: '電機系甲組',
  });

  assert.equal(course.cos_id, 'EEA121');
  assert.equal(course.cos_class, 'A');
  assert.equal(course.cos_cname, '普通物理（一）');
  assert.equal(course.cos_name, 'General Physics(I)');
  assert.equal(course.teacher_name, '莎哈(Sahel Solemanifard)、黃怡錚');
  assert.equal(course.cos_type_name, '系必修');
  assert.equal(course.dept_no, '311');
  assert.equal(course.dept_name_s, '311 電機系甲組');
  assert.equal(course.degree, '1');
  assert.deepEqual(course.times, [
    { schd_time: '409', room_id: '70206' },
    { schd_time: '410', room_id: '70206' },
  ]);
  assert.equal(course.selection_message, '英語授課。1A 配班。');
});

test('reads credit from the official syllabus table', () => {
  const html = `
    <div id="Cos_info">
      <table>
        <tr><th>課號</th><th>班別</th><th>學分</th><th>授課教師</th></tr>
        <tr><td>EEA120</td><td>A</td><td>3</td><td>王老師</td></tr>
      </table>
    </div>`;

  assert.equal(parseOfficialCredit(html), '3');
});
