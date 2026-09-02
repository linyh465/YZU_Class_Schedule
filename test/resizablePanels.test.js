import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_COURSE_PANE_WIDTH,
  MIN_COURSE_PANE_WIDTH,
  MIN_TIMETABLE_PANE_WIDTH,
  PANE_DIVIDER_WIDTH,
  clampCoursePaneWidth,
} from '../src/lib/resizablePanels.js';

test('keeps a requested course-pane width inside both usable limits', () => {
  const containerWidth = 1200;
  const maximumWidth = containerWidth - MIN_TIMETABLE_PANE_WIDTH - PANE_DIVIDER_WIDTH;

  assert.equal(clampCoursePaneWidth(100, containerWidth), MIN_COURSE_PANE_WIDTH);
  assert.equal(clampCoursePaneWidth(540, containerWidth), 540);
  assert.equal(clampCoursePaneWidth(1100, containerWidth), maximumWidth);
});

test('falls back safely when layout measurements are unavailable', () => {
  assert.equal(clampCoursePaneWidth(undefined, 1200), DEFAULT_COURSE_PANE_WIDTH);
  assert.equal(clampCoursePaneWidth(420, 0), 420);
});
