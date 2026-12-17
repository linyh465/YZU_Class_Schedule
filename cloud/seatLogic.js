// cloud/seatLogic.js
// 餘額查詢的純邏輯：權限判斷、追蹤清單驗證、輪詢排程與「有名額」轉換。全部不碰網路，方便測試。
import { INTERVAL_CHOICES } from '../shared/permissionRules.js';

export const COURSE_KEY = /^[A-Za-z0-9-]{2,12}_[A-Za-z0-9]{1,4}$/;
export const TERM_KEY = /^\d{3}-[1-3]$/;
export const DEPT_NO = /^[0-9A-Za-z]{2,6}$/;
export const MAX_REFRESH_DEPTS = 5;
export const MAX_TICK_DEPTS = 20;

// 學校系統（ASP.NET）閒置登出時間沒有公開；原本假設 30 分鐘、閒置 20 分鐘才保持登入，實際上常在那之前就被登出
// （ASP.NET 預設是 20 分鐘）。1.9.5 改以 20 分鐘為準：閒置滿 10 分鐘就送一次保持登入，
// 即使錯過一輪，最晚 15 分鐘也會被碰到，仍在 20 分鐘之內。真的被登出時再由「自動重新連線」接手。
export const SCHOOL_IDLE_TIMEOUT_MIN = 20;
export const TICK_EVERY_MIN = 5;
export const KEEPALIVE_AFTER_MIN = SCHOOL_IDLE_TIMEOUT_MIN - 2 * TICK_EVERY_MIN;
export const MAX_KEEPALIVES_PER_TICK = 40;
/** 每輪工作時間上限（Cloud Scheduler 等 110 秒、Cloud Run 逾時 120 秒）。 */
export const TICK_BUDGET_MS = 90_000;

