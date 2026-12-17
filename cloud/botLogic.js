// cloud/botLogic.js
// 選課機器人與全校選課人數同步的純邏輯（不碰網路，方便測試）。
import { INTERVAL_CHOICES } from '../shared/permissionRules.js';
import { COURSE_KEY, DEPT_NO, TERM_KEY } from './seatLogic.js';

/** 機器人每輪至少間隔 5 分鐘（排程本身也是每 5 分鐘一次）。 */
export const BOT_MIN_INTERVAL_MIN = 1;
export const BOT_DEFAULT_INTERVAL_MIN = 5;
// 選課助手依衝堂自動分組（不再手動選 1–10 組）：最多 20 組、每組 8 門、總共 30 門。
export const BOT_MAX_GROUPS = 20;
export const BOT_MAX_PER_GROUP = 8;
export const BOT_MAX_COURSES = 30;
export const BOT_LOG_LIMIT = 30;
/** 同一門課（同一系所查詢）的人數一分鐘最多同步一次。 */
// 同一個系所 45 秒內不重複同步（熱門系所可設每 1 分鐘，排程的時間誤差不會讓它變成 2 分鐘一次）。
export const SEAT_SYNC_COOLDOWN_MS = 45_000;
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
    throw fail('bot/bad-interval', `輪詢間隔必須是 ${BOT_MIN_INTERVAL_MIN}–60 分鐘（1–4 分鐘，或 5 的倍數）。`);
  }
  const rawGroups = Array.isArray(body?.groups) ? body.groups : null;
  if (!rawGroups || rawGroups.length > BOT_MAX_GROUPS) throw fail('bot/bad-request', `最多 ${BOT_MAX_GROUPS} 組。`);
  if (rawGroups.reduce((sum, group) => sum + (Array.isArray(group?.courses) ? group.courses.length : 0), 0) > BOT_MAX_COURSES) {
    throw fail('bot/bad-request', `最多 ${BOT_MAX_COURSES} 門課。`);
  }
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
        // 換班（選填）：加選前先退選這門已選的課，加選失敗會自動加回。
        const dropKey = String(course?.dropKey || '');
        const dropDeptNo = String(course?.dropDeptNo || deptNo);
        if (dropKey && (!COURSE_KEY.test(dropKey) || dropKey === key || !DEPT_NO.test(dropDeptNo))) throw fail('bot/bad-request', '換班要退選的課資料錯誤。');
        return { key, deptNo, name: String(course?.name || key).slice(0, 80), ...(dropKey ? { dropKey, dropDeptNo } : {}) };
      }),
    };
  });
  const drops = normalizeDrops(body?.drops, groups);
  return { term, intervalMin, groups, drops };
}

// ---------- 退選列（和加選分開，但會連動：先退一堂、再加一堂） ----------

/** 退選列最多幾門課；每門課最多連動幾門要加選的課。 */
export const BOT_MAX_DROPS = 12;
export const BOT_MAX_DROP_LINKS = 8;
/** 名額資料（seatBoard）超過這個時間就當成「不知道有沒有名額」，不退選。 */
export const SEAT_MAX_AGE_MS = 30 * 60_000;

/**
 * 退選列：[{ key, deptNo, name, forKeys }]。
 *  - forKeys 不是空的：「連動」退選，只有在加選其中一門課、而且那門課有名額時，才退掉這門課並立刻加選。
 *  - forKeys 是空的：「單獨」退選，在這一輪加選之前一門一門退。
 * 要退選的課不能同時是要加選的課；forKeys 只能指向這次設定裡要加選的課。
 */
export function normalizeDrops(rawDrops, groups) {
  if (rawDrops == null) return [];
  if (!Array.isArray(rawDrops) || rawDrops.length > BOT_MAX_DROPS) throw fail('bot/bad-request', `退選列最多 ${BOT_MAX_DROPS} 門課。`);
  const targets = new Set(groups.flatMap((group) => group.courses.map((course) => course.key)));
  const seen = new Set();
  return rawDrops.map((drop) => {
    const key = String(drop?.key || '');
    const deptNo = String(drop?.deptNo || '');
    if (!COURSE_KEY.test(key) || !DEPT_NO.test(deptNo) || seen.has(key) || targets.has(key)) throw fail('bot/bad-request', '退選列的課資料錯誤或重複。');
    seen.add(key);
    const links = Array.isArray(drop?.forKeys) ? drop.forKeys.map(String) : [];
    if (links.length > BOT_MAX_DROP_LINKS || links.some((link) => !targets.has(link))) throw fail('bot/bad-request', '退選列連動的加選課程錯誤。');
    return { key, deptNo, name: String(drop?.name || key).slice(0, 80), forKeys: [...new Set(links)], auto: drop?.auto === true };
  });
}

