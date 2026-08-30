import assert from 'node:assert/strict';
import test from 'node:test';
import { BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, createScheduleBackup, parseScheduleBackup } from '../src/lib/scheduleBackup.js';

const sheets = [{
  id: 'sheet-main',
  name: '主要課表',
  courses: [{ id: 'CS101_A', baseId: 'CS101', classCode: 'A', name: '程式設計', times: [101] }],
}];

test('creates a versioned backup that can be restored', () => {
  const backup = createScheduleBackup(sheets, { academicYear: '115', semester: '1' });
  assert.equal(backup.format, BACKUP_FORMAT);
  assert.equal(backup.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(backup.academicYear, '115');
  assert.deepEqual(parseScheduleBackup(backup).sheets, sheets);
});

test('keeps legacy single-schedule backups importable', () => {
  const imported = parseScheduleBackup(sheets[0].courses);
  assert.equal(imported.legacy, true);
  assert.equal(imported.sheets[0].courses.length, 1);
});

test('rejects malformed backup payloads', () => {
  assert.throws(() => parseScheduleBackup({ format: BACKUP_FORMAT, schemaVersion: 999, sheets }));
  assert.throws(() => parseScheduleBackup([{ name: '沒有課程欄位' }]));
});