function toJsDate(value) {
  if (value == null) return null;
  const date = value?.toDate ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 第三階段結束即刪除所有學校登入。管理員在 /admin 設定的時間優先，否則用 SEAT_SESSION_PURGE_AT。 */
export function sessionExpiry(now, purgeAt, override = null) {
  const custom = toJsDate(override);
  if (custom) return custom;
  const purge = purgeAt instanceof Date ? purgeAt : new Date(purgeAt);
  if (Number.isNaN(purge.getTime())) throw new Error('Invalid SEAT_SESSION_PURGE_AT');
  return purge;
}

export function isSessionUsable(session, now) {
  if (!session || session.status !== 'ok') return false;
  const expires = toJsDate(session.expiresAt);
  return Boolean(expires) && now < expires;
}

/** 早於這個時間碰過學校系統的 session 需要保持登入。 */
export function keepaliveCutoff(now) {
  return new Date(now.getTime() - KEEPALIVE_AFTER_MIN * 60_000);
}

export function needsKeepalive(session, now) {
  const last = toJsDate(session?.lastOkAt);
  return !last || last <= keepaliveCutoff(now);
}

/** Telegram chat ID：個人為正整數，群組為負整數；空字串表示未設定。 */
export function isTelegramChatId(value) {
  return typeof value === 'string' && /^-?[1-9][0-9]{0,19}$/.test(value);
}

/** 管理員通知的節流：同一種狀況在 windowMs 內只通知一次。 */
export function createAlertGate(windowMs = 60 * 60_000, now = () => Date.now()) {
  const last = new Map();
  return (key) => {
    const time = now();
    if (time - (last.get(key) ?? -Infinity) < windowMs) return false;
    last.set(key, time);
    return true;
  };
}

/**
 * 驗證並整理使用者送來的追蹤清單；違反管理員設定時丟出帶 code 的錯誤。
 * @returns {Array<{key:string, deptNo:string, name:string, intervalMin:number}>}
 */
export function normalizeWatchList(permissions, courses) {
  const watch = permissions?.seatWatch;
  if (!permissions?.seatQuery) throw Object.assign(new Error('沒有餘額查詢權限'), { code: 'seats/forbidden' });
  if (!Array.isArray(courses)) throw Object.assign(new Error('格式錯誤'), { code: 'seats/bad-request' });
  if (courses.length > 0 && !watch?.activeNow) {
    throw Object.assign(new Error('目前不在可定時查詢的期間'), { code: 'seats/watch-not-allowed' });
  }
  if (courses.length > (watch?.maxWatches || 0)) {
    throw Object.assign(new Error(`最多追蹤 ${watch?.maxWatches || 0} 門課`), { code: 'seats/too-many' });
  }
  const seen = new Set();
  return courses.map((course) => {
    const key = String(course?.key || '');
    const deptNo = String(course?.deptNo || '');
    const intervalMin = Number(course?.intervalMin);
    if (!COURSE_KEY.test(key) || !DEPT_NO.test(deptNo) || seen.has(key)) {
      throw Object.assign(new Error('課程資料錯誤'), { code: 'seats/bad-request' });
    }
    if (!INTERVAL_CHOICES.includes(intervalMin) || intervalMin < watch.minIntervalMin) {
      throw Object.assign(new Error(`間隔必須是 ${watch.minIntervalMin}–60 分鐘`), { code: 'seats/bad-interval' });
    }
    seen.add(key);
    return { key, deptNo, name: String(course?.name || key).slice(0, 80), intervalMin };
  });
}

/** 每 5 分鐘觸發一次；預留 30 秒誤差，避免剛好差幾秒而延到下一輪。 */
export function isDue(course, now) {
  if (!course.lastCheckedAt) return true;
  const last = course.lastCheckedAt?.toDate ? course.lastCheckedAt.toDate() : new Date(course.lastCheckedAt);
  return now.getTime() - last.getTime() >= course.intervalMin * 60_000 - 30_000;
}

export function hasSeat(seat) {
  return Boolean(seat) && seat.limit > 0 && seat.enrolled < seat.limit;
}

/** 從「沒名額／未知」變成「有名額」時才通知，避免每輪重複通知。 */
export function seatOpened(previous, next) {
  return hasSeat(next) && !hasSeat(previous);
}

/** 依系所分組，回傳本輪要查的系所（上限 MAX_TICK_DEPTS，最久沒查的優先）。 */
export function planTick(entries, now) {
  const depts = new Map();
  for (const entry of entries) {
    for (const course of entry.courses) {
      if (!isDue(course, now)) continue;
      const last = course.lastCheckedAt ? new Date(course.lastCheckedAt?.toDate ? course.lastCheckedAt.toDate() : course.lastCheckedAt).getTime() : 0;
      const id = `${entry.term}|${course.deptNo}`;
      const current = depts.get(id);
      if (!current) depts.set(id, { deptNo: course.deptNo, term: entry.term, uids: new Set([entry.uid]), oldest: last });
      else {
        current.uids.add(entry.uid);
        current.oldest = Math.min(current.oldest, last);
      }
    }
  }
  return [...depts.values()].sort((a, b) => a.oldest - b.oldest).slice(0, MAX_TICK_DEPTS);
}

export function formatSeatMessage(course, seat, termKey) {
  return `【有名額】${course.name}（${course.key.replace('_', ' ')}）\n${termKey}：${seat.enrolled}/${seat.limit}，請盡快到選課系統自行加選。\nhttps://isdna1.yzu.edu.tw/Cnstdsel/default.aspx`;
}

/** 追蹤歷史最多保留幾筆（「我的 → 課程追蹤 → 追蹤歷史」）。 */
export const WATCH_HISTORY_LIMIT = 60;

/**
 * 在追蹤歷史前面加上新的紀錄（最新的在最前面）。
 * 每筆：{ type: 'start'|'stop'|'notified'|'error'|'loginOk'|'loginFail', key?, name?, text?, at }
 */
export function appendWatchHistory(previous, entries, at) {
  const list = (Array.isArray(entries) ? entries : [entries]).filter(Boolean).map((entry) => ({
    type: String(entry.type || 'info').slice(0, 20),
    ...(entry.key ? { key: String(entry.key).slice(0, 20) } : {}),
    ...(entry.name ? { name: String(entry.name).slice(0, 80) } : {}),
    ...(entry.text ? { text: String(entry.text).slice(0, 200) } : {}),
    at,
  }));
  return [...list.reverse(), ...(Array.isArray(previous) ? previous : [])].slice(0, WATCH_HISTORY_LIMIT);
}

/** 比對新舊追蹤清單，回傳「開始／停止追蹤」的歷史紀錄。 */
export function watchListChanges(previous, next) {
  const before = new Map((previous || []).map((course) => [course.key, course]));
  const after = new Map((next || []).map((course) => [course.key, course]));
  return [
    ...[...after.values()].filter((course) => !before.has(course.key)).map((course) => ({ type: 'start', key: course.key, name: course.name, text: `每 ${course.intervalMin} 分鐘` })),
    ...[...before.values()].filter((course) => !after.has(course.key)).map((course) => ({ type: 'stop', key: course.key, name: course.name })),
  ];
}

// ---------- 自動重新連線（1.9.5） ----------
// 學校登入逾時時，用選課助手加密保存的帳密自動重新登入。成功後至少隔 RELOGIN_MIN_GAP_MS 才會再自動登入一次（避免迴圈）；
// 失敗時依序等 5、10、20、40、60 分鐘再試，連續失敗 MAX_RELOGIN_FAILURES 次，或帳號密碼錯誤（避免學校帳號被鎖）就停止，
// 改通知使用者手動連線。追蹤清單在重試期間保留，重新連線成功後自動繼續。

export const RELOGIN_MIN_GAP_MS = 5 * 60_000;
export const MAX_RELOGIN_FAILURES = 6;
export const MAX_RELOGINS_PER_TICK = 5;

/** 第 n 次失敗後要等多久才再試（n 從 1 開始）。 */
export function reloginBackoffMs(failures) {
  const n = Math.max(1, Number(failures) || 1);
  return Math.min(60, 5 * 2 ** (n - 1)) * 60_000;
}

/** 這個錯誤代表帳號密碼本身有問題：不要再自動重試，以免學校帳號被鎖。 */
export function isFatalReloginError(code) {
  return code === 'portal/login-credentials';
}

/**
 * 現在可不可以自動重新登入。
 * state：seatWatches/{uid}.reconnect = { failures, nextAt, lastOkAt, gaveUp }
 * @returns {{ ok: boolean, reason?: 'logged-out'|'gave-up'|'backoff'|'recent' }}
 */
export function reloginAllowed(state, nowMs) {
  const s = state || {};
  if (s.loggedOut) return { ok: false, reason: 'logged-out' };
  if (s.gaveUp) return { ok: false, reason: 'gave-up' };
  const next = toJsDate(s.nextAt)?.getTime() || 0;
  if ((Number(s.failures) || 0) > 0 && nowMs < next) return { ok: false, reason: 'backoff' };
  const lastOk = toJsDate(s.lastOkAt)?.getTime() || 0;
  if (lastOk && nowMs - lastOk < RELOGIN_MIN_GAP_MS) return { ok: false, reason: 'recent' };
  return { ok: true };
}

/** 記錄一次自動重新登入的結果，回傳新的 reconnect 狀態。 */
export function recordRelogin(state, { ok, code = null }, nowMs) {
  if (ok) return { failures: 0, nextAt: null, lastOkAt: new Date(nowMs), lastCode: null, gaveUp: false, pending: false, notifiedAt: null, loggedOut: false };
  const failures = (Number(state?.failures) || 0) + 1;
  const gaveUp = isFatalReloginError(code) || failures >= MAX_RELOGIN_FAILURES;
  return {
    failures,
    nextAt: gaveUp ? null : new Date(nowMs + reloginBackoffMs(failures)),
    lastOkAt: toJsDate(state?.lastOkAt) || null,
    lastCode: code ? String(code).slice(0, 40) : 'error',
    gaveUp,
    pending: !gaveUp,
  };
}

/**
 * 1.9.5「需要時才保持登入」：每個閒置的學校登入這一輪要怎麼處理（不連網的純判斷）。
 * - 有需要（正在追蹤課；或是全校同步用、但沒有儲存帳密的管理員）：每閒置 10 分鐘保持登入一次（keep）。
 * - 沒有需要：不保持登入。閒置超過學校逾時（已經失效）後，有儲存帳密的人只丟掉 cookie（drop），
 *   下次要查時再自動登入；沒有儲存帳密的人標記為已登出（expire），需要時再連線。還沒到逾時就先不動（skip）。
 * @returns {'keep'|'skip'|'drop'|'expire'}
 */
export function keepAlivePlan({ hasStoredCredentials = false, watchingCourses = 0, isAdmin = false, idleMs = 0 }) {
  if (watchingCourses > 0 || (isAdmin && !hasStoredCredentials)) return 'keep';
  if (idleMs < SCHOOL_IDLE_TIMEOUT_MIN * 60_000) return 'skip';
  return hasStoredCredentials ? 'drop' : 'expire';
}

/**
 * 全校同步時，這些錯誤只代表「這個系所查不到人數表格」（例如這學期沒有開課），登入本身仍然有效：
 * 跳過這個系所、繼續同步其他系所，不中斷整輪。
 */
export function isSkippableDeptError(code) {
  return code === 'portal/no-seat-column' || code === 'portal/no-degree';
}
