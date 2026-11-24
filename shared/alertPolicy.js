// shared/alertPolicy.js
// 管理員通知（Telegram 與寄給管理員的 email）的分級與時段規則（R17）。純邏輯，前後端共用。
//   mode 'always'   ：任何時間都送（可用 levels 限制只送哪幾級）
//   mode 'paused'   ：全部暫停
//   mode 'schedule' ：在 quietStart–quietEnd（台北時間，可跨午夜）只送 quietLevels，其餘時間依 levels

export const ALERT_LEVELS = [
  { key: 'error', label: '錯誤', note: '排程失敗、查詢錯誤、保持登入失敗' },
  { key: 'warn', label: '警告', note: '學校登入失效、機器人失敗或暫停、同步失敗' },
  { key: 'info', label: '資訊', note: '機器人選上、同步成功、到期清除、緊急停止' },
];
export const ALERT_MODES = ['always', 'paused', 'schedule'];
const LEVEL_KEYS = ALERT_LEVELS.map(({ key }) => key);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const DEFAULT_ALERT_POLICY = Object.freeze({ mode: 'always', levels: LEVEL_KEYS, quietStart: '23:00', quietEnd: '07:00', quietLevels: ['error'] });

const pickLevels = (value, fallback) => (Array.isArray(value) ? LEVEL_KEYS.filter((key) => value.includes(key)) : fallback);

export function normalizeAlertPolicy(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: ALERT_MODES.includes(source.mode) ? source.mode : 'always',
    levels: pickLevels(source.levels, [...DEFAULT_ALERT_POLICY.levels]),
    quietStart: TIME.test(source.quietStart) ? source.quietStart : DEFAULT_ALERT_POLICY.quietStart,
    quietEnd: TIME.test(source.quietEnd) ? source.quietEnd : DEFAULT_ALERT_POLICY.quietEnd,
    quietLevels: pickLevels(source.quietLevels, [...DEFAULT_ALERT_POLICY.quietLevels]),
  };
}

/** 台北時間的「時:分」換成當天的分鐘數。 */
function taipeiMinutes(now) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const [h, m] = parts.split(':').map(Number);
  return (h % 24) * 60 + m;
}
const toMinutes = (text) => { const [h, m] = text.split(':').map(Number); return h * 60 + m; };

/** 現在是否在安靜時段（可跨午夜，例如 23:00–07:00）。 */
export function inQuietHours(policy, now = new Date()) {
  const start = toMinutes(policy.quietStart);
  const end = toMinutes(policy.quietEnd);
  const current = taipeiMinutes(now);
  if (start === end) return false;
  return start < end ? current >= start && current < end : current >= start || current < end;
}

/** 這一級的通知現在要不要送。 */
export function allowAlert(rawPolicy, level, now = new Date()) {
  const policy = normalizeAlertPolicy(rawPolicy);
  if (policy.mode === 'paused') return false;
  if (policy.mode === 'schedule' && inQuietHours(policy, now)) return policy.quietLevels.includes(level);
  return policy.levels.includes(level);
}

/** 通知種類對應的等級。 */
export function alertLevelOf(kind) {
  const value = String(kind || '');
  if (/^(botSelected|syncOk|purge|emergency|info)/.test(value)) return 'info';
  if (/^(botFailed|syncFail|bot:|sync:|session|warn)/.test(value)) return 'warn';
  return 'error';
}
