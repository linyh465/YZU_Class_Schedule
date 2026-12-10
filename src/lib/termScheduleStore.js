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

/** 自訂行程（打工、社團）：每個學期最多幾筆。 */
export const MAX_EVENTS = 20;

/**
 * 自訂行程整理成固定格式：[{ id, name, slots: [時段代碼], note }]。
 * 時段代碼 101–613（週一第 1 節到週六第 13 節）；名稱 30 字、備註 60 字；格式不對的項目直接略過。
 */
export function normalizeEvents(events) {
  if (!Array.isArray(events)) return [];
  const seen = new Set();
  const result = [];
  for (const event of events) {
    if (!isObject(event)) continue;
    const id = String(event.id || '');
    const name = String(event.name || '').trim().slice(0, 30);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || seen.has(id) || !name) continue;
    const slots = [...new Set((Array.isArray(event.slots) ? event.slots : [])
      .map((code) => Number.parseInt(code, 10))
      .filter((code) => Number.isInteger(code) && code >= 101 && code <= 613 && code % 100 >= 1 && code % 100 <= 13))]
      .sort((a, b) => a - b);
    if (!slots.length) continue;
    seen.add(id);
    result.push({ id, name, slots, note: String(event.note || '').trim().slice(0, 60) });
    if (result.length >= MAX_EVENTS) break;
  }
  return result;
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
  // 自訂行程只在有內容時才寫入，沒有用到的人資料格式和以前完全相同。
  const events = normalizeEvents(workspace.events);
  return events.length ? { sheets, activeSheetId, events } : { sheets, activeSheetId };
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
  const updated = typeof updater === 'function' ? updater(currentWorkspace) : updater;
  // 只改工作表的呼叫（包括舊版介面）不會帶 events：沿用原本的自訂行程，不會被意外清掉。
  // 要清空自訂行程請明確傳 events: []。
  const nextWorkspace = normalizeWorkspace(
    isObject(updated) && !('events' in updated) && currentWorkspace.events
      ? { ...updated, events: currentWorkspace.events }
      : updated,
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
