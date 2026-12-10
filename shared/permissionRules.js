// shared/permissionRules.js
// 權限規則的純函式：前端（介面顯示）與伺服器（實際把關）共用，必須與 firestore.rules 的 featureOn() 一致。

// S5：最高管理員不再以寫死的 email 判斷，而是 Firebase custom claim（admin: true），
// 由 scripts/set_admin_claim.js 設定；firestore.rules 與 yzu-seats 都看同一個 claim。
export const ALL_USERS_KEY = '_all';

export const FEATURES = [
  { key: 'schedule', label: '課表', fallback: true },
  { key: 'sync', label: '同步', fallback: true },
  { key: 'seatQuery', label: '餘額查詢', fallback: false },
  { key: 'notify', label: '有名額通知', fallback: false },
  { key: 'courseBot', label: '選課機器人', fallback: false },
  // Email 通知改為權限開放（預設關閉）；站內通知與網頁推播所有登入的人都有。
  { key: 'email', label: 'Email 通知', fallback: false },
];

// 只有最高管理員能用的功能（目前沒有；選課機器人已改為可在權限頁分配）。
export const ADMIN_ONLY_FEATURES = [];

/** 同時追蹤的課程上限（管理員可在 1–20 之間設定）。 */
export const MAX_WATCHES_LIMIT = 20;

/** 最高管理員一律擁有所有功能；其他帳號依 grants 決定。admin 是 isSuperAdmin(claims) 的結果。 */
export function withAdminOnlyFeatures(permissions, admin) {
  const result = { ...(permissions || {}) };
  if (admin === true) for (const { key } of FEATURES) result[key] = true;
  result.courseBot = result.courseBot === true;
  return result;
}

export const SEAT_WATCH_DEFAULT = Object.freeze({
  enabled: false,
  validFrom: null,
  validUntil: null,
  minIntervalMin: 10,
  maxWatches: 3,
});

// 最短 1 分鐘（預設值都還是 5 分鐘以上；1–4 分鐘只在有人選用時，排程才改成每分鐘跑）。
export const INTERVAL_CHOICES = [1, 2, 3, 4, ...Array.from({ length: 12 }, (_, index) => (index + 1) * 5)];
/** 低於這個間隔（分鐘）就需要每分鐘的排程。 */
export const FAST_INTERVAL_MIN = 5;

export function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isEmailKey(key) {
  return typeof key === 'string' && key === key.toLowerCase() && /^[^@/\s]+@[^@/\s]+$/.test(key);
}

/** claims：ID token 的 claims（user.getIdTokenResult()）；需要 admin claim 且 email 已驗證。 */
export function isSuperAdmin(claims) {
  return claims?.admin === true && claims?.email_verified === true;
}

function cleanSeatWatch(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    enabled: raw.enabled === true,
    validFrom: toDate(raw.validFrom),
    validUntil: toDate(raw.validUntil),
    minIntervalMin: INTERVAL_CHOICES.includes(raw.minIntervalMin) ? raw.minIntervalMin : SEAT_WATCH_DEFAULT.minIntervalMin,
    maxWatches: Number.isInteger(raw.maxWatches) && raw.maxWatches >= 1 && raw.maxWatches <= MAX_WATCHES_LIMIT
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
