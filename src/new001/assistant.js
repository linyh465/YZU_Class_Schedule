// src/new001/assistant.js
// 選課助手的純邏輯（方便測試）：
//  - autoGroups：依衝堂自動分組（不再手動選 1–10 組）。衝堂的課、或同一門課的不同班，分在同一組「擇一」，
//    依清單順序優先；不衝堂的課各自一組，都會嘗試加選。
//  - portalChangesFromBot：機器人選上（或換班退掉）的課，直接寫進 Portal 課表，不必再向學校查詢一次。
import { courseKey, timeCodes } from './model.js';

/** 「EEA232B」「EEA232 B」「311,EEA232B」都可以；只找目前學期的課程目錄。 */
export function findCourseByCode(catalog, input) {
  const text = String(input || '').toUpperCase().replace(/^\s*[0-9A-Z]{2,4}\s*,/, '').replace(/[\s_-]+/g, '');
  if (!text) return null;
  return (catalog || []).find((course) => `${course.cos_id}${course.cos_class}`.toUpperCase() === text) || null;
}

/** 伺服器的上限（cloud/botLogic.js）：最多 20 組、每組 8 門、總共 30 門。 */
export const ASSISTANT_LIMITS = Object.freeze({ groups: 20, perGroup: 8, courses: 30 });

const baseId = (key) => String(key || '').split('_')[0];

/** 組的代碼：依組內的課號產生（調整順序不會改變代碼，伺服器才能保留「已完成」）。 */
export function groupId(keys) {
  const text = [...keys].sort().join('|');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) | 0;
  return `g${(hash >>> 0).toString(36)}`;
}

/**
 * rows：依優先順序排列、要加選的課 [{ key, deptNo, name, dropKey?, dropDeptNo? }]。
 * lookup(key)：回傳課程目錄的資料（用來取上課時間）。
 * 回傳 [{ id, courses, chained }]：chained 表示組內有些課彼此不衝堂、只是經由其他課串在一起。
 */
export function autoGroups(rows, lookup) {
  const list = rows.filter(Boolean);
  const slots = list.map((row) => new Set(timeCodes(lookup?.(row.key) || row)));
  const parent = list.map((_, index) => index);
  const find = (index) => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  const direct = new Set();
  for (let a = 0; a < list.length; a += 1) {
    for (let b = a + 1; b < list.length; b += 1) {
      const sameCourse = baseId(list[a].key) === baseId(list[b].key);
      const clash = [...slots[a]].some((code) => slots[b].has(code));
      if (sameCourse || clash) {
        parent[find(b)] = find(a);
        direct.add(`${a}|${b}`);
      }
    }
  }
  const byRoot = new Map();
  list.forEach((row, index) => {
    const root = find(index);
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(index);
  });
  const used = new Set();
  return [...byRoot.values()].map((indexes) => {
    const courses = indexes.map((index) => {
      const { key, deptNo, name, dropKey, dropDeptNo } = list[index];
      return { key, deptNo, name, ...(dropKey ? { dropKey, dropDeptNo: dropDeptNo || deptNo } : {}) };
    });
    let chained = false;
    for (let i = 0; i < indexes.length && !chained; i += 1) {
      for (let j = i + 1; j < indexes.length; j += 1) {
        if (!direct.has(`${indexes[i]}|${indexes[j]}`)) { chained = true; break; }
      }
    }
    let id = groupId(courses.map((course) => course.key));
    // 極少數情況兩組的代碼相同：加上序號，避免伺服器把兩組當成同一組。
    while (used.has(id)) id = `${id.slice(0, 16)}${used.size}`;
    used.add(id);
    return { id, courses, chained };
  });
}

/**
 * 1.9.2：整組上移／下移。groups 是 autoGroups 的結果（順序＝組內第一門課在清單裡的位置），
 * 回傳新的 rows：依新的組順序把每組的課接起來（組內順序不變）。沒辦法移動時回傳原本的 rows。
 * 機器人依組的順序嘗試，所以最想要的組放最前面。
 */
