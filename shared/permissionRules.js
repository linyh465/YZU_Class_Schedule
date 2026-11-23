// shared/permissionRules.js
// 權限規則的純函式：前端（介面顯示）與伺服器（實際把關）共用，必須與 firestore.rules 的 featureOn() 一致。

export const SUPER_ADMIN_EMAIL = 'yhlin0909@gmail.com';
export const ALL_USERS_KEY = '_all';

export const FEATURES = [
  { key: 'schedule', label: '課表', fallback: true },
  { key: 'sync', label: '同步', fallback: true },
  { key: 'seatQuery', label: '餘額查詢', fallback: false },
  { key: 'notify', label: '有名額通知', fallback: false },
];

// 只有最高管理員能用的功能：在權限頁面顯示為鎖定，無法開放給其他帳號（不寫入 grants）。
export const ADMIN_ONLY_FEATURES = [
  {
    key: 'courseBot',
    label: '選課機器人',
    description: '自動登入選課系統並依序加選（參考 yzuCourseBot）。目前鎖定為僅最高管理員帳號可使用。',
  },
];

/** 在生效權限上補上「僅管理員」功能：只有最高管理員為 true。 */
export function withAdminOnlyFeatures(permissions, user) {
  const admin = isSuperAdmin(user);
  const extra = Object.fromEntries(ADMIN_ONLY_FEATURES.map(({ key }) => [key, admin]));
  return { ...(permissions || {}), ...extra };
}

export const SEAT_WATCH_DEFAULT = Object.freeze({
  enabled: false,
  validFrom: null,
  validUntil: null,
  minIntervalMin: 10,
  maxWatches: 3,
});

export const INTERVAL_CHOICES = Array.from({ length: 12 }, (_, index) => (index + 1) * 5);

export function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isEmailKey(key) {
  return typeof key === 'string' && key === key.toLowerCase() && /^[^@/\s]+@[^@/\s]+$/.test(key);
}

export function isSuperAdmin(user) {
  return Boolean(user?.emailVerified) && normalizeEmail(user?.email) === SUPER_ADMIN_EMAIL;
}

function cleanSeatWatch(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    enabled: raw.enabled === true,
    validFrom: toDate(raw.validFrom),
    validUntil: toDate(raw.validUntil),
    minIntervalMin: INTERVAL_CHOICES.includes(raw.minIntervalMin) ? raw.minIntervalMin : SEAT_WATCH_DEFAULT.minIntervalMin,
    maxWatches: Number.isInteger(raw.maxWatches) && raw.maxWatches >= 1 && raw.maxWatches <= 10
      ? raw.maxWatches
      : SEAT_WATCH_DEFAULT.maxWatches,
  };
}

/** 合併兩份 grant；回傳每個功能的布林值與定時查詢設定。 */
export function resolvePermissions(allGrant, ownGrant, now = new Date()) {
  const all = allGrant && typeof allGrant === 'object' ? allGrant : {};
  const own = ownGrant && typeof ownGrant === 'object' ? ownGrant : {};
  const result = {};
  for (const { key, fallback } of FEATURES) {
    const value = key in own ? own[key] : key in all ? all[key] : fallback;
    result[key] = value === true;
  }
  const seatWatch = cleanSeatWatch('seatWatch' in own ? own.seatWatch : all.seatWatch) || { ...SEAT_WATCH_DEFAULT };
  const startsOk = !seatWatch.validFrom || seatWatch.validFrom <= now;
  const endsOk = !seatWatch.validUntil || now < seatWatch.validUntil;
  result.seatWatch = {
    ...seatWatch,
    activeNow: result.seatQuery && seatWatch.enabled && startsOk && endsOk,
  };
  return result;
}

export function toDate(value) {
  if (value == null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value?.toDate === 'function') return value.toDate();
  return null;
}
