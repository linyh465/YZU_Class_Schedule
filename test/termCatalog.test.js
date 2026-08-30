import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAvailableTermCatalog } from '../scripts/termCatalog.js';

test('builds the term catalog from every available course file', () => {
  const catalog = buildAvailableTermCatalog({
    existingCatalog: {
      defaultTerm: { academicYear: '115', semester: '1' },
      terms: [{ academicYear: '115', semester: '1', label: '115-1' }],
    },
    courseFileNames: [
      'courses_114_1.json',
      'courses_114_2.json',
      'courses_115_1.json',
      'course_metadata_115_1.json',
    ],
    defaultTerm: { academicYear: '115', semester: '1' },
  });

  assert.deepEqual(catalog.defaultTerm, { academicYear: '115', semester: '1' });
  assert.deepEqual(catalog.terms, [
    { academicYear: '115', semester: '1', label: '115-1' },
    { academicYear: '114', semester: '2', label: '114-2' },
    { academicYear: '114', semester: '1', label: '114-1' },
  ]);
});
