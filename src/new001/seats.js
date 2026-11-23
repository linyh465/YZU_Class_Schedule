// src/new001/seats.js
// 餘額查詢的前端介面：呼叫 /api/seats（附 Firebase ID token），讀取共享看板與自己的追蹤清單。
import { doc, getDoc } from 'firebase/firestore';

export class SeatApiError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

export async function seatApi(user, method, path, body) {
  const token = await user.getIdToken();
  const response = await fetch(`/api/seats/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  let data = null;
  try { data = await response.json(); } catch { /* 非 JSON 回應 */ }
  if (!response.ok) throw new SeatApiError(data?.error || `http-${response.status}`, data?.message || '餘額查詢服務暫時無法使用。');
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
  saveCredentials: (user, account, password) => seatApi(user, 'PUT', 'bot/credentials', { account, password }),
  deleteCredentials: (user) => seatApi(user, 'DELETE', 'bot/credentials'),
  saveConfig: (user, config) => seatApi(user, 'PUT', 'bot/config', config),
  runNow: (user) => seatApi(user, 'POST', 'bot/run'),
};
