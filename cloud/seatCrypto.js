// cloud/seatCrypto.js
// 學校登入 cookie 與選課機器人帳密的加密：AES-256-GCM，以使用者 UID 作為附加驗證資料，密文搬到別人的文件也無法解開。
//
// 金鑰（S1）：
// - 新做法：資料金鑰（DEK，32 bytes）只以 Cloud KMS 包起來的密文存在 Secret Manager（SEAT_WRAPPED_KEYS），
//   服務啟動時呼叫 KMS 解開，明文金鑰只在記憶體中。單獨拿到 Secret Manager 的內容無法解密，每次解開都有 KMS 稽核紀錄。
// - 密文前面加金鑰代號（例如 "k2:..."），可以同時保留多把舊金鑰來解密，並把資料重新加密到目前的金鑰（輪替）。
// - 舊做法：SEAT_COOKIE_KEY（base64 的 32 bytes）。代號為 legacy，密文沒有前綴；全部重新加密後即可移除。
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const LEGACY_KEY_ID = 'legacy';
const KEY_ID = /^k[0-9]{1,4}$/;
const PREFIXED = /^(k[0-9]{1,4}):(.+)$/s;
const KMS_KEY_NAME = /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/locations\/[a-z0-9-]+\/keyRings\/[A-Za-z0-9_-]{1,63}\/cryptoKeys\/[A-Za-z0-9_-]{1,63}$/;

export function loadKey(base64 = process.env.SEAT_COOKIE_KEY) {
  const key = Buffer.from(String(base64 || ''), 'base64');
  if (key.length !== 32) throw new Error('SEAT_COOKIE_KEY must be 32 bytes encoded as base64');
  return key;
}

/** 以 Cloud KMS 解開包起來的資料金鑰（REST API，不需要額外套件）。 */
export async function kmsDecrypt(keyName, ciphertext, client) {
  if (!KMS_KEY_NAME.test(String(keyName || ''))) throw new Error('SEAT_KMS_KEY is not a valid Cloud KMS key name');
  const response = await client.request({
    url: `https://cloudkms.googleapis.com/v1/${keyName}:decrypt`,
    method: 'POST',
    data: { ciphertext },
  });
  return Buffer.from(String(response.data?.plaintext || ''), 'base64');
}

/**
 * 建立金鑰環 { current, keys }。
 * env.SEAT_WRAPPED_KEYS：JSON {"current":"k1","keys":{"k1":"<KMS 密文 base64>"}}；需要 env.SEAT_KMS_KEY。
 * env.SEAT_COOKIE_KEY：舊金鑰（可選），只用來解開舊資料；沒有 SEAT_WRAPPED_KEYS 時也用來加密。
 */
export async function loadKeyring(env = process.env, { decrypt } = {}) {
  const keys = {};
  if (env.SEAT_COOKIE_KEY) keys[LEGACY_KEY_ID] = loadKey(env.SEAT_COOKIE_KEY);
  let current = LEGACY_KEY_ID;
  if (env.SEAT_WRAPPED_KEYS) {
    let spec;
    try { spec = JSON.parse(env.SEAT_WRAPPED_KEYS); } catch { throw new Error('SEAT_WRAPPED_KEYS must be JSON'); }
    if (!spec || typeof spec !== 'object' || !spec.keys || typeof spec.keys !== 'object') throw new Error('SEAT_WRAPPED_KEYS must have keys');
    if (!decrypt) throw new Error('SEAT_WRAPPED_KEYS needs a KMS decrypt function');
    for (const [id, wrapped] of Object.entries(spec.keys)) {
      if (!KEY_ID.test(id)) throw new Error(`Invalid key id ${id}`);
      const key = await decrypt(env.SEAT_KMS_KEY, String(wrapped));
      if (key.length !== 32) throw new Error(`Key ${id} must be 32 bytes`);
      keys[id] = key;
    }
    current = String(spec.current || '');
  }
  if (!keys[current]) throw new Error(`Current encryption key ${current || '(none)'} is not available`);
  return Object.freeze({ current, keys: Object.freeze(keys) });
}

/** 密文用的是哪一把金鑰。 */
export function keyIdOf(sealed) {
  const match = String(sealed || '').match(PREFIXED);
  return match ? match[1] : LEGACY_KEY_ID;
}

/** 這份密文是否需要重新加密到目前的金鑰。 */
export function needsRotation(sealed, keyring) {
  return Boolean(sealed) && !Buffer.isBuffer(keyring) && keyIdOf(sealed) !== keyring.current;
}

function encrypt(value, key, uid) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`seat-session:${uid}`));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function decrypt(base64, key, uid) {
  const bytes = Buffer.from(String(base64 || ''), 'base64');
  if (bytes.length < 29) throw new Error('sealed value too short');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(`seat-session:${uid}`));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
}

/** key 可以是單一金鑰（Buffer，舊格式）或金鑰環。 */
export function sealJson(value, key, uid) {
  if (Buffer.isBuffer(key)) return encrypt(value, key, uid);
  const body = encrypt(value, key.keys[key.current], uid);
  return key.current === LEGACY_KEY_ID ? body : `${key.current}:${body}`;
}

export function openJson(sealed, key, uid) {
  const text = String(sealed || '');
  const match = text.match(PREFIXED);
  if (Buffer.isBuffer(key)) {
    if (match) throw new Error('sealed value needs a keyring');
    return decrypt(text, key, uid);
  }
  const id = match ? match[1] : LEGACY_KEY_ID;
  const secret = key.keys[id];
  if (!secret) throw new Error(`encryption key ${id} is not available`);
  return decrypt(match ? match[2] : text, secret, uid);
}
