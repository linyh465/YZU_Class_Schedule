// cloud/seatService.js
// Cloud Run 服務 yzu-seats：經 Firebase Hosting 的 /api/seats/** 轉入。
// - 使用者在我們的頁面看驗證碼、自己輸入帳號密碼；伺服器代為送出，密碼不落地，只加密保存登入後的 cookie。
// - 依權限查詢系所人數、寫入共享看板 seatBoard/{學期}。
// - Cloud Scheduler 每 5 分鐘呼叫 /api/seats/tick：依每人設定的間隔輪詢、替閒置的學校登入保持連線，
//   有名額時以 Telegram 與網頁推播通知（使用者自己加選）。
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { OAuth2Client } from 'google-auth-library';
import { ALL_USERS_KEY, SUPER_ADMIN_EMAIL, normalizeEmail, resolvePermissions } from '../shared/permissionRules.js';
import { createPortalClient, PortalError } from './seatPortal.js';
import { loadKey, openJson, sealJson } from './seatCrypto.js';
import { createPusher, mergeSubscriptions, removeSubscription, validateSubscription } from './seatPush.js';
import {
  DEPT_NO, MAX_KEEPALIVES_PER_TICK, MAX_REFRESH_DEPTS, TERM_KEY, TICK_BUDGET_MS,
  createAlertGate, formatSeatMessage, isDue, isSessionUsable, isTelegramChatId, keepaliveCutoff,
  normalizeWatchList, planTick, seatOpened, sessionExpiry,
} from './seatLogic.js';

const PURGE_AT = process.env.SEAT_SESSION_PURGE_AT || '2027-03-02T12:00:00+08:00';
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

initializeApp({ credential: applicationDefault() });
const db = getFirestore();
const auth = getAuth();
const oidc = new OAuth2Client();
const portal = createPortalClient();
const key = loadKey();
const pusher = createPusher();
const alertGate = createAlertGate();

// 登入流程中的暫存狀態只在記憶體（max-instances=1），5 分鐘後丟棄。
const pendingLogins = new Map();
const loginAttempts = new Map();
const lastRefresh = new Map();
const lastPushTest = new Map();
let lastAdminTest = 0;
let configCache = { at: 0, value: {} };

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

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'seats/too-large');
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'seats/bad-json'); }
}

async function authenticate(request) {
  const match = String(request.headers.authorization || '').match(/^Bearer (.+)$/);
  if (!match) throw new HttpError(401, 'seats/unauthenticated');
  let token;
  try { token = await auth.verifyIdToken(match[1]); } catch { throw new HttpError(401, 'seats/unauthenticated'); }
  if (token.firebase?.sign_in_provider !== 'google.com' || !token.email_verified) throw new HttpError(403, 'seats/forbidden');
  return { uid: token.uid, email: normalizeEmail(token.email) };
}

