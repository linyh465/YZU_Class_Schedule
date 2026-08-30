import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSelectionMessage, parseCourseMessages } from '../scripts/crawl_course_messages.js';

test('normalizes official selection-message text', () => {
  assert.equal(normalizeSelectionMessage(' 選課訊息： 英語授課。  '), '英語授課。');
  assert.equal(normalizeSelectionMessage('選課訊息: 第一階段優先。'), '第一階段優先。');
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
