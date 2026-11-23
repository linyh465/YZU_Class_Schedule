// cloud/botLogic.js
// 選課機器人與全校選課人數同步的純邏輯（不碰網路，方便測試）。
import { INTERVAL_CHOICES } from '../shared/permissionRules.js';
import { COURSE_KEY, DEPT_NO, TERM_KEY } from './seatLogic.js';

/** 機器人每輪至少間隔 5 分鐘（排程本身也是每 5 分鐘一次）。 */
export const BOT_MIN_INTERVAL_MIN = 5;
export const BOT_MAX_GROUPS = 10;
export const BOT_MAX_PER_GROUP = 5;
export const BOT_LOG_LIMIT = 30;
/** 同一門課（同一系所查詢）的人數一分鐘最多同步一次。 */
export const SEAT_SYNC_COOLDOWN_MS = 60_000;
/** 每次排程最多查幾個系所（約 3–4 秒一個；全校 52 個系所約 15 分鐘輪完）。 */
export const SYNC_DEPTS_PER_TICK = 20;

const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * 驗證管理員送來的機器人設定。groups：同一組的課「擇一」，選上一門就略過同組其他課。
 * @returns {{ term:string, intervalMin:number, groups:Array<{id:string, courses:Array<{key,deptNo,name}>}> }}
 */
export function normalizeBotConfig(body) {
  const term = String(body?.term || '');
  if (!TERM_KEY.test(term)) throw fail('bot/bad-request', '學期格式錯誤。');
  const intervalMin = Number(body?.intervalMin);
  if (!INTERVAL_CHOICES.includes(intervalMin) || intervalMin < BOT_MIN_INTERVAL_MIN) {
    throw fail('bot/bad-interval', `輪詢間隔必須是 ${BOT_MIN_INTERVAL_MIN}–60 分鐘、以 5 分鐘為單位。`);
  }
  const rawGroups = Array.isArray(body?.groups) ? body.groups : null;
  if (!rawGroups || rawGroups.length > BOT_MAX_GROUPS) throw fail('bot/bad-request', `最多 ${BOT_MAX_GROUPS} 組。`);
  const seen = new Set();
  const groups = rawGroups.map((group, index) => {
    const courses = Array.isArray(group?.courses) ? group.courses : [];
    if (!courses.length || courses.length > BOT_MAX_PER_GROUP) throw fail('bot/bad-request', `每組 1–${BOT_MAX_PER_GROUP} 門課。`);
    return {
      id: /^[A-Za-z0-9_-]{1,20}$/.test(String(group?.id || '')) ? String(group.id) : `g${index + 1}`,
      courses: courses.map((course) => {
        const key = String(course?.key || '');
        const deptNo = String(course?.deptNo || '');
        if (!COURSE_KEY.test(key) || !DEPT_NO.test(deptNo) || seen.has(key)) throw fail('bot/bad-request', '課程資料錯誤或重複。');
        seen.add(key);
        return { key, deptNo, name: String(course?.name || key).slice(0, 80) };
      }),
    };
  });
  return { term, intervalMin, groups };
}

const toMs = (value) => {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return Number(value) || 0;
};

/** 這一輪要不要執行：啟用中、不在暫停期間、距上次執行已滿間隔（預留 30 秒誤差）。 */
export function isBotDue(bot, now) {
  if (!bot?.active || !bot.credentialsSet) return false;
  const nowMs = now.getTime();
  if (toMs(bot.pausedUntil) > nowMs) return false;
  // 管理員設定的結束時間到了就不再執行（未設定代表不限）。
  if (toMs(bot.until) && toMs(bot.until) <= nowMs) return false;
  const interval = Math.max(BOT_MIN_INTERVAL_MIN, Number(bot.intervalMin) || BOT_MIN_INTERVAL_MIN) * 60_000;
  return nowMs - toMs(bot.lastRunAt) >= interval - 30_000;
}

/** 還沒完成的組（已選上任一門的組不再嘗試）。 */
export function pendingGroups(bot) {
  const done = new Set(bot?.doneGroups || []);
  return (bot?.groups || []).filter((group) => !done.has(group.id));
}

/** 把本輪結果併回狀態；回傳 { status, doneGroups, selected: [結果] }。 */
export function applyBotResults(bot, results, now) {
  const status = { ...(bot?.status || {}) };
  const doneGroups = new Set(bot?.doneGroups || []);
  const selected = [];
  for (const result of results) {
    status[result.key] = { state: result.status, message: String(result.message || '').slice(0, 200), at: now.toISOString() };
    if (result.status === 'selected') {
      doneGroups.add(result.groupId);
      selected.push(result);
    }
  }
  return { status, doneGroups: [...doneGroups], selected };
}

export function appendLog(log, text, now) {
  return [...(Array.isArray(log) ? log : []), { at: now.toISOString(), text: String(text).slice(0, 300) }].slice(-BOT_LOG_LIMIT);
}

/** 這個系所一分鐘內同步過了嗎？ */
export function isFresh(lastMs, now) {
  return Boolean(lastMs) && now.getTime() - lastMs < SEAT_SYNC_COOLDOWN_MS;
}

/**
 * 全校人數同步：決定這一輪要查哪些系所。
 * priority（有人追蹤或機器人目標的系所）先查，其餘依「最久沒同步」輪替；一分鐘內同步過的一律略過。
 */
export function planCatalogSync({ depts, synced = {}, priority = [], now, max = SYNC_DEPTS_PER_TICK }) {
  const all = [...new Set([...priority, ...depts].map(String))].filter((dept) => DEPT_NO.test(dept));
  const stale = all.filter((dept) => !isFresh(toMs(synced[dept]), now));
  const urgent = new Set(priority.map(String));
  stale.sort((a, b) => {
    const pa = urgent.has(a) ? 0 : 1;
    const pb = urgent.has(b) ? 0 : 1;
    return pa - pb || toMs(synced[a]) - toMs(synced[b]) || a.localeCompare(b);
  });
  return stale.slice(0, max);
}

export function formatBotMessage(result, course, term) {
  return `【選課機器人】已選上 ${course?.name || result.key}（${result.key.replace('_', ' ')}）・${term}\n系統訊息：${result.message}`;
}
