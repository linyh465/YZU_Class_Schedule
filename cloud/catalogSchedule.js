// cloud/catalogSchedule.js
// 全校課程與課綱的定期抓取（管理員在 /admin「資料排程」設定）。純邏輯，不碰網路，方便測試。
// 實際抓取由兩個 Cloud Run Job 執行（cloud/refreshCatalog.js），yzu-seats 的排程每輪判斷要不要觸發。

export const CATALOG_JOBS = Object.freeze({ courses: 'yzu-catalog-refresh', syllabi: 'yzu-syllabus-refresh' });
export const CATALOG_JOB_KINDS = Object.keys(CATALOG_JOBS);

/** 選課期間抓全校課程的間隔（小時）。一次完整抓取約 45 分鐘，所以最短 2 小時。 */
export const OPEN_HOUR_CHOICES = [2, 3, 4, 6, 8, 12, 24];
/** 非選課期間的間隔（小時）：1 天到 30 天。 */
export const CLOSED_HOUR_CHOICES = [24, 48, 72, 168, 336, 720];
/** 課綱重抓的間隔（天）。 */
export const SYLLABUS_DAY_CHOICES = [1, 2, 3, 7, 14, 30];
export const OVERRIDE_MODES = ['auto', 'open', 'closed'];

/** 一次執行大約要多久（分鐘）：這段時間內不再觸發另一個工作，避免同時對學校送兩批請求。 */
export const BUSY_MIN = Object.freeze({ courses: 80, syllabi: 80 });

export const CATALOG_DEFAULTS = Object.freeze({
  paused: false,
  openHours: 6,
  closedHours: 168,
  syllabusDays: 3,
  syllabusInClosed: false,
  override: 'auto',
  overrideUntil: null,
});

const fail = (code, message) => Object.assign(new Error(message), { code });
export const toMs = (value) => {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value) || 0;
  return Number(value) || 0;
};

/** 讀出的設定補上預設值；不合法的值用預設。 */
export function normalizeCatalogSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const pick = (value, choices, fallback) => (choices.includes(Number(value)) ? Number(value) : fallback);
  return {
    paused: source.paused === true,
    openHours: pick(source.openHours, OPEN_HOUR_CHOICES, CATALOG_DEFAULTS.openHours),
    closedHours: pick(source.closedHours, CLOSED_HOUR_CHOICES, CATALOG_DEFAULTS.closedHours),
    syllabusDays: pick(source.syllabusDays, SYLLABUS_DAY_CHOICES, CATALOG_DEFAULTS.syllabusDays),
    syllabusInClosed: source.syllabusInClosed === true,
    override: OVERRIDE_MODES.includes(source.override) ? source.override : 'auto',
    overrideUntil: toMs(source.overrideUntil) || null,
  };
}

/**
 * 驗證管理員送來的設定（POST /api/seats/admin/catalog，action=save）。
 * overrideUntil：ISO 字串或 null（null＝不限截止）。
 */
export function validateCatalogSettings(body, now = new Date()) {
  const s = body?.settings;
  if (!s || typeof s !== 'object') throw fail('admin/bad-request', '缺少設定。');
  if (typeof s.paused !== 'boolean' || typeof s.syllabusInClosed !== 'boolean') throw fail('admin/bad-request', '設定格式錯誤。');
  if (!OPEN_HOUR_CHOICES.includes(s.openHours)) throw fail('admin/bad-interval', '選課期間的間隔不支援。');
  if (!CLOSED_HOUR_CHOICES.includes(s.closedHours)) throw fail('admin/bad-interval', '非選課期間的間隔不支援。');
  if (!SYLLABUS_DAY_CHOICES.includes(s.syllabusDays)) throw fail('admin/bad-interval', '課綱的間隔不支援。');
  if (!OVERRIDE_MODES.includes(s.override)) throw fail('admin/bad-request', '模式不支援。');
  let overrideUntil = null;
  if (s.override !== 'auto' && s.overrideUntil) {
    const date = new Date(s.overrideUntil);
    if (Number.isNaN(date.getTime())) throw fail('admin/bad-until', '結束時間格式錯誤。');
    if (date <= now) throw fail('admin/bad-until', '結束時間必須晚於現在。');
    if (date.getTime() - now.getTime() > 180 * 86_400_000) throw fail('admin/bad-until', '結束時間最多 180 天後。');
    overrideUntil = date;
  }
  return { paused: s.paused, openHours: s.openHours, closedHours: s.closedHours, syllabusDays: s.syllabusDays, syllabusInClosed: s.syllabusInClosed, override: s.override, overrideUntil };
}

