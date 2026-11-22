// cloud/seatLogic.js
// 餘額查詢的純邏輯：權限判斷、追蹤清單驗證、輪詢排程與「有名額」轉換。全部不碰網路，方便測試。
import { INTERVAL_CHOICES } from '../shared/permissionRules.js';

export const COURSE_KEY = /^[A-Za-z0-9-]{2,12}_[A-Za-z0-9]{1,4}$/;
export const TERM_KEY = /^\d{3}-[1-3]$/;
export const DEPT_NO = /^[0-9A-Za-z]{2,6}$/;
export const MAX_REFRESH_DEPTS = 5;
export const MAX_TICK_DEPTS = 20;

/** 第三階段結束即刪除所有學校登入；下一學期由管理員更新 SEAT_SESSION_PURGE_AT。 */
export function sessionExpiry(now, purgeAt) {
  const purge = purgeAt instanceof Date ? purgeAt : new Date(purgeAt);
  if (Number.isNaN(purge.getTime())) throw new Error('Invalid SEAT_SESSION_PURGE_AT');
  return purge;
}

export function isSessionUsable(session, now) {
  if (!session || session.status !== 'ok') return false;
  const expires = session.expiresAt?.toDate ? session.expiresAt.toDate() : new Date(session.expiresAt);
  return now < expires;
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
      throw Object.assign(new Error(`間隔必須是 ${watch.minIntervalMin}–60 分鐘、以 5 分鐘為單位`), { code: 'seats/bad-interval' });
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