/**
 * 每門要加選的課要先退掉哪些課：退選列裡連動到它的課，加上舊設定的「換班」（course.dropKey）。
 * 回傳新的 groups（每門課多一個 drops: [{ key, deptNo }]），不改動原本的資料。
 */
export function attachDrops(groups, drops = []) {
  return (groups || []).map((group) => ({
    ...group,
    courses: group.courses.map((course) => {
      const linked = (drops || []).filter((drop) => (drop.forKeys || []).includes(course.key)).map(({ key, deptNo }) => ({ key, deptNo }));
      if (course.dropKey && !linked.some((drop) => drop.key === course.dropKey)) linked.unshift({ key: course.dropKey, deptNo: course.dropDeptNo || course.deptNo });
      return { ...course, drops: linked };
    }),
  }));
}

/** 這一輪要單獨退選的課（沒有連動、還沒退掉的）。 */
export function standaloneDrops(bot) {
  return (bot?.drops || []).filter((drop) => !(drop.forKeys || []).length && bot?.dropStatus?.[drop.key]?.state !== 'dropped');
}

/**
 * 名額：看板（seatBoard/{學期}.courses）上這門課的人數。
 * 有名額回傳 true、額滿 false；沒有資料或資料太舊（SEAT_MAX_AGE_MS）回傳 null。
 */
export function seatAvailability(board, key, nowMs = Date.now(), maxAgeMs = SEAT_MAX_AGE_MS) {
  const entry = board?.[key];
  if (!entry || !Number.isFinite(Number(entry.l)) || !Number.isFinite(Number(entry.e))) return null;
  const at = toMs(entry.at);
  if (!at || nowMs - at > maxAgeMs) return null;
  return Number(entry.l) > 0 && Number(entry.e) < Number(entry.l);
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
  // 沒設定間隔的舊資料用預設的 5 分鐘（最短可設 1 分鐘）；只監看退選時至少 15 分鐘。
  const interval = effectiveIntervalMin(bot) * 60_000;
  return nowMs - toMs(bot.lastRunAt) >= interval - 30_000;
}

/**
 * 還沒完成的組：已選上任一門的組（doneGroups）不再嘗試；
 * BUG-004：在學校系統被退選、等使用者決定是否重新排程的組（heldGroups）也不會自動嘗試。
 */
export function pendingGroups(bot) {
  const done = new Set(bot?.doneGroups || []);
  const held = new Set(bot?.heldGroups || []);
  return (bot?.groups || []).filter((group) => !done.has(group.id) && !held.has(group.id));
}

// ---------- BUG-004：實際選課狀態（以學校選課系統的課程清單為準） ----------

/** 歷史紀錄最多保留幾筆（選上、退選、重新排程…）。 */
export const BOT_HISTORY_LIMIT = 50;
/** 手動或自動同步實際選課狀態的間隔下限。 */
export const ENROLL_SYNC_COOLDOWN_MS = 60_000;
/** 全部選上、開啟「被退選時自動重新加選」時，只監看課程清單的間隔（分鐘）。 */
export const MONITOR_INTERVAL_MIN = 15;

export function appendHistory(history, entries) {
  return [...(Array.isArray(history) ? history : []), ...entries].slice(-BOT_HISTORY_LIMIT);
}

/**
 * 用課程清單（enrolled：Set 課號，只有在「確定讀到課程清單」時才傳進來）更新機器人的狀態：
 *  - 組內有任何一門在清單裡 → 該組完成；不是機器人加選的（在學校系統自己選的）記為 external。
 *  - 曾經選上（status 為 selected）但清單裡已經沒有 → 記為 dropped，保留選上的時間（lastSelectedAt）；
 *    該組移出 doneGroups：使用者開啟 rearmOnDrop 時直接回到待加選，否則放進 heldGroups 等使用者按「重新排程」。
 *  - 網路錯誤、登入逾時等讀不到清單的情況不可以呼叫這個函式（不會把課誤判成已退選）。
 * 回傳 { status, doneGroups, heldGroups, history, changes, enrolledTargets }。
 */