/** 目前用哪一套間隔：管理員強制的模式（未過期）優先，否則依選課時程。 */
export function effectiveMode(settings, windowOpen, now = Date.now()) {
  const forced = settings.override !== 'auto' && (!settings.overrideUntil || settings.overrideUntil > now);
  if (forced) return settings.override;
  return windowOpen ? 'open' : 'closed';
}

/** 某個工作是否還在執行（以觸發時間＋預估時間判斷；Cloud Run 回報的狀態優先）。 */
export function isBusy(state, kind, now = Date.now()) {
  const job = state?.[kind] || {};
  if (job.running === true && now - toMs(job.triggeredAt) < 3 * 3_600_000) return true;
  if (job.running === false && toMs(job.checkedAt) >= toMs(job.triggeredAt)) return false;
  return now - toMs(job.triggeredAt) < BUSY_MIN[kind] * 60_000;
}

/**
 * 這一輪要觸發哪個工作（最多一個）：回傳 'courses'、'syllabi' 或 null。
 * - 暫停時只處理管理員按的「立即抓取」。
 * - 任一工作執行中時不觸發另一個（不同時對學校送兩批請求）。
 * - 非選課期間預設不重抓課綱（syllabusInClosed 開啟才抓）。
 */
export function nextCatalogJob(settings, state, { now = Date.now(), windowOpen = false } = {}) {
  const busy = CATALOG_JOB_KINDS.some((kind) => isBusy(state, kind, now));
  if (busy) return null;
  for (const kind of CATALOG_JOB_KINDS) if (state?.[kind]?.requested) return kind;
  if (settings.paused) return null;
  // 上次觸發失敗（例如權限或網路）：等一段時間再試，不每輪重試。
  if (toMs(state?.blockedUntil) > now) return null;
  const mode = effectiveMode(settings, windowOpen, now);
  const courseEvery = (mode === 'open' ? settings.openHours : settings.closedHours) * 3_600_000;
  // 從未由排程觸發過時，以目前發布的資料時間為準（避免部署後立刻全量重抓）。
  const lastCourses = Math.max(toMs(state?.courses?.triggeredAt), toMs(state?.publishedAt));
  if (now - lastCourses >= courseEvery - 60_000) return 'courses';
  if (mode === 'open' || settings.syllabusInClosed) {
    const lastSyllabi = Math.max(toMs(state?.syllabi?.triggeredAt), toMs(state?.syllabusFullRefreshAt));
    if (now - lastSyllabi >= settings.syllabusDays * 86_400_000 - 60_000) return 'syllabi';
  }
  return null;
}

/** 下次預計觸發的時間（毫秒）；暫停時為 null。給管理員頁面顯示。 */
export function nextCatalogRuns(settings, state, { now = Date.now(), windowOpen = false } = {}) {
  if (settings.paused) return { courses: null, syllabi: null };
  const mode = effectiveMode(settings, windowOpen, now);
  const courseEvery = (mode === 'open' ? settings.openHours : settings.closedHours) * 3_600_000;
  const lastCourses = Math.max(toMs(state?.courses?.triggeredAt), toMs(state?.publishedAt));
  const lastSyllabi = Math.max(toMs(state?.syllabi?.triggeredAt), toMs(state?.syllabusFullRefreshAt));
  return {
    mode,
    courses: Math.max(now, lastCourses + courseEvery),
    syllabi: mode === 'open' || settings.syllabusInClosed ? Math.max(now, lastSyllabi + settings.syllabusDays * 86_400_000) : null,
  };
}

/** Cloud Run 執行紀錄（executions.list 的一筆）整理成管理員頁面用的摘要。 */
export function summarizeExecution(execution) {
  if (!execution || typeof execution !== 'object') return null;
  const succeeded = Number(execution.succeededCount) || 0;
  const failed = Number(execution.failedCount) || 0;
  const running = Number(execution.runningCount) || 0;
  const done = Boolean(execution.completionTime);
  return {
    name: String(execution.name || '').split('/').pop().slice(0, 80),
    createdAt: execution.createTime || null,
    completedAt: execution.completionTime || null,
    state: !done ? (running || execution.reconciling ? 'running' : 'pending') : failed ? 'failed' : succeeded ? 'succeeded' : 'cancelled',
  };
}

// A catalog writer must still own the snapshot it evaluated outside Firestore.
// Expiry recovers a process which stopped between reserving and dispatching.
export function catalogWriteAllowed(current, expected, now) {
  return (current.revision || 0) === (expected.revision || 0)
    && toMs(current.dispatchUntil) <= now;
}