export function moveGroup(rows, groups, groupIndex, step) {
  const target = groupIndex + step;
  if (!groups[groupIndex] || target < 0 || target >= groups.length) return rows;
  const order = [...groups];
  [order[groupIndex], order[target]] = [order[target], order[groupIndex]];
  const byKey = new Map(rows.filter(Boolean).map((row) => [row.key, row]));
  const next = order.flatMap((group) => group.courses.map((course) => byKey.get(course.key)).filter(Boolean));
  // 不在任何組裡的列（理論上沒有）接在最後，不會遺失。
  const used = new Set(next.map((row) => row.key));
  return [...next, ...rows.filter((row) => row && !used.has(row.key))];
}

/** 超過伺服器上限時回傳原因（給畫面顯示），沒問題回傳 ''。 */
export function limitProblem(groups, t) {
  const total = groups.reduce((sum, group) => sum + group.courses.length, 0);
  if (total > ASSISTANT_LIMITS.courses) return t('assistantTooManyCourses', ASSISTANT_LIMITS.courses);
  if (groups.length > ASSISTANT_LIMITS.groups) return t('assistantTooManyGroups', ASSISTANT_LIMITS.groups);
  if (groups.some((group) => group.courses.length > ASSISTANT_LIMITS.perGroup)) return t('assistantGroupTooBig', ASSISTANT_LIMITS.perGroup);
  return '';
}

/** 機器人設定的組 → 畫面上的清單（依組的順序、組內順序攤平）。 */
export function rowsFromBot(bot) {
  return (bot?.groups || []).flatMap((group) => group.courses.map((course) => ({
    // 舊設定的「換班」改由退選列處理（dropsFromBot），清單本身只留要加選的課。
    key: course.key, deptNo: course.deptNo, name: course.name, dropKey: '', dropDeptNo: '',
  })));
}

/**
 * 機器人狀態裡、在 since（ISO 字串）之後選上的課：要加入 Portal 課表的課號，以及換班退掉或已退選的課號。
 * 依時間順序套用：先選上 B、之後用 C 換掉 B 時，結果是加入 C、移除 B（不會兩班都留著）。
 * 回傳 { add: [課號], drop: [課號], latest: 最新的時間 }。
 */
export function portalChangesFromBot(bot, since = '') {
  const sinceMs = Date.parse(since || '') || 0;
  const targets = new Map((bot?.groups || []).flatMap((group) => group.courses).map((course) => [course.key, course]));
  // BUG-004：已退選的課也從 Portal 課表移除。以歷史紀錄（history）為主：之後重新加選失敗時，
  // status 會被改成 failed，但「已退選」的事件仍在歷史紀錄裡，不會被蓋掉而漏掉移除。
  // 沒有歷史紀錄的舊資料改看目前的 status。同一個事件只算一次。
  const seen = new Set();
  const events = [
    ...(Array.isArray(bot?.history) ? bot.history : []).map((entry) => ({
      key: entry?.key, state: entry?.event === 'dropped' ? 'dropped' : entry?.event === 'selected' || entry?.event === 'external' ? 'selected' : '', at: Date.parse(entry?.at || '') || 0,
    })),
    ...Object.entries(bot?.status || {}).map(([key, state]) => ({ key, state: state?.state, at: Date.parse(state?.at || '') || 0 })),
  ]
    .filter((event) => event.key && (event.state === 'selected' || event.state === 'dropped') && event.at > sinceMs)
    .filter((event) => { const id = `${event.key}|${event.state}|${event.at}`; if (seen.has(id)) return false; seen.add(id); return true; })
    .sort((a, b) => a.at - b.at || (a.state === 'dropped' ? -1 : 1));
  const add = new Set();
  const drop = new Set();
  let latest = sinceMs;
  for (const event of events) {
    latest = Math.max(latest, event.at);
    if (event.state === 'dropped') {
      add.delete(event.key);
      drop.add(event.key);
      continue;
    }
    add.add(event.key);
    drop.delete(event.key);
    const swap = targets.get(event.key)?.dropKey;
    if (swap) { add.delete(swap); drop.add(swap); }
    latest = Math.max(latest, event.at);
  }
  return { add: [...add], drop: [...drop], latest: latest ? new Date(latest).toISOString() : since || '' };
}