export function reconcileEnrollment(bot, enrolled, now) {
  const at = now.toISOString();
  const keys = enrolled instanceof Set ? enrolled : new Set(enrolled || []);
  const status = { ...(bot?.status || {}) };
  const done = new Set(bot?.doneGroups || []);
  const held = new Set(bot?.heldGroups || []);
  const rearm = bot?.rearmOnDrop === true;
  const entries = [];
  const changes = [];
  const enrolledTargets = [];
  for (const group of bot?.groups || []) {
    const hit = group.courses.find((course) => keys.has(course.key));
    for (const course of group.courses) if (keys.has(course.key)) enrolledTargets.push(course.key);
    if (hit) {
      const previous = status[hit.key];
      if (previous?.state !== 'selected') {
        status[hit.key] = { ...(previous || {}), state: 'selected', message: '已在學校選課系統的課程清單中。', at };
        entries.push({ at, key: hit.key, event: 'external' });
        changes.push({ key: hit.key, groupId: group.id, from: previous?.state || 'pending', to: 'selected' });
      }
      // 同一組換成另一班（例如在學校系統把 A 班換成 B 班）：之前選上、但已不在清單裡的班也要標示已退選，
      // 否則 Portal 課表會兩班都留著。
      for (const course of group.courses) {
        if (course.key === hit.key || keys.has(course.key) || status[course.key]?.state !== 'selected') continue;
        const old = status[course.key];
        status[course.key] = { ...old, state: 'dropped', message: '選課清單裡已經找不到這一班（可能已在學校選課系統換班或退選）。', at, lastSelectedAt: old.at || null };
        entries.push({ at, key: course.key, event: 'dropped' });
        changes.push({ key: course.key, groupId: group.id, from: 'selected', to: 'dropped' });
      }
      done.add(group.id);
      held.delete(group.id);
      continue;
    }
    let dropped = false;
    for (const course of group.courses) {
      const previous = status[course.key];
      if (previous?.state !== 'selected') continue;
      status[course.key] = {
        ...previous, state: 'dropped', message: '選課清單裡已經找不到這門課（可能已在學校選課系統退選）。', at, lastSelectedAt: previous.at || null,
      };
      entries.push({ at, key: course.key, event: 'dropped' });
      changes.push({ key: course.key, groupId: group.id, from: 'selected', to: 'dropped' });
      dropped = true;
    }
    if (done.has(group.id) || dropped) {
      done.delete(group.id);
      if (rearm) held.delete(group.id); else held.add(group.id);
    }
  }
  return {
    status, doneGroups: [...done], heldGroups: [...held], history: appendHistory(bot?.history, entries), changes, enrolledTargets,
  };
}

/** 使用者按「重新排程」：這一組回到待加選，組內沒選上的課清掉舊的失敗結果與已通知紀錄。找不到組時回傳 null。 */
export function rescheduleGroup(bot, groupId, now) {
  const group = (bot?.groups || []).find((item) => item.id === groupId);
  if (!group) return null;
  const at = now.toISOString();
  const status = { ...(bot.status || {}) };
  const notices = { ...(bot.failureNotices || {}) };
  for (const course of group.courses) {
    delete notices[course.key];
    if (status[course.key]?.state === 'selected') continue;
    const lastSelectedAt = status[course.key]?.lastSelectedAt;
    status[course.key] = { state: 'pending', message: '已重新排程，等待加選。', at, attempts: 0, ...(lastSelectedAt ? { lastSelectedAt } : {}) };
  }
  return {
    status,
    failureNotices: notices,
    doneGroups: (bot.doneGroups || []).filter((id) => id !== groupId),
    heldGroups: (bot.heldGroups || []).filter((id) => id !== groupId),
    history: appendHistory(bot.history, [{ at, key: group.courses[0].key, event: 'rescheduled' }]),
  };
}

/**
 * 排程狀態（給畫面顯示）：active 執行中、monitoring 全部完成但持續監看退選、paused 已暫停、
 * completed 已全部完成、cancelled 已取消、idle 尚未啟動。
 */