function requireSuperAdmin(user) {
  if (user.email !== SUPER_ADMIN_EMAIL) throw new HttpError(403, 'seats/forbidden');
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

async function markSessionExpired(uid) {
  await db.doc(`seatSessions/${uid}`).delete();
  await db.doc(`seatWatches/${uid}`).set({ sessionValid: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

async function writeBoard(termKey, deptSeats) {
  const at = Timestamp.now();
  const courses = Object.fromEntries(Object.entries(deptSeats).map(([courseKey, seat]) => [courseKey, { e: seat.enrolled, l: seat.limit, at }]));
  if (!Object.keys(courses).length) return;
  // merge:true 會逐層合併 map，其他系所的資料不受影響。
  await db.doc(`seatBoard/${termKey}`).set({ courses, updatedAt: at }, { merge: true });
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

/** 通知管理員（排程錯誤等）；同一種狀況一小時最多一次。 */
async function alertAdmin(kind, text) {
  if (!alertGate(kind)) return;
  const chatId = await adminChatId();
  if (chatId) await telegramSend(chatId, `［YZU Classes 管理通知］\n${text}`);
}

/**
 * 通知使用者；需要「有名額通知」權限。失效的推播訂閱會順手刪除。
 * @returns {Promise<boolean>} 至少一個管道送達
 */
async function notifyUser(uid, permissions, { text, title, body, url }) {
  if (!permissions?.notify) return false;
  const ref = db.doc(`seatNotify/${uid}`);
  const data = (await ref.get()).data() || {};
  let delivered = false;
  if (data.telegramChatId) delivered = (await telegramSend(data.telegramChatId, text)).ok || delivered;
  const subscriptions = Array.isArray(data.push) ? data.push : [];
  if (subscriptions.length && pusher.enabled) {
    const results = await Promise.all(subscriptions.map((subscription) => pusher.send(subscription, { title, body, url })));
    delivered = results.includes('ok') || delivered;
    const kept = subscriptions.filter((_, index) => results[index] !== 'gone');
    if (kept.length !== subscriptions.length) {
      await ref.set({ push: kept }, { merge: true });
      await db.doc(`seatWatches/${uid}`).set({ pushCount: kept.length }, { merge: true });
    }
  }
  return delivered;
}

async function expireSession(uid, permissions) {
  await markSessionExpired(uid);
  await notifyUser(uid, permissions, {
    text: '學校登入已失效，餘額追蹤暫停。請回到 YZU Classes 重新登入。',
    title: '學校登入已失效',
    body: '餘額追蹤暫停，請回到 YZU Classes 重新登入。',
    url: '/new001/',
  });
}

// ---------- 使用者 API ----------

async function startLogin(user) {
  await requireSeatQuery(user);
  const now = Date.now();
  const recent = (loginAttempts.get(user.uid) || []).filter((time) => now - time < 10 * 60_000);
  if (recent.length >= 6) throw new HttpError(429, 'seats/too-many-attempts', '嘗試太多次，請 10 分鐘後再試，以免學校帳號被鎖。');
  loginAttempts.set(user.uid, [...recent, now]);
  for (const [id, pending] of pendingLogins) if (pending.expires < now) pendingLogins.delete(id);

  const { state, captcha, captchaType } = await portal.startLogin();
  const loginId = randomUUID();
  pendingLogins.set(loginId, { uid: user.uid, state, expires: now + LOGIN_TTL_MS });
  return { loginId, captcha: `data:${captchaType};base64,${captcha.toString('base64')}`, expiresInSec: LOGIN_TTL_MS / 1000 };
}

async function finishLogin(user, body) {
  await requireSeatQuery(user);
  const pending = pendingLogins.get(String(body.loginId || ''));
  if (!pending || pending.uid !== user.uid || pending.expires < Date.now()) {
    throw new HttpError(410, 'seats/login-expired', '驗證碼已過期，請重新取得。');
  }
  pendingLogins.delete(String(body.loginId));
  const account = String(body.account || '').trim();
  const password = String(body.password || '');
  const code = String(body.code || '').trim();
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(account) || !password || password.length > 128 || !/^[A-Za-z0-9]{3,8}$/.test(code)) {
    throw new HttpError(400, 'seats/bad-request', '請完整填寫帳號、密碼與驗證碼。');
  }
  const expiresAt = await currentPurgeAt();
  if (expiresAt <= new Date()) throw new HttpError(403, 'seats/closed', '本學期選課已結束，餘額查詢已關閉。');
  const jar = await portal.finishLogin(pending.state, { account, password, code });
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
    email: user.email, sessionValid: true, accountHint: `${account.slice(0, 3)}***`,
    sessionExpiresAt: Timestamp.fromDate(expiresAt), updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  log('INFO', 'Seat session created', { uid: user.uid });
  return { ok: true, expiresAt: expiresAt.toISOString() };
}

async function refresh(user, body) {
  await requireSeatQuery(user);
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
  const session = await loadSession(user.uid);
  if (!session) throw new HttpError(409, 'seats/no-session', '請先登入學校帳號。');
  const seats = {};
  try {
    for (const deptNo of depts) {
      const deptSeats = await portal.departmentSeats(session.jar, { termKey: term, deptNo });
      await writeBoard(term, deptSeats);
      Object.assign(seats, deptSeats);
    }
  } catch (error) {
    // 使用者正在頁面上，直接看到錯誤，不另外通知。
    if (isSessionExpiredError(error)) await markSessionExpired(user.uid);
    throw error;
  }
  await saveJar(user.uid, session.jar);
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
  const previous = (await ref.get()).data()?.courses || [];
  const merged = courses.map((course) => {
    const old = previous.find((item) => item.key === course.key);
    return { ...course, lastCheckedAt: old?.lastCheckedAt || null, lastSeat: old?.lastSeat || null, notifiedAt: old?.notifiedAt || null };
  });
  await ref.set({ email: user.email, term, courses: merged, active: merged.length > 0, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { term, courses: merged.map(({ key: k, deptNo, name, intervalMin }) => ({ key: k, deptNo, name, intervalMin })) };
}

async function endSession(user) {
  const session = await loadSession(user.uid);
  if (session) await portal.logout(session.jar);
  await db.doc(`seatSessions/${user.uid}`).delete();
  await db.doc(`seatWatches/${user.uid}`).set({ sessionValid: false, active: false, courses: [], updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true };
}

async function telegramLink(user) {
  await requireNotify(user);
  if (!TELEGRAM_TOKEN || !TELEGRAM_BOT) throw new HttpError(503, 'seats/telegram-unavailable', 'Telegram 通知尚未設定。');
  const code = randomBytes(9).toString('base64url');
  await db.doc(`seatLinkCodes/${code}`).set({ uid: user.uid, expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60_000) });
  return { url: `https://t.me/${TELEGRAM_BOT}?start=${code}`, expiresInSec: 600 };
}

// ---------- 網頁推播 ----------

function pushKey() {
  if (!pusher.enabled) throw new HttpError(503, 'seats/push-unavailable', '網頁推播尚未設定。');
  return { publicKey: pusher.publicKey };
}

async function pushSubscribe(user, body) {
  await requireNotify(user);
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
  const permissions = await requireNotify(user);
  const last = lastPushTest.get(user.uid) || 0;
  if (Date.now() - last < PUSH_TEST_COOLDOWN_MS) throw new HttpError(429, 'seats/cooldown', '每分鐘最多測試一次。');
  lastPushTest.set(user.uid, Date.now());
  const delivered = await notifyUser(user.uid, permissions, {
    text: '這是 YZU Classes 的測試通知。追蹤的課程有名額時會像這樣通知你。',
    title: 'YZU Classes 測試通知',
    body: '追蹤的課程有名額時會像這樣通知你。',
    url: '/new001/',
  });
  if (!delivered) throw new HttpError(409, 'seats/no-channel', '沒有可用的通知管道，請先開啟推播或連結 Telegram。');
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

async function purgeAll() {
  const sessions = await db.collection('seatSessions').limit(200).get();
  await Promise.all(sessions.docs.map((doc) => doc.ref.delete()));
  const watching = await db.collection('seatWatches').where('active', '==', true).limit(200).get();
  await Promise.all(watching.docs.map((doc) => doc.ref.set({ active: false, courses: [], sessionValid: false }, { merge: true })));
  if (sessions.size) await alertAdmin('purge', `已依清除時間刪除 ${sessions.size} 筆學校登入。`);
  return { purged: sessions.size };
}

/**
 * 替本輪沒用到、閒置滿 KEEPALIVE_AFTER_MIN 分鐘的學校登入保持連線，避免學校 30 分鐘閒置登出。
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
    const email = session.email || (await db.doc(`seatWatches/${uid}`).get()).data()?.email || '';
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
        await expireSession(uid, permissions);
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

async function tick() {
  const started = Date.now();
  const now = new Date();
  // 到期清除：第三階段結束後（或管理員設定的時間）刪除所有學校登入與追蹤。
  if (now >= await currentPurgeAt()) return purgeAll();

  const grantCache = new Map();
  const snaps = await db.collection('seatWatches').where('active', '==', true).limit(200).get();
  const entries = [];
  const permissionsByUid = new Map();
  for (const doc of snaps.docs) {
    const data = doc.data();
    const permissions = await permissionsFor(data.email, grantCache);
    permissionsByUid.set(doc.id, permissions);
    if (!permissions.seatQuery || !permissions.seatWatch.activeNow || !data.sessionValid) continue;
    entries.push({ uid: doc.id, term: data.term, courses: data.courses || [], permissions });
  }

  // 先查追蹤的課程（最多用掉三分之二的時間），剩下的時間替其他閒置的登入保持連線。
  const fetchDeadline = started + (TICK_BUDGET_MS * 2) / 3;
  const plan = planTick(entries, now);
  const fetched = new Map();
  const sessions = new Map();
  const touched = new Set();
  for (const job of plan) {
    if (Date.now() > fetchDeadline) break;
    for (const uid of job.uids) {
      if (!sessions.has(uid)) sessions.set(uid, await loadSession(uid));
      const session = sessions.get(uid);
      if (!session) continue;
      try {
        const seats = await portal.departmentSeats(session.jar, { termKey: job.term, deptNo: job.deptNo });
        fetched.set(`${job.term}|${job.deptNo}`, seats);
        await writeBoard(job.term, seats);
        session.dirty = true;
        touched.add(uid);
        break;
      } catch (error) {
        if (isSessionExpiredError(error)) {
          sessions.set(uid, null);
          touched.add(uid);
          await expireSession(uid, permissionsByUid.get(uid));
          continue;
        }
        log('WARNING', 'Seat fetch failed', { deptNo: job.deptNo, code: error.code ?? null });
        await alertAdmin(`fetch:${error?.code ?? 'unknown'}`, `餘額查詢失敗（系所 ${job.deptNo}）：${error?.code ?? '未知錯誤'}`);
        break;
      }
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
        });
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

  const keepalive = await keepSessionsAlive(now, touched, started + TICK_BUDGET_MS, grantCache);
  return { checked: fetched.size, notified, ...keepalive };
}

// ---------- 路由 ----------

const routes = {
  'POST /api/seats/login/start': async (request) => startLogin(await authenticate(request)),
  'POST /api/seats/login/finish': async (request) => finishLogin(await authenticate(request), await readJson(request)),
  'POST /api/seats/refresh': async (request) => refresh(await authenticate(request), await readJson(request)),
  'PUT /api/seats/watches': async (request) => putWatches(await authenticate(request), await readJson(request)),
  'DELETE /api/seats/session': async (request) => endSession(await authenticate(request)),
  'POST /api/seats/telegram/link': async (request) => telegramLink(await authenticate(request)),
  'POST /api/seats/telegram/webhook': async (request) => telegramWebhook(request, await readJson(request)),
  'GET /api/seats/push/key': async () => pushKey(),
  'POST /api/seats/push/subscribe': async (request) => pushSubscribe(await authenticate(request), await readJson(request)),
  'DELETE /api/seats/push/subscribe': async (request) => pushUnsubscribe(await authenticate(request), await readJson(request)),
  'POST /api/seats/push/test': async (request) => pushTest(await authenticate(request)),
  'POST /api/seats/admin/telegram-test': async (request) => adminTelegramTest(await authenticate(request)),
  'POST /api/seats/tick': async (request) => { await verifyScheduler(request); return tick(); },
};

createServer(async (request, response) => {
  const pathname = String(request.url || '').split('?')[0];
  if (pathname === '/healthz' && request.method === 'GET') return send(response, 200, { status: 'ok' });
  const handler = routes[`${request.method} ${pathname}`];
  if (!handler) return send(response, 404, { error: 'seats/not-found' });
  try {
    return send(response, 200, await handler(request));
  } catch (error) {
    const mapped = error instanceof HttpError ? error : portalStatus(error);
    if (mapped) return send(response, mapped.status, { error: mapped.code, message: mapped.message });
    log('ERROR', 'Seat request failed', { route: pathname, code: error?.code ?? null, name: error?.name ?? null });
    if (pathname === '/api/seats/tick') await alertAdmin('tick:internal', `排程執行失敗：${error?.code ?? error?.name ?? '未知錯誤'}`).catch(() => {});
    return send(response, 500, { error: 'seats/internal' });
  }
}).listen(Number(process.env.PORT || 8080), '0.0.0.0');
