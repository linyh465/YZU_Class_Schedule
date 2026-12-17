// cloud/seatService.js
// Cloud Run 服務 yzu-seats：經 Firebase Hosting 的 /api/seats/** 轉入。
// - 使用者在我們的頁面看驗證碼、自己輸入帳號密碼；伺服器代為送出，密碼不落地，只加密保存登入後的 cookie。
// - 依權限查詢系所人數、寫入共享看板 seatBoard/{學期}。
// - Cloud Scheduler 每 5 分鐘呼叫 /api/seats/tick：依每人設定的間隔輪詢、替閒置的學校登入保持連線，
//   有名額時以 Telegram 與網頁推播通知（使用者自己加選）。
// - 同一輪也用管理員的學校登入輪替同步全校各系所的選課人數（每個系所一分鐘最多一次）。
// - 選課機器人（管理員在權限頁分配）：帳密以伺服器金鑰加密保存，驗證碼自動辨識，每輪至少間隔 5 分鐘自動加選。
// - Email 通知（寄件人 yzu_class@piyou.me）：依「我的 → 通知設定」寄送，沒有權限的種類不寄。
// - 管理員可在 /admin 查看輪詢狀態與系統紀錄，並暫停、改間隔或設定結束時間。
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getAppCheck } from 'firebase-admin/app-check';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import { ALL_USERS_KEY, isEmailKey, normalizeEmail, resolvePermissions } from '../shared/permissionRules.js';
import { createPortalClient, PortalError } from './seatPortal.js';
import { keyIdOf, kmsDecrypt, loadKeyring, needsRotation, openJson, sealJson } from './seatCrypto.js';
import {
  approveRetention, recordRetentionRun, retentionDecision, retentionForUser, retentionSummary, revokeRetention,
} from './credentialRetention.js';
import { createPusher, mergeSubscriptions, removeSubscription, validateSubscription } from './seatPush.js';
import { BotError, createBotClient } from './botPortal.js';
import { createCaptchaReader } from './captchaOcr.js';
import { createMailer } from './mailer.js';
import { NOTIFY_KIND_KEYS, allowedNotifyKinds, normalizeNotifyPrefs, wantsEmail } from '../shared/notifyKinds.js';
import {
  BOT_MIN_INTERVAL_MIN, CAPTCHA_FAIL_LIMIT, ENROLL_SYNC_COOLDOWN_MS, appendHistory, appendLog, markDropped, nextBotRunMs, reconcileEnrollment,
  rescheduleGroup, scheduleState, appendSeatHistory, applyBotResults, dueReminder, formatBotFailure, formatBotMessage, isBotDue, isFresh,
  isOpeningMoment, laterOpeningInWindow, nextResumeGroup, nextWindow, normalizeBotConfig, pendingGroups, planCatalogSync, reserveSync, rotateGroups, selectionWindows, windowState,
  boardUnchanged, seatSignature, syncIntervals, tickMetric, clampPriorityMin, needsFastTick, tickDue,
  attachDrops, seatAvailability, standaloneDrops,
} from './botLogic.js';
import { getRegistrationInfo } from '../shared/registrationInfo.js';
import { createAnnounceService } from './announceService.js';
import { alertLevelOf, allowAlert } from '../shared/alertPolicy.js';
import {
  auditRecord, extendUntil, isEmergencyStopped, isExpired, isIntervalDue, nextRunAt, normalizeEmergency, normalizePollerAction,
} from './pollerControl.js';
import { normalizeSiteConfig } from '../shared/siteConfig.js';
import { normalizeClientError } from '../shared/clientErrors.js';
import {
  CATALOG_JOBS, CATALOG_JOB_KINDS, CLOSED_HOUR_CHOICES, OPEN_HOUR_CHOICES, OVERRIDE_MODES, SYLLABUS_DAY_CHOICES,
  catalogWriteAllowed, isBusy, nextCatalogJob, nextCatalogRuns, normalizeCatalogSettings, summarizeExecution, toMs as catalogMs, validateCatalogSettings,
} from './catalogSchedule.js';
import {
  COURSE_KEY, DEPT_NO, MAX_KEEPALIVES_PER_TICK, MAX_REFRESH_DEPTS, TERM_KEY, TICK_BUDGET_MS,
  appendWatchHistory, watchListChanges, createAlertGate, formatSeatMessage, isDue, isSessionUsable, isTelegramChatId, keepaliveCutoff,
  normalizeWatchList, planTick, seatOpened, sessionExpiry, isSkippableDeptError,
  MAX_RELOGINS_PER_TICK, keepAlivePlan, recordRelogin, reloginAllowed,
} from './seatLogic.js';

const PURGE_AT = process.env.SEAT_SESSION_PURGE_AT || '2027-03-02T12:00:00+08:00';
// S5：最高管理員的 email 只放在伺服器的環境變數（寄通知、比對機器人擁有者用），不再寫在前端程式裡。
// 請求是否來自管理員一律看 Firebase custom claim（admin: true），由 scripts/set_admin_claim.js 設定。
const SUPER_ADMIN_EMAIL = normalizeEmail(process.env.SUPER_ADMIN_EMAIL || '');
if (!isEmailKey(SUPER_ADMIN_EMAIL)) throw new Error('SUPER_ADMIN_EMAIL must be set to the super admin email');
// S3：App Check。off（不檢查）／monitor（只記錄）／enforce（沒有有效 token 就拒絕）。
const APPCHECK_MODE = ['off', 'monitor', 'enforce'].includes(process.env.APPCHECK_MODE) ? process.env.APPCHECK_MODE : 'off';
const TICK_AUDIENCE = process.env.SEAT_TICK_AUDIENCE || '';
const TICK_INVOKER = process.env.SEAT_TICK_INVOKER || '';
const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || '';
const TELEGRAM_BOT = process.env.TELEGRAM_BOT_USERNAME || '';
const TELEGRAM_ADMIN_FALLBACK = process.env.TELEGRAM_ADMIN_CHAT_ID || '';
const SELECTION_URL = 'https://isdna1.yzu.edu.tw/Cnstdsel/default.aspx';
const MAX_BODY = 8 * 1024;
const LOGIN_TTL_MS = 5 * 60_000;
const REFRESH_COOLDOWN_MS = 60_000;
const PUSH_TEST_COOLDOWN_MS = 60_000;
const ADMIN_TEST_COOLDOWN_MS = 10_000;
const CONFIG_TTL_MS = 60_000;
// 一輪排程（TICK_BUDGET_MS）中選課機器人最多用的時間。
const BOT_BUDGET_MS = 30_000;
const DEPT_LIST_TTL_MS = 24 * 60 * 60_000;
const SYNC_ALERT_EVERY_MS = 6 * 60 * 60_000;
const SYNC_TERM = process.env.SEAT_SYNC_TERM || readCurrentTerm();
const CATALOG_REGION = process.env.CATALOG_REGION || 'asia-east1';
const SITE_ORIGIN = process.env.SITE_ORIGIN || 'https://yzu-class.piyou.me';
// 站內通知保存 120 天（Firestore TTL 依 expireAt 刪除）。
const INBOX_TTL_MS = 120 * 86_400_000;

function readCurrentTerm() {
  try {
    const { academicYear, semester } = JSON.parse(readFileSync(new URL('../public/data/current_term.json', import.meta.url), 'utf8'));
    return `${academicYear}-${semester}`;
  } catch {
    return '';
  }
}

initializeApp({ credential: applicationDefault() });
const db = getFirestore();
const auth = getAuth();
const oidc = new OAuth2Client();
const portal = createPortalClient();
// S1：金鑰環（Cloud KMS 包起來的資料金鑰；沒設定時沿用舊的 SEAT_COOKIE_KEY）。
const key = await loadKeyring(process.env, {
  decrypt: async (name, ciphertext) => kmsDecrypt(name, ciphertext, await new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] }).getClient()),
});
const pusher = createPusher();
const mailer = createMailer();
const alertGate = createAlertGate();
// 驗證碼模型約 2 MB，第一次用到機器人時才載入。
let botClient = null;
const getBotClient = () => (botClient ??= createBotClient({ readCaptcha: createCaptchaReader() }));
let adminUid = null;

// 登入流程中的暫存狀態只在記憶體（max-instances=1），5 分鐘後丟棄。
const pendingLogins = new Map();
const loginAttempts = new Map();
const lastRefresh = new Map();
const lastPushTest = new Map();
const lastEmailTest = new Map();
const SYNC_OK_MAIL_EVERY_MS = 6 * 60 * 60_000;
let lastAdminTest = 0;
let configCache = { at: 0, value: {} };
// 「學期|系所」→ 上次同步時間（毫秒）。與 seatSync/{學期}.synced 一起確保每門課一分鐘最多同步一次。
const deptSyncedAt = new Map();

const log = (severity, message, extra = {}) => console.log(JSON.stringify({ severity, message, ...extra }));

function send(response, status, body) {
  const content = Buffer.from(JSON.stringify(body));
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': content.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(content);
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

async function readJson(request, limit = MAX_BODY) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'seats/too-large');
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'seats/bad-json'); }
}

async function authenticate(request, { sensitive = false } = {}) {
  const match = String(request.headers.authorization || '').match(/^Bearer (.+)$/);
  if (!match) throw new HttpError(401, 'seats/unauthenticated');
  let token;
  // 一般請求只驗證 token 的簽章與效期；撤銷檢查只用在敏感操作（S4，見 assertNotRevoked）。
  try { token = await auth.verifyIdToken(match[1]); } catch { throw new HttpError(401, 'seats/unauthenticated'); }
  if (token.firebase?.sign_in_provider !== 'google.com' || !token.email_verified) throw new HttpError(403, 'seats/forbidden');
  if (sensitive) await assertNotRevoked(match[1]);
  const user = { uid: token.uid, email: normalizeEmail(token.email), admin: token.admin === true };
  if (user.admin) rememberAdminUid(user.uid);
  return user;
}

let revocationWarnedAt = 0;
/**
 * S4：敏感操作（帳密、退選、管理員）檢查 token 是否已被撤銷或帳號已停用，被停用的帳號不能再用到 token 過期。
 * 需要服務帳戶有 roles/firebaseauth.viewer（cloud/deploy_seats.sh 會設定）。
 * 只有「確定已撤銷／停用」才拒絕；權限不足或 Auth API 暫時故障時照常放行並通知管理員，
 * 避免重演 1.7.0（服務帳戶沒有 Auth 權限，最高管理員的每個請求都回 401）。
 */
async function assertNotRevoked(rawToken) {
  try {
    await auth.verifyIdToken(rawToken, true);
  } catch (error) {
    const code = String(error?.code || '');
    if (code === 'auth/id-token-revoked' || code === 'auth/user-disabled' || code === 'auth/user-not-found') {
      throw new HttpError(401, 'seats/revoked', '登入已失效，請重新登入。');
    }
    log('WARNING', 'Token revocation check unavailable', { code: code || null });
    if (Date.now() - revocationWarnedAt > 6 * 60 * 60_000) {
      revocationWarnedAt = Date.now();
      alertAdmin('auth:revocation', `無法檢查登入是否已被撤銷（${code || '未知錯誤'}），敏感操作暫時只驗證簽章。請確認 yzu-seats-run 有 roles/firebaseauth.viewer。`).catch(() => {});
    }
  }
}

function requireSuperAdmin(user) {
  if (!user.admin) throw new HttpError(403, 'seats/forbidden');
}

async function permissionsFor(email, cache = null) {
  const read = async (id) => {
    if (cache?.has(id)) return cache.get(id);
    const snap = await db.doc(`grants/${id}`).get();
    const data = snap.exists ? snap.data() : null;
    cache?.set(id, data);
    return data;
  };
  const [all, own] = await Promise.all([read(ALL_USERS_KEY), email ? read(email) : null]);
  return resolvePermissions(all, own);
}

async function requireSeatQuery(user) {
  const permissions = await permissionsFor(user.email);
  if (!permissions.seatQuery) throw new HttpError(403, 'seats/forbidden', '管理員尚未開放你的餘額查詢權限。');
  return permissions;
}

async function requireNotify(user) {
  const permissions = await requireSeatQuery(user);
  if (!permissions.notify) throw new HttpError(403, 'seats/notify-forbidden', '管理員尚未開放你的有名額通知。');
  return permissions;
}

// ---------- 管理員設定（seatConfig/main，由 /admin 頁面寫入） ----------

async function loadConfig({ force = false } = {}) {
  if (!force && Date.now() - configCache.at < CONFIG_TTL_MS) return configCache.value;
  try {
    const snap = await db.doc('seatConfig/main').get();
    configCache = { at: Date.now(), value: snap.exists ? snap.data() : {} };
  } catch (error) {
    log('WARNING', 'Seat config read failed', { code: error?.code ?? null });
  }
  return configCache.value;
}

async function currentPurgeAt() {
  const config = await loadConfig();
  return sessionExpiry(new Date(), PURGE_AT, config.sessionPurgeAt);
}

async function adminChatId() {
  const config = await loadConfig();
  if (isTelegramChatId(config.adminTelegramChatId)) return config.adminTelegramChatId;
  return isTelegramChatId(TELEGRAM_ADMIN_FALLBACK) ? TELEGRAM_ADMIN_FALLBACK : '';
}

// ---------- 學校登入（加密的 cookie） ----------

async function loadSession(uid, snap = null) {
  const doc = snap || await db.doc(`seatSessions/${uid}`).get();
  if (!doc.exists) return null;
  const session = doc.data();
  // 以目前的清除時間判斷：管理員延後或提前時，舊的 session 跟著生效。
  if (!isSessionUsable({ ...session, expiresAt: await currentPurgeAt() }, new Date())) return null;
  try { return { ...session, jar: openJson(session.sealed, key, uid) }; } catch { return null; }
}

async function saveJar(uid, jar) {
  await db.doc(`seatSessions/${uid}`).update({ sealed: sealJson(jar, key, uid), lastOkAt: FieldValue.serverTimestamp() });
}

/**
 * 1.9.5「需要時才登入」：要查詢時才取得學校登入。cookie 已經丟掉（或失效被刪）而且有儲存帳密時，現在自動登入。
 * 使用者按過「登出」、重試已停止或沒有儲存帳密時回傳 null。
 */
async function sessionFor(uid, email = '') {
  const session = await loadSession(uid);
  if (session) return session;
  return (await storedRelogin(uid, email, 'auto')) === 'ok' ? loadSession(uid) : null;
}

