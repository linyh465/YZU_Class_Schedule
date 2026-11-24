// cloud/pollerControl.js
// 管理員控制輪詢：暫停／繼續、改間隔、延長或設定結束時間；以及系統紀錄的格式。純邏輯，不碰網路。
import { INTERVAL_CHOICES } from '../shared/permissionRules.js';

export const POLLER_TARGETS = ['sync', 'bot', 'watch'];
export const POLLER_ACTIONS = ['pause', 'resume', 'interval', 'priority', 'extend', 'until'];
/** 延長的選項：1 小時、1 天、7 天。 */
export const EXTEND_CHOICES_MIN = [60, 24 * 60, 7 * 24 * 60];
/** 系統紀錄永久保存（R16）；舊版的 14 天 TTL 已在部署時關閉。 */
export const AUDIT_TTL_DAYS = null;
export const AUDIT_SYSTEMS = ['portalfun', 'isdna1', 'yzu'];
const MAX_UNTIL_DAYS = 180;

const fail = (code, message) => Object.assign(new Error(message), { code });
const toMs = (value) => {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value) || 0;
  return Number(value) || 0;
};

/** 已過結束時間？沒有設定結束時間代表不限。 */
export function isExpired(until, now) {
  const ms = toMs(until);
  return Boolean(ms) && ms <= now.getTime();
}

/** 下次執行時間（毫秒）；從未執行過時為現在。 */
export function nextRunAt(lastRun, intervalMin, now) {
  const last = toMs(lastRun);
  if (!last) return now.getTime();
  return Math.max(now.getTime(), last + Math.max(1, Number(intervalMin) || 5) * 60_000);
}

/** 依上次執行時間與間隔判斷是否該執行（預留 30 秒誤差）。 */
export function isIntervalDue(lastRun, intervalMin, now) {
  const last = toMs(lastRun);
  return !last || now.getTime() - last >= Math.max(1, Number(intervalMin) || 5) * 60_000 - 30_000;
}

/**
 * 驗證管理員的操作。回傳 { target, uid, action, intervalMin?, extendMin?, until? }。
 * until：ISO 字串轉成 Date，null 表示不限。
 */
export function normalizePollerAction(body, now = new Date()) {
  const target = String(body?.target || '');
  const action = String(body?.action || '');
  if (!POLLER_TARGETS.includes(target) || !POLLER_ACTIONS.includes(action)) throw fail('admin/bad-request', '不支援的操作。');
  const uid = String(body?.uid || '');
  if (target !== 'sync' && !/^[A-Za-z0-9_-]{6,128}$/.test(uid)) throw fail('admin/bad-request', '缺少使用者。');
  const result = { target, uid: target === 'sync' ? '' : uid, action };
  if (action === 'interval') {
    const intervalMin = Number(body?.intervalMin);
    // 全校同步的「其他系所」至少 5 分鐘（實際還有 15 分鐘的下限）；機器人與追蹤最短 1 分鐘。
    const min = target === 'sync' ? 5 : 1;
    if (!INTERVAL_CHOICES.includes(intervalMin) || intervalMin < min) throw fail('admin/bad-interval', `間隔必須是 ${min}–60 分鐘。`);
    result.intervalMin = intervalMin;
  }
  if (action === 'priority') {
    // 熱門系所（有人追蹤或機器人目標）的同步間隔：1–5 分鐘。
    const priorityMin = Number(body?.priorityMin);
    if (target !== 'sync' || ![1, 2, 3, 4, 5].includes(priorityMin)) throw fail('admin/bad-interval', '熱門系所的同步間隔必須是 1–5 分鐘。');
    result.priorityMin = priorityMin;
  }
  if (action === 'extend') {
    const extendMin = Number(body?.extendMin);
    if (!EXTEND_CHOICES_MIN.includes(extendMin)) throw fail('admin/bad-request', '延長的時間不支援。');
    result.extendMin = extendMin;
  }
  if (action === 'until') {
    if (body?.until == null || body.until === '') result.until = null;
    else {
      const date = new Date(body.until);
      if (Number.isNaN(date.getTime())) throw fail('admin/bad-request', '結束時間格式錯誤。');
      if (date <= now) throw fail('admin/bad-until', '結束時間必須晚於現在。');
      if (date.getTime() - now.getTime() > MAX_UNTIL_DAYS * 86_400_000) throw fail('admin/bad-until', `結束時間最多 ${MAX_UNTIL_DAYS} 天後。`);
      result.until = date;
    }
  }
  return result;
}

/** 延長：從「目前的結束時間」與「現在」較晚的那個往後加；原本不限時間則維持不限。 */
export function extendUntil(current, extendMin, now) {
  const ms = toMs(current);
  if (!ms) return null;
  return new Date(Math.max(ms, now.getTime()) + extendMin * 60_000);
}

/** 系統紀錄：只保留允許的欄位（不含密碼、cookie 或課表內容），永久保存。 */
export function auditRecord(entry, now = new Date()) {
  const system = AUDIT_SYSTEMS.includes(entry?.system) ? entry.system : 'yzu';
  const record = {
    kind: String(entry?.kind || 'event').slice(0, 40),
    system,
    ok: entry?.ok !== false,
    at: now,
  };
  for (const field of ['uid', 'email', 'term', 'code', 'trigger', 'target', 'action', 'detail']) {
    if (entry?.[field] != null && entry[field] !== '') record[field] = String(entry[field]).slice(0, 300);
  }
  if (Array.isArray(entry?.depts)) record.depts = entry.depts.map(String).slice(0, 60);
  if (Array.isArray(entry?.courses)) record.courses = entry.courses.map(String).slice(0, 30);
  if (Number.isFinite(entry?.count)) record.count = entry.count;
  if (Number.isFinite(entry?.durationMs)) record.durationMs = Math.round(entry.durationMs);
  return record;
}

/** 緊急停止：{ stop: true/false, reason }。停止時排程與所有會連到學校的操作都暫停。 */
export function normalizeEmergency(body) {
  if (typeof body?.stop !== 'boolean') throw fail('admin/bad-request', '請指定要停止或恢復。');
  const reason = String(body?.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return { stop: body.stop, reason };
}

/** 目前是否處於緊急停止。 */
export function isEmergencyStopped(control) {
  return control?.emergency?.stopped === true;
}
