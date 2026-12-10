import {
  createTermScheduleState,
  loadTermScheduleState,
  LEGACY_SCHEDULE_STORAGE_KEY,
  LEGACY_SHEETS_STORAGE_KEY,
  TERM_SCHEDULES_STORAGE_KEY,
} from './termScheduleStore.js';

export const WORKSPACE_BACKUP_FORMAT = 'yzu-class-schedule-workspaces';
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string';

export function validateWorkspaceState(value) {
  if (value?.schemaVersion !== 1 || !isObject(value.workspaces)) {
    throw new Error('備份中的學期資料格式無效。');
  }
  for (const [term, workspace] of Object.entries(value.workspaces)) {
    if (!/^\d{3}-[1-3]$/.test(term) || !Array.isArray(workspace?.sheets) || workspace.sheets.length === 0) {
      throw new Error('備份中的學期或工作表格式無效。');
    }
    const sheetIds = new Set();
    workspace.sheets.forEach((sheet, index) => {
      if (!isObject(sheet) || !isText(sheet.name) || !Array.isArray(sheet.courses)) {
        throw new Error('備份中的工作表格式無效。');
      }
      const id = sheet.id ?? `sheet-legacy-${index + 1}`;
      if (!isText(id) || !id || sheetIds.has(id) || !sheet.courses.every((course) => (
        isObject(course) && [course.id, course.baseId, course.cos_id].some((key) => isText(key) && key)
      ))) {
        throw new Error('備份中的工作表識別碼或課程格式無效。');
      }
      sheetIds.add(id);
    });
  }
  return createTermScheduleState(Object.fromEntries(Object.entries(value.workspaces).map(([term, workspace]) => [
    term,
    {
      activeSheetId: workspace.activeSheetId,
      sheets: workspace.sheets.map((sheet, index) => ({
        id: sheet.id ?? `sheet-legacy-${index + 1}`,
        name: sheet.name,
        courses: sheet.courses,
      })),
      // 自訂行程由 createTermScheduleState 檢查格式。
      events: workspace.events,
    },
  ])));
}

export function hasSavedSchedules(state) {
  return Object.values(state.workspaces).some(({ sheets }) => (
    sheets.length > 1 || sheets.some(({ name, courses }) => name !== '主要課表' || courses.length > 0)
  ));
}

export function readLocalWorkspaces(storage) {
  const storedValue = storage.getItem(TERM_SCHEDULES_STORAGE_KEY);
  const legacySheetsValue = storage.getItem(LEGACY_SHEETS_STORAGE_KEY);
  const legacyScheduleValue = storage.getItem(LEGACY_SCHEDULE_STORAGE_KEY);
  const classicScheduleValue = storage.getItem('yzu_mySchedule');
  if (storedValue !== null) {
    return validateWorkspaceState(JSON.parse(storedValue));
  }
  return validateWorkspaceState(loadTermScheduleState({
    legacySheetsValue,
    legacyScheduleValue: legacyScheduleValue ?? classicScheduleValue,
  }).state);
}

export function createWorkspaceBackup(state) {
  return {
    format: WORKSPACE_BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    ...validateWorkspaceState(state),
  };
}

export function mergeWorkspaceBackup(current, incoming) {
  const workspaces = { ...current.workspaces };
  for (const [term, workspace] of Object.entries(incoming.workspaces)) {
    const existing = workspaces[term];
    if (!existing || !hasSavedSchedules({ workspaces: { [term]: existing } })) {
      workspaces[term] = workspace;
      continue;
    }

    const sheets = [...existing.sheets];
    for (const sheet of workspace.sheets) {
      if (sheets.some((candidate) => candidate.name === sheet.name && (
        JSON.stringify(candidate.courses) === JSON.stringify(sheet.courses)
      ))) continue;
      sheets.push(sheets.some((candidate) => candidate.id === sheet.id)
        ? { ...sheet, id: `sheet-import-${crypto.randomUUID()}` }
        : sheet);
    }
    const ids = new Set((existing.events || []).map((event) => event.id));
    const events = [...(existing.events || []), ...(workspace.events || []).filter((event) => !ids.has(event.id))];
    workspaces[term] = { ...existing, sheets, ...(events.length ? { events } : {}) };
  }
  return createTermScheduleState(workspaces);
}

export function downloadWorkspaceBackup(state) {
  const content = JSON.stringify(createWorkspaceBackup(state), null, 2) + '\n';
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '元智排課-所有學期備份.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function getNewSiteUrl(hash) {
  const target = new URL('https://yzu-class.piyou.me/');
  if (hash.length <= 16_384 && /^#(?:(?:t=\d{3}-[1-3]&)?s=|share=)/.test(hash)) {
    target.hash = hash;
  }
  return target.href;
}
