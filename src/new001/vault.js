// src/new001/vault.js
// 「選課機器人帳密（本機）」：Portal 帳號與密碼以使用者自訂的保管密語加密（PBKDF2 → AES-GCM），
// 只存在這台裝置的 localStorage，不上傳、不同步。換裝置需重新輸入。
const VAULT_KEY = 'yzu_new001_local_vault_v1';
const ITERATIONS = 310_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** 帶代碼的錯誤，介面依語言顯示（見 i18n.js 的 errors）。 */
export class VaultError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function deriveKey(passphrase, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function hasVault(storage = localStorage) {
  try { return Boolean(storage.getItem(VAULT_KEY)); } catch { return false; }
}

export async function saveVault({ account, password }, passphrase, storage = localStorage) {
  if (!account || !password) throw new VaultError('vault/missing-fields', '請輸入 Portal 帳號與密碼。');
  if (String(passphrase || '').length < 8) throw new VaultError('vault/short-passphrase', '保管密語至少 8 個字。');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify({ account, password })));
  storage.setItem(VAULT_KEY, JSON.stringify({ v: 1, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(cipher), savedAt: new Date().toISOString() }));
}

export async function openVault(passphrase, storage = localStorage) {
  const raw = storage.getItem(VAULT_KEY);
  if (!raw) throw new VaultError('vault/none', '這台裝置沒有保存的帳密。');
  const { salt, iv, data } = JSON.parse(raw);
  const key = await deriveKey(passphrase, fromBase64(salt));
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, key, fromBase64(data));
    return JSON.parse(decoder.decode(plain));
  } catch {
    throw new VaultError('vault/wrong-passphrase', '保管密語不正確。');
  }
}

export function clearVault(storage = localStorage) {
  try { storage.removeItem(VAULT_KEY); } catch { /* 無痕模式 */ }
}