export function scheduleState(bot) {
  if (bot?.stopReason === 'cancelled') return 'cancelled';
  const groups = bot?.groups || [];
  if (bot?.active) return pendingGroups(bot).length || !groups.length ? 'active' : 'monitoring';
  if (!groups.length) return 'idle';
  if (bot?.stopReason === 'completed') return 'completed';
  return bot?.lastRunAt || bot?.stopReason === 'paused' ? 'paused' : 'idle';
}

/** 這一輪實際使用的間隔：全部完成、只監看退選時至少 MONITOR_INTERVAL_MIN 分鐘。 */
export function effectiveIntervalMin(bot) {
  const interval = Math.max(BOT_MIN_INTERVAL_MIN, Number(bot?.intervalMin) || BOT_DEFAULT_INTERVAL_MIN);
  return scheduleState(bot) === 'monitoring' ? Math.max(interval, MONITOR_INTERVAL_MIN) : interval;
}

/**
 * 下次預計執行的時間（毫秒）；不會執行時回傳 null。
 * window：{ state, start }（選課時段）；windowOnly 時不在時段內就等到下一個時段開始。
 */
export function nextBotRunMs(bot, nowMs, window = null) {
  if (!bot?.active || !(bot.credentialsSet || bot.sealedCredentials)) return null;
  if (toMs(bot.until) && toMs(bot.until) <= nowMs) return null;
  let next = Math.max(nowMs, toMs(bot.lastRunAt) + effectiveIntervalMin(bot) * 60_000);
  if (toMs(bot.pausedUntil) > next) next = toMs(bot.pausedUntil);
  if (bot.windowOnly !== false && window && window.state !== 'open' && window.state !== 'unknown') {
    const start = Date.parse(window.start || '') || 0;
    if (!start) return null;
    next = Math.max(next, start);
  }
  return next;
}

/**
 * 把本輪結果併回狀態；回傳 { status, doneGroups, selected, failedChanged, failureNotices }。
 * 失敗通知：同樣的失敗訊息在排程裡不重複通知（不會每 5 分鐘洗版一次），但
 *  - 使用者儲存或啟動設定後（failureNotices 被清空），第一次失敗一定通知；
 *  - force（使用者按「立即執行」）時每門失敗的課都通知。
 * failureNotices：{ 課號: '狀態|訊息' }，記錄已通知過的失敗；舊資料沒有這個欄位時沿用上一輪的狀態判斷。
 */
