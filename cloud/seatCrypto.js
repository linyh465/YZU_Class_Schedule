// cloud/seatCrypto.js
// 學校登入 cookie 的加密：AES-256-GCM，金鑰只存在 Secret Manager（環境變數 SEAT_COOKIE_KEY，base64 的 32 bytes）。
// 以使用者 UID 作為附加驗證資料，密文搬到別人的文件也無法解開。
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export function loadKey(base64 = process.env.SEAT_COOKIE_KEY) {
  const key = Buffer.from(String(base64 || ''), 'base64');
  if (key.length !== 32) throw new Error('SEAT_COOKIE_KEY must be 32 bytes encoded as base64');
  return key;
}

export function sealJson(value, key, uid) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`seat-session:${uid}`));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function openJson(sealed, key, uid) {
  const bytes = Buffer.from(String(sealed || ''), 'base64');
  if (bytes.length < 29) throw new Error('sealed value too short');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(`seat-session:${uid}`));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
}
