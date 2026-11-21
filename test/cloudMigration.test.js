import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceBackup, getNewSiteUrl, hasSavedSchedules, mergeWorkspaceBackup, readLocalWorkspaces, validateWorkspaceState } from '../src/lib/workspaceBackup.js';
import { catalogObjectName, parseHead } from '../cloud/catalogStore.js';
import { inspectCatalog } from '../cloud/refreshCatalog.js';

const createTerm = (name, id) => ({
  activeSheetId: 'sheet-default',
  sheets: [{ id: 'sheet-default', name, courses: [{ id }] }],
});

test('backups preserve every term and import without replacing existing schedules', () => {
  const previous = { schemaVersion: 1, workspaces: { '115-2': createTerm('我的課表', 'A100') } };
  const next = createWorkspaceBackup({ schemaVersion: 1, workspaces: {
    '115-2': createTerm('我的課表', 'A200'),
    '115-1': createTerm('舊學期', 'A300'),
  } });
  const storage = { getItem: (key) => key === 'yzu_term_schedules_v1' ? JSON.stringify(previous) : null };
  assert.equal(hasSavedSchedules(readLocalWorkspaces(storage)), true);
  const merged = mergeWorkspaceBackup(previous, validateWorkspaceState(next));
  assert.deepEqual(merged.workspaces['115-2'].sheets.map((sheet) => sheet.courses[0].id), ['A100', 'A200']);
  assert.equal(merged.workspaces['115-1'].sheets[0].courses[0].id, 'A300');
  assert.deepEqual(mergeWorkspaceBackup(merged, validateWorkspaceState(next)), merged);
});

test('migration rejects malformed versions and transports only recognized share fragments', () => {
  assert.throws(() => validateWorkspaceState({ schemaVersion: 2, workspaces: {} }));
  assert.throws(() => validateWorkspaceState({ schemaVersion: 1, workspaces: { '../../bad': createTerm('x', 'A100') } }));
  assert.equal(getNewSiteUrl('#t=115-2&s=sheet~A100_A'), 'https://yzu-class.piyou.me/#t=115-2&s=sheet~A100_A');
  assert.equal(getNewSiteUrl('#https://untrusted.example/'), 'https://yzu-class.piyou.me/');
});

test('catalog gateway accepts only versioned public catalog objects', () => {
  const version = 'e0c6c271-e673-413a-a123-123456789abc';
  assert.equal(catalogObjectName(version, 'courses_115_2.json'), `versions/${version}/courses_115_2.json`);
  assert.throws(() => catalogObjectName(version, '../head.json'));
  assert.throws(() => catalogObjectName('head', 'current_term.json'));
  assert.throws(() => parseHead(JSON.stringify({ schemaVersion: 1, version, files: ['current_term.json'] })));
});

test('catalog data is ready for atomic publication only for its configured current term', async () => {
  const snapshot = await inspectCatalog('public/data', '115', '2');
  assert.ok(snapshot.files.includes('courses_115_2.json'));
  assert.ok(snapshot.courseCount >= 200);
  await assert.rejects(inspectCatalog('public/data', '115', '1'), /unexpected term/);
});
