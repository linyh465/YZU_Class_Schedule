// src/new001/seats.js
// 餘額查詢的前端介面：呼叫 /api/seats（附 Firebase ID token），讀取共享看板與自己的追蹤清單。
import { doc, getDoc } from 'firebase/firestore';
import { appCheckHeaders } from '../lib/firebaseSchedule.js';

export class SeatApiError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

/** R15：伺服器沒有給代碼或訊息時，依 HTTP 狀態給比較明確的原因。 */
export function fallbackSeatError(status) {
  if (status === 401) return ['seats/unauthenticated', '登入已過期，請重新登入。'];
  if (status === 403) return ['seats/forbidden', '你的帳號沒有這項功能的權限。'];
  if (status === 404) return ['seats/not-found', '找不到這項服務，請重新整理頁面。'];
  if (status === 409) return ['seats/conflict', '目前的狀態不允許這個操作，請重新整理後再試。'];
  if (status === 429) return ['seats/cooldown', '操作太頻繁，請稍後再試。'];
  if (status === 503) return ['seats/maintenance', '系統暫停中，請稍後再試。'];
  if (status >= 500) return ['seats/internal', '伺服器暫時無法處理，請稍後再試。'];
  return [`http-${status}`, '餘額查詢服務暫時無法使用。'];
}

export async function seatApi(user, method, path, body) {
  const [token, appCheck] = await Promise.all([user.getIdToken(), appCheckHeaders()]);
  let response;
  try {
    response = await fetch(`/api/seats/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...appCheck, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new SeatApiError('seats/network', navigator.onLine === false ? '目前沒有網路連線。' : '無法連線到伺服器，請檢查網路後再試。');
  }
  let data = null;
  try { data = await response.json(); } catch { /* 非 JSON 回應 */ }
  if (!response.ok) {
    const [code, message] = fallbackSeatError(response.status);
    throw new SeatApiError(data?.error || code, data?.message || message);
  }
  return data;
}

export async function readSeatBoard(db, termKey) {
  const snap = await getDoc(doc(db, 'seatBoard', termKey));
  if (!snap.exists()) return {};
  const courses = snap.data().courses || {};
  return Object.fromEntries(Object.entries(courses).map(([key, value]) => [key, {
    enrolled: value.e, limit: value.l, at: value.at?.toDate ? value.at.toDate() : null,
  }]));
}

export async function readMyWatches(db, uid) {
  const snap = await getDoc(doc(db, 'seatWatches', uid));
  return snap.exists() ? snap.data() : null;
}

export function seatText(seat) {
  if (!seat) return '';
  return `${seat.enrolled}/${seat.limit}`;
}

export function seatState(seat) {
  if (!seat || !seat.limit) return 'unknown';
  return seat.enrolled < seat.limit ? 'open' : 'full';
}

// ---------- Email 通知設定 ----------
export const notifyApi = {
  get: (user) => seatApi(user, 'GET', 'notify'),
  put: (user, prefs) => seatApi(user, 'PUT', 'notify', prefs),
  test: (user) => seatApi(user, 'POST', 'notify/test-email'),
};

// ---------- 選課機器人（由管理員分配） ----------
export const botApi = {
  status: (user) => seatApi(user, 'GET', 'bot'),
  // S1：儲存帳密必須附上使用者的明確同意（伺服器會拒絕沒有 consent 的請求）。
  saveCredentials: (user, account, password, consent) => seatApi(user, 'PUT', 'bot/credentials', { account, password, consent: consent === true }),
  deleteCredentials: (user) => seatApi(user, 'DELETE', 'bot/credentials'),
  saveConfig: (user, config) => seatApi(user, 'PUT', 'bot/config', config),
  runNow: (user) => seatApi(user, 'POST', 'bot/run'),
  testLogin: (user) => seatApi(user, 'POST', 'bot/test-login'),
  schedule: (user) => seatApi(user, 'POST', 'bot/schedule'),
  check: (user, courses) => seatApi(user, 'POST', 'bot/check', { courses }),
  drop: (user, key) => seatApi(user, 'POST', 'bot/drop', { key, confirm: true }),
  // BUG-004：同步實際選課狀態（只讀課程清單）、重新排程、取消排程。
  sync: (user, { auto = false } = {}) => seatApi(user, 'POST', 'bot/sync', { auto }),
  reschedule: (user, groupId) => seatApi(user, 'POST', 'bot/reschedule', { groupId }),
  cancel: (user) => seatApi(user, 'POST', 'bot/cancel'),
};