/** 目前工作表上、還不在清單裡的課（「加入目前課表的課」用）。 */
export function sheetRows(ws, existing, nameOf) {
  const seen = new Set(existing.map((row) => row.key));
  return ws.courses
    .filter((course) => !seen.has(courseKey(course)))
    .map((course) => ({ key: courseKey(course), deptNo: String(course.deptNo || course.dept_no || ''), name: nameOf(course), dropKey: '', dropDeptNo: '' }));
}

/**
 * 1.9.1「從工作表挑選」：目前工作表上、還不在加選清單裡的課，一門一門讓使用者勾選（不再一次全部加入）。
 * enrolledKeys：已選上的課（Portal 課表）；這些課標示「已選上」，預設不勾。
 * 回傳 [{ row, enrolled }]，row 的格式和 sheetRows 相同。
 */
export function sheetPickList(ws, existing, enrolledKeys, nameOf) {
  const enrolled = enrolledKeys instanceof Set ? enrolledKeys : new Set(enrolledKeys || []);
  return sheetRows(ws, existing, nameOf).map((row) => ({ row, enrolled: enrolled.has(row.key) }));
}

// ---------- 退選列（和加選分開、但會連動：先退一堂、再加一堂） ----------

/** 伺服器的上限（cloud/botLogic.js）：退選列最多 12 門。 */
export const DROP_LIMIT = 12;

/**
 * 已選的課（Portal 課表）裡，和要加選的課衝堂、或同課號不同班（換班）的課。
 * rows：要加選的課；enrolled：[{ key, deptNo, name }]；lookup(key)：課程目錄的資料（取上課時間）。
 * 回傳 [{ key, deptNo, name, forKeys, auto: true }]，forKeys 是被它擋住的加選課程（依加選清單的順序）。
 */
export function conflictDrops(rows, enrolled, lookup) {
  const targets = (rows || []).filter(Boolean);
  const targetKeys = new Set(targets.map((row) => row.key));
  const targetSlots = targets.map((row) => new Set(timeCodes(lookup?.(row.key) || row)));
  const result = [];
  for (const course of enrolled || []) {
    if (!course?.key || targetKeys.has(course.key)) continue;
    const slots = timeCodes(lookup?.(course.key) || course);
    const forKeys = targets
      .filter((row, index) => baseId(row.key) === baseId(course.key) || slots.some((code) => targetSlots[index].has(code)))
      .map((row) => row.key);
    if (forKeys.length) result.push({ key: course.key, deptNo: String(course.deptNo || ''), name: course.name || course.key, forKeys, auto: true });
  }
  return result;
}

/**
 * 把衝堂建議併進目前的退選列：
 *  - 自動加入的課（auto）依最新的衝堂結果更新連動；不再衝堂就移除。
 *  - 使用者自己加入或解除連動的課（auto 為 false）保持不變，只移除已經不在加選清單裡的連動。
 *  - dismissed：使用者移除過的課，不會再被自動加回來。
 * 回傳 { drops, added: [新加入的課號] }。
 */
