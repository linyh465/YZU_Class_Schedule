import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildCourseChangeReport, buildCourseMetadata } from '../scripts/courseDataVersioning.js';

test('detects added, removed, and changed courses', () => {
  const previousCourses = [
    { cos_id: 'A001', cos_class: 'A', cos_name: '課程 A', teacher_name: '甲', credit: 2, times: [{ schd_time: '101', room_id: 'R1' }] },
    { cos_id: 'B001', cos_class: 'A', cos_name: '課程 B', teacher_name: '乙', credit: 3, times: [] },
  ];
  const currentCourses = [
    { cos_id: 'A001', cos_class: 'A', cos_name: '課程 A', teacher_name: '丙', credit: 2, times: [{ schd_time: '101', room_id: 'R1' }] },
    { cos_id: 'C001', cos_class: 'A', cos_name: '課程 C', teacher_name: '丁', credit: 1, times: [] },
  ];
  const report = buildCourseChangeReport({ academicYear: '115', semester: '1', previousCourses, currentCourses, comparedTo: 'previous.json' });
  assert.deepEqual(report.summary, { added: 1, updated: 1, removed: 1 });
  const updated = report.changes.find((change) => change.type === 'updated');
  assert.equal(updated.fields.includes('教師'), true);
  assert.deepEqual(updated.details, [{ field: '教師', before: '甲', after: '丙' }]);
  assert.deepEqual(updated.course, {
    id: 'A001_A',
    code: 'A001',
    classCode: 'A',
    name: '課程 A',
    department: '',
  });
});

test('does not report bilingual labels and repeated messages as course changes', () => {
  const previousCourses = [{
    cos_id: 'A001',
    cos_class: 'A',
    cos_name: 'Course A',
    teacher_name: '王老師',
    cos_type_name: 'Required course',
    selection_message: '限本系學生於第一階段選課。限本系學生於第一階段選課。',
  }];
  const currentCourses = [{
    cos_id: 'A001',
    cos_class: 'A',
    cos_name: 'Course A',
    teacher_name: '王老師(Wang)',
    cos_type_name: '系必修',
    selection_message: '限本系學生於第一階段選課。',
  }];

  const report = buildCourseChangeReport({ academicYear: '115', semester: '1', previousCourses, currentCourses });
  assert.deepEqual(report.summary, { added: 0, updated: 0, removed: 0 });
  assert.deepEqual(report.fieldSummary, {});
});

test('keeps every change record when more than 200 courses changed', () => {
  const previousCourses = [{ cos_id: 'KEEP', cos_class: 'A', cos_name: '保留課程' }];
  const currentCourses = [
    ...previousCourses,
    ...Array.from({ length: 205 }, (_, index) => ({
      cos_id: `NEW${String(index).padStart(3, '0')}`,
      cos_class: 'A',
      cos_name: `新增課程 ${index}`,
    })),
  ];
  const report = buildCourseChangeReport({ academicYear: '115', semester: '1', previousCourses, currentCourses });

  assert.equal(report.totalChangeRecords, 205);
  assert.equal(report.changes.length, 205);
  assert.equal(report.truncated, false);
});

test('metadata matches checked-in course data', () => {
  const dataDir = path.resolve('public/data');
  const courses = JSON.parse(fs.readFileSync(path.join(dataDir, 'courses_115_1.json'), 'utf-8'));
  const syllabi = JSON.parse(fs.readFileSync(path.join(dataDir, 'allCourseDetails_115_1.json'), 'utf-8'));
  const checkedInMetadata = JSON.parse(fs.readFileSync(path.join(dataDir, 'course_metadata_115_1.json'), 'utf-8'));
  const currentTerm = JSON.parse(fs.readFileSync(path.join(dataDir, 'current_term.json'), 'utf-8'));
  const metadata = buildCourseMetadata({ academicYear: '115', semester: '1', courses, syllabusCount: Object.keys(syllabi).length });

  assert.equal(courses.length, checkedInMetadata.statistics.courseCount);
  assert.equal(Object.keys(syllabi).length, checkedInMetadata.statistics.syllabusCount);
  assert.equal(metadata.statistics.departmentCount, checkedInMetadata.statistics.departmentCount);
  assert.equal(metadata.statistics.unscheduledCourseCount, checkedInMetadata.statistics.unscheduledCourseCount);
  assert.equal(currentTerm.academicYear, checkedInMetadata.academicYear);
  assert.equal(currentTerm.semester, checkedInMetadata.semester);
  assert.ok(checkedInMetadata.dataVersion);
});
