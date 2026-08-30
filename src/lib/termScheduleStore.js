export const TERM_SCHEDULES_STORAGE_KEY = 'yzu_term_schedules_v1';
export const LEGACY_SHEETS_STORAGE_KEY = 'yzu_new_schedules_sheets_v2';
export const LEGACY_SCHEDULE_STORAGE_KEY = 'yzu_new_schedule';
export const TERM_SCHEDULES_SCHEMA_VERSION = 1;
export const DEFAULT_TERM = { academicYear: '115', semester: '1' };

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCourse(value) {
  return isObject(value) && Boolean(value.id || value.baseId || value.cos_id);
}

function isSheet(value) {
  return isObject(value)
    && typeof value.name === 'string'
    && Array.isArray(value.courses)
    && value.courses.every(isCourse);
}

function safeParse(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function isValidTerm(term) {
  return Boolean(term)
    && /^\d{3}$/.test(String(term.academicYear))
    && /^[1-3]$/.test(String(term.semester));
}

export function normalizeTerm(term, fallback = DEFAULT_TERM) {
  const candidate = isValidTerm(term) ? term : fallback;
  return {
    academicYear: String(candidate.academicYear),
    semester: String(candidate.semester),
  };
}

export function termKey(term) {
  const normalized = normalizeTerm(term);
  return `${normalized.academicYear}-${normalized.semester}`;
}

export function createEmptyWorkspace() {
  return {
    activeSheetId: 'sheet-default',
    sheets: [{ id: 'sheet-default', name: '主要課表', courses: [] }],
  };
}

function normalizeWorkspace(workspace) {
  if (!isObject(workspace) || !Array.isArray(workspace.sheets) || !workspace.sheets.every(isSheet)) {
    return createEmptyWorkspace();
  }

  const sheets = workspace.sheets;
  if (sheets.length === 0) return createEmptyWorkspace();
  const activeSheetId = sheets.some((sheet) => sheet.id === workspace.activeSheetId)
    ? workspace.activeSheetId
    : sheets[0].id;
  return { sheets, activeSheetId };
}

export function createTermScheduleState(workspaces = {}) {
  const normalizedWorkspaces = {};
  if (isObject(workspaces)) {
    Object.entries(workspaces).forEach(([key, workspace]) => {
      if (/^\d{3}-[1-3]$/.test(key)) {
        normalizedWorkspaces[key] = normalizeWorkspace(workspace);
      }
    });
  }

  return {
    schemaVersion: TERM_SCHEDULES_SCHEMA_VERSION,
    workspaces: normalizedWorkspaces,
  };
}

export function getWorkspace(state, term) {
  const key = termKey(term);
  const workspace = state?.workspaces?.[key];
  return normalizeWorkspace(workspace);
}

export function updateWorkspace(state, term, updater) {
  const key = termKey(term);
  const currentWorkspace = getWorkspace(state, term);
  const nextWorkspace = normalizeWorkspace(
    typeof updater === 'function' ? updater(currentWorkspace) : updater,
  );
  return createTermScheduleState({
    ...(state?.workspaces || {}),
    [key]: nextWorkspace,
  });
}

function stateFromLegacySheets(legacySheets, fallbackTerm) {
  if (!Array.isArray(legacySheets) || !legacySheets.every(isSheet) || legacySheets.length === 0) {
    return null;
  }
  return createTermScheduleState({
    [termKey(fallbackTerm)]: {
      sheets: legacySheets,
      activeSheetId: legacySheets[0].id,
    },
  });
}

export function loadTermScheduleState({
  storedValue,
  legacySheetsValue,
  legacyScheduleValue,
  fallbackTerm = DEFAULT_TERM,
} = {}) {
  const stored = safeParse(storedValue);
  if (isObject(stored) && stored.schemaVersion === TERM_SCHEDULES_SCHEMA_VERSION && isObject(stored.workspaces)) {
    return { state: createTermScheduleState(stored.workspaces), migrated: false };
  }

  const legacySheets = stateFromLegacySheets(safeParse(legacySheetsValue), fallbackTerm);
  if (legacySheets) return { state: legacySheets, migrated: true };

  const legacySchedule = safeParse(legacyScheduleValue);
  if (Array.isArray(legacySchedule) && legacySchedule.every(isCourse)) {
    return {
      state: createTermScheduleState({
        [termKey(fallbackTerm)]: {
          sheets: [{ id: 'sheet-default', name: '主要課表', courses: legacySchedule }],
          activeSheetId: 'sheet-default',
        },
      }),
      migrated: true,
    };
  }

  return { state: createTermScheduleState(), migrated: false };
}
