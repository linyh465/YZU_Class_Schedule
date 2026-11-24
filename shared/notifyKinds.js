// shared/notifyKinds.js
// Email 通知的種類與權限：前端（「我的 → 通知設定」只顯示有權限的項目）與伺服器（實際寄信前再檢查）共用。

/**
 * need：需要的功能權限（'admin' 表示最高管理員）；defaultOn：使用者尚未設定時的預設值。
 * 「同步成功」對應全校選課人數同步，最多每 6 小時寄一次。
 */
export const NOTIFY_KINDS = [
  { key: 'seatOpen', need: 'notify', defaultOn: true },
  { key: 'watchError', need: 'seatQuery', defaultOn: true },
  { key: 'loginOk', need: 'seatQuery', defaultOn: true },
  { key: 'loginFail', need: 'seatQuery', defaultOn: true },
  { key: 'botSelected', need: 'courseBot', defaultOn: true },
  { key: 'botFailed', need: 'courseBot', defaultOn: true },
  { key: 'syncOk', need: 'admin', defaultOn: false },
  { key: 'syncFail', need: 'admin', defaultOn: true },
  // 選課清單確認截止前 24 小時與 1 小時（所有登入的使用者都可設定）。
  { key: 'deadline', need: 'any', defaultOn: true },
];

export const NOTIFY_KIND_KEYS = NOTIFY_KINDS.map(({ key }) => key);

/** 依權限回傳可設定的通知種類（沒有權限的種類不顯示、也不寄送）。 */
export function allowedNotifyKinds(permissions, isAdmin = false) {
  return NOTIFY_KINDS
    .filter(({ need }) => (need === 'any' ? true : need === 'admin' ? isAdmin : isAdmin || permissions?.[need] === true))
    .map(({ key }) => key);
}

/** 使用者的 email 通知設定：{ enabled, kinds: { 種類: 布林 } }；缺的欄位用預設值。 */
export function normalizeNotifyPrefs(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const kinds = source.kinds && typeof source.kinds === 'object' ? source.kinds : {};
  return {
    enabled: source.enabled !== false,
    kinds: Object.fromEntries(NOTIFY_KINDS.map(({ key, defaultOn }) => [key, typeof kinds[key] === 'boolean' ? kinds[key] : defaultOn])),
  };
}

/** 這種通知要不要寄 email。 */
export function wantsEmail(prefs, kind, allowed) {
  if (!allowed.includes(kind)) return false;
  const normalized = normalizeNotifyPrefs(prefs);
  return normalized.enabled && normalized.kinds[kind] === true;
}
