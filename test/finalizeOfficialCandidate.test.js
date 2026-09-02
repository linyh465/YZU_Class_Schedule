import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEnglishCourseName } from '../scripts/finalize_official_candidate.js';

test('reads the official English course name from the English syllabus', () => {
  const html = `
    <div id="Cos_info">
      <table>
        <tr><th>Department</th><th>Course Code</th><th>Credit</th><th>Course Name</th></tr>
        <tr><td>Engineering</td><td>DE114</td><td>1</td><td>Fundamentals of AI Programming Lab. (I)</td></tr>
      </table>
    </div>`;

  assert.equal(parseEnglishCourseName(html), 'Fundamentals of AI Programming Lab. (I)');
});
