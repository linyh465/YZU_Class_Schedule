import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NATIONAL_DEFENSE_COURSE_IDS,
  isNationalDefenseCourse,
} from '../src/lib/courseWarnings.js';

test('recognizes every national-defense course from catalog records', () => {
  for (const courseId of NATIONAL_DEFENSE_COURSE_IDS) {
    assert.equal(isNationalDefenseCourse({ cos_id: courseId }), true, courseId);
  }
});

test('recognizes scheduled and composite national-defense course identifiers', () => {
  assert.equal(isNationalDefenseCourse({ baseId: 'mt115' }), true);
  assert.equal(isNationalDefenseCourse({ id: 'MT110_A' }), true);
});

test('does not warn for unrelated or similarly prefixed courses', () => {
  assert.equal(isNationalDefenseCourse({ baseId: 'MT113' }), false);
  assert.equal(isNationalDefenseCourse({ id: 'MT1100_A' }), false);
  assert.equal(isNationalDefenseCourse({ baseId: 'EEA110' }), false);
  assert.equal(isNationalDefenseCourse(null), false);
});
