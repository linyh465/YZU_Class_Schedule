import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { courseKey } from '../scripts/courseDataVersioning.js';
import { formatDepartmentName, hasKnownDepartmentCode } from '../scripts/departmentNames.js';

test('formats current department names with the 114-2 code and abbreviation catalog', () => {
  assert.equal(formatDepartmentName('302', '機械工程學系學士班'), '302 機械系');
  assert.equal(formatDepartmentName('331', '電機工程學系碩士班'), '331 電機碩甲組');
  assert.equal(formatDepartmentName('A11', '護理學系學士班'), 'A11 護理系');
});

test('keeps a code-prefixed fallback for a new department', () => {
  assert.equal(formatDepartmentName('999', '新設學系'), '999 新設學系');
  assert.equal(formatDepartmentName('999', '999 新設學系'), '999 新設學系');
  assert.equal(hasKnownDepartmentCode('999'), false);
});

test('checked-in 115-1 courses and syllabi use the 114-2 department labels', () => {
  const dataDir = path.resolve('public/data');
  const referenceCourses = JSON.parse(fs.readFileSync(path.join(dataDir, 'courses_114_2.json'), 'utf8'));
  const courses = JSON.parse(fs.readFileSync(path.join(dataDir, 'courses_115_1.json'), 'utf8'));
  const syllabi = JSON.parse(fs.readFileSync(path.join(dataDir, 'allCourseDetails_115_1.json'), 'utf8'));
  const referenceNames = new Map(referenceCourses.map((course) => [course.dept_no, course.dept_name_s]));

  for (const course of courses) {
    assert.equal(course.dept_name_s, referenceNames.get(course.dept_no));
    assert.equal(syllabi[courseKey(course)]?.deptClass, `${course.dept_name_s} ${course.degree}年級`);
  }
});