export function applyBotResults(bot, results, now, { force = false } = {}) {
  const status = { ...(bot?.status || {}) };
  const doneGroups = new Set(bot?.doneGroups || []);
  const notices = { ...(bot?.failureNotices || {}) };
  const hasNotices = Boolean(bot?.failureNotices && typeof bot.failureNotices === 'object');
  const selected = [];
  const failedChanged = [];
  const history = [];
  for (const result of results) {
    const message = String(result.message || '').slice(0, 200);
    const signature = `${result.status}|${message}`;
    if (result.status === 'failed' || result.status === 'missing') {
      const previous = bot?.status?.[result.key];
      const last = hasNotices ? notices[result.key] : previous ? `${previous.state}|${previous.message}` : undefined;
      if (force || last !== signature) failedChanged.push(result);
      notices[result.key] = signature;
    }
    const previous = bot?.status?.[result.key] || {};
    // BUG-004：記錄嘗試次數與最近一次的結果；保留「曾經選上」的時間（歷史紀錄），但不把它當成目前仍選上。
    status[result.key] = {
      state: result.status, message, at: now.toISOString(), attempts: (Number(previous.attempts) || 0) + 1,
      ...(previous.lastSelectedAt ? { lastSelectedAt: previous.lastSelectedAt } : {}),
    };
    if (result.status === 'selected') {
      delete notices[result.key];
      doneGroups.add(result.groupId);
      selected.push(result);
      history.push({ at: now.toISOString(), key: result.key, event: 'selected' });
    }
  }
  return { status, doneGroups: [...doneGroups], selected, failedChanged, failureNotices: notices, history };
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
/**
 * 已核准的降載方案（S1 分層同步、S2 非選課期間降頻、S4 只替活躍的人保持登入、S5 機器人錯峰、S6 人數沒變不寫看板）。
 * 有人追蹤或機器人目標的系所（熱門）在選課期間每 5 分鐘同步；其他系所依管理員設定（預設 15 分鐘）；
 * 不在任何選課時段時全部改成每 60 分鐘。
 */
export const PRIORITY_SYNC_MIN = 5;
export const OTHERS_SYNC_MIN = 15;
export const OFF_PERIOD_SYNC_MIN = 60;

/** 依選課時段與管理員設定，算出熱門與其他系所的同步間隔（分鐘）。 */
export function syncIntervals(windowStateValue, adminIntervalMin, adminPriorityMin = PRIORITY_SYNC_MIN) {
  if (windowStateValue === 'closed') return { priorityMin: OFF_PERIOD_SYNC_MIN, othersMin: OFF_PERIOD_SYNC_MIN, offPeriod: true };
  return { priorityMin: clampPriorityMin(adminPriorityMin), othersMin: Math.max(OTHERS_SYNC_MIN, Number(adminIntervalMin) || 0), offPeriod: false };
}

/** 熱門系所的同步間隔：管理員可設 1–5 分鐘，預設 5。 */
export function clampPriorityMin(value) {
  const minutes = Math.round(Number(value));
  return Number.isFinite(minutes) && minutes >= 1 && minutes <= PRIORITY_SYNC_MIN ? minutes : PRIORITY_SYNC_MIN;
}

/**
 * 是否需要每分鐘的排程：有人把機器人、追蹤或熱門系所同步設成 5 分鐘以下。
 * 不需要時，每分鐘的排程只讀一次控制文件就結束（不連學校系統），完整的一輪仍是每 5 分鐘。
 */
export function needsFastTick({ bots = [], watches = [], priorityMin = PRIORITY_SYNC_MIN, windowOpen = true } = {}) {
  if (bots.some((bot) => bot.active && Number(bot.intervalMin) < 5)) return true;
  if (watches.some((watch) => (watch.courses || []).some((course) => Number(course.intervalMin) < 5))) return true;
  return windowOpen && clampPriorityMin(priorityMin) < 5;
}

/** 這一分鐘的排程要不要跑：需要快速排程，或距離上一輪完整排程已滿 4.5 分鐘。 */
export function tickDue({ fastTick = false, lastTickMs = 0 } = {}, nowMs = Date.now()) {
  return Boolean(fastTick) || !lastTickMs || nowMs - lastTickMs >= 4.5 * 60_000;
}

/** S6：同一個系所的人數和上次寫入的完全一樣，而且上次寫入不到 30 分鐘，就不必再寫看板。 */
export function boardUnchanged(previous, seats, nowMs, refreshMs = 30 * 60_000) {
  if (!previous || nowMs - previous.at >= refreshMs) return false;
  return previous.signature === seatSignature(seats);
}

export function seatSignature(seats) {
  return Object.keys(seats || {}).sort().map((key) => `${key}:${seats[key].enrolled}/${seats[key].limit}`).join('|');
}

/** S4：保持學校登入只給「有在追蹤課」或「24 小時內用過網站」的人；管理員（全校同步用）一律保持。 */
export function shouldKeepAlive({ isAdmin = false, watchingCourses = 0, lastSeenMs = 0 }, now) {
  if (isAdmin) return true;
  if (watchingCourses > 0) return true;
  return Boolean(lastSeenMs) && now.getTime() - lastSeenMs < 24 * 3_600_000;
}

/** 系統運行紀錄：每輪排程的摘要（壓縮成短欄位）與對學校請求數的估計。 */
export function tickMetric(summary, atMs) {
  const requests = (Number(summary.catalogDepts) || 0) * 3 + (Number(summary.watchDepts) || 0) * 3 + (Number(summary.kept) || 0) + (Number(summary.bots) || 0) * 6;
  return {
    t: Math.round(atMs / 1000), d: Math.round(Number(summary.durationMs) || 0), c: Number(summary.catalogDepts) || 0, w: Number(summary.watchDepts) || 0,
    k: Number(summary.kept) || 0, b: Number(summary.bots) || 0, n: Number(summary.notified) || 0, r: requests, e: summary.emergency ? 1 : 0,
  };
}

export function planCatalogSync({ depts, synced = {}, priority = [], now, max = SYNC_DEPTS_PER_TICK, priorityStaleMs = SEAT_SYNC_COOLDOWN_MS, othersStaleMs = SEAT_SYNC_COOLDOWN_MS }) {
  const all = [...new Set([...priority, ...depts].map(String))].filter((dept) => DEPT_NO.test(dept));
  const urgent = new Set(priority.map(String));
  // 預留 30 秒誤差：排程不一定剛好每 5 分鐘整。
  const stale = all.filter((dept) => {
    const age = now.getTime() - toMs(synced[dept]);
    if (!toMs(synced[dept])) return true;
    const limit = urgent.has(dept) ? priorityStaleMs : othersStaleMs;
    return age >= Math.max(SEAT_SYNC_COOLDOWN_MS, limit - 30_000);
  });
  stale.sort((a, b) => {
    const pa = urgent.has(a) ? 0 : 1;
    const pb = urgent.has(b) ? 0 : 1;
    return pa - pb || toMs(synced[a]) - toMs(synced[b]) || a.localeCompare(b);
  });
  return stale.slice(0, max);
}

export function formatBotFailure(result, course, term) {
  const tail = result.restore === 'lost' ? '⚠ 先退選的課沒能加回，機器人已停止，請立刻到選課系統確認。' : '機器人會依設定的間隔繼續嘗試。';
  return `【選課機器人】${course?.name || result.key}（${result.key.replace('_', ' ')}）・${term} 未選上\n系統訊息：${result.message || '（沒有訊息）'}\n${tail}`;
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

/**
 * 1.9.1：同一個時段裡、比現在晚開放的那一批（例如第二階段 12/17 12:00 先開放大四與研究生，
 * 大三以下 12/18 12:00 才開放）。登入時學校回「不在此階段選課時程之內」，代表這個人屬於較晚的那一批，
 * 機器人等到這個時間再試，不必每一輪都登入一次（每次登入都要辨識驗證碼）。
 * 回傳毫秒；目前不在任何時段、或這個時段裡沒有較晚開放的一批時回傳 null（照原本的間隔重試）。
 */
export function laterOpeningInWindow(info, now) {
  const ms = now.getTime();
  const window = selectionWindows(info).find((item) => ms >= item.start && ms < (item.end ?? item.start + 24 * 3_600_000));
  if (!window) return null;
  const starts = (info?.events || [])
    .filter((event) => String(event.id || '').match(/^selection-(\d+)/)?.[1] === String(window.phase))
    .map((event) => taipei(event.startDate, event.startTime || '00:00'))
    .filter((start) => start > ms && start < (window.end ?? Infinity));
  return starts.length ? Math.min(...starts) : null;
}

/**
 * 1.9.1：現在是不是某一批剛開放的前幾分鐘（例如 12/18 12:00:00–12:03:00）。
 * 這幾分鐘裡，即使上一輪排程還在跑（被鎖住）或這一分鐘本來不必跑，也要讓剛到時間的機器人立刻執行，
 * 否則可能晚 1–4 分鐘才開始加選。
 */
export function isOpeningMoment(info, now, spanMs = 3 * 60_000) {
  const ms = now.getTime();
  return (info?.events || []).some((event) => {
    if (!/^selection-\d+/.test(String(event.id || ''))) return false;
    const start = taipei(event.startDate, event.startTime || '00:00');
    return ms >= start && ms < start + spanMs;
  });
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

/**
 * BUG-004：使用者在本站按「退選」成功後，這門課記為已退選、所屬的組移到 heldGroups（使用者自己退的，不自動加回）。
 * 不是機器人目標的課原樣回傳 null。
 */
export function markDropped(bot, key, now) {
  const group = (bot?.groups || []).find((item) => item.courses.some((course) => course.key === key));
  if (!group) return null;
  const at = now.toISOString();
  const previous = bot.status?.[key] || {};
  return {
    status: { ...(bot.status || {}), [key]: { ...previous, state: 'dropped', message: '已在本站退選。', at, ...(previous.state === 'selected' ? { lastSelectedAt: previous.at || null } : {}) } },
    doneGroups: (bot.doneGroups || []).filter((id) => id !== group.id),
    heldGroups: [...new Set([...(bot.heldGroups || []), group.id])],
    history: appendHistory(bot.history, [{ at, key, event: 'dropped' }]),
  };
}
