// src/lib/permissions.js
// 功能權限：grants/_all（所有使用者的預設）被 grants/{小寫 email}（指定使用者）逐欄覆蓋。
// 與 firestore.rules 的 featureOn() 規則一致；這裡只決定介面顯示，真正的把關在 rules 與伺服器。
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
} from 'firebase/firestore';

import {
  ALL_USERS_KEY,
  FEATURES,
  INTERVAL_CHOICES,
  MAX_WATCHES_LIMIT,
  SEAT_WATCH_DEFAULT,
  isEmailKey,
  isSuperAdmin,
  normalizeEmail,
  resolvePermissions,
  toDate,
} from '../../shared/permissionRules.js';

export * from '../../shared/permissionRules.js';
import { normalizeAlertPolicy } from '../../shared/alertPolicy.js';

async function readGrant(db, key) {
  try {
    const snap = await getDoc(doc(db, 'grants', key));
    return snap.exists() ? snap.data() : null;
  } catch {
    return null;
  }
}

/** 讀取目前使用者的生效權限。讀不到時採預設值（課表、同步開；其他關）。 */
/** S5：是否為最高管理員（看 ID token 的 admin claim）。force：剛設定 claim 時強制更新 token。 */
export async function readIsAdmin(user, force = false) {
  if (!user?.getIdTokenResult) return false;
  try { return isSuperAdmin((await user.getIdTokenResult(force)).claims); } catch { return false; }
}

export async function loadPermissions(db, user) {
  const email = user?.emailVerified ? normalizeEmail(user.email) : '';
  const [all, own] = await Promise.all([
    readGrant(db, ALL_USERS_KEY),
    email ? readGrant(db, email) : Promise.resolve(null),
  ]);
  return resolvePermissions(all, own);
}

const DIRECTORY_STAMP_KEY = 'yzu-user-directory-stamp';

/** 讓管理員頁面列得出登入過的人；每個帳號每天最多寫一次。 */
export async function touchUserDirectory(db, user, storage = globalThis.localStorage) {
  if (!user?.uid || !user.email) return;
  const stampKey = `${DIRECTORY_STAMP_KEY}:${user.uid}`;
  const today = new Date().toLocaleDateString('sv-SE'); // 本地日期（台灣午夜換日），不是 UTC
  try {
    if (storage?.getItem(stampKey) === today) return;
  } catch { /* 無痕模式等情況：照常寫入 */ }
  try {
    await setDoc(doc(db, 'users', user.uid), {
      email: user.email,
      displayName: String(user.displayName || '').slice(0, 100),
      photoURL: String(user.photoURL || '').slice(0, 2048),
      lastSeenAt: serverTimestamp(),
    });
    storage?.setItem(stampKey, today);
  } catch { /* 名錄只是方便管理，失敗不影響使用 */ }
}

// ---------- 管理員專用 ----------

export async function listGrants(db) {
  const snap = await getDocs(collection(db, 'grants'));
  return snap.docs.map((item) => ({ key: item.id, ...item.data() }));
}

export async function listUsers(db) {
  const snap = await getDocs(collection(db, 'users'));
  return snap.docs.map((item) => ({ uid: item.id, ...item.data() }));
}

function toTimestamp(value) {
  const date = toDate(value);
  return date ? Timestamp.fromDate(date) : null;
}

/** 將表單值整理成 rules 接受的 grant 文件。只寫有設定的欄位，未設定的沿用 _all。 */
export function buildGrantDocument(form, adminEmail) {
  const data = {};
  for (const { key } of FEATURES) {
    if (form[key] === true || form[key] === false) data[key] = form[key];
  }
  if (form.seatWatch) {
    const watch = form.seatWatch;
    const validFrom = toTimestamp(watch.validFrom);
    const validUntil = toTimestamp(watch.validUntil);
    if (validFrom && validUntil && validFrom.toMillis() >= validUntil.toMillis()) {
      throw new Error('開始時間必須早於結束時間。');
    }
    data.seatWatch = {
      enabled: watch.enabled === true,
      validFrom,
      validUntil,
      minIntervalMin: INTERVAL_CHOICES.includes(Number(watch.minIntervalMin)) ? Number(watch.minIntervalMin) : SEAT_WATCH_DEFAULT.minIntervalMin,
      maxWatches: Math.min(MAX_WATCHES_LIMIT, Math.max(1, Number.parseInt(watch.maxWatches, 10) || SEAT_WATCH_DEFAULT.maxWatches)),
    };
  }
  if (typeof form.note === 'string' && form.note.trim()) data.note = form.note.trim().slice(0, 200);
  data.updatedBy = normalizeEmail(adminEmail);
  return data;
}

export async function saveGrant(db, key, form, adminEmail) {
  const normalizedKey = key === ALL_USERS_KEY ? key : normalizeEmail(key);
  if (normalizedKey !== ALL_USERS_KEY && !isEmailKey(normalizedKey)) throw new Error('請輸入正確的 email。');
  const data = buildGrantDocument(form, adminEmail);
  await setDoc(doc(db, 'grants', normalizedKey), { ...data, updatedAt: serverTimestamp() });
  return normalizedKey;
}

export async function removeGrant(db, key) {
  if (key === ALL_USERS_KEY) throw new Error('「所有使用者」的預設不能刪除。');
  await deleteDoc(doc(db, 'grants', key));
}

// ---------- 餘額服務設定（seatConfig/main） ----------

export async function readSeatConfig(db) {
  const snap = await getDoc(doc(db, 'seatConfig', 'main'));
  return snap.exists() ? snap.data() : {};
}

/** 將表單整理成 rules 接受的 seatConfig 文件；chat ID 留空表示不通知管理員，清除時間留空表示沿用部署設定。 */
export function buildSeatConfigDocument(form, adminEmail) {
  const chatId = String(form.adminTelegramChatId ?? '').trim();
  if (chatId && !/^-?[1-9][0-9]{0,19}$/.test(chatId)) {
    throw new Error('Telegram chat ID 必須是數字（群組為負數）。');
  }
  return {
    adminTelegramChatId: chatId,
    sessionPurgeAt: toTimestamp(form.sessionPurgeAt),
    // R17：管理員通知的分級與時段。
    ...(form.alertPolicy ? { alertPolicy: normalizeAlertPolicy(form.alertPolicy) } : {}),
    updatedBy: normalizeEmail(adminEmail),
  };
}

export async function saveSeatConfig(db, form, adminEmail) {
  const data = buildSeatConfigDocument(form, adminEmail);
  await setDoc(doc(db, 'seatConfig', 'main'), { ...data, updatedAt: serverTimestamp() });
}
