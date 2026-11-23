// src/new001/shortLinks.js
// R12：分享連結太長（QR Code 失敗）時改用短網址：shortLinks/{8 碼} 只存原本網址 # 後面的內容，7 天後由 TTL 刪除。
import { doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { getScheduleFirebase } from '../lib/firebaseSchedule.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export const SHORT_LINK_DAYS = 7;

function randomCode(length = 8) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((byte) => ALPHABET[byte % ALPHABET.length]).join('');
}

/** 建立短網址（需要登入）；回傳完整網址。 */
export async function createShortLink(user, hash, origin = window.location.origin) {
  const db = getScheduleFirebase()?.db;
  if (!db || !user) throw Object.assign(new Error('請先登入才能產生短網址。'), { code: 'short/sign-in' });
  const clean = String(hash || '').replace(/^#/, '');
  if (!clean || clean.length > 20_000) throw Object.assign(new Error('分享內容太大。'), { code: 'short/too-large' });
  const code = randomCode();
  await setDoc(doc(db, 'shortLinks', code), {
    hash: clean,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    expireAt: Timestamp.fromMillis(Date.now() + SHORT_LINK_DAYS * 86_400_000),
  });
  return `${origin}/#l=${code}`;
}

/** 網址的 #l=代碼 → 原本的 hash（含 #）；不是短網址或已過期時回傳 null。 */
export async function resolveShortLink(hash) {
  const match = String(hash || '').match(/(?:#|&)l=([A-Za-z0-9]{8})(?:&|$)/);
  if (!match) return null;
  const db = getScheduleFirebase()?.db;
  if (!db) return null;
  try {
    const snap = await getDoc(doc(db, 'shortLinks', match[1]));
    if (!snap.exists()) return null;
    const data = snap.data();
    if (data.expireAt?.toMillis?.() < Date.now()) return null;
    return `#${data.hash}`;
  } catch {
    return null;
  }
}

/** 任何形式的分享（完整網址、#後面的內容、短網址）→ hash 字串。 */
export async function shareHashFrom(text) {
  const value = String(text || '').trim();
  const hash = value.includes('#') ? value.slice(value.indexOf('#')) : `#${value}`;
  return (await resolveShortLink(hash)) || hash;
}
