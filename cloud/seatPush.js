// cloud/seatPush.js
// 網頁推播（Web Push + VAPID）。私鑰只來自 Secret Manager（環境變數 VAPID_PRIVATE_KEY）。
// 伺服器會對訂閱裡的 endpoint 發出請求，所以只接受各瀏覽器官方推播服務的網址，避免被當成任意網址的跳板。
import { sendNotification } from 'web-push';

export const MAX_PUSH_SUBSCRIPTIONS = 5;
const MAX_ENDPOINT_LENGTH = 1024;

/** Chrome／Edge（FCM）、Firefox、Safari、舊版 Edge 的推播服務主機。 */
export const PUSH_HOST_PATTERNS = Object.freeze([
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
]);

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

function invalid(message) {
  return Object.assign(new Error(message), { code: 'seats/bad-subscription' });
}

export function isAllowedPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) return false;
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  return PUSH_HOST_PATTERNS.some((pattern) => pattern.test(url.hostname));
}

/** 驗證瀏覽器 PushSubscription.toJSON() 的結果，只保留需要的欄位。 */
export function validateSubscription(raw) {
  if (!raw || typeof raw !== 'object') throw invalid('推播訂閱格式錯誤。');
  const { endpoint } = raw;
  if (!isAllowedPushEndpoint(endpoint)) throw invalid('不支援這個瀏覽器的推播服務。');
  const p256dh = String(raw.keys?.p256dh || '');
  const auth = String(raw.keys?.auth || '');
  // p256dh 是 65 bytes 的公鑰（base64url 約 87 字），auth 是 16 bytes（約 22 字）。
  if (!BASE64URL.test(p256dh) || p256dh.length < 80 || p256dh.length > 100) throw invalid('推播訂閱金鑰格式錯誤。');
  if (!BASE64URL.test(auth) || auth.length < 16 || auth.length > 32) throw invalid('推播訂閱金鑰格式錯誤。');
  return { endpoint, keys: { p256dh, auth } };
}

/** 新訂閱放最前面；同一個 endpoint 只留一筆；超過上限時丟掉最舊的。 */
export function mergeSubscriptions(existing, subscription, now = new Date()) {
  const others = (Array.isArray(existing) ? existing : []).filter((item) => item?.endpoint !== subscription.endpoint);
  return [{ ...subscription, createdAt: now }, ...others].slice(0, MAX_PUSH_SUBSCRIPTIONS);
}

export function removeSubscription(existing, endpoint) {
  return (Array.isArray(existing) ? existing : []).filter((item) => item?.endpoint !== endpoint);
}

/**
 * @returns {{ enabled: boolean, publicKey: string, send: (subscription, message) => Promise<'ok'|'gone'|'error'> }}
 */
export function createPusher({
  publicKey = process.env.VAPID_PUBLIC_KEY || '',
  privateKey = process.env.VAPID_PRIVATE_KEY || '',
  subject = 'https://yzu-class.piyou.me/',
  sendImpl = sendNotification,
} = {}) {
  const enabled = Boolean(publicKey && privateKey);
  async function send(subscription, { title, body, url = '/new001/', tag = 'yzu-seats' }) {
    if (!enabled) return 'error';
    if (!isAllowedPushEndpoint(subscription?.endpoint)) return 'gone';
    const payload = JSON.stringify({ title, body, url, tag });
    try {
      await sendImpl({ endpoint: subscription.endpoint, keys: subscription.keys }, payload, {
        vapidDetails: { subject, publicKey, privateKey },
        TTL: 60 * 60,
        urgency: 'high',
        timeout: 10_000,
      });
      return 'ok';
    } catch (error) {
      // 404／410：使用者已取消或瀏覽器已失效，訂閱應刪除。
      if (error?.statusCode === 404 || error?.statusCode === 410) return 'gone';
      return 'error';
    }
  }
  return { enabled, publicKey, send };
}
