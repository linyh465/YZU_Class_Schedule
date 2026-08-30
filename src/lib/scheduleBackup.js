export const BACKUP_FORMAT = 'yzu-class-schedule';
export const BACKUP_SCHEMA_VERSION = 1;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCourse(value) {
  if (!isObject(value)) return false;
  return Boolean(value.id || value.baseId || value.cos_id);
}

function isSheet(value) {
  return isObject(value)
    && typeof value.name === 'string'
    && Array.isArray(value.courses)
    && value.courses.every(isCourse);
}

export function createScheduleBackup(sheets, { academicYear, semester } = {}) {
  if (!Array.isArray(sheets) || !sheets.every(isSheet)) {
    throw new Error('無法建立備份：工作表資料格式無效。');
  }

  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    academicYear: String(academicYear || ''),
    semester: String(semester || ''),
    sheets,
  };
}

export function parseScheduleBackup(payload) {
  // 相容舊版：單一課表陣列或工作表陣列。
  if (Array.isArray(payload)) {
    if (payload.length === 0) return { sheets: [], legacy: true };

    if (payload[0]?.courses !== undefined) {
      if (!payload.every(isSheet)) throw new Error('工作表資料格式無效。');
      return { sheets: payload, legacy: true };
    }

    if (!payload.every(isCourse)) throw new Error('課程資料格式無效。');
    return {
      sheets: [{ id: `sheet-import-${Date.now()}`, name: '匯入的課表', courses: payload }],
      legacy: true,
    };
  }

  if (!isObject(payload) || payload.format !== BACKUP_FORMAT) {
    throw new Error('不是本系統支援的備份格式。');
  }

  if (payload.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new Error(`不支援的備份版本（v${payload.schemaVersion}）。`);
  }

  if (!Array.isArray(payload.sheets) || !payload.sheets.every(isSheet)) {
    throw new Error('備份中的工作表資料格式無效。');
  }

  return {
    sheets: payload.sheets,
    legacy: false,
    academicYear: payload.academicYear,
    semester: payload.semester,
    exportedAt: payload.exportedAt,
  };
}