async function markSessionExpired(uid) {
  await db.doc(`seatSessions/${uid}`).delete();
  await db.doc(`seatWatches/${uid}`).set({ sessionValid: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

/** S6：這個執行個體上次寫入的各系所人數（記憶體），沒變就不再寫看板與歷史。 */
const lastBoardWrite = new Map();

async function writeBoard(termKey, deptSeats, deptNo = '') {
  const boardKey = `${termKey}|${deptNo}`;
  if (deptNo && boardUnchanged(lastBoardWrite.get(boardKey), deptSeats, Date.now())) return;
  if (deptNo) lastBoardWrite.set(boardKey, { at: Date.now(), signature: seatSignature(deptSeats) });
  const at = Timestamp.now();
  const courses = Object.fromEntries(Object.entries(deptSeats).map(([courseKey, seat]) => [courseKey, { e: seat.enrolled, l: seat.limit, at }]));
  if (!Object.keys(courses).length) return;
  // merge:true 會逐層合併 map，其他系所的資料不受影響。
  await db.doc(`seatBoard/${termKey}`).set({ courses, updatedAt: at }, { merge: true });
  if (deptNo) await writeSeatHistory(termKey, deptNo, deptSeats, at.toMillis());
}

/** 人數歷史（F8）：每個系所一份文件，每門課只在人數變動時加一點，最多 120 點。 */
async function writeSeatHistory(termKey, deptNo, deptSeats, atMs) {
  try {
    const ref = db.doc(`seatHistory/${termKey}_${deptNo}`);
    const previous = (await ref.get()).data()?.courses || {};
    const changed = {};
    for (const [courseKey, seat] of Object.entries(deptSeats)) {
      const next = appendSeatHistory(previous[courseKey], seat, atMs);
      if (next !== previous[courseKey]) changed[courseKey] = next;
    }
    if (Object.keys(changed).length) await ref.set({ courses: changed, term: termKey, updatedAt: Timestamp.fromMillis(atMs) }, { merge: true });
  } catch (error) {
    log('WARNING', 'Seat history write failed', { code: error?.code ?? null });
  }
}

// ---------- 系統紀錄（永久保存）與管理員控制 ----------

/** 寫一筆系統紀錄；失敗不影響主要流程。不記錄密碼、cookie 或課表內容。 */
async function audit(entry) {
  try {
    const record = auditRecord(entry);
    await db.collection('seatAudit').add({ ...record, at: Timestamp.fromDate(record.at) });
  } catch (error) {
    log('WARNING', 'Audit write failed', { code: error?.code ?? null });
  }
}

const controlRef = () => db.doc('seatControl/config');
// FEATURE-001：選課公告來源、爬蟲與時程版本管理（cloud/announceService.js）。第一次用到時才建立。
let announceService = null;
const announceApi = () => (announceService ??= createAnnounceService({
  db, Timestamp, FieldValue, HttpError, audit, log, controlRef, loadControl, notifyAdmin: (text, level) => notifyAdmin(text, level),
}));
async function loadControl() {
  return (await controlRef().get()).data() || {};
}

/** 全站設定（公告、維護、功能開關）；讀不到時視為全部開放。 */
async function loadSite() {
  try { return normalizeSiteConfig((await db.doc('siteConfig/public').get()).data()); } catch { return normalizeSiteConfig(null); }
}

/** 緊急停止中：所有會連到學校系統的操作都拒絕。 */
async function requireRunning() {
  const control = await loadControl();
  if (isEmergencyStopped(control)) {
    throw new HttpError(503, 'seats/maintenance', control.emergency.reason ? `系統暫停中：${control.emergency.reason}` : '系統暫停中，請稍後再試。');
  }
}

async function lastSynced(termKey, deptNo, syncState = null) {
  const memory = deptSyncedAt.get(`${termKey}|${deptNo}`) || 0;
  const stored = syncState?.synced?.[deptNo]?.toMillis?.() || 0;
  return Math.max(memory, stored);
}

async function recordSynced(termKey, deptNos, at = Timestamp.now()) {
  if (!deptNos.length) return;
  for (const deptNo of deptNos) deptSyncedAt.set(`${termKey}|${deptNo}`, at.toMillis());
  await db.doc(`seatSync/${termKey}`).set({ synced: Object.fromEntries(deptNos.map((deptNo) => [deptNo, at])) }, { merge: true });
}

/** 看板上某些課的人數（給一分鐘內剛同步過、不能再查的系所使用）。 */
async function boardSeats(termKey) {
  const snap = await db.doc(`seatBoard/${termKey}`).get();
  const courses = snap.exists ? snap.data().courses || {} : {};
  return Object.fromEntries(Object.entries(courses).map(([courseKey, value]) => [courseKey, { enrolled: value.e, limit: value.l }]));
}

/**
 * 查一個系所的人數並寫入看板；一分鐘內已同步過時不查，回傳 null（呼叫端改用看板資料）。
 */
async function syncDepartment(jar, termKey, deptNo, { syncState = null, record = true } = {}) {
  if (isFresh(await lastSynced(termKey, deptNo, syncState), new Date())) return null;
  // 先佔住時間，避免同一輪內重複查詢；查詢失敗就還原，讓其他有效的登入可以立刻重試。
  const release = reserveSync(deptSyncedAt, `${termKey}|${deptNo}`);
  let seats;
  try {
    seats = await portal.departmentSeats(jar, { termKey, deptNo });
  } catch (error) {
    release();
    throw error;
  }
  await writeBoard(termKey, seats, deptNo);
  // 全校輪替時由呼叫端在最後一次寫入，減少 Firestore 寫入次數。
  if (record) await recordSynced(termKey, [deptNo]);
  return seats;
}

function isSessionExpiredError(error) {
  return error instanceof PortalError && error.code === 'portal/session-expired';
}

function portalStatus(error) {
  if (!(error instanceof PortalError)) return null;
  if (error.code === 'portal/session-expired') return new HttpError(409, 'seats/session-expired', '學校登入已失效，請重新登入。');
  if (error.code === 'portal/login-captcha') return new HttpError(400, 'seats/login-captcha', '驗證碼錯誤，請重新輸入。');
  if (error.code === 'portal/login-credentials') return new HttpError(400, 'seats/login-credentials', '帳號或密碼錯誤。');
  if (error.code.startsWith('portal/login')) return new HttpError(400, 'seats/login-failed', '登入失敗，請確認帳號、密碼與驗證碼。');
  return new HttpError(502, 'seats/portal-unavailable', '學校系統暫時無法使用。');
}

// ---------- 通知：Telegram 與網頁推播 ----------

async function telegramSend(chatId, text) {
  if (!TELEGRAM_TOKEN) return { ok: false, description: 'Telegram bot 尚未設定。' };
  try {
    const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return { ok: true };
    let description = `HTTP ${response.status}`;
    try { description = String((await response.json()).description || description).slice(0, 200); } catch { /* 非 JSON */ }
    return { ok: false, description };
  } catch (error) {
    return { ok: false, description: error?.name === 'TimeoutError' ? 'Telegram 逾時。' : 'Telegram 無法連線。' };
  }
}

/** 管理員通知的分級規則（R17，/admin 的「餘額服務設定」）。 */
async function adminAlertAllowed(level) {
  return allowAlert((await loadConfig()).alertPolicy, level, new Date());
}

/** 通知管理員（排程錯誤等）；同一種狀況一小時最多一次。管理員 Telegram 與站內通知都收得到。 */
async function alertAdmin(kind, text) {
  if (!(await adminAlertAllowed(alertLevelOf(kind)))) return;
  if (!alertGate(kind)) return;
  const chatId = await adminChatId();
  if (chatId) await telegramSend(chatId, `［YZU Classes 管理通知］\n${text}`);
  const uid = await getAdminUid();
  if (uid) await inboxAdd(uid, { kind: 'admin', title: '管理通知', body: text, level: 'warn', url: '/admin' });
}

/** 站內通知的連結只允許本站路徑或元智網域，避免變成釣魚連結。 */
function safeInboxUrl(url) {
  const value = String(url || '');
  if (/^\/(?!\/)\S{0,200}$/.test(value)) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && /(^|\.)yzu\.edu\.tw$/i.test(parsed.hostname) ? parsed.toString().slice(0, 300) : '';
  } catch { return ''; }
}

/**
 * 站內通知（右上角鈴鐺）：inbox/{uid}/items。使用者可以標為已讀、刪除（移到「我的 → 通知記錄」）。
 * @returns {Promise<boolean>} 是否寫入
 */
async function inboxAdd(uid, { kind = 'info', title, body = '', url = '', level = 'info' }) {
  if (!uid || !title) return false;
  try {
    const now = Date.now();
    await db.collection(`inbox/${uid}/items`).add({
      kind: String(kind).slice(0, 30),
      title: String(title).slice(0, 120),
      body: String(body || '').slice(0, 1200),
      url: safeInboxUrl(url),
      level: ['info', 'ok', 'warn'].includes(level) ? level : 'info',
      read: false,
      deleted: false,
      createdAt: Timestamp.fromMillis(now),
      expireAt: Timestamp.fromMillis(now + INBOX_TTL_MS),
    });
    return true;
  } catch (error) {
    log('WARNING', 'Inbox write failed', { code: error?.code ?? null });
    return false;
  }
}

/** 網頁推播：送到這個人所有訂閱的裝置；失效的訂閱順手刪除。 */
async function pushUser(uid, { title, body, url }) {
  if (!pusher.enabled) return false;
  const ref = db.doc(`seatNotify/${uid}`);
  const data = (await ref.get()).data() || {};
  const subscriptions = Array.isArray(data.push) ? data.push : [];
  if (!subscriptions.length) return false;
  const results = await Promise.all(subscriptions.map((subscription) => pusher.send(subscription, { title, body, url })));
  const kept = subscriptions.filter((_, index) => results[index] !== 'gone');
  if (kept.length !== subscriptions.length) {
    await ref.set({ push: kept }, { merge: true });
    await db.doc(`seatWatches/${uid}`).set({ pushCount: kept.length }, { merge: true });
  }
  return results.includes('ok');
}

/**
 * 通知使用者：一律寫站內通知；另外送網頁推播（有訂閱的裝置）與 email（有 Email 權限且開啟該種類）。
 * 「有名額」通知需要「有名額通知」權限。
 * @returns {Promise<boolean>} 至少一個管道送達
 */
async function notifyUser(uid, permissions, { text, title, body, url, kind = 'seatOpen', email = '', level = 'info' }) {
  if (kind === 'seatOpen' && !permissions?.notify) return false;
  let delivered = await inboxAdd(uid, { kind, title, body: text || body, url, level });
  if (email) delivered = (await emailUser(uid, email, kind, { subject: title, text }, permissions)) || delivered;
  try { delivered = (await pushUser(uid, { title, body: body || text, url })) || delivered; } catch (error) {
    log('WARNING', 'Push notify failed', { code: error?.code ?? null });
  }
  return delivered;
}

/**
 * 依使用者的 email 通知設定寄信。需要「Email 通知」權限（最高管理員一律可以）；沒設定 SMTP、沒有該種類的權限或使用者關掉時不寄。
 * @returns {Promise<boolean>} 是否寄出
 */
async function emailUser(uid, email, kind, { subject, text }, permissions = null) {
  if (!mailer.enabled || !email) return false;
  // 寄給管理員的機器人與同步通知也依分級規則（R17）。
  if (email === SUPER_ADMIN_EMAIL && /^(bot|sync)/.test(kind) && !(await adminAlertAllowed(alertLevelOf(kind)))) return false;
  try {
    const resolved = permissions && 'email' in permissions ? permissions : await permissionsFor(email);
    if (email !== SUPER_ADMIN_EMAIL && !resolved.email) return false;
    const allowed = allowedNotifyKinds(resolved, email === SUPER_ADMIN_EMAIL);
    const prefs = (await db.doc(`seatNotify/${uid}`).get()).data()?.email;
    if (!wantsEmail(prefs, kind, allowed)) return false;
    return await mailer.send({ to: email, subject, text });
  } catch (error) {
    log('WARNING', 'Email notify failed', { kind, code: error?.code ?? null });
    return false;
  }
}

/** 登入結果等個人通知：寫站內通知；最高管理員另外依分級規則送管理員 Telegram。失敗不影響主要流程。 */
async function userNotice(uid, email, { title, text, level = 'info', kind = 'info' }) {
  try {
    if (email === SUPER_ADMIN_EMAIL) await notifyAdmin(text, level === 'ok' ? 'info' : level);
    await inboxAdd(uid, { kind, title, body: text, level, url: '/' });
  } catch (error) {
    log('WARNING', 'User notice failed', { code: error?.code ?? null });
  }
}

/** 追蹤歷史（「我的 → 課程追蹤」）：寫在 seatWatches/{uid}.history，最新的在前。 */
async function addWatchHistory(uid, entries) {
  try {
    const ref = db.doc(`seatWatches/${uid}`);
    const previous = (await ref.get()).data()?.history;
    await ref.set({ history: appendWatchHistory(previous, entries, Timestamp.now()) }, { merge: true });
  } catch (error) {
    log('WARNING', 'Watch history write failed', { code: error?.code ?? null });
  }
}

/**
 * 學校登入失效時的處理（1.9.5）：
 * 1. 有儲存選課助手帳密：自動重新連線，成功就不打擾使用者，呼叫端可以立刻用新的登入繼續查詢。
 * 2. 重新連線暫時失敗（或還在等下一次重試）：保留追蹤清單，標記 reconnect.pending，之後的排程會自動重試；
 *    只在第一次失敗時通知一次。
 * 3. 沒有儲存帳密、或重試已停止：刪除登入；有在追蹤課才通知「追蹤暫停」，沒在追蹤就只寫一筆紀錄，不發錯誤通知。
 * @returns {Promise<boolean>} 是否已經重新連線（true 時 seatSessions/{uid} 是新的登入）
 */
async function expireSession(uid, permissions, email = '') {
  const watchRef = db.doc(`seatWatches/${uid}`);
  const outcome = await storedRelogin(uid, email, 'auto');
  if (outcome === 'ok') return true;
  const watch = (await watchRef.get()).data() || {};
  const address = email || watch.email || '';
  const tracking = Boolean(watch.active) && (watch.courses || []).length > 0;
  await markSessionExpired(uid);
  if (!tracking) {
    // 沒有在追蹤任何課：學校端自然逾時是正常的，不發「追蹤錯誤」通知，需要時再連線（或開始追蹤時自動連線）即可。
    await watchRef.set({ reconnect: { pending: false } }, { merge: true });
    await addWatchHistory(uid, { type: 'info', text: '學校登入已逾時（目前沒有追蹤中的課程，不影響任何功能）。' });
    return false;
  }
  if (outcome === 'failed' || outcome === 'wait') {
    // 還會自動重試：追蹤清單保留。
    const firstFailure = !watch.reconnect?.notifiedAt;
    await watchRef.set({ reconnect: { pending: true, ...(firstFailure && outcome === 'failed' ? { notifiedAt: Timestamp.now() } : {}) } }, { merge: true });
    if (outcome === 'failed') await addWatchHistory(uid, { type: 'info', text: '學校登入逾時，自動重新連線暫時失敗，稍後會自動重試；追蹤清單會保留。' });
    if (firstFailure && outcome === 'failed') {
      await notifyUser(uid, permissions, {
        text: '學校登入逾時，自動重新連線暫時失敗。系統會每隔幾分鐘自動重試，追蹤清單會保留；如果一直失敗，請到 YZU Classes「工具 → 選課助手」按「連線」。',
        title: '學校登入逾時，正在自動重新連線',
        body: '追蹤清單會保留，系統會自動重試。',
        level: 'warn', url: '/', kind: 'watchError', email: address,
      });
    }
    return false;
  }
  await watchRef.set({ reconnect: { pending: false } }, { merge: true });
  const gaveUp = outcome === 'gave-up';
  await addWatchHistory(uid, { type: 'error', text: gaveUp ? '自動重新連線多次失敗，追蹤暫停。' : '學校登入已失效，追蹤暫停。' });
  const hint = gaveUp
    ? '自動重新連線多次失敗（可能是學校密碼已變更），餘額追蹤暫停。請到 YZU Classes「工具 → 選課助手」更新帳密或按「連線」，追蹤會自動繼續。'
    : '學校登入已失效，餘額追蹤暫停。請到 YZU Classes「工具 → 選課助手」重新連線；在選課助手儲存帳密後，之後逾時會自動重新連線。';
  await notifyUser(uid, permissions, {
    text: hint,
    title: '追蹤錯誤：學校登入已失效',
    body: '餘額追蹤暫停，請到「工具 → 選課助手」重新連線。',
    level: 'warn',
    url: '/',
    kind: 'watchError',
    email: address,
  });
  return false;
}

// ---------- 使用者 API ----------

async function startLogin(user) {
  await requireSeatQuery(user);
  await requireRunning();
  const now = Date.now();
  const recent = (loginAttempts.get(user.uid) || []).filter((time) => now - time < 10 * 60_000);
  if (recent.length >= 6) throw new HttpError(429, 'seats/too-many-attempts', '嘗試太多次，請 10 分鐘後再試，以免學校帳號被鎖。');
  loginAttempts.set(user.uid, [...recent, now]);
  for (const [id, pending] of pendingLogins) if (pending.expires < now) pendingLogins.delete(id);

  const { state, captcha, captchaType } = await portal.startLogin();
  const loginId = randomUUID();
  pendingLogins.set(loginId, { uid: user.uid, state, expires: now + LOGIN_TTL_MS });
  // autoCaptcha：伺服器已取得驗證碼，使用者不用輸入（驗證碼本身不回傳給前端）。
  return { loginId, captcha: `data:${captchaType};base64,${captcha.toString('base64')}`, autoCaptcha: Boolean(state.autoCode), expiresInSec: LOGIN_TTL_MS / 1000 };
}

async function finishLogin(user, body) {
  await requireSeatQuery(user);
  await requireRunning();
  const pending = pendingLogins.get(String(body.loginId || ''));
  if (!pending || pending.uid !== user.uid || pending.expires < Date.now()) {
    throw new HttpError(410, 'seats/login-expired', '驗證碼已過期，請重新取得。');
  }
  pendingLogins.delete(String(body.loginId));
  const account = String(body.account || '').trim();
  const password = String(body.password || '');
  // 使用者沒輸入驗證碼時，用伺服器自動取得的驗證碼。
  const code = String(body.code || '').trim() || pending.state.autoCode || '';
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(account) || !password || password.length > 128 || !/^[A-Za-z0-9]{3,8}$/.test(code)) {
    throw new HttpError(400, 'seats/bad-request', '請完整填寫帳號、密碼與驗證碼。');
  }
  const expiresAt = await currentPurgeAt();
  if (expiresAt <= new Date()) throw new HttpError(403, 'seats/closed', '本學期選課已結束，餘額查詢已關閉。');
  let jar;
  try {
    jar = await portal.finishLogin(pending.state, { account, password, code });
  } catch (error) {
    await audit({ kind: 'portal-login', system: 'portalfun', uid: user.uid, email: user.email, ok: false, code: error?.code || 'error', trigger: 'user' });
    const reason = portalStatus(error)?.message || '學校系統暫時無法使用。';
    await addWatchHistory(user.uid, { type: 'loginFail', text: reason });
    await emailUser(user.uid, user.email, 'loginFail', {
      subject: '學校登入失敗',
      text: `你剛才登入「全校課程查詢系統」失敗：${reason}\n如果不是你本人操作，請盡快更改學校密碼。`,
    });
    await userNotice(user.uid, user.email, { kind: 'loginFail', title: '學校登入失敗', text: `【學校登入】失敗：${reason}`, level: 'warn' });
    throw error;
  }
  await audit({ kind: 'portal-login', system: 'portalfun', uid: user.uid, email: user.email, trigger: 'user' });
  await db.doc(`seatSessions/${user.uid}`).set({
    sealed: sealJson(jar, key, user.uid),
    status: 'ok',
    email: user.email,
    accountHint: `${account.slice(0, 3)}***`,
    createdAt: FieldValue.serverTimestamp(),
    lastOkAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromDate(expiresAt),
  });
  await db.doc(`seatWatches/${user.uid}`).set({
    email: user.email, sessionValid: true, accountHint: `${account.slice(0, 3)}***`, reconnect: FieldValue.delete(),
    sessionExpiresAt: Timestamp.fromDate(expiresAt), updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  log('INFO', 'Seat session created', { uid: user.uid });
  await addWatchHistory(user.uid, { type: 'loginOk', text: `已登入 ${account.slice(0, 3)}***` });
  await userNotice(user.uid, user.email, { kind: 'loginOk', title: '學校登入成功', text: `【學校登入】成功（${account.slice(0, 3)}***），登入狀態保存到 ${expiresAt.toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })}。`, level: 'ok' });
  await emailUser(user.uid, user.email, 'loginOk', {
    subject: '學校登入成功',
    text: `已登入「全校課程查詢系統」（${account.slice(0, 3)}***）。登入狀態加密保存到 ${expiresAt.toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })}，之後自動刪除。\n如果不是你本人操作，請到「工具 → 選課助手」登出並更改學校密碼。`,
  });
  return { ok: true, expiresAt: expiresAt.toISOString() };
}

/** 學校登入成功後：加密保存 cookie，並更新追蹤清單上的登入狀態。 */
async function saveSeatSession(uid, email, account, jar, expiresAt) {
  await db.doc(`seatSessions/${uid}`).set({
    sealed: sealJson(jar, key, uid),
    status: 'ok',
    email,
    accountHint: `${account.slice(0, 3)}***`,
    createdAt: FieldValue.serverTimestamp(),
    lastOkAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromDate(expiresAt),
  });
  await db.doc(`seatWatches/${uid}`).set({
    email, sessionValid: true, accountHint: `${account.slice(0, 3)}***`,
    sessionExpiresAt: Timestamp.fromDate(expiresAt), updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

/**
 * 選課助手：用伺服器加密保存的那一組帳密（自動選課用的）登入「全校課程查詢系統」，不必再輸入帳密與驗證碼。
 * trigger：'user'（使用者按「連線」，失敗時丟出錯誤）或 'auto'（排程發現登入失效時自動重新連線）。
 * 1.9.5：自動重新連線的頻率由 seatWatches/{uid}.reconnect 控制（見 seatLogic.reloginAllowed）：
 * 成功後 5 分鐘內不再自動登入；失敗時 5、10、20、40、60 分鐘後重試，連續 6 次或帳密錯誤就停止。
 * @returns {Promise<'ok'|'no-stored'|'wait'|'failed'|'gave-up'>}
 */
async function storedRelogin(uid, email, trigger = 'auto') {
  let attempted = false;
  const watchRef = db.doc(`seatWatches/${uid}`);
  let reconnect = null;
  try {
    const bot = (await botRef(uid).get()).data() || {};
    if (!bot.sealedCredentials) return 'no-stored';
    reconnect = (await watchRef.get()).data()?.reconnect || null;
    if (trigger === 'auto') {
      const allowed = reloginAllowed(reconnect, Date.now());
      // 使用者自己按了「登出」：不替他自動登入回去。
      if (allowed.reason === 'logged-out') return 'no-stored';
      if (!allowed.ok) return allowed.reason === 'gave-up' ? 'gave-up' : 'wait';
    }
    const expiresAt = await currentPurgeAt();
    if (expiresAt <= new Date()) return 'no-stored';
    attempted = true;
    const credentials = openJson(bot.sealedCredentials, key, credentialContext(uid));
    const { state } = await portal.startLogin();
    if (!state.autoCode) throw new PortalError('portal/login-captcha', '驗證碼無法自動辨識，請再試一次。');
    const jar = await portal.finishLogin(state, { account: credentials.account, password: credentials.password, code: state.autoCode });
    await saveSeatSession(uid, email, credentials.account, jar, expiresAt);
    await watchRef.set({ storedLoginAt: Timestamp.now(), reconnect: recordRelogin(reconnect, { ok: true }, Date.now()) }, { merge: true });
    await audit({ kind: 'portal-login', system: 'portalfun', uid, email, trigger, detail: '使用選課助手儲存的帳密' });
    // 1.9.5：需要時才登入是常態，成功不寫追蹤歷史（稽核紀錄仍會留下）；從失敗恢復時才寫一筆。
    if (trigger === 'auto' && (Number(reconnect?.failures) || 0) > 0) await addWatchHistory(uid, { type: 'loginOk', text: '已用儲存的帳密重新連線，追蹤繼續。' });
    return 'ok';
  } catch (error) {
    if (attempted) {
      await audit({ kind: 'portal-login', system: 'portalfun', uid, email, trigger, ok: false, code: error?.code || 'error', detail: '使用選課助手儲存的帳密' });
      // 使用者自己按「連線」失敗不算自動重試的次數（錯誤直接顯示在畫面上）。
      if (trigger === 'auto') {
        const next = recordRelogin(reconnect, { ok: false, code: error?.code || null }, Date.now());
        await watchRef.set({ reconnect: next }, { merge: true }).catch(() => {});
        log('WARNING', 'Stored relogin failed', { uid, code: error?.code ?? null, failures: next.failures });
        return next.gaveUp ? 'gave-up' : 'failed';
      }
    }
    if (trigger === 'user') throw error;
    log('WARNING', 'Stored relogin failed', { uid, code: error?.code ?? null });
    return 'failed';
  }
}

/** POST /api/seats/login/stored：選課助手的「連線」按鈕（需要已儲存帳密）。 */
async function storedLogin(user) {
  await requireSeatQuery(user);
  await requireRunning();
  const now = Date.now();
  const recent = (loginAttempts.get(user.uid) || []).filter((time) => now - time < 10 * 60_000);
  if (recent.length >= 6) throw new HttpError(429, 'seats/too-many-attempts', '嘗試太多次，請 10 分鐘後再試，以免學校帳號被鎖。');
  loginAttempts.set(user.uid, [...recent, now]);
  const bot = (await botRef(user.uid).get()).data() || {};
  if (!bot.sealedCredentials) throw new HttpError(409, 'seats/no-stored', '還沒有儲存學校帳密。');
  try {
    await storedRelogin(user.uid, user.email, 'user');
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const mapped = portalStatus(error);
    if (mapped) throw mapped;
    throw new HttpError(502, 'seats/portal-unavailable', '學校系統暫時無法使用。');
  }
  await addWatchHistory(user.uid, { type: 'loginOk', text: '已用儲存的帳密連線。' });
  return { ok: true, expiresAt: (await currentPurgeAt()).toISOString() };
}

async function refresh(user, body) {
  await requireSeatQuery(user);
  await requireRunning();
  const term = String(body.term || '');
  const depts = [...new Set((Array.isArray(body.deptNos) ? body.deptNos : []).map(String))];
  if (!TERM_KEY.test(term) || !depts.length || depts.length > MAX_REFRESH_DEPTS || !depts.every((d) => DEPT_NO.test(d))) {
    throw new HttpError(400, 'seats/bad-request');
  }
  const last = lastRefresh.get(user.uid) || 0;
  if (Date.now() - last < REFRESH_COOLDOWN_MS) {
    throw new HttpError(429, 'seats/cooldown', '每分鐘最多查詢一次，看板上的資料仍可使用。');
  }
  lastRefresh.set(user.uid, Date.now());
  // 1.9.5：需要時才登入（登入已逾時但有儲存帳密時，先自動登入再查）。
  let session = await sessionFor(user.uid, user.email);
  if (!session) throw new HttpError(409, 'seats/no-session', '請先登入學校帳號。');
  const seats = {};
  const queried = [];
  let board = null;
  for (let attempt = 0; ; attempt += 1) {
    try {
      for (const deptNo of depts) {
        if (queried.includes(deptNo)) continue;
        const deptSeats = await syncDepartment(session.jar, term, deptNo);
        // 一分鐘內別人（或排程）剛查過這個系所：直接回傳看板上的人數。
        if (deptSeats) { Object.assign(seats, deptSeats); queried.push(deptNo); } else Object.assign(seats, (board ??= await boardSeats(term)));
      }
      break;
    } catch (error) {
      if (isSessionExpiredError(error) && attempt === 0 && await storedRelogin(user.uid, user.email, 'auto') === 'ok') {
        session = await loadSession(user.uid);
        if (session) continue;
      }
      // 使用者正在頁面上，直接看到錯誤，不另外通知。
      if (isSessionExpiredError(error)) await markSessionExpired(user.uid);
      await audit({ kind: 'refresh', system: 'portalfun', uid: user.uid, email: user.email, term, depts, ok: false, code: error?.code || 'error', trigger: 'user' });
      throw error;
    }
  }
  await saveJar(user.uid, session.jar);
  await audit({
    kind: 'refresh', system: 'portalfun', uid: user.uid, email: user.email, term, depts: queried, trigger: 'user',
    detail: queried.length < depts.length ? `一分鐘內已同步、改用看板：${depts.filter((d) => !queried.includes(d)).join(',')}` : '',
  });
  return { term, seats };
}

async function putWatches(user, body) {
  const permissions = await permissionsFor(user.email);
  const term = String(body.term || '');
  if (!TERM_KEY.test(term)) throw new HttpError(400, 'seats/bad-request');
  let courses;
  try { courses = normalizeWatchList(permissions, body.courses); } catch (error) {
    throw new HttpError(error.code === 'seats/forbidden' ? 403 : 400, error.code, error.message);
  }
  const ref = db.doc(`seatWatches/${user.uid}`);
  const current = (await ref.get()).data() || {};
  const previous = current.courses || [];
  const merged = courses.map((course) => {
    const old = previous.find((item) => item.key === course.key);
    return { ...course, lastCheckedAt: old?.lastCheckedAt || null, lastSeat: old?.lastSeat || null, notifiedAt: old?.notifiedAt || null };
  });
  // 1.9.5：開始追蹤時學校登入已逾時（但沒有按登出）：交給排程用儲存的帳密自動重新連線。
  const reconnectNow = merged.length > 0 && !current.sessionValid && !current.reconnect?.loggedOut && !current.reconnect?.gaveUp
    && Boolean((await botRef(user.uid).get()).data()?.sealedCredentials);
  await ref.set({
    email: user.email, term, courses: merged, active: merged.length > 0, updatedAt: FieldValue.serverTimestamp(),
    ...(reconnectNow ? { reconnect: { pending: true } } : {}),
  }, { merge: true });
  if (merged.some((course) => course.intervalMin < 5)) await controlRef().set({ fastTick: true }, { merge: true });
  const changes = watchListChanges(previous, merged);
  if (changes.length) await addWatchHistory(user.uid, changes);
  return { term, courses: merged.map(({ key: k, deptNo, name, intervalMin }) => ({ key: k, deptNo, name, intervalMin })) };
}

async function endSession(user) {
  const session = await loadSession(user.uid);
  if (session) await portal.logout(session.jar);
  await audit({ kind: 'portal-logout', system: 'portalfun', uid: user.uid, email: user.email, trigger: 'user' });
  await db.doc(`seatSessions/${user.uid}`).delete();
  await db.doc(`seatWatches/${user.uid}`).set({ sessionValid: false, active: false, courses: [], reconnect: { loggedOut: true, pending: false }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true };
}

async function telegramLink(user) {
  await requireNotify(user);
  if (!TELEGRAM_TOKEN || !TELEGRAM_BOT) throw new HttpError(503, 'seats/telegram-unavailable', 'Telegram 通知尚未設定。');
  const code = randomBytes(9).toString('base64url');
  await db.doc(`seatLinkCodes/${code}`).set({ uid: user.uid, expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60_000) });
  return { url: `https://t.me/${TELEGRAM_BOT}?start=${code}`, expiresInSec: 600 };
}

// ---------- Email 通知設定（「我的 → 通知設定」） ----------

async function notifySettings(user) {
  const permissions = await permissionsFor(user.email);
  const data = (await db.doc(`seatNotify/${user.uid}`).get()).data() || {};
  const admin = user.admin === true;
  return {
    emailAvailable: mailer.enabled,
    // Email 通知需要權限（預設關閉）；站內通知與網頁推播所有登入的人都有。
    emailAllowed: admin || permissions.email === true,
    email: user.email,
    allowed: allowedNotifyKinds(permissions, admin),
    prefs: normalizeNotifyPrefs(data.email),
    pushAvailable: pusher.enabled,
    pushCount: Array.isArray(data.push) ? data.push.length : 0,
  };
}

async function putNotifySettings(user, body) {
  const kinds = body?.kinds && typeof body.kinds === 'object' ? body.kinds : {};
  if (typeof body?.enabled !== 'boolean' || Object.entries(kinds).some(([kind, value]) => !NOTIFY_KIND_KEYS.includes(kind) || typeof value !== 'boolean')) {
    throw new HttpError(400, 'seats/bad-request');
  }
  const prefs = normalizeNotifyPrefs({ enabled: body.enabled, kinds });
  await db.doc(`seatNotify/${user.uid}`).set({ email: { ...prefs, updatedAt: FieldValue.serverTimestamp() } }, { merge: true });
  return notifySettings(user);
}

async function testEmail(user) {
  if (!mailer.enabled) throw new HttpError(503, 'seats/email-unavailable', 'Email 通知尚未設定。');
  if (!user.admin && !(await permissionsFor(user.email)).email) throw new HttpError(403, 'seats/email-forbidden', '管理員尚未開放你的 Email 通知。');
  const last = lastEmailTest.get(user.uid) || 0;
  if (Date.now() - last < PUSH_TEST_COOLDOWN_MS) throw new HttpError(429, 'seats/cooldown', '每分鐘最多寄一次測試信。');
  lastEmailTest.set(user.uid, Date.now());
  const ok = await mailer.send({ to: user.email, subject: '測試信', text: '這是測試信。收得到這封信，表示 YZU Classes 的 email 通知設定正常。' });
  if (!ok) throw new HttpError(502, 'seats/email-failed', '測試信寄送失敗，請稍後再試。');
  return { ok: true };
}

// ---------- 網頁推播 ----------

function pushKey() {
  if (!pusher.enabled) throw new HttpError(503, 'seats/push-unavailable', '網頁推播尚未設定。');
  return { publicKey: pusher.publicKey };
}

async function pushSubscribe(user, body) {
  if (!pusher.enabled) throw new HttpError(503, 'seats/push-unavailable', '網頁推播尚未設定。');
  let subscription;
  try { subscription = validateSubscription(body.subscription); } catch (error) {
    throw new HttpError(400, error.code || 'seats/bad-subscription', error.message);
  }
  const ref = db.doc(`seatNotify/${user.uid}`);
  const push = mergeSubscriptions((await ref.get()).data()?.push, subscription);
  await ref.set({ push }, { merge: true });
  await db.doc(`seatWatches/${user.uid}`).set({ email: user.email, pushCount: push.length }, { merge: true });
  return { ok: true, devices: push.length };
}

async function pushUnsubscribe(user, body) {
  const endpoint = String(body.endpoint || '');
  const ref = db.doc(`seatNotify/${user.uid}`);
  const push = removeSubscription((await ref.get()).data()?.push, endpoint);
  await ref.set({ push }, { merge: true });
  await db.doc(`seatWatches/${user.uid}`).set({ pushCount: push.length }, { merge: true });
  return { ok: true, devices: push.length };
}

async function pushTest(user) {
  const last = lastPushTest.get(user.uid) || 0;
  if (Date.now() - last < PUSH_TEST_COOLDOWN_MS) throw new HttpError(429, 'seats/cooldown', '每分鐘最多測試一次。');
  lastPushTest.set(user.uid, Date.now());
  const delivered = await pushUser(user.uid, { title: 'YZU Classes 測試通知', body: '收到這則通知，表示這台裝置的網頁通知設定正常。', url: '/' });
  if (!delivered) throw new HttpError(409, 'seats/no-channel', '這個帳號還沒有開啟網頁通知的裝置。');
  return { ok: true };
}

// ---------- 管理員 ----------

async function adminTelegramTest(user) {
  requireSuperAdmin(user);
  if (Date.now() - lastAdminTest < ADMIN_TEST_COOLDOWN_MS) throw new HttpError(429, 'seats/cooldown', '請稍後再試。');
  lastAdminTest = Date.now();
  await loadConfig({ force: true });
  const chatId = await adminChatId();
  if (!chatId) throw new HttpError(400, 'seats/no-admin-chat', '尚未設定管理員 Telegram chat ID。');
  const result = await telegramSend(chatId, '［YZU Classes 管理通知］這是測試訊息，管理員通知設定正常。');
  if (!result.ok) throw new HttpError(502, 'seats/telegram-failed', `Telegram 傳送失敗：${result.description}`);
  return { ok: true };
}

// ---------- 選課機器人（管理員在權限頁分配；最高管理員一律可用） ----------

function requireAdmin(user) {
  if (!user.admin) throw new HttpError(403, 'seats/forbidden', '僅限管理員。');
}

async function requireCourseBot(user) {
  if (user.admin) return;
  const permissions = await permissionsFor(user.email);
  if (!permissions.courseBot) throw new HttpError(403, 'bot/forbidden', '管理員尚未開放你的選課機器人權限。');
}

const botRef = (uid) => db.doc(`courseBots/${uid}`);
const credentialContext = (uid) => `bot-credentials:${uid}`;
const jarContext = (uid) => `bot-jar:${uid}`;
const toIso = (value) => (value?.toDate ? value.toDate().toISOString() : value || null);

/** 管理員登入時記下 UID（S5：不必再用 email 向 Firebase Auth 查詢）。 */
function rememberAdminUid(uid) {
  if (adminUid === uid) return;
  adminUid = uid;
  controlRef().set({ adminUid: uid }, { merge: true }).catch(() => {});
}

async function getAdminUid() {
  if (adminUid) return adminUid;
  try { adminUid = (await loadControl()).adminUid || null; } catch { adminUid = null; }
  if (!adminUid) {
    try { adminUid = (await auth.getUserByEmail(SUPER_ADMIN_EMAIL)).uid; } catch { adminUid = null; }
  }
  return adminUid;
}

async function botStatus(user) {
  await requireCourseBot(user);
  // 選課時段依管理員發布的時程判斷（每 5 分鐘最多讀一次）。
  await announceApi().loadPublished(SYNC_TERM).catch(() => null);
  const admin = user.admin === true;
  const bot = (await botRef(user.uid).get()).data() || {};
  const term = SYNC_TERM;
  const sync = term ? (await db.doc(`seatSync/${term}`).get()).data() || {} : {};
  const synced = Object.values(sync.synced || {}).map((value) => value.toMillis());
  const session = await loadSession(user.uid);
  const window = (() => {
    const [academicYear, semester] = String(bot.term || term || '').split('-');
    const windows = selectionWindows(getRegistrationInfo({ academicYear, semester }));
    const next = nextWindow(windows, new Date());
    return { state: windowState(windows, new Date()), start: next ? new Date(next.start).toISOString() : null, end: next?.end ? new Date(next.end).toISOString() : null };
  })();
  const retention = retentionForUser((await loadControl()).credentialPurge, (await currentPurgeAt()).getTime());
  return {
    credentialsSet: Boolean(bot.sealedCredentials),
    accountHint: bot.accountHint || '',
    // S1：帳密的預定刪除時間與管理員是否已核准。
    retention,
    active: Boolean(bot.active),
    term: bot.term || term,
    intervalMin: bot.intervalMin || 5,
    groups: bot.groups || [],
    // 退選列（和加選分開、但會連動）與每門課最近的退選結果。
    drops: bot.drops || [],
    dropStatus: bot.dropStatus || {},
    doneGroups: bot.doneGroups || [],
    status: bot.status || {},
    log: bot.log || [],
    lastRunAt: toIso(bot.lastRunAt),
    pausedUntil: toIso(bot.pausedUntil),
    // 1.9.1：暫停的原因（abnormal 異常登入、out-of-period 等較晚開放的年級），舊資料沒有這個欄位時當成異常登入。
    pauseReason: bot.pauseReason || (bot.pausedUntil ? 'abnormal' : null),
    windowOnly: bot.windowOnly !== false,
    window,
    nextRunAt: (() => {
      const next = nextBotRunMs(bot, Date.now(), window);
      return next ? new Date(next).toISOString() : null;
    })(),
    captchaFails: Number(bot.captchaFails) || 0,
    check: bot.check || null,
    // BUG-004：實際選課狀態（課程清單）、排程狀態與歷史紀錄。
    heldGroups: bot.heldGroups || [],
    rearmOnDrop: bot.rearmOnDrop === true,
    stopReason: bot.stopReason || null,
    scheduleState: scheduleState(bot),
    enrollment: bot.enrollment || null,
    lastSyncAt: toIso(bot.lastSyncAt),
    history: (bot.history || []).slice(-30),
    // 全校人數同步用的是最高管理員的學校登入，只顯示給最高管理員。
    sync: !admin ? null : {
      term,
      totalDepts: (sync.depts || []).length,
      syncedDepts: synced.length,
      newestAt: synced.length ? new Date(Math.max(...synced)).toISOString() : null,
      oldestAt: synced.length ? new Date(Math.min(...synced)).toISOString() : null,
      lastRunAt: toIso(sync.lastRunAt),
      lastError: sync.lastError || null,
      sessionOk: Boolean(session),
    },
  };
}

async function putBotCredentials(user, body) {
  await requireCourseBot(user);
  const account = String(body.account || '').trim();
  const password = String(body.password || '');
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(account) || !password || password.length > 128) {
    throw new HttpError(400, 'bot/bad-request', '請輸入選課系統的帳號與密碼。');
  }
  // S1：使用者必須明確同意保存期限與用途；過了本學期的刪除時間就不再接受新的帳密。
  if (body.consent !== true) throw new HttpError(400, 'bot/consent-required', '請先勾選同意帳密的保存方式與期限。');
  const now = new Date();
  if (now >= await currentPurgeAt()) {
    throw new HttpError(409, 'bot/retention-closed', '本學期的選課已結束，暫停保存帳密；下學期開放後再設定。');
  }
  const previous = (await botRef(user.uid).get()).data() || {};
  await botRef(user.uid).set({
    sealedCredentials: sealJson({ account, password }, key, credentialContext(user.uid)),
    sealedJar: FieldValue.delete(),
    accountHint: `${account.slice(0, 3)}***`,
    credentialsSet: true,
    log: appendLog(previous.log, '已更新帳密（伺服器加密保存）。', now),
    consentAt: Timestamp.fromDate(now),
    savedAt: Timestamp.fromDate(now),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  log('INFO', 'Bot credentials saved', { uid: user.uid });
  await audit({ kind: 'bot-credentials', system: 'isdna1', uid: user.uid, email: user.email, action: 'saved', trigger: 'user' });
  return botStatus(user);
}

async function deleteBotCredentials(user) {
  await requireCourseBot(user);
  const previous = (await botRef(user.uid).get()).data() || {};
  await botRef(user.uid).set({
    sealedCredentials: FieldValue.delete(), sealedJar: FieldValue.delete(), accountHint: '', credentialsSet: false, active: false,
    log: appendLog(previous.log, '已刪除伺服器上的帳密，機器人停止。', new Date()), updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  await audit({ kind: 'bot-credentials', system: 'isdna1', uid: user.uid, email: user.email, action: 'deleted', trigger: 'user' });
  return botStatus(user);
}

async function putBotConfig(user, body) {
  await requireCourseBot(user);
  let config;
  try { config = normalizeBotConfig(body); } catch (error) { throw new HttpError(400, error.code, error.message); }
  const active = body.active === true;
  // R2／BUG-004：和執行中的一輪共用鎖，避免這一輪用舊的設定寫回狀態、蓋掉剛儲存的設定。
  const release = await acquireBotLock(user.uid, 30_000);
  if (!release) throw new HttpError(409, 'bot/busy', '機器人正在執行，請稍後再儲存。');
  try {
  const previous = (await botRef(user.uid).get()).data() || {};
  if (active && !previous.sealedCredentials) throw new HttpError(409, 'bot/no-credentials', '請先設定選課系統帳密。');
  // 同一學期、組的內容沒變才保留「已完成」；換學期或改過的組重新嘗試（課號不含學期，跨學期會撞號）。
  const sameTerm = previous.term === config.term;
  const sameGroup = (group) => {
    const old = (previous.groups || []).find((item) => item.id === group.id);
    return old && old.courses.map((c) => c.key).join('|') === group.courses.map((c) => c.key).join('|');
  };
  const keep = (list) => (sameTerm ? (list || []).filter((id) => config.groups.some((group) => group.id === id && sameGroup(group))) : []);
  const doneGroups = keep(previous.doneGroups);
  const heldGroups = keep(previous.heldGroups);
  // 退選結果只保留還在退選列裡的課（同一學期）。
  const dropStatus = sameTerm
    ? Object.fromEntries(Object.entries(previous.dropStatus || {}).filter(([dropKey]) => config.drops.some((drop) => drop.key === dropKey)))
    : {};
  const now = new Date();
  await botRef(user.uid).set({
    ...config, active, doneGroups, heldGroups, dropStatus, email: user.email, windowOnly: body.windowOnly !== false, rearmOnDrop: body.rearmOnDrop === true,
    // 使用者按「暫停」或只儲存：記為 paused（不會被自動恢復）；啟動時清掉停止原因。
    // 已經全部完成而停止的機器人只是儲存設定時保留 completed（之後偵測到退選或重新排程才能自動恢復）。
    stopReason: active ? FieldValue.delete() : previous.stopReason === 'completed' && !previous.active ? 'completed' : 'paused',
    // 設定改了就從第一組重新輪；換學期時上學期的結果也一併清掉。
    resumeGroupId: FieldValue.delete(),
    // 儲存或啟動後，第一次失敗一定通知（之前通知過同樣的失敗也一樣）。
    failureNotices: {},
    ...(sameTerm ? {} : { status: FieldValue.delete() }),
    log: appendLog(previous.log, active ? `已啟動：每 ${config.intervalMin} 分鐘、${config.groups.length} 組${config.drops.length ? `、退選列 ${config.drops.length} 門` : ''}。` : '已儲存設定（暫停中）。', now),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  if (active && config.intervalMin < 5) await controlRef().set({ fastTick: true }, { merge: true });
  } finally {
    await release();
  }
  return botStatus(user);
}

/** 解密帳密與 cookie，登入失效時自動重新登入一次後執行 fn(client, jar)。回傳 { result, jar }。 */
async function withBotSession(uid, bot, fn) {
  let credentials;
  try { credentials = openJson(bot.sealedCredentials, key, credentialContext(uid)); } catch {
    throw new HttpError(409, 'bot/no-credentials', '帳密無法解密，請重新設定帳密。');
  }
  let jar = null;
  try { jar = bot.sealedJar ? openJson(bot.sealedJar, key, jarContext(uid)) : null; } catch { jar = null; }
  const client = getBotClient();
  try {
    if (!jar) jar = await client.login(credentials);
    return { result: await fn(client, jar), jar };
  } catch (error) {
    if (error?.code !== 'bot/session-expired') throw error;
    jar = await client.login(credentials);
    return { result: await fn(client, jar), jar };
  }
}

function botHttpError(error, label) {
  if (error instanceof HttpError) return error;
  if (error instanceof BotError) {
    const status = ['bot/credentials', 'bot/closed', 'bot/out-of-period'].includes(error.code) ? 409 : 502;
    return new HttpError(status, error.code, error.message);
  }
  log('ERROR', `Bot ${label} failed`, { code: error?.code ?? null, message: String(error?.message || '').slice(0, 200) });
  return new HttpError(502, 'bot/error', `${label === 'sync' ? '同步選課狀態' : label}失敗：${String(error?.message || '未知錯誤').slice(0, 120)}`);
}

/**
 * BUG-004：同步實際選課狀態。登入選課系統、只讀取「課程清單」，以它為準更新機器人的狀態：
 * 曾經選上但已退選的課標示為「已退選」、所屬的組移出已完成（不會再擋住重新加選）；在學校系統自己選上的課標示為已選上。
 * 讀不到課程清單（網路、登入、系統關閉）時不改任何選課狀態，只記錄錯誤，畫面顯示「無法確認」。
 * body.auto：使用者進入頁面時自動同步，冷卻中直接回傳目前狀態而不報錯。
 */
async function syncBotEnrollment(user, body) {
  await requireCourseBot(user);
  await requireRunning();
  let bot = (await botRef(user.uid).get()).data() || {};
  if (!bot.sealedCredentials) throw new HttpError(409, 'bot/no-credentials', '請先設定選課系統帳密。');
  const now = new Date();
  if (now.getTime() - (bot.lastSyncAt?.toMillis?.() || 0) < ENROLL_SYNC_COOLDOWN_MS) {
    if (body?.auto === true) return botStatus(user);
    throw new HttpError(429, 'bot/too-soon', '一分鐘內只能同步一次。');
  }
  const release = await acquireBotLock(user.uid);
  if (!release) {
    if (body?.auto === true) return botStatus(user);
    throw new HttpError(409, 'bot/busy', '機器人正在執行，請稍後再試。');
  }
  const started = Date.now();
  try {
    // 取得鎖之後再檢查一次冷卻：兩個同時送出的請求不會都連到學校系統。
    const locked = (await botRef(user.uid).get()).data() || bot;
    bot = locked;
    if (now.getTime() - (locked.lastSyncAt?.toMillis?.() || 0) < ENROLL_SYNC_COOLDOWN_MS) {
      if (body?.auto === true) return botStatus(user);
      throw new HttpError(429, 'bot/too-soon', '一分鐘內只能同步一次。');
    }
    await botRef(user.uid).set({ lastSyncAt: Timestamp.fromDate(now) }, { merge: true });
    const { result: enrolled, jar } = await withBotSession(user.uid, locked, (client, session) => client.readEnrollment(session));
    // 在鎖裡重新讀一次，確保用最新的設定比對。
    const fresh = (await botRef(user.uid).get()).data() || locked;
    const applied = reconcileEnrollment(fresh, enrolled, now);
    const dropped = applied.changes.filter((change) => change.to === 'dropped');
    let logEntries = appendLog(fresh.log, `同步實際選課狀態：${applied.changes.length ? applied.changes.map((change) => `${change.key.replace('_', ' ')} ${change.to === 'dropped' ? '已退選' : '已選上'}`).join('、') : '沒有變動'}。`, now);
    const update = {
      lastSyncAt: Timestamp.fromDate(now), sealedJar: sealJson(jar, key, jarContext(user.uid)),
      enrollment: { at: now.toISOString(), ok: true, keys: applied.enrolledTargets, lastError: null },
      status: applied.status, doneGroups: applied.doneGroups, heldGroups: applied.heldGroups, history: applied.history,
    };
    // 使用者開啟「被退選時自動重新加選」、且機器人是因為全部完成才停止的：恢復排程（使用者暫停或取消的不會被恢復）。
    if (dropped.length && fresh.rearmOnDrop === true && fresh.stopReason === 'completed' && !fresh.active) {
      update.active = true;
      update.stopReason = FieldValue.delete();
      logEntries = appendLog(logEntries, '偵測到已退選，依設定恢復加選排程。', now);
    }
    update.log = logEntries;
    await botRef(user.uid).set(update, { merge: true });
    await audit({ kind: 'bot-sync', system: 'isdna1', uid: user.uid, email: user.email, term: fresh.term || '', trigger: body?.auto ? 'page' : 'user', count: applied.changes.length, detail: '只讀課程清單、不加選或退選', durationMs: Date.now() - started });
    return { ...(await botStatus(user)), sync: { changes: applied.changes.length, dropped: dropped.map((change) => change.key) } };
  } catch (error) {
    const mapped = botHttpError(error, 'sync');
    await botRef(user.uid).set({
      lastSyncAt: Timestamp.fromDate(now),
      enrollment: { ...(bot.enrollment || {}), lastError: { at: now.toISOString(), code: mapped.code, message: String(mapped.message || '').slice(0, 160) } },
    }, { merge: true });
    await audit({ kind: 'bot-sync', system: 'isdna1', uid: user.uid, email: user.email, term: bot.term || '', trigger: body?.auto ? 'page' : 'user', ok: false, code: mapped.code });
    throw mapped;
  } finally {
    await release();
  }
}

/** BUG-004：使用者按「重新排程」：這一組重新加入加選排程。機器人是因為全部完成才停止的，會一併恢復執行。 */
async function rescheduleBotGroup(user, body) {
  await requireCourseBot(user);
  const groupId = String(body?.groupId || '');
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(groupId)) throw new HttpError(400, 'bot/bad-request', '組的代碼錯誤。');
  const release = await acquireBotLock(user.uid, 30_000);
  if (!release) throw new HttpError(409, 'bot/busy', '機器人正在執行，請稍後再試。');
  try {
    const bot = (await botRef(user.uid).get()).data() || {};
    const now = new Date();
    const next = rescheduleGroup(bot, groupId, now);
    if (!next) throw new HttpError(404, 'bot/no-targets', '找不到這一組，請重新整理後再試。');
    const resume = bot.stopReason === 'completed' && Boolean(bot.sealedCredentials);
    // set(merge) 會深度合併 map：被移除的已通知紀錄要明確寫 FieldValue.delete() 才會刪掉。
    const removedNotices = Object.keys(bot.failureNotices || {}).filter((key) => !(key in next.failureNotices));
    await botRef(user.uid).set({
      ...next,
      failureNotices: Object.fromEntries(removedNotices.map((key) => [key, FieldValue.delete()])),
      resumeGroupId: FieldValue.delete(),
      ...(resume ? { active: true, stopReason: FieldValue.delete() } : {}),
      log: appendLog(bot.log, `已重新排程：${(bot.groups.find((group) => group.id === groupId)?.courses || []).map((course) => course.key.replace('_', ' ')).join('、')}${resume ? '，機器人恢復執行' : ''}。`, now),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    await audit({ kind: 'bot-reschedule', system: 'yzu', uid: user.uid, email: user.email, term: bot.term || '', trigger: 'user', detail: groupId });
  } finally {
    await release();
  }
  return botStatus(user);
}

/** BUG-004：取消加選排程：停止機器人並清除要加選的課與結果（歷史紀錄保留）。帳密不受影響。 */
async function cancelBot(user) {
  await requireCourseBot(user);
  const release = await acquireBotLock(user.uid, 30_000);
  if (!release) throw new HttpError(409, 'bot/busy', '機器人正在執行，請稍後再試。');
  try {
    const bot = (await botRef(user.uid).get()).data() || {};
    const now = new Date();
    await botRef(user.uid).set({
      active: false, stopReason: 'cancelled', groups: [], drops: [], dropStatus: {}, doneGroups: [], heldGroups: [], status: FieldValue.delete(), failureNotices: {},
      resumeGroupId: FieldValue.delete(), history: appendHistory(bot.history, [{ at: now.toISOString(), key: '', event: 'cancelled' }]),
      log: appendLog(bot.log, '已取消加選排程。', now), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    await audit({ kind: 'bot-cancel', system: 'yzu', uid: user.uid, email: user.email, term: bot.term || '', trigger: 'user' });
  } finally {
    await release();
  }
  return botStatus(user);
}

async function runBotNow(user) {
  await requireCourseBot(user);
  await requireRunning();
  const snap = await botRef(user.uid).get();
  const bot = snap.data() || {};
  if (!bot.sealedCredentials) throw new HttpError(409, 'bot/no-credentials', '請先設定選課系統帳密。');
  // BUG-004：所有組都完成時仍可執行（這一輪會先讀課程清單，發現已退選的課就不再擋住）；只有完全沒有目標才拒絕。
  if (!(bot.groups || []).length) throw new HttpError(409, 'bot/no-targets', '還沒有要加選的課：請先勾選課程並按「儲存」或「啟動」。');
  if (!pendingGroups(bot).length && !(bot.doneGroups || []).length) throw new HttpError(409, 'bot/no-targets', '沒有等待加選的組：已退選的組請先按「重新排程」。');
  const last = bot.lastRunAt?.toMillis?.() || 0;
  if (Date.now() - last < BOT_MIN_INTERVAL_MIN * 60_000) {
    throw new HttpError(429, 'bot/too-soon', `距離上次執行不到 ${BOT_MIN_INTERVAL_MIN} 分鐘。`);
  }
  await runBotCycle(user.uid, bot, Date.now() + BOT_BUDGET_MS, 'user');
  return botStatus(user);
}

/**
 * Portal 課表 A（F1）：用機器人的登入讀選課系統的「課程清單」頁，回傳課程清單的純文字，由前端比對課號。
 * 只有目前選課的學期；選課系統沒開放時回傳 bot/closed 或 bot/out-of-period。每 2 分鐘最多一次。
 */
async function botSchedule(user) {
  await requireCourseBot(user);
  await requireRunning();
  const snap = await botRef(user.uid).get();
  const bot = snap.data() || {};
  if (!bot.sealedCredentials) throw new HttpError(409, 'bot/no-credentials', '請先在「選課機器人」設定選課系統帳密。');
  const now = Date.now();
  if (now - (bot.lastScheduleAt?.toMillis?.() || 0) < 2 * 60_000) throw new HttpError(429, 'bot/too-soon', '兩分鐘內只能查詢一次。');
  const release = await acquireBotLock(user.uid);
  if (!release) throw new HttpError(409, 'bot/busy', '機器人正在執行，請稍後再試。');
  const started = Date.now();
  let jar = null;
  try {
    let credentials;
    try { credentials = openJson(bot.sealedCredentials, key, credentialContext(user.uid)); } catch {
      throw new HttpError(409, 'bot/no-credentials', '帳密無法解密，請重新設定帳密。');
    }
    try { jar = bot.sealedJar ? openJson(bot.sealedJar, key, jarContext(user.uid)) : null; } catch { jar = null; }
    const client = getBotClient();
    let table;
    try {
      if (!jar) jar = await client.login(credentials);
      table = await client.courseTable(jar);
    } catch (error) {
      if (error?.code !== 'bot/session-expired') throw error;
      jar = await client.login(credentials);
      table = await client.courseTable(jar);
    }
    await botRef(user.uid).set({ lastScheduleAt: Timestamp.fromMillis(now), sealedJar: sealJson(jar, key, jarContext(user.uid)) }, { merge: true });
    await audit({ kind: 'bot-schedule', system: 'isdna1', uid: user.uid, email: user.email, term: SYNC_TERM, trigger: 'user', durationMs: Date.now() - started });
    return { term: SYNC_TERM, text: table.text, credits: table.credits, fetchedAt: new Date(now).toISOString() };
  } catch (error) {
    await botRef(user.uid).set({ lastScheduleAt: Timestamp.fromMillis(now) }, { merge: true });
    await audit({ kind: 'bot-schedule', system: 'isdna1', uid: user.uid, email: user.email, term: SYNC_TERM, trigger: 'user', ok: false, code: error?.code || 'error' });
    if (error instanceof BotError) {
      const status = error.code === 'bot/credentials' ? 409 : error.code === 'bot/closed' || error.code === 'bot/out-of-period' ? 409 : 502;
      throw new HttpError(status, error.code, error.message);
    }
    if (error instanceof HttpError) throw error;
    log('ERROR', 'Bot schedule failed', { code: error?.code ?? null, message: String(error?.message || '').slice(0, 200) });
    throw new HttpError(502, 'bot/error', `讀取選課清單失敗：${String(error?.message || '未知錯誤').slice(0, 120)}`);
  } finally {
    await release();
  }
}

/**
 * 登入測試：只登入選課系統（含驗證碼辨識），不加選任何課。成功時保存登入後的 cookie，下一輪正式執行可少登入一次。
 * 與「立即執行」共用 5 分鐘間隔，避免增加學校負擔。
 */
async function testBotLogin(user) {
  await requireCourseBot(user);
  await requireRunning();
  const snap = await botRef(user.uid).get();
  const bot = snap.data() || {};
  if (!bot.sealedCredentials) throw new HttpError(409, 'bot/no-credentials', '請先設定選課系統帳密。');
  const now = new Date();
  const last = Math.max(bot.lastRunAt?.toMillis?.() || 0, bot.lastTestAt?.toMillis?.() || 0);
  if (now.getTime() - last < BOT_MIN_INTERVAL_MIN * 60_000) {
    throw new HttpError(429, 'bot/too-soon', `距離上次執行不到 ${BOT_MIN_INTERVAL_MIN} 分鐘。`);
  }
  let credentials;
  try { credentials = openJson(bot.sealedCredentials, key, credentialContext(user.uid)); } catch {
    throw new HttpError(409, 'bot/no-credentials', '帳密無法解密，請重新設定帳密。');
  }
  const started = Date.now();
  let code = '';
  let text;
  let jar = null;
  try {
    jar = await getBotClient().login(credentials);
    text = `登入測試成功（${((Date.now() - started) / 1000).toFixed(1)} 秒），未加選任何課。`;
  } catch (error) {
    code = error instanceof BotError ? error.code : 'bot/error';
    text = code === 'bot/credentials' ? '登入測試失敗：帳號或密碼錯誤。'
      : code === 'bot/abnormal' ? '登入測試失敗：選課系統回報異常登入。'
        : code === 'bot/out-of-period' || code === 'bot/closed' ? `登入測試：${error.message}`
          : `登入測試失敗：${error?.message || code}`;
  }
  await botRef(user.uid).set({
    lastTestAt: Timestamp.fromDate(now),
    ...(jar ? { sealedJar: sealJson(jar, key, jarContext(user.uid)) } : {}),
    log: appendLog(bot.log, text, now),
  }, { merge: true });
  await audit({
    kind: 'bot-test', system: 'isdna1', uid: user.uid, email: user.email, term: bot.term || '', trigger: 'user',
    ok: !code, code, detail: '只登入、不加選', durationMs: Date.now() - started,
  });
  return { ...(await botStatus(user)), test: { ok: !code, message: text } };
}

/**
 * 檢查課程（不加選）：登入選課系統，確認每門要加選的課在課程清單裡找得到（含同系其他組）。
 * 只讀取課程清單、不會按加選；每分鐘最多一次，最多 10 門課。
 */
async function checkBotCourses(user, body) {
  await requireCourseBot(user);
  await requireRunning();
  const snap = await botRef(user.uid).get();
  const bot = snap.data() || {};
  if (!bot.sealedCredentials) throw new HttpError(409, 'bot/no-credentials', '請先設定選課系統帳密。');
  const list = Array.isArray(body?.courses) ? body.courses.slice(0, 10) : [];
  if (!list.length) throw new HttpError(409, 'bot/no-targets', '還沒有要檢查的課：請先勾選課程。');
  let courses;
  try {
    courses = normalizeBotConfig({ term: bot.term || SYNC_TERM, intervalMin: 5, groups: list.map((course, index) => ({ id: `c${index}`, courses: [course] })) })
      .groups.map((group) => group.courses[0]);
  } catch (error) { throw new HttpError(400, error.code, error.message); }
  const now = new Date();
  if (now.getTime() - (bot.lastCheckAt?.toMillis?.() || 0) < 60_000) throw new HttpError(429, 'bot/too-soon', '一分鐘內只能檢查一次。');
  const release = await acquireBotLock(user.uid);
  if (!release) throw new HttpError(409, 'bot/busy', '機器人正在執行，請稍後再試。');
  const started = Date.now();
  try {
    let credentials;
    try { credentials = openJson(bot.sealedCredentials, key, credentialContext(user.uid)); } catch {
      throw new HttpError(409, 'bot/no-credentials', '帳密無法解密，請重新設定帳密。');
    }
    let jar = null;
    try { jar = bot.sealedJar ? openJson(bot.sealedJar, key, jarContext(user.uid)) : null; } catch { jar = null; }
    const client = getBotClient();
    const deadline = Date.now() + BOT_BUDGET_MS;
    let results;
    try {
      if (!jar) jar = await client.login(credentials);
      results = await client.checkCourses(jar, courses, { deadline });
    } catch (error) {
      if (error?.code !== 'bot/session-expired') throw error;
      jar = await client.login(credentials);
      results = await client.checkCourses(jar, courses, { deadline });
    }
    const summary = results.map((item) => `${item.key.replace('_', ' ')} ${item.status === 'found' ? '找得到' : '找不到'}`).join('、');
    const check = { at: now.toISOString(), results };
    await botRef(user.uid).set({
      lastCheckAt: Timestamp.fromDate(now), sealedJar: sealJson(jar, key, jarContext(user.uid)), check,
      log: appendLog(bot.log, `檢查課程（未加選）：${summary || '沒有結果'}。`, now),
    }, { merge: true });
    await audit({ kind: 'bot-check', system: 'isdna1', uid: user.uid, email: user.email, term: bot.term || '', trigger: 'user', count: results.length, detail: '只讀課程清單、不加選', durationMs: Date.now() - started });
    return { ...(await botStatus(user)), check };
  } catch (error) {
    await botRef(user.uid).set({ lastCheckAt: Timestamp.fromDate(now) }, { merge: true });
    await audit({ kind: 'bot-check', system: 'isdna1', uid: user.uid, email: user.email, term: bot.term || '', trigger: 'user', ok: false, code: error?.code || 'error' });
    if (error instanceof BotError) {
      const status = ['bot/credentials', 'bot/closed', 'bot/out-of-period'].includes(error.code) ? 409 : 502;
      throw new HttpError(status, error.code, error.message);
    }
    if (error instanceof HttpError) throw error;
    log('ERROR', 'Bot check failed', { code: error?.code ?? null, message: String(error?.message || '').slice(0, 200) });
    throw new HttpError(502, 'bot/error', `檢查課程失敗：${String(error?.message || '未知錯誤').slice(0, 120)}`);
  } finally {
    await release();
  }
}

/**
 * 立即退選一門課（使用者在網站上確認後才會呼叫）：從選課清單頁按下該課的退選按鈕，再讀一次清單確認。
 * 30 秒內最多一次，和機器人共用鎖。
 */
async function dropBotCourse(user, body) {
  await requireCourseBot(user);
  await requireRunning();
  const target = String(body?.key || '');
  if (!COURSE_KEY.test(target)) throw new HttpError(400, 'bot/bad-request', '課號格式錯誤。');
  if (body?.confirm !== true) throw new HttpError(400, 'bot/bad-request', '請先確認要退選。');
  const snap = await botRef(user.uid).get();
  let bot = snap.data() || {};
  if (!bot.sealedCredentials) throw new HttpError(409, 'bot/no-credentials', '請先設定選課系統帳密。');
  const now = new Date();
  if (now.getTime() - (bot.lastDropAt?.toMillis?.() || 0) < 30_000) throw new HttpError(429, 'bot/too-soon', '剛剛才退選過，請稍候再試。');
  const release = await acquireBotLock(user.uid);
  if (!release) throw new HttpError(409, 'bot/busy', '機器人正在執行，請稍後再試。');
  const name = target.replace('_', ' ');
  try {
    // 取得鎖之後再檢查一次冷卻（兩個同時送出的退選請求只會執行一個）。
    // 之後的帳密、cookie、紀錄與狀態都用鎖內讀到的最新資料，不會蓋掉同時完成的一輪結果。
    bot = (await botRef(user.uid).get()).data() || bot;
    const locked = bot;
    if (now.getTime() - (locked.lastDropAt?.toMillis?.() || 0) < 30_000) throw new HttpError(429, 'bot/too-soon', '剛剛才退選過，請稍候再試。');
    await botRef(user.uid).set({ lastDropAt: Timestamp.fromDate(now) }, { merge: true });
    let credentials;
    try { credentials = openJson(bot.sealedCredentials, key, credentialContext(user.uid)); } catch {
      throw new HttpError(409, 'bot/no-credentials', '帳密無法解密，請重新設定帳密。');
    }
    let jar = null;
    try { jar = bot.sealedJar ? openJson(bot.sealedJar, key, jarContext(user.uid)) : null; } catch { jar = null; }
    const client = getBotClient();
    let result;
    try {
      if (!jar) jar = await client.login(credentials);
      result = await client.dropCourse(jar, target);
    } catch (error) {
      if (error?.code !== 'bot/session-expired') throw error;
      jar = await client.login(credentials);
      result = await client.dropCourse(jar, target);
    }
    const text = result.status === 'dropped' ? `已退選 ${name}（${result.message}）。`
      : result.status === 'not-enrolled' ? `${name} 不在選課清單裡（可能已經退選）。`
        : `退選 ${name} 沒有成功：${result.message}`;
    // BUG-004：退選成功（或清單裡本來就沒有）時，機器人不再把這門課當成已選上；使用者自己退的，不會自動加回。
    const marked = result.status === 'dropped' || result.status === 'not-enrolled' ? markDropped(bot, target, now) : null;
    await botRef(user.uid).set({
      lastDropAt: Timestamp.fromDate(now), sealedJar: sealJson(jar, key, jarContext(user.uid)), log: appendLog(bot.log, text, now), ...(marked || {}),
    }, { merge: true });
    await audit({ kind: 'bot-drop', system: 'isdna1', uid: user.uid, email: user.email, term: bot.term || '', trigger: 'user', ok: result.status === 'dropped', code: result.status, detail: name });
    await notifyBotOwner(user.uid, { ...bot, email: user.email }, result.status === 'dropped' ? 'botSelected' : 'botFailed', `退選：${name}`, `【選課機器人】${text}`);
    return { ...(await botStatus(user)), drop: { key: target, status: result.status, message: text } };
  } catch (error) {
    await botRef(user.uid).set({ lastDropAt: Timestamp.fromDate(now) }, { merge: true });
    if (error instanceof BotError) {
      const status = ['bot/credentials', 'bot/closed', 'bot/out-of-period'].includes(error.code) ? 409 : 502;
      throw new HttpError(status, error.code, error.message);
    }
    if (error instanceof HttpError) throw error;
    log('ERROR', 'Bot drop failed', { code: error?.code ?? null, message: String(error?.message || '').slice(0, 200) });
    throw new HttpError(502, 'bot/error', `退選失敗：${String(error?.message || '未知錯誤').slice(0, 120)}`);
  } finally {
    await release();
  }
}

/** 通知管理員本人（選課機器人、全校同步）：用 /admin 設定的管理員 Telegram chat ID，不節流。 */
async function notifyAdmin(text, level = 'warn') {
  if (!(await adminAlertAllowed(level))) return;
  const chatId = await adminChatId();
  if (chatId) await telegramSend(chatId, text);
}

/** 通知機器人的主人：站內通知＋網頁推播＋（有權限時）email；最高管理員另外送管理員 Telegram。 */
async function notifyBotOwner(uid, bot, kind, subject, text) {
  if (bot.email === SUPER_ADMIN_EMAIL) await notifyAdmin(text, alertLevelOf(kind));
  await notifyUser(uid, null, { text, title: subject, body: text.split('\n')[0], url: '/', kind, email: bot.email || '', level: kind === 'botSelected' ? 'ok' : 'warn' });
}

/**
 * 機器人鎖（R2）：同一個機器人同時只跑一輪（手動執行與排程、多個 Cloud Run 執行個體之間）。
 * 取得時回傳 release()，沒取得回傳 null。
 */
async function acquireBotLock(uid, ttlMs = 150_000) {
  const ref = botRef(uid);
  const token = randomUUID();
  const ok = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const until = snap.data()?.lock?.until?.toMillis?.() || 0;
    if (until > Date.now()) return false;
    tx.set(ref, { lock: { token, until: Timestamp.fromMillis(Date.now() + ttlMs) } }, { merge: true });
    return true;
  });
  if (!ok) return null;
  return async () => {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.data()?.lock?.token === token) tx.set(ref, { lock: FieldValue.delete() }, { merge: true });
    }).catch(() => {});
  };
}

/** 執行一輪：登入（必要時）→ 依序嘗試尚未完成的組 → 保存結果與加密後的 cookie。 */
async function runBotCycle(uid, bot, deadline, trigger = 'tick') {
  const release = await acquireBotLock(uid);
  if (!release) {
    if (trigger === 'user') throw new HttpError(409, 'bot/busy', '機器人正在執行另一輪，請稍後再試。');
    return;
  }
  try {
    await runBotCycleLocked(uid, (await botRef(uid).get()).data() || bot, deadline, trigger);
  } finally {
    await release();
  }
}

async function runBotCycleLocked(uid, bot, deadline, trigger) {
  const now = new Date();
  const started = Date.now();
  let logins = 0;
  let attempted = [];
  let failure = null;
  const update = { lastRunAt: Timestamp.fromDate(now) };
  let logEntries = bot.log || [];
  const note = (text) => { logEntries = appendLog(logEntries, text, now); };
  const client = getBotClient();
  const login = async () => { logins += 1; return client.login(credentials); };
  let credentials;
  try { credentials = openJson(bot.sealedCredentials, key, credentialContext(uid)); } catch {
    await botRef(uid).set({ active: false, log: appendLog(logEntries, '帳密無法解密，已停止。請重新設定帳密。', now), lastRunAt: update.lastRunAt }, { merge: true });
    await notifyBotOwner(uid, bot, 'botFailed', '選課機器人停止', '【選課機器人】帳密無法解密，已停止。請到 YZU Classes 重新設定帳密。');
    return;
  }
  let jar = null;
  try { jar = bot.sealedJar ? openJson(bot.sealedJar, key, jarContext(uid)) : null; } catch { jar = null; }
  let state = bot;
  let groups = [];
  try {
    if (!(bot.groups || []).length) {
      update.active = false;
      note('還沒有勾選要加選的課，機器人停止。請在清單勾選課程後按「啟動」。');
    } else {
      if (!jar) { jar = await login(); note('已登入選課系統。'); }
      // BUG-004：加選前先讀課程清單（學校系統的實際結果為準）。曾經選上但已退選的課不再被當成完成；
      // 讀不到（網路錯誤等）時沿用上次的狀態，不會把課誤判成已退選。
      let enrolled = null;
      try {
        enrolled = await client.readEnrollment(jar);
      } catch (error) {
        if (error?.code === 'bot/session-expired') {
          jar = await login();
          note('登入逾時，已重新登入。');
          enrolled = await client.readEnrollment(jar);
        } else if (error instanceof BotError && error.code !== 'bot/error') {
          throw error;
        } else {
          note('無法讀取課程清單，本輪沿用上次的選課狀態。');
          update.enrollment = { ...(bot.enrollment || {}), lastError: { at: now.toISOString(), code: 'bot/error', message: String(error?.message || '').slice(0, 160) } };
        }
      }
      if (enrolled) {
        const reconciled = reconcileEnrollment(state, enrolled, now);
        state = { ...state, status: reconciled.status, doneGroups: reconciled.doneGroups, heldGroups: reconciled.heldGroups, history: reconciled.history };
        Object.assign(update, {
          status: reconciled.status, doneGroups: reconciled.doneGroups, heldGroups: reconciled.heldGroups, history: reconciled.history,
          enrollment: { at: now.toISOString(), ok: true, keys: reconciled.enrolledTargets, lastError: null }, lastSyncAt: Timestamp.fromDate(now),
        });
        for (const change of reconciled.changes) {
          const course = (state.groups || []).flatMap((group) => group.courses).find((item) => item.key === change.key);
          if (change.to === 'dropped') {
            const text = `${change.key.replace('_', ' ')}：課程清單裡已經找不到（可能已在學校系統退選）${state.rearmOnDrop === true ? '，依設定重新嘗試加選' : '，按「重新排程」才會再加選'}。`;
            note(text);
            await notifyBotOwner(uid, bot, 'botFailed', `已退選：${course?.name || change.key}`, `【選課機器人】${course?.name || change.key}（${text}）`);
          } else {
            note(`${change.key.replace('_', ' ')}：已在課程清單中。`);
          }
        }
      }
      // 退選列裡沒有連動的課：在這一輪加選之前一門一門退（每門都再讀一次課程清單確認）。
      const dropStatus = { ...(state.dropStatus || {}) };
      for (const drop of standaloneDrops(state)) {
        if (Date.now() > deadline) break;
        if (enrolled && !enrolled.has(drop.key)) {
          dropStatus[drop.key] = { state: 'not-enrolled', message: '課程清單裡沒有這門課（可能已經退選）。', at: now.toISOString() };
          continue;
        }
        let outcome;
        try {
          outcome = await client.dropCourse(jar, drop.key);
        } catch (error) {
          if (error?.code !== 'bot/session-expired') throw error;
          jar = await login();
          note('登入逾時，已重新登入。');
          outcome = await client.dropCourse(jar, drop.key);
        }
        dropStatus[drop.key] = { state: outcome.status, message: String(outcome.message || '').slice(0, 200), at: now.toISOString() };
        note(`退選 ${drop.key.replace('_', ' ')}：${outcome.message || outcome.status}`);
        if (outcome.status === 'dropped') {
          update.history = appendHistory(update.history || state.history, [{ at: now.toISOString(), key: drop.key, event: 'dropped' }]);
          enrolled?.delete(drop.key);
          await notifyBotOwner(uid, bot, 'botSelected', `已退選：${drop.name || drop.key}`, `【選課機器人】已退選 ${drop.name || drop.key}（${drop.key.replace('_', ' ')}）・${bot.term}\n系統訊息：${outcome.message || '已退選。'}`);
        } else if (outcome.status === 'failed') {
          await notifyBotOwner(uid, bot, 'botFailed', `退選失敗：${drop.name || drop.key}`, `【選課機器人】退選 ${drop.name || drop.key}（${drop.key.replace('_', ' ')}）沒有成功・${bot.term}\n系統訊息：${outcome.message || '（沒有訊息）'}`);
        }
      }
      state = { ...state, dropStatus };
      update.dropStatus = dropStatus;
      groups = rotateGroups(pendingGroups(state), state.resumeGroupId);
      if (!groups.length) {
        // 全部完成：開啟「被退選時自動重新加選」時繼續監看（每 15 分鐘讀一次清單），否則停止。
        if (state.rearmOnDrop !== true || !(state.doneGroups || []).length) {
          update.active = false;
          update.stopReason = 'completed';
          note((state.heldGroups || []).length
            ? '沒有等待加選的組（已退選的組按「重新排程」才會再加選），機器人停止。'
            : '所有組都已完成，機器人停止。');
        }
        throw Object.assign(new Error('nothing-to-do'), { code: 'bot/nothing-to-do' });
      }
      // 連動退選要先確認加選的課有名額（看板上 30 分鐘內的人數）；只有用得到時才讀看板。
      const linked = attachDrops(groups, state.drops || []);
      let board = {};
      if (linked.some((group) => group.courses.some((course) => course.drops.length))) {
        board = (await db.doc(`seatBoard/${state.term}`).get().catch(() => null))?.data()?.courses || {};
      }
      const seatState = (courseKey) => seatAvailability(board, courseKey, Date.now());
      groups = linked;
      let results;
      try {
        results = await client.selectCourses(jar, groups, { deadline, enrolled, seatState });
      } catch (error) {
        if (error?.code !== 'bot/session-expired') throw error;
        results = [{ status: 'relogin' }];
      }
      if (results.some((result) => result.status === 'relogin')) {
        jar = await login();
        note('登入逾時，已重新登入。');
        results = await client.selectCourses(jar, groups, { deadline, seatState });
      }
      attempted = results.filter((result) => result.key).map((result) => `${result.key}:${result.status}`);
      const applied = applyBotResults(state, results.filter((result) => result.status !== 'relogin'), now, { force: trigger === 'user' });
      update.status = applied.status;
      update.doneGroups = applied.doneGroups;
      update.failureNotices = applied.failureNotices;
      // 連動退選：加選成功（或加選失敗、原本的課也沒加回）時，退掉的課記為已退選。
      const droppedEntries = results.flatMap((result) => (Array.isArray(result.dropped) ? result.dropped : result.dropped ? [result.dropped] : [])
        .map((droppedKey) => ({ at: now.toISOString(), key: droppedKey, event: 'dropped' })));
      for (const entry of droppedEntries) dropStatus[entry.key] = { state: 'dropped', message: '已退選（連動加選）。', at: entry.at };
      update.history = appendHistory(update.history || state.history, [...applied.history, ...droppedEntries]);
      // 下一輪從這輪沒試到（或試到一半）的組開始。
      update.resumeGroupId = nextResumeGroup(groups, results) || FieldValue.delete();
      for (const result of results) if (result.key) note(`${result.key.replace('_', ' ')}：${result.message || result.status}`);
      // R22：每門課加選後都重讀了課程清單，result.verified 是「真的在清單裡」的結果。
      for (const result of applied.selected) {
        const course = groups.flatMap((group) => group.courses).find((item) => item.key === result.key);
        const verified = typeof result.verified === 'boolean' ? result.verified : null;
        if (verified === false) note(`${result.key.replace('_', ' ')}：系統回報選上，但課程清單裡還找不到，請自行到選課系統確認。`);
        const suffix = verified === true ? '\n（已在選課清單中確認）' : verified === false ? '\n⚠ 課程清單裡還找不到，請自行到選課系統確認。' : '';
        await notifyBotOwner(uid, bot, 'botSelected', `選課成功：${course?.name || result.key}`, `${formatBotMessage(result, course, bot.term)}${suffix}`);
      }
      for (const result of applied.failedChanged) {
        const course = groups.flatMap((group) => group.courses).find((item) => item.key === result.key);
        const subject = result.restore === 'lost' ? `⚠ 加選失敗且先退選的課沒加回：${course?.name || result.key}` : `未選上：${course?.name || result.key}`;
        await notifyBotOwner(uid, bot, 'botFailed', subject, formatBotFailure(result, course, bot.term));
      }
      // 換班時舊的班已退掉、新的班沒選上也沒加回：停止機器人，等使用者處理。
      if (results.some((result) => result.restore === 'lost')) {
        update.active = false;
        note('先退選的課沒能加回，機器人已停止，請立刻到選課系統確認。');
      }
      if (!pendingGroups({ ...state, doneGroups: applied.doneGroups }).length && state.rearmOnDrop !== true) {
        update.active = false;
        update.stopReason = 'completed';
        note('所有組都已完成，機器人停止。');
      }
    }
  } catch (error) {
    const code = error instanceof BotError ? error.code : error?.code === 'bot/nothing-to-do' ? null : 'bot/error';
    failure = code;
    if (code === null) {
      // 沒有要加選的組（全部完成或等使用者重新排程）：不是錯誤，上面已經記錄。
    } else if (code === 'bot/captcha') {
      // R1：驗證碼連續辨識失敗達上限就暫停，避免一直送錯碼被學校鎖帳號。
      const fails = (Number(bot.captchaFails) || 0) + 1;
      update.captchaFails = fails;
      if (fails >= CAPTCHA_FAIL_LIMIT) {
        update.active = false;
        update.captchaFails = 0;
        note(`驗證碼連續 ${fails} 輪辨識失敗，機器人已暫停。請稍後按「登入測試」確認後再啟動。`);
        await notifyBotOwner(uid, bot, 'botFailed', '選課機器人暫停：驗證碼辨識失敗', `【選課機器人】驗證碼連續 ${fails} 輪辨識失敗，已暫停以免帳號被鎖。請到 YZU Classes 按「登入測試」確認後再啟動。`);
      } else {
        note(`驗證碼辨識失敗（連續 ${fails}／${CAPTCHA_FAIL_LIMIT} 輪）。`);
      }
    } else if (code === 'bot/credentials') {
      update.active = false;
      note('帳號或密碼錯誤，機器人停止。');
      await notifyBotOwner(uid, bot, 'botFailed', '選課失敗：帳號或密碼錯誤', '【選課機器人】帳號或密碼錯誤，已停止。請到 YZU Classes 重新設定帳密。');
    } else if (code === 'bot/abnormal') {
      update.pausedUntil = Timestamp.fromMillis(now.getTime() + 10 * 60_000);
      update.pauseReason = 'abnormal';
      jar = null;
      note('選課系統回報異常登入，暫停 10 分鐘。');
      await notifyBotOwner(uid, bot, 'botFailed', '選課失敗：異常登入', '【選課機器人】選課系統回報異常登入，暫停 10 分鐘後再試。');
    } else if (code === 'bot/out-of-period' || code === 'bot/closed') {
      jar = null;
      // 1.9.1：驗證碼已經辨識成功（學校才會回這個訊息），連續失敗次數歸零；否則在較晚開放的年級等待的一整天裡，
      // 偶爾幾輪驗證碼失敗會一直累積，到 3 次時機器人自己暫停，真正開放時反而不會執行。
      update.captchaFails = 0;
      const [academicYear, semester] = String(bot.term || '').split('-');
      const later = code === 'bot/out-of-period' ? laterOpeningInWindow(getRegistrationInfo({ academicYear, semester }), now) : null;
      if (later) {
        // 同一個時段裡還有較晚開放的一批（例如大三以下 12/18 12:00）：等到那一刻再登入，不必每一輪都登入。
        update.pausedUntil = Timestamp.fromMillis(later);
        update.pauseReason = 'out-of-period';
        const at = new Date(later).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
        note(`${error.message}你的年級較晚開放，機器人會在 ${at} 整自動開始加選，在那之前不再登入。`);
      } else {
        note(error.message);
      }
    } else {
      note(`本輪失敗：${error?.message || code}`);
      log('WARNING', 'Bot cycle failed', { uid, code });
    }
  }
  if (!failure) update.captchaFails = 0;
  update.sealedJar = jar ? sealJson(jar, key, jarContext(uid)) : FieldValue.delete();
  update.log = logEntries;
  await botRef(uid).set(update, { merge: true });
  await audit({
    kind: 'bot-run', system: 'isdna1', uid, email: bot.email, term: bot.term, trigger, ok: !failure, code: failure || '',
    courses: attempted, count: logins, detail: logins ? `登入選課系統 ${logins} 次` : '沿用既有登入', durationMs: Date.now() - started,
  });
}

/** 機器人所屬學期的選課時段（F2）；沒有時程資料的學期不限制。 */
function botWindowState(bot, now) {
  const [academicYear, semester] = String(bot.term || '').split('-');
  return windowState(selectionWindows(getRegistrationInfo({ academicYear, semester })), now);
}

async function runDueBots(now, deadline, grantCache = new Map()) {
  const snaps = await db.collection('courseBots').where('active', '==', true).limit(30).get();
  // 最久沒執行的先跑，人多時每個人都輪得到。
  const docs = [...snaps.docs].sort((a, b) => (a.data().lastRunAt?.toMillis?.() || 0) - (b.data().lastRunAt?.toMillis?.() || 0));
  let ran = 0;
  for (const doc of docs) {
    const bot = doc.data();
    // S5：多個機器人錯開 1–5 秒，不在同一秒湧入選課系統（第一個不等，開放瞬間立刻開始）。
    if (ran > 0) await new Promise((resolve) => setTimeout(resolve, 1000 + Math.floor(Math.random() * 4000)));
    if (bot.email !== SUPER_ADMIN_EMAIL && !(await permissionsFor(bot.email, grantCache)).courseBot) {
      // 管理員收回權限：停止，帳密留給使用者自己刪除（或到清除時間自動刪除）。
      await doc.ref.set({ active: false, log: appendLog(bot.log, '管理員已關閉你的選課機器人權限，機器人停止。', now) }, { merge: true });
      continue;
    }
    // F2：只在選課開放時段執行（windowOnly 預設開啟）；開放前一輪先登入，開放時不必再花時間登入。
    const state = bot.windowOnly === false ? 'unknown' : botWindowState(bot, now);
    if (state === 'closed') continue;
    if (state === 'soon') {
      if (!bot.sealedJar && Date.now() < deadline) await preLoginBot(doc.id, bot);
      continue;
    }
    if (!isBotDue({ ...bot, credentialsSet: Boolean(bot.sealedCredentials) }, now)) continue;
    if (Date.now() > deadline) break;
    await runBotCycle(doc.id, bot, Math.min(deadline, Date.now() + BOT_BUDGET_MS));
    ran += 1;
  }
  return ran;
}

/** 選課開放前先登入並保存 cookie（F2），失敗不影響之後的正式執行。 */
async function preLoginBot(uid, bot) {
  const release = await acquireBotLock(uid, 60_000);
  if (!release) return;
  try {
    const credentials = openJson(bot.sealedCredentials, key, credentialContext(uid));
    const jar = await getBotClient().login(credentials);
    await botRef(uid).set({ sealedJar: sealJson(jar, key, jarContext(uid)), log: appendLog(bot.log, '選課即將開放，已先登入選課系統。', new Date()) }, { merge: true });
    await audit({ kind: 'bot-prelogin', system: 'isdna1', uid, email: bot.email, term: bot.term, trigger: 'tick' });
  } catch (error) {
    await audit({ kind: 'bot-prelogin', system: 'isdna1', uid, email: bot.email, term: bot.term, trigger: 'tick', ok: false, code: error?.code || 'error' });
  } finally {
    await release();
  }
}

/**
 * F3：選課清單確認截止前 24 小時與 1 小時提醒（email＋推播）。
 * 對象：設定過通知的使用者（seatNotify 有文件），每則最多 80 位（Resend 免費額度每天 100 封）。
 */
async function remindDeadlines(now, control) {
  const [academicYear, semester] = String(SYNC_TERM || '').split('-');
  const event = getRegistrationInfo({ academicYear, semester })?.events?.find((item) => item.id === 'confirmation');
  if (!event) return 0;
  const deadline = new Date(`${event.startDate}T${event.startTime || '23:59'}:00+08:00`).getTime();
  const sentMap = control.reminders?.[SYNC_TERM] || {};
  const due = dueReminder(deadline, now, sentMap);
  if (!due) return 0;
  await controlRef().set({ reminders: { [SYNC_TERM]: { [due]: Timestamp.fromDate(now) } } }, { merge: true });
  const when = new Date(deadline).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const subject = `提醒：選課清單確認截止（${when}）`;
  const text = `【選課提醒】${SYNC_TERM} 選課清單確認將於 ${when} 截止（剩不到 ${due === '1h' ? '1 小時' : '24 小時'}）。\n請到 Portal → 教學務 → 選課系統 → 選課清單確認；有疑問請在截止前洽課務組。\nEmail 提醒可到 YZU Classes「我的 → 通知設定」關閉。`;
  // 站內通知給最近 120 天用過本站的人（每輪最多 500 位）；email 只寄給有權限且開啟提醒的人。
  const since = Timestamp.fromMillis(now.getTime() - INBOX_TTL_MS);
  const snaps = await db.collection('users').where('lastSeenAt', '>=', since).limit(500).get();
  const grantCache = new Map();
  let sent = 0;
  for (const doc of snaps.docs) {
    const email = normalizeEmail(doc.data().email || '');
    const permissions = email ? await permissionsFor(email, grantCache) : {};
    if (await notifyUser(doc.id, permissions, { text, title: subject, body: text.split('\n')[0], url: SELECTION_URL, kind: 'deadline', email, level: 'warn' })) sent += 1;
  }
  await audit({ kind: 'deadline-reminder', system: 'yzu', term: SYNC_TERM, trigger: 'tick', count: sent, detail: due });
  return sent;
}

/** R7：緊急停止恢復後，提醒追蹤中的使用者重新登入。 */
async function remindRelogin() {
  const snaps = await db.collection('seatWatches').where('active', '==', true).limit(200).get();
  for (const doc of snaps.docs) {
    const data = doc.data();
    if (!(data.courses || []).length) continue;
    const permissions = await permissionsFor(data.email);
    await notifyUser(doc.id, permissions, {
      text: '【YZU Classes】系統暫停已結束。暫停期間學校登入可能已逾時，請到「工具 → 選課助手」確認，追蹤才會繼續。',
      title: '系統已恢復：請確認學校登入', body: '暫停期間學校登入可能已逾時，請確認後追蹤才會繼續。', url: '/', kind: 'watchError', email: data.email || '',
    });
    await addWatchHistory(doc.id, { type: 'error', text: '系統暫停已結束，請確認學校登入。' });
  }
}

// ---------- 全校選課人數同步 ----------

/**
 * 用管理員的學校登入，依「最久沒同步」輪替查詢各系所人數（優先查有人追蹤或機器人目標的系所）。
 * 回傳 { fetched: Map(「學期|系所」→ seats), sessionUid }（用過的登入不需要再另外保持連線）。管理員沒有有效的學校登入時略過，並每 6 小時提醒一次。
 */
async function syncCatalog(priority, deadline, control = {}) {
  const fetched = new Map();
  const result = { fetched, sessionUid: null };
  if (!SYNC_TERM) return result;
  const ref = db.doc(`seatSync/${SYNC_TERM}`);
  const state = (await ref.get()).data() || {};
  const now = new Date();
  // 管理員暫停、已過結束時間或還沒到下一輪：本輪不同步（追蹤中的課仍由各自的登入查詢）。
  const settings = control.sync || {};
  if (settings.paused || isExpired(settings.until, now)) return result;
  // S1／S2：熱門系所（追蹤中或機器人目標）選課期間每 5 分鐘，其他依設定（至少 15 分鐘）；非選課期間全部 60 分鐘。
  const [syncYear, syncSemester] = String(SYNC_TERM).split('-');
  const intervals = syncIntervals(windowState(selectionWindows(getRegistrationInfo({ academicYear: syncYear, semester: syncSemester })), now), settings.intervalMin, settings.priorityMin);
  if ((state.depts || []).length) {
    const preview = planCatalogSync({
      depts: state.depts,
      synced: Object.fromEntries(Object.entries(state.synced || {}).map(([dept, at]) => [dept, Math.max(at.toMillis(), deptSyncedAt.get(`${SYNC_TERM}|${dept}`) || 0)])),
      priority, now, priorityStaleMs: intervals.priorityMin * 60_000, othersStaleMs: intervals.othersMin * 60_000,
    });
    if (!preview.length) return result;
  } else if (!isIntervalDue(state.lastRunAt, intervals.priorityMin, now)) {
    return result;
  }
  const started = Date.now();
  const uid = await getAdminUid();
  // 1.9.5：需要時才登入（管理員有儲存選課助手帳密時自動登入）。
  const session = uid ? await sessionFor(uid, SUPER_ADMIN_EMAIL) : null;
  if (!session) {
    const lastAlert = state.sessionAlertAt?.toMillis?.() || 0;
    if (uid && now.getTime() - lastAlert > SYNC_ALERT_EVERY_MS) {
      await notifyAdmin('【全校人數同步】需要管理員的學校登入。請到 YZU Classes「我的 → 學校登入（餘額）」重新登入。', 'warn');
      await emailUser(uid, SUPER_ADMIN_EMAIL, 'syncFail', { subject: '同步失敗：需要學校登入', text: '全校選課人數同步需要管理員的學校登入。請到 YZU Classes「我的 → 學校登入（餘額）」重新登入。' });
      await ref.set({ sessionAlertAt: Timestamp.fromDate(now) }, { merge: true });
      await audit({ kind: 'catalog-sync', system: 'portalfun', uid, term: SYNC_TERM, ok: false, code: 'no-session', trigger: 'tick' });
    }
    await ref.set({ lastError: 'no-session', lastRunAt: Timestamp.fromDate(now) }, { merge: true });
    return result;
  }
  let depts = state.depts || [];
  try {
    if (!depts.length || now.getTime() - (state.deptsAt?.toMillis?.() || 0) > DEPT_LIST_TTL_MS) {
      depts = await portal.listDepartments(session.jar);
      await ref.set({ depts, deptsAt: Timestamp.fromDate(now) }, { merge: true });
    }
    const plan = planCatalogSync({
      depts,
      synced: Object.fromEntries(Object.entries(state.synced || {}).map(([dept, at]) => [dept, Math.max(at.toMillis(), deptSyncedAt.get(`${SYNC_TERM}|${dept}`) || 0)])),
      priority,
      now,
      priorityStaleMs: intervals.priorityMin * 60_000,
      othersStaleMs: intervals.othersMin * 60_000,
    });
    const done = [];
    const skipped = [];
    try {
      for (const deptNo of plan) {
        if (Date.now() > deadline) break;
        let seats;
        try {
          seats = await syncDepartment(session.jar, SYNC_TERM, deptNo, { record: false });
        } catch (error) {
          // 某個系所的查詢結果沒有人數表格（例如這學期沒有開課）：記成已同步、換下一個系所。
          // 以前會中斷整輪，而且這個系所永遠排在最前面，之後每一輪都卡在它，全校同步就停住了。
          if (!isSkippableDeptError(error?.code)) throw error;
          log('WARNING', 'Catalog sync skipped department', { deptNo, code: error.code, detail: error.detail || null });
          skipped.push(deptNo);
          done.push(deptNo);
          continue;
        }
        if (seats) { fetched.set(`${SYNC_TERM}|${deptNo}`, seats); done.push(deptNo); }
      }
    } finally {
      await recordSynced(SYNC_TERM, done);
    }
    await saveJar(uid, session.jar);
    result.sessionUid = uid;
    const okMailAt = state.syncOkMailAt?.toMillis?.() || 0;
    const recovered = Boolean(state.lastError);
    if (done.length && (recovered || now.getTime() - okMailAt > SYNC_OK_MAIL_EVERY_MS)
      && await emailUser(uid, SUPER_ADMIN_EMAIL, 'syncOk', {
        subject: recovered ? '同步已恢復' : '同步成功',
        text: `全校選課人數同步正常：本輪同步 ${done.length} 個系所（${SYNC_TERM}）。\n此通知最多每 6 小時寄一次${recovered ? '；同步從錯誤恢復時會立即通知' : ''}。`,
      })) {
      await ref.set({ syncOkMailAt: Timestamp.fromDate(now) }, { merge: true });
    }
    await ref.set({ lastRunAt: Timestamp.fromDate(now), lastError: null }, { merge: true });
    await audit({
      kind: 'catalog-sync', system: 'portalfun', uid, email: SUPER_ADMIN_EMAIL, term: SYNC_TERM, depts: done, count: done.length,
      trigger: 'tick', durationMs: Date.now() - started, ...(skipped.length ? { detail: `查不到人數表格、已跳過：${skipped.join(',')}` } : {}),
    });
  } catch (error) {
    await audit({ kind: 'catalog-sync', system: 'portalfun', uid, term: SYNC_TERM, ok: false, code: error?.code || 'error', trigger: 'tick' });
    if (isSessionExpiredError(error)) {
      result.sessionUid = uid;
      // 1.9.5：先自動重新連線（同時處理管理員自己的追蹤）；成功就不通知，下一輪照常同步。
      const reconnected = await expireSession(uid, await permissionsFor(SUPER_ADMIN_EMAIL), SUPER_ADMIN_EMAIL);
      if (!reconnected) {
        await notifyAdmin('【全校人數同步】學校登入已失效，同步暫停。請到 YZU Classes 重新登入。', 'warn');
        await emailUser(uid, SUPER_ADMIN_EMAIL, 'syncFail', { subject: '同步失敗：學校登入已失效', text: '全校選課人數同步時學校登入已失效，同步暫停。請到 YZU Classes 重新登入。' });
      }
    } else {
      log('WARNING', 'Catalog sync failed', { code: error?.code ?? null, detail: error?.detail || null });
    }
    await ref.set({ lastRunAt: Timestamp.fromDate(now), lastError: error?.code || 'error' }, { merge: true });
  }
  return result;
}

// ---------- Telegram webhook ----------

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

async function telegramWebhook(request, body) {
  if (!TELEGRAM_SECRET || !safeEqual(request.headers['x-telegram-bot-api-secret-token'] || '', TELEGRAM_SECRET)) {
    throw new HttpError(403, 'seats/forbidden');
  }
  const message = body?.message;
  const match = String(message?.text || '').match(/^\/start\s+([A-Za-z0-9_-]{8,32})$/);
  if (!match || message?.chat?.type !== 'private') return { ok: true };
  const ref = db.doc(`seatLinkCodes/${match[1]}`);
  const snap = await ref.get();
  if (!snap.exists || snap.data().expiresAt.toMillis() < Date.now()) {
    await telegramSend(message.chat.id, '連結已過期，請回到 YZU Classes 重新產生。');
    return { ok: true };
  }
  const { uid } = snap.data();
  await ref.delete();
  await db.doc(`seatNotify/${uid}`).set({ telegramChatId: message.chat.id, linkedAt: FieldValue.serverTimestamp() }, { merge: true });
  await db.doc(`seatWatches/${uid}`).set({ telegramLinked: true }, { merge: true });
  await telegramSend(message.chat.id, '已連結 YZU Classes。追蹤的課程有名額時會在這裡通知你。');
  return { ok: true };
}

// ---------- 定時輪詢 ----------

async function verifyScheduler(request) {
  const match = String(request.headers.authorization || '').match(/^Bearer (.+)$/);
  if (!match || !TICK_AUDIENCE || !TICK_INVOKER) throw new HttpError(403, 'seats/forbidden');
  try {
    const ticket = await oidc.verifyIdToken({ idToken: match[1], audience: TICK_AUDIENCE });
    const payload = ticket.getPayload();
    if (payload?.email !== TICK_INVOKER || !payload.email_verified) throw new Error('wrong invoker');
  } catch {
    throw new HttpError(403, 'seats/forbidden');
  }
}

/** R3：分頁處理直到清完（每頁 200 筆，最多 60 秒；沒清完的下一輪繼續）。 */
async function purgeAll() {
  const deadline = Date.now() + 60_000;
  let purged = 0;
  for (;;) {
    const sessions = await db.collection('seatSessions').limit(200).get();
    if (sessions.empty) break;
    await Promise.all(sessions.docs.map((doc) => doc.ref.delete()));
    purged += sessions.size;
    if (Date.now() > deadline) break;
  }
  for (;;) {
    const watching = await db.collection('seatWatches').where('active', '==', true).limit(200).get();
    if (watching.empty) break;
    await Promise.all(watching.docs.map((doc) => doc.ref.set({ active: false, courses: [], sessionValid: false }, { merge: true })));
    if (Date.now() > deadline) break;
  }
  // 選課機器人：停止執行並丟掉登入 cookie；帳密要等最高管理員核准後才刪除（S1，見 credentialRetentionTick）。
  for (;;) {
    const bots = await db.collection('courseBots').where('active', '==', true).limit(100).get();
    if (bots.empty) break;
    await Promise.all(bots.docs.map((doc) => doc.ref.set({ sealedJar: FieldValue.delete(), active: false }, { merge: true })));
    if (Date.now() > deadline) break;
  }
  if (purged) await alertAdmin('purge', `已依清除時間刪除 ${purged} 筆學校登入。`);
  return { purged };
}

/**
 * 替本輪沒用到、閒置滿 KEEPALIVE_AFTER_MIN 分鐘的學校登入保持連線，避免學校閒置登出（1.9.5 起以 20 分鐘為準）。
 * 管理員已關閉餘額查詢權限的使用者，直接刪除保存的登入。
 */
async function keepSessionsAlive(now, touched, deadline, grantCache) {
  const snaps = await db.collection('seatSessions')
    .where('lastOkAt', '<=', Timestamp.fromDate(keepaliveCutoff(now)))
    .orderBy('lastOkAt')
    .limit(MAX_KEEPALIVES_PER_TICK)
    .get();
  const result = { kept: 0, expired: 0, removed: 0 };
  for (const doc of snaps.docs) {
    if (Date.now() > deadline) break;
    const uid = doc.id;
    if (touched.has(uid)) continue;
    const session = await loadSession(uid, doc);
    if (!session) {
      // 解不開或已過清除時間：刪掉，免得每輪都卡在名單前面。
      await markSessionExpired(uid);
      result.removed += 1;
      continue;
    }
    const watch = (await db.doc(`seatWatches/${uid}`).get()).data() || {};
    const email = session.email || watch.email || '';
    // 1.9.5「需要時才保持登入」：只有正在追蹤課（或全校同步需要）時才保持登入；沒有需要就讓學校端自然逾時，
    // 有儲存帳密的人失效後只丟掉 cookie（不連學校），要查時再自動登入。
    const plan = keepAlivePlan({
      hasStoredCredentials: Boolean((await botRef(uid).get()).data()?.sealedCredentials),
      watchingCourses: watch.active ? (watch.courses || []).length : 0,
      isAdmin: uid === (await getAdminUid()),
      idleMs: now.getTime() - (doc.data().lastOkAt?.toMillis?.() || 0),
    });
    if (plan === 'skip') { result.skipped = (result.skipped || 0) + 1; continue; }
    if (plan === 'drop') {
      // 只刪學校 cookie；seatWatches.sessionValid 保持 true，代表「已連線，需要時自動登入」。
      await db.doc(`seatSessions/${uid}`).delete();
      result.dropped = (result.dropped || 0) + 1;
      continue;
    }
    if (plan === 'expire') {
      await markSessionExpired(uid);
      result.removed += 1;
      continue;
    }
    const permissions = await permissionsFor(email, grantCache);
    if (!permissions.seatQuery) {
      await markSessionExpired(uid);
      result.removed += 1;
      continue;
    }
    try {
      await portal.keepAlive(session.jar);
      await saveJar(uid, session.jar);
      result.kept += 1;
    } catch (error) {
      if (isSessionExpiredError(error)) {
        await expireSession(uid, permissions, email);
        result.expired += 1;
        continue;
      }
      log('WARNING', 'Seat keepalive failed', { code: error?.code ?? null });
      await alertAdmin(`keepalive:${error?.code ?? 'unknown'}`, `保持學校登入失敗：${error?.code ?? '未知錯誤'}`);
      break;
    }
  }
  return result;
}

/** R8：同時只跑一輪排程（Cloud Run 可能有多個執行個體）。 */
async function tick() {
  const ref = controlRef();
  const token = randomUUID();
  const outcome = await db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data() || {};
    // 排程每分鐘觸發：沒有人用 5 分鐘以下的間隔時，未滿 4.5 分鐘就不跑（不連學校、不寫資料庫）。
    if (!tickDue({ fastTick: data.fastTick, lastTickMs: data.lastTick?.at?.toMillis?.() || 0 })) return 'idle';
    const until = data.tickLock?.until?.toMillis?.() || 0;
    if (until > Date.now()) return 'locked';
    tx.set(ref, { tickLock: { token, until: Timestamp.fromMillis(Date.now() + TICK_BUDGET_MS + 30_000) } }, { merge: true });
    return 'ok';
  });
  if (outcome !== 'ok') {
    // 1.9.1：某一批剛開放的前 3 分鐘，上一輪排程還沒跑完（locked）或這一分鐘本來不跑（idle）時，
    // 仍然讓到時間的機器人立刻執行（每個機器人有自己的鎖，不會重複執行）。其他時候不多讀資料庫。
    const [tickYear, tickSemester] = String(SYNC_TERM || '').split('-');
    if (isOpeningMoment(getRegistrationInfo({ academicYear: tickYear, semester: tickSemester }), new Date())) {
      const ran = await runOpeningBots().catch((error) => {
        log('WARNING', 'Opening bot run failed', { code: error?.code ?? null, message: String(error?.message || '').slice(0, 200) });
        return 0;
      });
      return { skipped: outcome, openingBots: ran };
    }
    return { skipped: outcome };
  }
  try {
    return await tickLocked();
  } finally {
    await db.runTransaction(async (tx) => {
      if ((await tx.get(ref)).data()?.tickLock?.token === token) tx.set(ref, { tickLock: FieldValue.delete() }, { merge: true });
    }).catch(() => {});
  }
}

/** 1.9.1：開放瞬間只跑選課機器人（不做全校同步、追蹤等其他工作）。 */
async function runOpeningBots() {
  const now = new Date();
  if (now >= await currentPurgeAt()) return 0;
  if (isEmergencyStopped(await loadControl())) return 0;
  const site = await loadSite();
  if (!site.flags.courseBot) return 0;
  return runDueBots(now, Date.now() + BOT_BUDGET_MS);
}

async function tickLocked() {
  const started = Date.now();
  const now = new Date();
  // S1：選課機器人帳密的保存期限（到期且經管理員核准才刪除）。失敗不影響其他排程。
  await credentialRetentionTick(now).catch((error) => log('WARNING', 'Credential retention failed', { code: error?.code ?? null, message: String(error?.message || '').slice(0, 200) }));
  // 到期清除：第三階段結束後（或管理員設定的時間）刪除所有學校登入與追蹤，並停止選課機器人。
  if (now >= await currentPurgeAt()) return purgeAll();

  const control = await loadControl();
  // 緊急停止：本輪完全不連學校系統（機器人、同步、追蹤、保持登入都暫停）。
  if (isEmergencyStopped(control)) {
    const summary = { emergency: true, checked: 0, notified: 0, bots: 0, catalogDepts: 0, watchDepts: 0, watchers: 0, kept: 0, expired: 0, removed: 0 };
    // 緊急停止時不需要每分鐘跑。
    await controlRef().set({ lastTick: { ...summary, at: Timestamp.fromDate(now), durationMs: Date.now() - started }, fastTick: false }, { merge: true });
    await recordTickMetric({ ...summary, durationMs: Date.now() - started }, now).catch(() => {});
    return summary;
  }
  const site = await loadSite();
  const grantCache = new Map();
  // FEATURE-001：選課時段與截止提醒依管理員發布的時程（每 5 分鐘最多讀一次）。
  await announceApi().loadPublished(SYNC_TERM).catch(() => null);
  // F3：選課清單確認截止提醒。
  await remindDeadlines(now, control).catch((error) => log('WARNING', 'Deadline reminder failed', { code: error?.code ?? null }));
  // 全校課程與課綱的定期抓取（管理員在 /admin「資料排程」設定）。
  await catalogTick(now, control).catch((error) => log('WARNING', 'Catalog schedule failed', { code: error?.code ?? null, message: String(error?.message || '').slice(0, 200) }));
  // 選課機器人：有權限、到了間隔才執行，最多用 BOT_BUDGET_MS。管理員全站關閉時不執行。
  const botsRan = site.flags.courseBot ? await runDueBots(now, started + BOT_BUDGET_MS, grantCache) : 0;

  // 管理員全站關閉餘額追蹤時：不查任何人的追蹤（全校同步照常）。
  const snaps = site.flags.seatWatch
    ? await db.collection('seatWatches').where('active', '==', true).limit(200).get()
    : { docs: [] };
  const entries = [];
  let relogins = 0;
  const permissionsByUid = new Map();
  const emailByUid = new Map();
  for (const doc of snaps.docs) {
    const data = doc.data();
    const permissions = await permissionsFor(data.email, grantCache);
    permissionsByUid.set(doc.id, permissions);
    emailByUid.set(doc.id, data.email || '');
    if (!permissions.seatQuery || !permissions.seatWatch.activeNow) continue;
    // 管理員暫停或已過管理員設定的結束時間。
    if (data.adminPaused || isExpired(data.pollUntil, now)) continue;
    if (!data.sessionValid) {
      // 1.9.5：登入逾時、正在等自動重新連線的追蹤：到了重試時間就再連一次，成功就照常查詢。
      if (!data.reconnect?.pending || !(data.courses || []).length || relogins >= MAX_RELOGINS_PER_TICK || Date.now() > started + TICK_BUDGET_MS / 2) continue;
      const outcome = await storedRelogin(doc.id, data.email || '', 'auto');
      if (outcome === 'ok' || outcome === 'failed' || outcome === 'gave-up') relogins += 1;
      if (outcome !== 'ok') {
        // 重試已停止或帳密已刪除：發出「追蹤暫停」通知（只會發一次，之後 pending 為 false）。
        if (outcome === 'gave-up' || outcome === 'no-stored') await expireSession(doc.id, permissions, data.email || '');
        continue;
      }
    }
    entries.push({ uid: doc.id, email: data.email || '', term: data.term, courses: data.courses || [], permissions });
  }

  // 查詢（全校同步＋追蹤）最多用到三分之二的時間，剩下的時間替其他閒置的登入保持連線。
  const fetchDeadline = started + (TICK_BUDGET_MS * 2) / 3;
  const plan = planTick(entries, now);
  // 追蹤中的系所與機器人目標優先同步；其餘系所依最久沒同步的順序輪替。
  const activeBotDocs = site.flags.courseBot ? (await db.collection('courseBots').where('active', '==', true).limit(30).get()).docs : [];
  const botTargets = activeBotDocs
    .flatMap((doc) => (doc.data().term === SYNC_TERM ? (doc.data().groups || []).flatMap((group) => group.courses.map((course) => course.deptNo)) : []));
  const priority = [...new Set([...plan.filter((job) => job.term === SYNC_TERM).map((job) => job.deptNo), ...botTargets])];
  const touched = new Set();
  const { fetched, sessionUid } = await syncCatalog(priority, fetchDeadline, control);
  if (sessionUid) touched.add(sessionUid);
  const catalogDepts = fetched.size;
  const watchQueried = [];
  const sessions = new Map();
  let board = null;
  for (const job of plan) {
    const id = `${job.term}|${job.deptNo}`;
    if (fetched.has(id)) continue;
    // 一分鐘內已同步過：用看板資料判斷，不再查詢。
    if (isFresh(await lastSynced(job.term, job.deptNo), new Date())) {
      if (job.term === SYNC_TERM) fetched.set(id, (board ??= await boardSeats(job.term)));
      continue;
    }
    if (Date.now() > fetchDeadline) break;
    let jobDone = false;
    for (const uid of job.uids) {
      // 1.9.5：登入逾時而自動重新連線成功時，用新的登入立刻再查一次（同一輪，不必等下一次間隔）。
      for (let attempt = 0; attempt < 2 && !jobDone; attempt += 1) {
        if (!sessions.has(uid)) sessions.set(uid, await sessionFor(uid, emailByUid.get(uid)));
        const session = sessions.get(uid);
        if (!session) break;
        try {
          const seats = await syncDepartment(session.jar, job.term, job.deptNo);
          if (seats) { fetched.set(id, seats); watchQueried.push(`${job.term}/${job.deptNo}`); }
          session.dirty = true;
          touched.add(uid);
          jobDone = true;
        } catch (error) {
          if (isSessionExpiredError(error)) {
            sessions.set(uid, null);
            touched.add(uid);
            if (await expireSession(uid, permissionsByUid.get(uid), emailByUid.get(uid))) sessions.delete(uid);
            continue;
          }
          log('WARNING', 'Seat fetch failed', { deptNo: job.deptNo, code: error.code ?? null, detail: error.detail || null });
          await alertAdmin(`fetch:${error?.code ?? 'unknown'}`, `餘額查詢失敗（系所 ${job.deptNo}）：${error?.code ?? '未知錯誤'}`);
          jobDone = true;
        }
      }
      if (jobDone) break;
    }
  }

  let notified = 0;
  for (const entry of entries) {
    let changed = false;
    const courses = [];
    for (const course of entry.courses) {
      const seats = fetched.get(`${entry.term}|${course.deptNo}`);
      if (!seats || !isDue(course, now)) { courses.push(course); continue; }
      const seat = seats[course.key] || null;
      const next = { ...course, lastCheckedAt: Timestamp.fromDate(now), lastSeat: seat ? { e: seat.enrolled, l: seat.limit } : null };
      const previous = course.lastSeat ? { enrolled: course.lastSeat.e, limit: course.lastSeat.l } : null;
      if (seat && seatOpened(previous, seat)) {
        const delivered = await notifyUser(entry.uid, entry.permissions, {
          text: formatSeatMessage(course, seat, entry.term),
          title: `有名額：${course.name}`,
          body: `${entry.term}　${seat.enrolled}/${seat.limit}，請盡快到選課系統自行加選。`,
          url: SELECTION_URL,
          kind: 'seatOpen',
          email: entry.email,
        });
        await addWatchHistory(entry.uid, { type: 'notified', key: course.key, name: course.name, text: `${seat.enrolled}/${seat.limit}${delivered ? '' : '（沒有可用的通知管道）'}` });
        if (delivered) {
          next.notifiedAt = Timestamp.fromDate(now);
          notified += 1;
        }
      }
      courses.push(next);
      changed = true;
    }
    if (changed) await db.doc(`seatWatches/${entry.uid}`).set({ courses, lastTickAt: Timestamp.fromDate(now) }, { merge: true });
  }
  for (const [uid, session] of sessions) {
    if (session?.dirty) await saveJar(uid, session.jar);
  }
  if (watchQueried.length) {
    await audit({ kind: 'watch-query', system: 'portalfun', depts: watchQueried, count: watchQueried.length, trigger: 'tick', detail: `${entries.length} 位使用者追蹤中` });
  }

  const keepalive = site.flags.seatWatch
    ? await keepSessionsAlive(now, touched, started + TICK_BUDGET_MS, grantCache)
    : { kept: 0, expired: 0, removed: 0 };
  // FEATURE-001：時間還夠時，爬一個到期的公告來源（只連元智大學官方網站的公開公告，不連選課系統）。
  if (Date.now() < started + TICK_BUDGET_MS - 25_000) {
    await announceApi().tick(now, started + TICK_BUDGET_MS - 5_000)
      .catch((error) => log('WARNING', 'Announcement crawl failed', { code: error?.code ?? null, message: String(error?.message || '').slice(0, 200) }));
  }
  const summary = { checked: fetched.size, notified, bots: botsRan, catalogDepts, watchDepts: watchQueried.length, watchers: entries.length, ...keepalive };
  const durationMs = Date.now() - started;
  const [tickYear, tickSemester] = String(SYNC_TERM || '').split('-');
  const fastTick = needsFastTick({
    bots: activeBotDocs.map((doc) => doc.data()),
    watches: entries,
    priorityMin: control.sync?.priorityMin,
    windowOpen: windowState(selectionWindows(getRegistrationInfo({ academicYear: tickYear, semester: tickSemester })), now) !== 'closed',
  });
  await controlRef().set({ lastTick: { ...summary, at: Timestamp.fromDate(now), durationMs }, fastTick }, { merge: true });
  await recordTickMetric({ ...summary, durationMs }, now).catch((error) => log('WARNING', 'Tick metric failed', { code: error?.code ?? null }));
  return summary;
}

/**
 * 系統運行紀錄：最近 24 小時（每 5 分鐘一輪時 288 筆，每分鐘一輪時最多 1440 筆）的排程摘要，以及每天的累計（請求數、通知、機器人、排程次數與耗時）。
 * 每輪多 1 讀 2 寫，換取管理員頁的即時運行資料。
 */
async function recordTickMetric(summary, now) {
  const metric = tickMetric(summary, now.getTime());
  const ticksRef = db.doc('seatMetrics/ticks');
  const previous = (await ticksRef.get()).data()?.ticks || [];
  const dayAgo = now.getTime() - 24 * 3_600_000;
  await ticksRef.set({ ticks: [...previous.filter((item) => Number(item.t) >= dayAgo), metric].slice(-1440), updatedAt: Timestamp.fromDate(now) });
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now);
  await db.doc('seatMetrics/daily').set({ days: { [day]: {
    ticks: FieldValue.increment(1), requests: FieldValue.increment(metric.r), durationMs: FieldValue.increment(metric.d),
    notified: FieldValue.increment(metric.n), bots: FieldValue.increment(metric.b), catalogDepts: FieldValue.increment(metric.c),
    watchDepts: FieldValue.increment(metric.w), kept: FieldValue.increment(metric.k),
  } } }, { merge: true });
}

// ---------- 管理員：輪詢狀態、系統紀錄與控制 ----------

const iso = (value) => (value?.toDate ? value.toDate().toISOString() : value instanceof Date ? value.toISOString() : value || null);

async function adminOverview(user) {
  requireAdmin(user);
  const now = new Date();
  const control = await loadControl();
  const settings = control.sync || {};
  const sync = SYNC_TERM ? (await db.doc(`seatSync/${SYNC_TERM}`).get()).data() || {} : {};
  const synced = Object.values(sync.synced || {}).map((value) => value.toMillis());
  const adminId = await getAdminUid();
  const adminSession = adminId ? await loadSession(adminId) : null;
  const botSnap = await botRef(user.uid).get();
  const bot = botSnap.data() || {};
  // R4：分頁讀取（每頁 200 筆，最多 2000 筆），權限查詢共用快取。
  const watchDocs = [];
  let cursor = null;
  for (let page = 0; page < 10; page += 1) {
    let query = db.collection('seatWatches').orderBy('__name__').limit(200);
    if (cursor) query = query.startAfter(cursor);
    const snap = await query.get();
    watchDocs.push(...snap.docs);
    if (snap.size < 200) break;
    cursor = snap.docs.at(-1);
  }
  const grantCache = new Map();
  const watches = [];
  for (const doc of watchDocs) {
    const data = doc.data();
    if (!(data.courses || []).length && !data.sessionValid) continue;
    const permissions = await permissionsFor(data.email, grantCache);
    watches.push({
      uid: doc.id,
      email: data.email || '',
      term: data.term || '',
      active: Boolean(data.active),
      sessionValid: Boolean(data.sessionValid),
      sessionExpiresAt: iso(data.sessionExpiresAt),
      adminPaused: Boolean(data.adminPaused),
      pollUntil: iso(data.pollUntil),
      grantActive: permissions.seatWatch.activeNow,
      grantUntil: iso(permissions.seatWatch.validUntil),
      telegramLinked: Boolean(data.telegramLinked),
      lastTickAt: iso(data.lastTickAt),
      courses: (data.courses || []).map((course) => ({
        key: course.key, name: course.name, deptNo: course.deptNo, intervalMin: course.intervalMin,
        lastCheckedAt: iso(course.lastCheckedAt), nextAt: new Date(nextRunAt(course.lastCheckedAt, course.intervalMin, now)).toISOString(),
        lastSeat: course.lastSeat || null,
      })),
    });
  }
  const count = async (query) => { try { return (await query.count().get()).data().count; } catch { return null; } };
  const [sessionCount, activeBots, totalBots] = await Promise.all([
    count(db.collection('seatSessions')),
    count(db.collection('courseBots').where('active', '==', true)),
    count(db.collection('courseBots')),
  ]);
  const [ticksDoc, dailyDoc] = await Promise.all([db.doc('seatMetrics/ticks').get(), db.doc('seatMetrics/daily').get()]);
  const [syncYear, syncSemester] = String(SYNC_TERM || '').split('-');
  const windows = selectionWindows(getRegistrationInfo({ academicYear: syncYear, semester: syncSemester }));
  const windowNow = windowState(windows, now);
  const next = nextWindow(windows, now);
  return {
    now: now.toISOString(),
    metrics: {
      ticks: ticksDoc.data()?.ticks || [],
      daily: Object.entries(dailyDoc.data()?.days || {}).sort((a, b) => a[0].localeCompare(b[0])).slice(-30).map(([day, value]) => ({ day, ...value })),
    },
    load: {
      window: windowNow,
      nextWindow: next ? { start: new Date(next.start).toISOString(), end: next.end ? new Date(next.end).toISOString() : null } : null,
      ...syncIntervals(windowNow, settings.intervalMin, settings.priorityMin),
      fastTick: Boolean(control.fastTick),
    },
    emergency: control.emergency ? { ...control.emergency, at: iso(control.emergency.at) } : { stopped: false },
    counts: { sessions: sessionCount, activeBots, totalBots, watchers: watches.filter((w) => w.active).length, watchedCourses: watches.reduce((sum, w) => sum + w.courses.length, 0) },
    tick: control.lastTick ? { ...control.lastTick, at: iso(control.lastTick.at) } : null,
    sync: {
      term: SYNC_TERM,
      paused: Boolean(settings.paused),
      intervalMin: settings.intervalMin || 5,
      priorityMin: clampPriorityMin(settings.priorityMin),
      until: iso(settings.until),
      lastRunAt: iso(sync.lastRunAt),
      nextAt: new Date(nextRunAt(sync.lastRunAt, settings.intervalMin || 5, now)).toISOString(),
      totalDepts: (sync.depts || []).length,
      syncedDepts: synced.length,
      newestAt: synced.length ? new Date(Math.max(...synced)).toISOString() : null,
      oldestAt: synced.length ? new Date(Math.min(...synced)).toISOString() : null,
      lastError: sync.lastError || null,
      sessionOk: Boolean(adminSession),
    },
    bot: {
      exists: botSnap.exists,
      uid: user.uid,
      active: Boolean(bot.active),
      credentialsSet: Boolean(bot.sealedCredentials),
      accountHint: bot.accountHint || '',
      term: bot.term || '',
      intervalMin: bot.intervalMin || 5,
      until: iso(bot.until),
      pausedUntil: iso(bot.pausedUntil),
      // 1.9.4：暫停原因（out-of-period 等待開放、abnormal 異常登入）。
      pauseReason: bot.pauseReason || (bot.pausedUntil ? 'abnormal' : null),
      lastRunAt: iso(bot.lastRunAt),
      nextAt: new Date(Math.max(nextRunAt(bot.lastRunAt, bot.intervalMin || 5, now), Date.parse(iso(bot.pausedUntil) || '') || 0)).toISOString(),
      groups: (bot.groups || []).map((group) => ({ id: group.id, courses: group.courses.map((course) => course.key) })),
      doneGroups: bot.doneGroups || [],
    },
    watches,
  };
}

async function adminAudit(user, request) {
  requireAdmin(user);
  const params = new URL(String(request.url || ''), 'http://local').searchParams;
  const system = params.get('system') || '';
  const limit = Math.min(500, Math.max(20, Number(params.get('limit')) || 150));
  const before = params.get('before') ? new Date(params.get('before')) : null;
  // 依時間取最新的紀錄再篩選，避免需要額外的複合索引；before 用來往前翻頁（紀錄永久保存，R16）。
  let query = db.collection('seatAudit').orderBy('at', 'desc');
  if (before && !Number.isNaN(before.getTime())) query = query.startAfter(Timestamp.fromDate(before));
  const snaps = await query.limit(system ? 500 : limit).get();
  const entries = snaps.docs.map((doc) => {
    const data = doc.data();
    return { id: doc.id, ...data, at: iso(data.at), expireAt: undefined };
  }).filter((entry) => !system || entry.system === system).slice(0, limit);
  const last = snaps.docs.at(-1);
  return { entries, next: snaps.size ? iso(last.data().at) : null };
}

async function adminPoller(user, body) {
  requireAdmin(user);
  const now = new Date();
  let op;
  try { op = normalizePollerAction(body, now); } catch (error) { throw new HttpError(400, error.code, error.message); }
  const stamp = { updatedAt: FieldValue.serverTimestamp() };
  const until = (current) => {
    if (op.action === 'until') return op.until ? Timestamp.fromDate(op.until) : null;
    const next = extendUntil(current, op.extendMin, now);
    if (!next) throw new HttpError(400, 'admin/no-until', '目前不限時間，不需要延長；要限制請設定結束時間。');
    return Timestamp.fromDate(next);
  };
  if (op.target === 'sync') {
    const settings = (await loadControl()).sync || {};
    const patch = {};
    if (op.action === 'pause') patch.paused = true;
    if (op.action === 'resume') patch.paused = false;
    if (op.action === 'interval') patch.intervalMin = op.intervalMin;
    if (op.action === 'priority') patch.priorityMin = op.priorityMin;
    if (op.action === 'extend' || op.action === 'until') patch.until = until(settings.until);
    // 改成 5 分鐘以下時，下一分鐘的排程就開始跑（不用等下一輪完整排程）。
    await controlRef().set({ sync: { ...settings, ...patch }, ...(op.priorityMin < 5 ? { fastTick: true } : {}) }, { merge: true });
  } else if (op.target === 'bot') {
    if (op.uid !== user.uid) throw new HttpError(403, 'admin/forbidden', '只能控制自己的選課機器人。');
    const snap = await botRef(op.uid).get();
    if (!snap.exists) throw new HttpError(404, 'admin/not-found', '還沒有設定選課機器人。');
    const bot = snap.data();
    const patch = { ...stamp };
    if (op.action === 'pause') patch.active = false;
    if (op.action === 'resume') {
      if (!bot.sealedCredentials || !(bot.groups || []).length) throw new HttpError(409, 'bot/no-credentials', '請先設定帳密與要加選的課。');
      patch.active = true;
    }
    if (op.action === 'interval') patch.intervalMin = op.intervalMin;
    if (op.action === 'extend' || op.action === 'until') patch.until = until(bot.until);
    if (op.intervalMin < 5) await controlRef().set({ fastTick: true }, { merge: true });
    patch.log = appendLog(bot.log, `管理員調整：${op.action}`, now);
    await botRef(op.uid).set(patch, { merge: true });
  } else {
    const ref = db.doc(`seatWatches/${op.uid}`);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, 'admin/not-found', '找不到這位使用者的追蹤清單。');
    const data = snap.data();
    const patch = { ...stamp };
    if (op.action === 'pause') patch.adminPaused = true;
    if (op.action === 'resume') patch.adminPaused = false;
    if (op.action === 'interval') patch.courses = (data.courses || []).map((course) => ({ ...course, intervalMin: op.intervalMin }));
    if (op.intervalMin < 5) await controlRef().set({ fastTick: true }, { merge: true });
    if (op.action === 'extend' || op.action === 'until') patch.pollUntil = until(data.pollUntil);
    await ref.set(patch, { merge: true });
  }
  await audit({
    kind: 'admin-change', system: 'yzu', uid: user.uid, email: user.email, target: op.target, action: op.action, trigger: 'user',
    detail: [op.uid && `對象 ${op.uid}`, op.intervalMin && `每 ${op.intervalMin} 分鐘`, op.priorityMin && `熱門系所每 ${op.priorityMin} 分鐘`, op.extendMin && `延長 ${op.extendMin} 分鐘`,
      op.action === 'until' && (op.until ? `結束於 ${op.until.toISOString()}` : '不限時間')].filter(Boolean).join('、'),
  });
  return adminOverview(user);
}

/** 緊急停止／恢復：寫入 seatControl/config.emergency，並通知管理員 Telegram。 */
async function adminEmergency(user, body) {
  requireAdmin(user);
  let op;
  try { op = normalizeEmergency(body); } catch (error) { throw new HttpError(400, error.code, error.message); }
  const now = new Date();
  await controlRef().set({
    emergency: { stopped: op.stop, reason: op.reason, at: Timestamp.fromDate(now), by: user.email },
  }, { merge: true });
  await audit({ kind: 'admin-change', system: 'yzu', uid: user.uid, email: user.email, target: 'emergency', action: op.stop ? 'stop' : 'resume', trigger: 'user', detail: op.reason });
  await notifyAdmin(op.stop ? `【緊急停止】已停止所有對學校系統的連線${op.reason ? `：${op.reason}` : '。'}` : '【緊急停止】已恢復排程與學校連線。', 'info').catch(() => {});
  // R7：恢復時提醒追蹤中的使用者重新登入（停止期間學校登入可能已逾時）。
  if (!op.stop) await remindRelogin().catch((error) => log('WARNING', 'Relogin reminder failed', { code: error?.code ?? null }));
  return adminOverview(user);
}

/**
 * F20：公開的匿名使用統計（只有總數，不含任何個人資料）。結果在記憶體快取 10 分鐘。
 */
let publicStatsCache = { at: 0, value: null };
async function publicStats() {
  if (publicStatsCache.value && Date.now() - publicStatsCache.at < 10 * 60_000) return publicStatsCache.value;
  const count = async (query) => { try { return (await query.count().get()).data().count; } catch { return null; } };
  const weekAgo = Timestamp.fromMillis(Date.now() - 7 * 86_400_000);
  const [users, active7d, cloudSchedules, watchers, bots, board] = await Promise.all([
    count(db.collection('users')),
    count(db.collection('users').where('lastSeenAt', '>=', weekAgo)),
    count(db.collectionGroup('workspaces')),
    count(db.collection('seatWatches').where('active', '==', true)),
    count(db.collection('courseBots').where('active', '==', true)),
    SYNC_TERM ? db.doc(`seatBoard/${SYNC_TERM}`).get().catch(() => null) : null,
  ]);
  let watchedCourses = null;
  try {
    const snaps = await db.collection('seatWatches').where('active', '==', true).select('courses').limit(500).get();
    watchedCourses = snaps.docs.reduce((sum, doc) => sum + (doc.data().courses || []).length, 0);
  } catch { watchedCourses = null; }
  const value = {
    users, active7d, cloudSchedules, watchers, watchedCourses, bots,
    seatCourses: board?.exists ? Object.keys(board.data().courses || {}).length : null,
    term: SYNC_TERM || null,
    generatedAt: new Date().toISOString(),
  };
  publicStatsCache = { at: Date.now(), value };
  return value;
}

// ---------- 全校課程與課綱的定期抓取（Cloud Run Job，管理員在 /admin「資料排程」設定） ----------

let googleAuth = null;
/** 呼叫 Cloud Run Admin API（v2）；身分是這個服務的服務帳戶（需要兩個 Job 的 run.invoker 與 run.viewer）。 */
async function runApi(method, path, data) {
  googleAuth ??= new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  const [client, project] = await Promise.all([googleAuth.getClient(), googleAuth.getProjectId()]);
  const response = await client.request({
    url: `https://run.googleapis.com/v2/projects/${project}/locations/${CATALOG_REGION}/${path}`,
    method, data, timeout: 15_000,
  });
  return response.data;
}

const apiReason = (error) => String(error?.response?.data?.error?.message || error?.message || error?.code || 'error').slice(0, 200);

async function latestExecution(kind) {
  const data = await runApi('GET', `jobs/${CATALOG_JOBS[kind]}/executions?pageSize=1`);
  return summarizeExecution(data?.executions?.[0]);
}

const CATALOG_VERSION = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

/** 目前發布的課程資料：版本、發布時間、課程清單與課綱的抓取時間（讀公開的 head.json 與 metadata）。 */
async function publishedCatalog() {
  const response = await fetch(`${SITE_ORIGIN}/catalog/v1/head.json`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const head = await response.json();
  if (!CATALOG_VERSION.test(String(head?.version || ''))) return null;
  const term = /^\d{3}-[1-3]$/.test(String(head.term || '')) ? head.term : SYNC_TERM;
  let meta = null;
  try {
    const metaResponse = await fetch(`${SITE_ORIGIN}/catalog/v1/versions/${head.version}/course_metadata_${term.replace('-', '_')}.json`, { signal: AbortSignal.timeout(8000) });
    meta = metaResponse.ok ? await metaResponse.json() : null;
  } catch { meta = null; }
  return {
    version: head.version,
    term,
    mode: head.mode === 'syllabi' ? 'syllabi' : 'courses',
    publishedAt: typeof head.publishedAt === 'string' ? head.publishedAt : null,
    courseCount: Number(head.courseCount) || null,
    generatedAt: meta?.generatedAt || null,
    listFetchedAt: meta?.source?.courseListFetchedAt || null,
    syllabusFetchedAt: meta?.source?.syllabusFetchedAt || null,
    syllabusFullRefreshAt: meta?.source?.syllabusFullRefreshAt || null,
    syllabusCount: meta?.statistics?.syllabusCount ?? null,
    syllabusIncomplete: meta?.statistics?.syllabusContentIncompleteCount ?? null,
  };
}

function catalogWindowOpen(now) {
  const [academicYear, semester] = String(SYNC_TERM || '').split('-');
  return windowState(selectionWindows(getRegistrationInfo({ academicYear, semester })), now) !== 'closed';
}

/** 觸發一個工作；回傳要併回 catalogState 的內容。失敗時 30 分鐘內不再自動重試。 */
async function triggerCatalogJob(kind, state, trigger, now) {
  const job = state?.[kind] || {};
  try {
    await runApi('POST', `jobs/${CATALOG_JOBS[kind]}:run`, {});
    await audit({ kind: 'catalog-run', system: 'portalfun', trigger, target: kind, detail: kind === 'courses' ? '全校課程清單、選課訊息與新課的課綱' : '重抓所有課程的課綱（含指定用書、教師聯絡方式與 Office hour）' });
    return { [kind]: { ...job, triggeredAt: Timestamp.fromDate(now), trigger, requested: false, running: null, checkedAt: null, error: null }, blockedUntil: null };
  } catch (error) {
    const reason = apiReason(error);
    log('WARNING', 'Catalog job trigger failed', { kind, reason });
    await alertAdmin(`catalog-trigger:${kind}`, `無法觸發課程資料排程（${kind === 'courses' ? '全校課程' : '課綱'}）：${reason}`);
    return { [kind]: { ...job, requested: false, error: reason, errorAt: Timestamp.fromDate(now) }, blockedUntil: Timestamp.fromMillis(now.getTime() + 30 * 60_000) };
  }
}

/** 更新執行狀態與發布資料（不觸發新的工作）。回傳 { state, changed }。 */
async function refreshCatalogState(now, control, { force = false } = {}) {
  const state = { ...(control.catalogState || {}) };
  const nowMs = now.getTime();
  let changed = false;
  for (const kind of CATALOG_JOB_KINDS) {
    const job = state[kind] || {};
    const since = catalogMs(job.triggeredAt);
    if (!since || nowMs - since > 4 * 3_600_000 || (job.running === false && !force)) continue;
    try {
      const execution = await latestExecution(kind);
      // 剛觸發時 Cloud Run 可能還沒建立新的執行：最新一筆早於觸發時間時，10 分鐘內仍視為執行中（依預估時間判斷）。
      const fresh = execution && (Date.parse(execution.createdAt || '') || 0) >= since - 120_000;
      const running = fresh ? execution.state === 'running' || execution.state === 'pending' : nowMs - since < 10 * 60_000 ? null : false;
      if (fresh && running === false && execution.state === 'failed' && job.running !== false) {
        await alertAdmin(`catalog:${kind}`, `課程資料排程（${kind === 'courses' ? '全校課程' : '課綱'}）執行失敗，請到 Cloud Run 的 ${CATALOG_JOBS[kind]} 查看紀錄。`);
      }
      if (running === false && job.running !== false) state.headCheckedAt = null;
      state[kind] = { ...job, running, checkedAt: Timestamp.fromDate(now), lastExecution: fresh ? execution : job.lastExecution || null, statusError: null };
    } catch (error) {
      state[kind] = { ...job, statusError: apiReason(error).slice(0, 80) };
    }
    changed = true;
  }
  if (force || nowMs - catalogMs(state.headCheckedAt) > 30 * 60_000) {
    try {
      const published = await publishedCatalog();
      if (published) {
        state.published = published;
        state.publishedAt = published.listFetchedAt || published.publishedAt || null;
        state.syllabusFetchedAt = published.syllabusFetchedAt || null;
        // 排程只看「全部重抓」的時間；全校課程抓完順便補抓新課的課綱不算。
        state.syllabusFullRefreshAt = published.syllabusFullRefreshAt || null;
      }
    } catch (error) {
      log('WARNING', 'Catalog head read failed', { reason: apiReason(error) });
    }
    state.headCheckedAt = Timestamp.fromDate(now);
    changed = true;
  }
  return { state, changed };
}

/** 排程每輪：更新狀態，必要時觸發一個工作（同時最多一個）。緊急停止時整輪都不會跑到這裡。 */
async function catalogTick(now, control) {
  const { state, changed } = await refreshCatalogState(now, control);
  return commitCatalogDecision(now, control, state, { changed });
}

// Refresh I/O runs outside the transaction. Only the winner may dispatch Cloud Run.
async function commitCatalogDecision(now, control, state, { changed = false, manual = null, refreshOnly = false } = {}) {
  const ref = controlRef();
  const owner = randomUUID();
  const decision = await db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data() || {};
    const previous = current.catalogState || {};
    if (!catalogWriteAllowed(previous, control.catalogState || {}, Date.now())) return { busy: true };
    const settings = normalizeCatalogSettings(current.catalogSettings);
    if (manual && CATALOG_JOB_KINDS.some((kind) => isBusy(state, kind, now.getTime()))) return { busy: true };
    const kind = refreshOnly || isEmergencyStopped(current) ? null : manual || nextCatalogJob(settings, state, {
      now: now.getTime(), windowOpen: catalogWindowOpen(now),
    });
    if (!changed && !kind) return {};
    const next = { ...state, revision: (previous.revision || 0) + 1, dispatchOwner: null, dispatchUntil: null };
    if (kind) {
      next.dispatchOwner = owner;
      next.dispatchUntil = Timestamp.fromMillis(now.getTime() + 5 * 60_000);
      next[kind] = { ...state[kind], requested: false, triggeredAt: Timestamp.fromDate(now), running: null, checkedAt: null };
    }
    tx.set(ref, { catalogState: next }, { mergeFields: ['catalogState'] });
    return { kind };
  });
  if (manual && !decision.kind) throw new HttpError(409, 'admin/busy', '排程狀態已變更，請重新整理。');
  if (!decision.kind) return null;
  const kind = decision.kind;
  const result = await triggerCatalogJob(kind, state, manual || state[kind]?.requested ? 'admin' : 'schedule', now);
  await db.runTransaction(async (tx) => {
    const latest = (await tx.get(ref)).data()?.catalogState;
    if (latest?.dispatchOwner !== owner) return;
    tx.set(ref, { catalogState: { ...latest, ...result, revision: latest.revision + 1, dispatchOwner: null, dispatchUntil: null } }, { mergeFields: ['catalogState'] });
  });
  if (manual && result[kind]?.error) throw new HttpError(502, 'admin/trigger-failed', result[kind].error);
  return kind;
}

async function adminCatalog(user) {
  requireAdmin(user);
  const control = await loadControl();
  const settings = normalizeCatalogSettings(control.catalogSettings);
  const state = control.catalogState || {};
  const now = Date.now();
  const windowOpen = catalogWindowOpen(new Date(now));
  const next = nextCatalogRuns(settings, state, { now, windowOpen });
  const job = (kind) => {
    const item = state[kind] || {};
    return {
      name: CATALOG_JOBS[kind],
      triggeredAt: iso(item.triggeredAt),
      trigger: item.trigger || null,
      requested: Boolean(item.requested),
      busy: isBusy(state, kind, now),
      running: item.running ?? null,
      lastExecution: item.lastExecution || null,
      error: item.error || null,
      errorAt: iso(item.errorAt),
      statusError: item.statusError || null,
      next: next[kind] ? new Date(next[kind]).toISOString() : null,
    };
  };
  return {
    term: SYNC_TERM,
    settings: { ...settings, overrideUntil: settings.overrideUntil ? new Date(settings.overrideUntil).toISOString() : null },
    choices: { openHours: OPEN_HOUR_CHOICES, closedHours: CLOSED_HOUR_CHOICES, syllabusDays: SYLLABUS_DAY_CHOICES, override: OVERRIDE_MODES },
    windowOpen,
    mode: next.mode || null,
    emergency: isEmergencyStopped(control),
    jobs: { courses: job('courses'), syllabi: job('syllabi') },
    published: state.published || null,
    headCheckedAt: iso(state.headCheckedAt),
    blockedUntil: iso(state.blockedUntil),
  };
}

async function adminCatalogAction(user, body) {
  requireAdmin(user);
  const action = String(body?.action || '');
  const now = new Date();
  if (action === 'save') {
    let settings;
    try { settings = validateCatalogSettings(body, now); } catch (error) { throw new HttpError(400, error.code, error.message); }
    await controlRef().set({ catalogSettings: {
      ...settings, overrideUntil: settings.overrideUntil ? Timestamp.fromDate(settings.overrideUntil) : null, updatedAt: Timestamp.fromDate(now), updatedBy: user.email,
    } }, { merge: true });
    await audit({
      kind: 'admin-change', system: 'yzu', uid: user.uid, email: user.email, target: 'catalog', action: 'save', trigger: 'user',
      detail: `${settings.paused ? '全部暫停' : '啟用'}、選課期間每 ${settings.openHours} 小時、非選課期間每 ${settings.closedHours} 小時、課綱每 ${settings.syllabusDays} 天${settings.syllabusInClosed ? '（非選課期間也抓）' : ''}、模式 ${settings.override}${settings.overrideUntil ? ` 到 ${settings.overrideUntil.toISOString()}` : ''}`,
    });
  } else if (action === 'run') {
    const kind = String(body?.job || '');
    if (!CATALOG_JOB_KINDS.includes(kind)) throw new HttpError(400, 'admin/bad-request', '不支援的工作。');
    await requireRunning();
    const control = await loadControl();
    const state = control.catalogState || {};
    await commitCatalogDecision(now, control, state, { manual: kind });
  } else if (action === 'refresh') {
    const control = await loadControl();
    const { state } = await refreshCatalogState(now, control, { force: true });
    await commitCatalogDecision(now, control, state, { changed: true, refreshOnly: true });
  } else {
    throw new HttpError(400, 'admin/bad-request', '不支援的操作。');
  }
  return adminCatalog(user);
}

// ---------- S1：選課機器人帳密的保存期限、刪除與金鑰輪替 ----------

const RETENTION_BUDGET_MS = 60_000;

/** 目前保存的帳密數量與各金鑰的份數（不讀出任何內容）。 */
async function credentialCounts() {
  const snap = await db.collection('courseBots').where('credentialsSet', '==', true).select('sealedCredentials', 'savedAt', 'updatedAt').get();
  const byKey = {};
  let needs = 0;
  let oldest = null;
  let newest = null;
  for (const doc of snap.docs) {
    const data = doc.data();
    if (!data.sealedCredentials) continue;
    const id = keyIdOf(data.sealedCredentials);
    byKey[id] = (byKey[id] || 0) + 1;
    if (needsRotation(data.sealedCredentials, key)) needs += 1;
    const at = (data.savedAt || data.updatedAt)?.toMillis?.() || null;
    if (at && (!oldest || at < oldest)) oldest = at;
    if (at && (!newest || at > newest)) newest = at;
  }
  const stored = Object.values(byKey).reduce((sum, n) => sum + n, 0);
  return {
    stored, byKey, currentKey: key.current, needsRotation: needs,
    oldestSavedAt: oldest ? new Date(oldest).toISOString() : null,
    newestSavedAt: newest ? new Date(newest).toISOString() : null,
  };
}

/** 刪除所有保存的帳密（分頁處理，最多 60 秒）。回傳刪除前後的數量。 */
async function purgeCredentials({ trigger, by }) {
  const before = (await credentialCounts()).stored;
  const deadline = Date.now() + RETENTION_BUDGET_MS;
  let deleted = 0;
  const now = new Date();
  for (;;) {
    const bots = await db.collection('courseBots').where('credentialsSet', '==', true).limit(100).get();
    if (bots.empty) break;
    await Promise.all(bots.docs.map((doc) => doc.ref.set({
      sealedCredentials: FieldValue.delete(), sealedJar: FieldValue.delete(), credentialsSet: false, active: false, accountHint: '',
      log: appendLog(doc.data().log, '依保存期限（管理員核准）刪除伺服器上的帳密，機器人停止。', now),
      purgedAt: Timestamp.fromDate(now),
    }, { merge: true })));
    deleted += bots.size;
    if (Date.now() > deadline) break;
  }
  const remaining = (await credentialCounts()).stored;
  return { before, deleted, remaining, trigger, by };
}

async function credentialRetentionTick(now) {
  const purgeAtMs = (await currentPurgeAt()).getTime();
  const control = await loadControl();
  const state = control.credentialPurge || {};
  const decision = retentionDecision(state, purgeAtMs, now.getTime());
  if (decision.action === 'remind') {
    const { stored } = await credentialCounts();
    await controlRef().set({ credentialPurge: { ...state, remindedFor: new Date(purgeAtMs).toISOString() } }, { merge: true });
    if (stored) {
      await alertAdmin('credentials:approval', `選課機器人帳密已到預定刪除時間（${new Date(purgeAtMs).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}），目前保存 ${stored} 份。請到 /admin「帳密保存」核准刪除；核准前會繼續保留。`);
    }
    return;
  }
  if (decision.action !== 'purge') return;
  const run = await purgeCredentials({ trigger: 'scheduled', by: state.approval?.by || null });
  const next = recordRetentionRun(state, run, purgeAtMs, now.getTime());
  await controlRef().set({ credentialPurge: next }, { merge: true });
  await audit({ kind: 'credential-purge', system: 'isdna1', email: state.approval?.by || null, action: 'purge', trigger: 'schedule', detail: `刪除前 ${run.before} 份、刪除 ${run.deleted} 份、刪除後剩 ${run.remaining} 份` });
  await alertAdmin('purge:credentials', `已依核准刪除選課機器人帳密：刪除前 ${run.before} 份、刪除 ${run.deleted} 份、刪除後剩 ${run.remaining} 份。`);
}

/** 把用舊金鑰加密的帳密、機器人登入與學校登入重新加密到目前的金鑰（最多 60 秒，沒做完可以再按一次）。 */
async function rotateSealedData() {
  const deadline = Date.now() + RETENTION_BUDGET_MS;
  let rotated = 0;
  let failed = 0;
  const bots = await db.collection('courseBots').where('credentialsSet', '==', true).get();
  for (const doc of bots.docs) {
    if (Date.now() > deadline) break;
    const data = doc.data();
    const patch = {};
    try {
      if (needsRotation(data.sealedCredentials, key)) {
        patch.sealedCredentials = sealJson(openJson(data.sealedCredentials, key, credentialContext(doc.id)), key, credentialContext(doc.id));
      }
      if (needsRotation(data.sealedJar, key)) {
        patch.sealedJar = sealJson(openJson(data.sealedJar, key, jarContext(doc.id)), key, jarContext(doc.id));
      }
    } catch {
      failed += 1;
      continue;
    }
    if (Object.keys(patch).length) { await doc.ref.set(patch, { merge: true }); rotated += 1; }
  }
  const sessions = await db.collection('seatSessions').get();
  for (const doc of sessions.docs) {
    if (Date.now() > deadline) break;
    const data = doc.data();
    if (!needsRotation(data.sealed, key)) continue;
    try {
      await doc.ref.update({ sealed: sealJson(openJson(data.sealed, key, doc.id), key, doc.id) });
      rotated += 1;
    } catch {
      failed += 1;
    }
  }
  return { rotated, failed };
}

async function adminCredentials(user) {
  requireAdmin(user);
  const purgeAtMs = (await currentPurgeAt()).getTime();
  const control = await loadControl();
  return retentionSummary(control.credentialPurge, purgeAtMs, Date.now(), await credentialCounts());
}

async function adminCredentialsAction(user, body) {
  requireAdmin(user);
  const action = String(body?.action || '');
  const now = new Date();
  const purgeAtMs = (await currentPurgeAt()).getTime();
  const state = (await loadControl()).credentialPurge || {};
  if (action === 'approve') {
    let next;
    try { next = approveRetention(state, purgeAtMs, String(body?.purgeAt || ''), user.email, now); } catch (error) { throw new HttpError(409, error.code, error.message); }
    await controlRef().set({ credentialPurge: next }, { merge: true });
    await audit({ kind: 'credential-purge', system: 'isdna1', uid: user.uid, email: user.email, action: 'approve', trigger: 'user', detail: `核准於 ${next.approval.purgeAt} 刪除` });
  } else if (action === 'revoke') {
    await controlRef().set({ credentialPurge: { ...revokeRetention(state), approval: FieldValue.delete() } }, { merge: true });
    await audit({ kind: 'credential-purge', system: 'isdna1', uid: user.uid, email: user.email, action: 'revoke', trigger: 'user', detail: '撤回刪除核准' });
  } else if (action === 'purge-now') {
    // 立即刪除本身就是管理員的明確同意；畫面上要再輸入目前的份數，避免誤按。
    const { stored } = await credentialCounts();
    if (Number(body?.confirmCount) !== stored) throw new HttpError(409, 'retention/confirm', '份數不符，請重新整理後再確認。');
    const run = await purgeCredentials({ trigger: 'manual', by: user.email });
    await controlRef().set({ credentialPurge: recordRetentionRun(state, run, purgeAtMs, now.getTime()) }, { merge: true });
    await audit({ kind: 'credential-purge', system: 'isdna1', uid: user.uid, email: user.email, action: 'purge', trigger: 'user', detail: `立即刪除：刪除前 ${run.before} 份、刪除 ${run.deleted} 份、刪除後剩 ${run.remaining} 份` });
  } else if (action === 'rotate') {
    const result = await rotateSealedData();
    await audit({ kind: 'credential-rotate', system: 'isdna1', uid: user.uid, email: user.email, action: 'rotate', trigger: 'user', detail: `重新加密到 ${key.current}：${result.rotated} 筆，失敗 ${result.failed} 筆` });
    return { ...(await adminCredentials(user)), rotateResult: result };
  } else {
    throw new HttpError(400, 'admin/bad-request', '不支援的操作。');
  }
  return adminCredentials(user);
}

// ---------- S8：CSP 違規回報（Report-Only，只記錄，不影響網站） ----------

let cspReports = { hour: 0, count: 0 };
async function cspReport(request) {
  const hour = Math.floor(Date.now() / 3_600_000);
  if (cspReports.hour !== hour) cspReports = { hour, count: 0 };
  if (cspReports.count >= 200) return { ok: true };
  cspReports.count += 1;
  let body = {};
  try { body = await readJson(request, 8 * 1024); } catch { return { ok: true }; }
  const report = body['csp-report'] || body;
  const clip = (value) => String(value || '').slice(0, 200);
  log('WARNING', 'CSP report', {
    directive: clip(report['violated-directive'] || report['effective-directive']),
    blocked: clip(report['blocked-uri']),
    page: clip(String(report['document-uri'] || '').split('?')[0].split('#')[0]),
    sample: clip(report['script-sample']),
  });
  return { ok: true };
}

// ---------- 1.9.0：前端錯誤監控（#94） ----------
// 不需要登入（錯誤可能發生在登入之前），所以限制得很緊：
//  - 每個執行個體每小時最多收 300 筆，超過就直接回 ok、不處理；
//  - 同一個錯誤（指紋）每分鐘最多寫一次 Firestore，期間的次數累計在記憶體，下次寫入時一起加上；
//  - 每小時最多 100 種不同的錯誤寫進 Firestore；
//  - 內容在伺服器再整理一次（shared/clientErrors.js：遮掉網址參數、email、學號、token）。
// Cloud Logging 的紀錄帶 Error Reporting 的 @type，會自動出現在 Error Reporting。
// Firestore 只有伺服器能寫（規則預設全部拒絕），/admin 經 GET /api/seats/admin/client-errors 讀取，30 天後由 TTL 刪除。

const CLIENT_ERROR_CAPS = Object.freeze({ perHour: 300, distinctPerHour: 100, writeEveryMs: 60_000, keepDays: 30 });
let clientErrorWindow = { hour: 0, count: 0, distinct: new Set() };
const clientErrorPending = new Map();

async function clientError(request) {
  const hour = Math.floor(Date.now() / 3_600_000);
  if (clientErrorWindow.hour !== hour) clientErrorWindow = { hour, count: 0, distinct: new Set() };
  if (clientErrorWindow.count >= CLIENT_ERROR_CAPS.perHour) return { ok: true };
  clientErrorWindow.count += 1;
  let body = {};
  try { body = await readJson(request, 6 * 1024); } catch { return { ok: true }; }
  const report = normalizeClientError(body);
  if (!report) return { ok: true };
  console.log(JSON.stringify({
    severity: 'ERROR',
    '@type': 'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent',
    message: report.stack ? `${report.message}\n${report.stack}` : report.message,
    serviceContext: { service: 'yzu-web', version: report.release || 'unknown' },
    context: { httpRequest: { url: report.path } },
    clientError: { kind: report.kind, fp: report.fp, build: report.build },
  }));
  const pending = clientErrorPending.get(report.fp) || { count: 0, writtenAt: 0 };
  pending.count += 1;
  clientErrorPending.set(report.fp, pending);
  const now = Date.now();
  if (now - pending.writtenAt < CLIENT_ERROR_CAPS.writeEveryMs) return { ok: true };
  if (!clientErrorWindow.distinct.has(report.fp) && clientErrorWindow.distinct.size >= CLIENT_ERROR_CAPS.distinctPerHour) return { ok: true };
  clientErrorWindow.distinct.add(report.fp);
  const count = pending.count;
  pending.count = 0;
  pending.writtenAt = now;
  if (clientErrorPending.size > 500) clientErrorPending.clear();
  await db.doc(`clientErrors/${report.fp}`).set({
    message: report.message, stack: report.stack.slice(0, 1500), kind: report.kind,
    release: report.release, path: report.path,
    count: FieldValue.increment(count), lastAt: Timestamp.fromMillis(now),
    expireAt: Timestamp.fromMillis(now + CLIENT_ERROR_CAPS.keepDays * 86_400_000),
  }, { merge: true }).catch((error) => log('WARNING', 'client error write failed', { error: error.message }));
  return { ok: true };
}

/** /admin：最近 30 天的前端錯誤，依最後發生時間排序（最多 50 種）。 */
async function adminClientErrors(user) {
  requireAdmin(user);
  const snap = await db.collection('clientErrors').orderBy('lastAt', 'desc').limit(50).get();
  return {
    errors: snap.docs.map((doc) => {
      const data = doc.data();
      return {
        fp: doc.id, message: data.message || '', stack: data.stack || '', kind: data.kind || 'error',
        release: data.release || '', path: data.path || '', count: Number(data.count) || 0,
        lastAt: data.lastAt?.toDate ? data.lastAt.toDate().toISOString() : null,
      };
    }),
  };
}

// ---------- S3：App Check ----------

const APPCHECK_EXEMPT = new Set(['/api/seats/tick', '/api/seats/telegram/webhook', '/api/seats/csp-report', '/api/seats/client-error', '/api/seats/push/key', '/api/seats/public-stats']);
let appCheckLogged = 0;

async function verifyAppCheck(request, pathname) {
  if (APPCHECK_MODE === 'off' || APPCHECK_EXEMPT.has(pathname)) return;
  const token = String(request.headers['x-firebase-appcheck'] || '');
  let ok = false;
  if (token) {
    try { await getAppCheck().verifyToken(token); ok = true; } catch { ok = false; }
  }
  if (ok) return;
  if (Date.now() - appCheckLogged > 60_000) {
    appCheckLogged = Date.now();
    log('WARNING', 'App Check token missing or invalid', { route: pathname, mode: APPCHECK_MODE, present: Boolean(token) });
  }
  if (APPCHECK_MODE === 'enforce') throw new HttpError(401, 'seats/app-check', '無法確認請求來自本網站，請重新整理頁面後再試。');
}

// ---------- 路由 ----------

const SENSITIVE = { sensitive: true };

const routes = {
  'GET /api/seats/admin/credentials': async (request) => adminCredentials(await authenticate(request, SENSITIVE)),
  'POST /api/seats/admin/credentials': async (request) => adminCredentialsAction(await authenticate(request, SENSITIVE), await readJson(request)),
  'POST /api/seats/csp-report': async (request) => cspReport(request),
  'POST /api/seats/client-error': async (request) => clientError(request),
  'GET /api/seats/admin/client-errors': async (request) => adminClientErrors(await authenticate(request)),
  'POST /api/seats/login/start': async (request) => startLogin(await authenticate(request)),
  'POST /api/seats/login/finish': async (request) => finishLogin(await authenticate(request, SENSITIVE), await readJson(request)),
  'POST /api/seats/login/stored': async (request) => storedLogin(await authenticate(request)),
  'POST /api/seats/refresh': async (request) => refresh(await authenticate(request), await readJson(request)),
  'PUT /api/seats/watches': async (request) => putWatches(await authenticate(request), await readJson(request)),
  'DELETE /api/seats/session': async (request) => endSession(await authenticate(request)),
  'POST /api/seats/telegram/link': async (request) => telegramLink(await authenticate(request)),
  'POST /api/seats/telegram/webhook': async (request) => telegramWebhook(request, await readJson(request)),
  'GET /api/seats/push/key': async () => pushKey(),
  'GET /api/seats/public-stats': async () => publicStats(),
  'POST /api/seats/push/subscribe': async (request) => pushSubscribe(await authenticate(request), await readJson(request)),
  'DELETE /api/seats/push/subscribe': async (request) => pushUnsubscribe(await authenticate(request), await readJson(request)),
  'POST /api/seats/push/test': async (request) => pushTest(await authenticate(request)),
  'GET /api/seats/notify': async (request) => notifySettings(await authenticate(request)),
  'PUT /api/seats/notify': async (request) => putNotifySettings(await authenticate(request), await readJson(request)),
  'POST /api/seats/notify/test-email': async (request) => testEmail(await authenticate(request)),
  'POST /api/seats/admin/telegram-test': async (request) => adminTelegramTest(await authenticate(request, SENSITIVE)),
  'GET /api/seats/bot': async (request) => botStatus(await authenticate(request)),
  'PUT /api/seats/bot/credentials': async (request) => putBotCredentials(await authenticate(request, SENSITIVE), await readJson(request)),
  'DELETE /api/seats/bot/credentials': async (request) => deleteBotCredentials(await authenticate(request, SENSITIVE)),
  'PUT /api/seats/bot/config': async (request) => putBotConfig(await authenticate(request), await readJson(request)),
  'POST /api/seats/bot/run': async (request) => runBotNow(await authenticate(request, SENSITIVE)),
  'POST /api/seats/bot/test-login': async (request) => testBotLogin(await authenticate(request)),
  'POST /api/seats/bot/schedule': async (request) => botSchedule(await authenticate(request)),
  'POST /api/seats/bot/check': async (request) => checkBotCourses(await authenticate(request), await readJson(request)),
  'POST /api/seats/bot/drop': async (request) => dropBotCourse(await authenticate(request, SENSITIVE), await readJson(request)),
  'POST /api/seats/bot/sync': async (request) => syncBotEnrollment(await authenticate(request), await readJson(request)),
  'POST /api/seats/bot/reschedule': async (request) => rescheduleBotGroup(await authenticate(request), await readJson(request)),
  'POST /api/seats/bot/cancel': async (request) => cancelBot(await authenticate(request)),
  'GET /api/seats/admin/overview': async (request) => adminOverview(await authenticate(request, SENSITIVE)),
  'GET /api/seats/admin/audit': async (request) => adminAudit(await authenticate(request, SENSITIVE), request),
  'POST /api/seats/admin/poller': async (request) => adminPoller(await authenticate(request, SENSITIVE), await readJson(request)),
  'POST /api/seats/admin/emergency': async (request) => adminEmergency(await authenticate(request, SENSITIVE), await readJson(request)),
  'GET /api/seats/admin/catalog': async (request) => adminCatalog(await authenticate(request, SENSITIVE)),
  'GET /api/seats/admin/announce': async (request) => {
    const user = await authenticate(request, SENSITIVE);
    requireAdmin(user);
    const term = new URL(String(request.url || ''), 'http://local').searchParams.get('term') || SYNC_TERM;
    if (!TERM_KEY.test(term)) throw new HttpError(400, 'announce/bad-request', '學期格式錯誤。');
    return announceApi().dashboard(term);
  },
  'POST /api/seats/admin/announce': async (request) => {
    const user = await authenticate(request, SENSITIVE);
    requireAdmin(user);
    // 一份完整的選課時程與規則（中文）約 20 KB；只有最高管理員可以送，上限放寬到 64 KB。
    return announceApi().action(user, await readJson(request, 64 * 1024), SYNC_TERM);
  },
  'POST /api/seats/admin/catalog': async (request) => adminCatalogAction(await authenticate(request, SENSITIVE), await readJson(request)),
  'POST /api/seats/tick': async (request) => { await verifyScheduler(request); return tick(); },
};

createServer(async (request, response) => {
  const pathname = String(request.url || '').split('?')[0];
  if (pathname === '/healthz' && request.method === 'GET') return send(response, 200, { status: 'ok' });
  const handler = routes[`${request.method} ${pathname}`];
  if (!handler) return send(response, 404, { error: 'seats/not-found' });
  try {
    await verifyAppCheck(request, pathname);
    return send(response, 200, await handler(request));
  } catch (error) {
    const mapped = error instanceof HttpError ? error : portalStatus(error);
    if (mapped) return send(response, mapped.status, { error: mapped.code, message: mapped.message });
    log('ERROR', 'Seat request failed', { route: pathname, code: error?.code ?? null, name: error?.name ?? null, detail: error?.detail || null, message: String(error?.message || '').slice(0, 200) });
    if (pathname === '/api/seats/tick') await alertAdmin('tick:internal', `排程執行失敗：${error?.code ?? error?.name ?? '未知錯誤'}`).catch(() => {});
    return send(response, 500, { error: 'seats/internal' });
  }
}).listen(Number(process.env.PORT || 8080), '0.0.0.0');
