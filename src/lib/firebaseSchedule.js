// src/lib/firebaseSchedule.js
// 排課資料的 Firebase 同步核心：單一文件 scheduleUsers/{uid}/workspaces/current
// 文件格式（與 firestore.rules 一致）：{ revision: int>=1, payload: string(JSON), updatedAt: serverTimestamp }
import { initializeApp, getApps } from 'firebase/app';
import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  memoryLocalCache,
  doc,
  onSnapshot,
  runTransaction,
  getDocFromServer,
  serverTimestamp,
} from 'firebase/firestore';

const APP_NAME = 'schedule-sync';

/** payload 上限（UTF-8 位元組）。UTF-8 位元組數 >= 字元數，故必定落在 rules 的 size() <= 250000 之內。 */
export const SCHEDULE_MAX_PAYLOAD_BYTES = 250_000;

export const SCHEDULE_CONFLICT = 'schedule/conflict';
export const SCHEDULE_INVALID_REMOTE = 'schedule/invalid-remote';

const REQUIRED_CONFIG_KEYS = ['apiKey', 'authDomain', 'projectId', 'appId'];
const OPTIONAL_CONFIG_KEYS = ['storageBucket', 'messagingSenderId', 'measurementId'];
const RETRYABLE_CODES = new Set([
  'unavailable', 'deadline-exceeded', 'aborted', 'resource-exhausted', 'internal', 'cancelled', 'unknown',
]);

/** 有型別的錯誤。message 只含 code，永不包含課表內容。 */
export class ScheduleError extends Error {

  constructor(code, { retryable = false, remoteRevision, cause } = {}) {
    super(code);
    this.name = 'ScheduleError';
    this.code = code;
    this.retryable = retryable;
    if (remoteRevision !== undefined) this.remoteRevision = remoteRevision;
    if (cause !== undefined) this.cause = cause;
  }
}

export const isScheduleConflict = (err) => err?.code === SCHEDULE_CONFLICT;

function toScheduleError(err) {
  if (err instanceof ScheduleError) return err;
  const raw = typeof err?.code === 'string' ? err.code : 'unknown';
  return new ScheduleError(`schedule/${raw}`, { retryable: RETRYABLE_CODES.has(raw), cause: err });
}

function readConfig() {
  const raw = import.meta.env?.VITE_FIREBASE_CONFIG;
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const config = {};
  for (const key of [...REQUIRED_CONFIG_KEYS, ...OPTIONAL_CONFIG_KEYS]) {
    if (!(key in parsed)) continue;
    const value = parsed[key];

    if (typeof value !== 'string' || value.trim() === '') return null;
    config[key] = value.trim();
  }
  return REQUIRED_CONFIG_KEYS.every((k) => k in config) ? config : null;
}

let cached; // undefined = 尚未初始化；null = 無設定
let appCheck = null;

/** S3：App Check 的 reCAPTCHA Enterprise site key（建置時以 VITE_APPCHECK_SITE_KEY 提供；沒設定就不啟用）。 */
export function appCheckSiteKey(env = import.meta.env) {
  const key = String(env?.VITE_APPCHECK_SITE_KEY || '').trim();
  return /^[A-Za-z0-9_-]{20,80}$/.test(key) ? key : '';
}

/** 呼叫 /api/seats 時附上的 App Check token；沒有啟用或取不到時回傳空物件（伺服器依設定決定是否放行）。 */
export async function appCheckHeaders() {
  if (!appCheck) return {};
  try {
    const { token } = await getToken(appCheck, false);
    return token ? { 'X-Firebase-AppCheck': token } : {};
  } catch {
    return {};
  }
}

/**
 * 同步取得 { auth, db }；設定缺少或格式錯誤時回傳 null。使用獨立命名 app 與記憶體快取（課表不落地）。
 * remember：登入狀態記在這台裝置（IndexedDB，關掉瀏覽器也不會登出，直到按「登出」）；
 * 預設只保留到分頁關閉。同一頁第一次呼叫決定設定（/new001 與 /admin 使用 remember）。
 */
