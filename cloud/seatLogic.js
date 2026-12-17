// cloud/seatLogic.js
// 餘額查詢的純邏輯：權限判斷、追蹤清單驗證、輪詢排程與「有名額」轉換。全部不碰網路，方便測試。
import { INTERVAL_CHOICES } from '../shared/permissionRules.js';

export const COURSE_KEY = /^[A-Za-z0-9-]{2,12}_[A-Za-z0-9]{1,4}$/;
export const TERM_KEY = /^\d{3}-[1-3]$/;
export const DEPT_NO = /^[0-9A-Za-z]{2,6}$/;
export const MAX_REFRESH_DEPTS = 5;
export const MAX_TICK_DEPTS = 20;

// 學校系統閒置約 30 分鐘就會登出。排程每 5 分鐘執行一次；session 閒置滿 20 分鐘就送一次保持登入，
// 即使錯過一輪，最晚 25 分鐘也會被碰到，仍在 30 分鐘之內。
export const SCHOOL_IDLE_TIMEOUT_MIN = 30;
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

/**
 * 全校同步時，這些錯誤只代表「這個系所查不到人數表格」（例如這學期沒有開課），登入本身仍然有效：
 * 跳過這個系所、繼續同步其他系所，不中斷整輪。
 */
export function isSkippableDeptError(code) {
  return code === 'portal/no-seat-column' || code === 'portal/no-degree';
}
