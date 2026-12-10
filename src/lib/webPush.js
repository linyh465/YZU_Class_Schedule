// src/lib/webPush.js
// 網頁推播的瀏覽器端：取得伺服器的 VAPID 公鑰、向瀏覽器訂閱，再把訂閱交給 /api/seats/push。
// 介面（「我的」頁面的開關）呼叫這裡的函式；需要使用者點擊後才請求通知權限。
import { appCheckHeaders } from './firebaseSchedule.js';

export function pushSupported(env = globalThis) {
  return Boolean(env.navigator?.serviceWorker && env.PushManager && env.Notification);
}

/** VAPID 公鑰（base64url）轉成 applicationServerKey 需要的 Uint8Array。 */
export function urlBase64ToUint8Array(value) {
  const base64 = `${value}${'='.repeat((4 - (value.length % 4)) % 4)}`.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

async function api(user, method, path, body) {
  // S3：附上 App Check token（沒有啟用時是空物件）。
  const headers = { ...(await appCheckHeaders()), ...(body ? { 'Content-Type': 'application/json' } : {}) };
  if (user) headers.Authorization = `Bearer ${await user.getIdToken()}`;
  const response = await fetch(`/api/seats/push/${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.message || '推播服務暫時無法使用。'), { code: data.error });
  return data;
}

export async function currentPushSubscription() {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

/** 請求通知權限並訂閱；使用者拒絕時丟出錯誤。 */
export async function subscribePush(user) {
  if (!pushSupported()) throw new Error('這個瀏覽器不支援網頁推播。iPhone 需先「加入主畫面」再開啟。');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('沒有取得通知權限，可在瀏覽器設定中開啟。');
  const { publicKey } = await api(null, 'GET', 'key');
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  return api(user, 'POST', 'subscribe', { subscription: subscription.toJSON() });
}

export async function unsubscribePush(user) {
  const subscription = await currentPushSubscription();
  if (!subscription) return { ok: true, devices: 0 };
  const { endpoint } = subscription;
  await subscription.unsubscribe();
  return api(user, 'DELETE', 'subscribe', { endpoint });
}

export function sendTestPush(user) {
  return api(user, 'POST', 'test');
}