export function getScheduleFirebase({ remember = false } = {}) {
  if (cached !== undefined) return cached;
  const config = readConfig();
  if (!config) return (cached = null);
  try {
    const existing = getApps().find((a) => a.name === APP_NAME);
    const app = existing ?? initializeApp(config, APP_NAME);
    // S3：App Check 要在 Firestore 第一次連線前啟用，Firestore 才會自動附上 token。
    const siteKey = appCheckSiteKey();
    if (siteKey && !existing && typeof window !== 'undefined') {
      try {
        appCheck = initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
      } catch {
        appCheck = null;
      }
    }
    let db;
    try {
      db = initializeFirestore(app, { localCache: memoryLocalCache() });
    } catch {
      db = getFirestore(app); // HMR：同一 app 已初始化過
    }
    // 陣列依序取第一個可用的儲存方式；已存在其他儲存方式的登入會自動搬過來。
    const persistence = remember
      ? [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence]
      : browserSessionPersistence;
    const auth = existing ? getAuth(app) : initializeAuth(app, {
      persistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
    cached = { auth, db };
  } catch {
    cached = null;
  }
  return cached;
}

function scheduleRef(db, uid) {
  if (typeof uid !== 'string' || uid === '' || uid.includes('/')) {
    throw new ScheduleError('schedule/invalid-uid');
  }

  return doc(db, 'scheduleUsers', uid, 'workspaces', 'current');
}

function toRecord(snap) {
  if (!snap.exists()) return { revision: 0, payload: null };
  const data = snap.data();
  if (!Number.isSafeInteger(data?.revision) || data.revision < 1 || typeof data.payload !== 'string') {
    throw new ScheduleError(SCHEDULE_INVALID_REMOTE);
  }
  return { revision: data.revision, payload: data.payload };
}

function assertPayload(payload) {
  if (typeof payload !== 'string' || payload === '' || payload.isWellFormed?.() === false) {
    throw new ScheduleError('schedule/invalid-payload');
  }
  if (
    payload.length > SCHEDULE_MAX_PAYLOAD_BYTES ||
    new TextEncoder().encode(payload).length > SCHEDULE_MAX_PAYLOAD_BYTES
  ) {
    throw new ScheduleError('schedule/payload-too-large');
  }
  try {
    JSON.parse(payload);
  } catch {
    throw new ScheduleError('schedule/invalid-payload');
  }
}

/**
 * 只監聽 current 文件，只轉發伺服器確認過的 snapshot（忽略 fromCache / pending）。
 * onNext({ revision, payload })；文件不存在時為 { revision: 0, payload: null }。

 * onError(ScheduleError)：code 為 schedule/invalid-remote 時監聽仍持續；其他 code 代表監聽已終止。
 * @returns {() => void} unsubscribe
 */
export function subscribeSchedule(db, uid, onNext, onError) {
  const ref = scheduleRef(db, uid);
  return onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      let record;
      try {
        record = toRecord(snap);
      } catch (err) {
        onError?.(toScheduleError(err));
        return;
      }
      onNext(record);
    },
    (err) => onError?.(toScheduleError(err)),
  );
}

/**
 * 以 transaction 比對 revision 後寫入。新文件從 1 起；成功回傳新 revision。
 * revision 不符時丟出 ScheduleError('schedule/conflict', { remoteRevision })。
 */
export async function saveSchedule(db, uid, payload, expectedRevision) {
  const ref = scheduleRef(db, uid);
  assertPayload(payload);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new ScheduleError('schedule/invalid-revision');

  }
  try {
    return await runTransaction(db, async (tx) => {
      const current = toRecord(await tx.get(ref)).revision;
      if (current !== expectedRevision) {
        throw new ScheduleError(SCHEDULE_CONFLICT, { remoteRevision: current });
      }
      const revision = expectedRevision + 1;
      tx.set(ref, { revision, payload, updatedAt: serverTimestamp() });
      return revision;
    });
  } catch (err) {
    throw toScheduleError(err);
  }
}

/** 強制從伺服器讀取（不經快取），供錯誤/衝突處理時驗證權威版本。 */
export async function getSchedule(db, uid) {
  const ref = scheduleRef(db, uid);
  let snap;
  try {
    snap = await getDocFromServer(ref);
  } catch (err) {
    throw toScheduleError(err);
  }
  return toRecord(snap);
}