export function mergeDrops(current, suggested, rows, dismissed = new Set()) {
  const targetKeys = new Set((rows || []).map((row) => row.key));
  const byKey = new Map((suggested || []).map((item) => [item.key, item]));
  const drops = [];
  const seen = new Set();
  for (const item of current || []) {
    if (targetKeys.has(item.key)) continue;
    if (item.auto) {
      const fresh = byKey.get(item.key);
      if (fresh) drops.push({ ...item, forKeys: fresh.forKeys, deptNo: item.deptNo || fresh.deptNo });
    } else {
      drops.push({ ...item, forKeys: (item.forKeys || []).filter((key) => targetKeys.has(key)) });
    }
    seen.add(item.key);
  }
  const added = [];
  for (const item of suggested || []) {
    if (seen.has(item.key) || dismissed.has(item.key)) continue;
    drops.push(item);
    added.push(item.key);
  }
  return { drops: drops.slice(0, DROP_LIMIT), added: added.filter((key) => drops.slice(0, DROP_LIMIT).some((item) => item.key === key)) };
}

/**
 * 1.9.3「重新比對衝堂」：以最新的衝堂結果為準，衝堂的課一律改成自動連動（包括之前移除、解除連動或手動加入的），
 * 其他使用者自己加入的課保留（只留下仍在加選清單裡的連動）。呼叫端同時清掉這學期的「移除紀錄」。
 */
export function redetectDrops(current, suggested, rows) {
  const targetKeys = new Set((rows || []).map((row) => row.key));
  const byKey = new Map((suggested || []).map((item) => [item.key, item]));
  const kept = (current || [])
    .filter((item) => !byKey.has(item.key) && !targetKeys.has(item.key) && !item.auto)
    .map((item) => ({ ...item, forKeys: (item.forKeys || []).filter((key) => targetKeys.has(key)) }));
  return [...(suggested || []), ...kept].slice(0, DROP_LIMIT);
}

/** 1.9.3 手動加入退選列：和加選的課衝堂時直接連動（只在有名額時才退），否則是單獨退選。 */
export function manualDrop(course, suggested) {
  const linked = (suggested || []).find((item) => item.key === course.key);
  return linked ? { ...linked } : { key: course.key, deptNo: course.deptNo, name: course.name, forKeys: [], auto: false };
}

/** 機器人設定 → 畫面上的退選列（舊設定的「換班」也轉成連動的退選）。 */
export function dropsFromBot(bot) {
  const drops = (bot?.drops || []).map((drop) => ({ key: drop.key, deptNo: drop.deptNo, name: drop.name || drop.key, forKeys: [...(drop.forKeys || [])], auto: drop.auto === true }));
  for (const course of (bot?.groups || []).flatMap((group) => group.courses)) {
    if (!course.dropKey) continue;
    const existing = drops.find((drop) => drop.key === course.dropKey);
    if (existing) { if (!existing.forKeys.includes(course.key)) existing.forKeys.push(course.key); continue; }
    drops.push({ key: course.dropKey, deptNo: course.dropDeptNo || course.deptNo, name: course.dropKey, forKeys: [course.key], auto: false });
  }
  return drops;
}

/** 送給伺服器的退選列（不含畫面用的欄位）。 */
export function dropsPayload(drops) {
  return (drops || []).map(({ key, deptNo, name, forKeys, auto }) => ({ key, deptNo, name, forKeys: forKeys || [], auto: auto === true }));
}

// ---------- 退選列預演（1.9.0）：啟動前列出這一輪會退哪些、加哪些，以及各自的條件 ----------

/** 和伺服器相同（cloud/botLogic.js SEAT_MAX_AGE_MS）：名額資料超過 30 分鐘就當作不知道。 */
export const PREVIEW_SEAT_MAX_AGE_MS = 30 * 60_000;

/**
 * 這台裝置看得到的名額：true 有名額、false 額滿、null 不知道（沒有資料、資料太舊，或沒有餘額查詢權限）。
 * board 是 useSeats 的看板：{ 課號: { enrolled, limit, at: Date } }。
 */
