import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TERM,
  createTermScheduleState,
  getWorkspace,
  loadTermScheduleState,
  termKey,
  updateWorkspace,
} from '../src/lib/termScheduleStore.js';

const course = { id: 'CS101_A', baseId: 'CS101', classCode: 'A', name: '程式設計', times: [101] };
const legacySheets = [{ id: 'sheet-115', name: '115-1 主要課表', courses: [course] }];

test('migrates existing multi-sheet schedules into 115-1 only', () => {
  const { state, migrated } = loadTermScheduleState({
    legacySheetsValue: JSON.stringify(legacySheets),
  });

  assert.equal(migrated, true);
  assert.deepEqual(getWorkspace(state, DEFAULT_TERM).sheets, legacySheets);
  assert.equal(getWorkspace(state, { academicYear: '115', semester: '2' }).sheets[0].courses.length, 0);
  assert.deepEqual(getWorkspace(state, { academicYear: '114', semester: '1' }).sheets, [{
    id: 'sheet-default', name: '主要課表', courses: [],
  }]);
});

test('migrates the older single-schedule storage into 115-1 only', () => {
  const { state, migrated } = loadTermScheduleState({
    legacyScheduleValue: JSON.stringify([course]),
  });

  assert.equal(migrated, true);
  assert.deepEqual(getWorkspace(state, DEFAULT_TERM).sheets[0].courses, [course]);
  assert.equal(getWorkspace(state, { academicYear: '115', semester: '2' }).sheets[0].courses.length, 0);
  assert.equal(getWorkspace(state, { academicYear: '114', semester: '2' }).sheets[0].courses.length, 0);
});

test('updates exactly one term workspace without mixing other terms', () => {
  const initial = createTermScheduleState({
    '115-1': { activeSheetId: 'sheet-115', sheets: legacySheets },
    '114-1': { activeSheetId: 'sheet-114', sheets: [{ id: 'sheet-114', name: '114-1', courses: [] }] },
  });
  const updated = updateWorkspace(initial, { academicYear: '114', semester: '1' }, (workspace) => ({
    ...workspace,
    sheets: [{ ...workspace.sheets[0], courses: [course] }],
  }));

  assert.equal(termKey({ academicYear: '114', semester: '1' }), '114-1');
  assert.equal(getWorkspace(updated, { academicYear: '114', semester: '1' }).sheets[0].courses.length, 1);
  assert.deepEqual(getWorkspace(updated, DEFAULT_TERM).sheets, legacySheets);
});

test('uses a persisted term store without attempting legacy migration', () => {
  const persisted = createTermScheduleState({
    '114-2': { activeSheetId: 'sheet-114-2', sheets: [{ id: 'sheet-114-2', name: '114-2', courses: [course] }] },
  });
  const { state, migrated } = loadTermScheduleState({
    storedValue: JSON.stringify(persisted),
    legacySheetsValue: JSON.stringify(legacySheets),
  });

  assert.equal(migrated, false);
  assert.equal(getWorkspace(state, { academicYear: '114', semester: '2' }).sheets[0].courses.length, 1);
  assert.equal(getWorkspace(state, DEFAULT_TERM).sheets[0].courses.length, 0);
});
