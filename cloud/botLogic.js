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

/**
 * 先佔住某個系所的同步時間（同一輪不重複查詢）。回傳 release()：查詢失敗時呼叫，
 * 還原成原本的時間，讓其他有效的登入可以立刻重試，看板也不會被當成已更新。
 */
export function reserveSync(map, key, now = Date.now()) {
  const had = map.has(key);
  const previous = map.get(key);
  map.set(key, now);
  return () => { if (had) map.set(key, previous); else map.delete(key); };
}

/** 從上一輪沒輪到的組開始，避免前面的組每次都把時間用完、後面的組永遠輪不到。 */
export function rotateGroups(groups, resumeGroupId) {
  const index = groups.findIndex((group) => group.id === resumeGroupId);
  return index > 0 ? [...groups.slice(index), ...groups.slice(0, index)] : groups;
}

/**
 * 下一輪從哪一組開始：這輪沒試到的第一組，或試到一半（沒選上、還有課沒試）的組；全部都試過就從頭開始（回傳 null）。
 * groups 是這輪實際的順序。
 */
export function nextResumeGroup(groups, results) {
  const tried = new Map();
  for (const result of results) {
    if (!result?.groupId) continue;
    const state = tried.get(result.groupId) || { count: 0, selected: false };
    state.count += 1;
    state.selected = state.selected || result.status === 'selected';
    tried.set(result.groupId, state);
  }
  for (const group of groups) {
    const state = tried.get(group.id);
    if (!state) return group.id;
    if (!state.selected && state.count < group.courses.length) return group.id;
  }
  return null;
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

// ---------- 選課時段（F2）與驗證碼失敗上限（R1） ----------

/** 驗證碼連續辨識失敗幾輪就自動暫停機器人並通知。 */
export const CAPTCHA_FAIL_LIMIT = 3;
/** 開放前幾分鐘先登入（排程每 5 分鐘一次，開放前一輪就會先登入）。 */
export const PRELOGIN_MIN = 6;

const taipei = (date, time = '00:00') => new Date(`${date}T${time}:00+08:00`).getTime();

/**
 * 從選課時程取出可以加選的時段：同一階段的「優先開放」與「全校選課」合併成一段。
 * 回傳 [{ phase, start, end }]（毫秒；end 為 null 表示公告沒有結束時間）。
 */
export function selectionWindows(info) {
  const byPhase = new Map();
  for (const event of info?.events || []) {
    const match = String(event.id || '').match(/^selection-(\d+)/);
    if (!match) continue;
    const start = taipei(event.startDate, event.startTime || '00:00');
    const end = event.endDate ? taipei(event.endDate, event.endTime || '23:59') : null;
    const current = byPhase.get(match[1]) || { phase: Number(match[1]), start, end };
    current.start = Math.min(current.start, start);
    current.end = end == null ? current.end : Math.max(current.end || 0, end);
    byPhase.set(match[1], current);
  }
  return [...byPhase.values()].sort((a, b) => a.start - b.start);
}

/** 目前的選課時段狀態：'open'、'soon'（開放前 PRELOGIN_MIN 分鐘內）、'closed'；沒有時程資料時回傳 'unknown'。 */
export function windowState(windows, now) {
  if (!windows?.length) return 'unknown';
  const ms = now.getTime();
  for (const window of windows) {
    const end = window.end ?? window.start + 24 * 3_600_000;
    if (ms >= window.start && ms < end) return 'open';
    if (ms < window.start && window.start - ms <= PRELOGIN_MIN * 60_000) return 'soon';
  }
  return 'closed';
}

/** 下一個（或目前的）選課時段。 */
export function nextWindow(windows, now) {
  const ms = now.getTime();
  return (windows || []).find((window) => (window.end ?? window.start + 24 * 3_600_000) > ms) || null;
}

/** 截止提醒（F3）：deadlineMs 前 24 小時與 1 小時各一次；回傳現在該送的提醒代號或 null。 */
export function dueReminder(deadlineMs, now, sent = {}) {
  const ms = now.getTime();
  if (!deadlineMs || ms >= deadlineMs) return null;
  for (const hours of [1, 24]) {
    const id = `${hours}h`;
    if (deadlineMs - ms <= hours * 3_600_000 && !sent[id]) return id;
  }
  return null;
}

/** 人數歷史（F8）：只在人數變動時加一點；每門課最多保留 limit 點。 */
export function appendSeatHistory(points, seat, atMs, limit = 120) {
  const list = Array.isArray(points) ? points : [];
  const last = list.at(-1);
  if (last && last[1] === seat.enrolled && last[2] === seat.limit) return list;
  return [...list, [Math.round(atMs / 1000), seat.enrolled, seat.limit]].slice(-limit);
}