export function previewSeat(board, key, nowMs = Date.now()) {
  const entry = board?.[key];
  const at = entry?.at instanceof Date ? entry.at.getTime() : Number(entry?.at) || 0;
  if (!entry || !Number.isFinite(Number(entry.limit)) || !Number.isFinite(Number(entry.enrolled)) || !at) return null;
  if (nowMs - at > PREVIEW_SEAT_MAX_AGE_MS) return null;
  return Number(entry.limit) > 0 && Number(entry.enrolled) < Number(entry.limit);
}

/**
 * 模擬機器人的一輪（和 cloud/seatService.js、cloud/botPortal.js 的 selectCourses 相同的規則），不送出任何請求：
 *  1. 沒有連動的退選：先退掉（已經退掉的略過）。
 *  2. 依組的順序、組內依優先順序：已選上 → 這組完成；有連動要先退的課 → 只有確定有名額才退、接著加選，
 *     加選失敗會把退掉的課加回；沒有名額或不知道 → 等待名額，什麼都不退，換同組下一門課。
 *     沒有要先退的課 → 直接加選（如果和已選的課衝堂，學校可能會拒絕）。
 * groups：autoGroups 的結果；drops：退選列；enrolled：已選課程 [{ key, name }]；dropStatus：伺服器的退選狀態。
 * 回傳 { steps: [{ kind, key, name, drops?, seat?, clashWith?, group }], warnings: [] }。
 */
export function previewRound({ groups = [], drops = [], enrolled = [], dropStatus = {}, board = {}, lookup = () => null, nowMs = Date.now() } = {}) {
  const enrolledKeys = new Set((enrolled || []).map((course) => course.key));
  const nameOf = (key) => enrolled.find((course) => course.key === key)?.name || drops.find((drop) => drop.key === key)?.name || key;
  const steps = [];
  for (const drop of drops) {
    if ((drop.forKeys || []).length) continue;
    if (dropStatus?.[drop.key]?.state === 'dropped') continue;
    steps.push({ kind: enrolledKeys.has(drop.key) ? 'dropAlone' : 'dropSkip', key: drop.key, name: drop.name || drop.key });
  }
  const remaining = new Set(enrolledKeys);
  for (const step of steps) if (step.kind === 'dropAlone') remaining.delete(step.key);
  groups.forEach((group, index) => {
    // 同一組選上一門就完成；前面的課已經會嘗試加選時，後面的課只在前面沒選上時才會輪到（fallback）。
    let tried = false;
    for (const course of group.courses) {
      const base = { key: course.key, name: course.name || course.key, group: index + 1, fallback: tried };
      if (remaining.has(course.key)) { steps.push({ ...base, kind: 'already' }); return; }
      const blockers = drops.filter((drop) => (drop.forKeys || []).includes(course.key) && remaining.has(drop.key)).map((drop) => ({ key: drop.key, name: nameOf(drop.key) }));
      if (blockers.length) {
        const seat = previewSeat(board, course.key, nowMs);
        if (seat === true) {
          steps.push({ ...base, kind: 'swap', drops: blockers, seat });
          // 如果成功，這組就完成；失敗會把退掉的課加回，再試同組下一門。之後的組照目前的狀態預演。
          tried = true;
          continue;
        }
        steps.push({ ...base, kind: 'wait', drops: blockers, seat });
        continue;
      }
      const codes = new Set(timeCodes(lookup(course.key) || course));
      const clashWith = [...remaining].filter((key) => key !== course.key && timeCodes(lookup(key) || {}).some((code) => codes.has(code))).map(nameOf);
      steps.push({ ...base, kind: 'add', clashWith });
      tried = true;
    }
  });
  const warnings = [];
  if (steps.some((step) => step.kind === 'dropAlone')) warnings.push('dropAlone');
  if (steps.some((step) => step.kind === 'wait' && step.seat === null)) warnings.push('seatUnknown');
  if (steps.some((step) => step.kind === 'add' && step.clashWith.length)) warnings.push('addClash');
  return { steps, warnings };
}
