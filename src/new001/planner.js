// src/new001/planner.js
// 自動排課（#16–18、#28）：給定想修的課（每門課可以選任一班，或鎖定某一班）與偏好，
// 找出不衝堂的組合，依偏好評分並排名。純邏輯，方便測試；只在瀏覽器裡計算，不送出任何資料。
import { courseKey, timeCodes } from './model.js';

/** 上限：最多 15 門課、每門課最多考慮 12 個班、最多回傳 5 個方案、最多試 20 萬個節點（避免卡住畫面）。 */
export const PLANNER_LIMITS = Object.freeze({ groups: 15, sections: 12, plans: 5, nodes: 200_000 });

/**
 * 偏好權重（0 不在意 – 3 很在意）：
 *  early：早八（第 1 節）、evening：晚上（第 11 節以後）、days：到校天數、gaps：同一天課與課之間的空堂、
 *  lunch：中午（第 5 節）有課。daysOff：完全不排課的星期（硬性條件，1–6）。
 */
export const DEFAULT_PREFS = Object.freeze({ early: 2, evening: 1, days: 2, gaps: 1, lunch: 1, daysOff: [] });

const WEIGHT = { early: 3, evening: 2, days: 4, gaps: 1, lunch: 2 };

const clampWeight = (value) => Math.max(0, Math.min(3, Number(value) || 0));

/** 一組時段的統計：到校天數、早八天數、晚上節數、空堂節數、中午有課的天數。 */
export function planMetrics(codes) {
  const byDay = new Map();
  for (const code of codes) {
    const day = Math.floor(code / 100);
    if (!byDay.has(day)) byDay.set(day, new Set());
    byDay.get(day).add(code % 100);
  }
  let early = 0; let evening = 0; let gaps = 0; let lunch = 0;
  for (const periods of byDay.values()) {
    if (periods.has(1)) early += 1;
    if (periods.has(5)) lunch += 1;
    for (const period of periods) if (period >= 11) evening += 1;
    const list = [...periods].sort((a, b) => a - b);
    gaps += list.at(-1) - list[0] + 1 - list.length;
  }
  return { days: byDay.size, early, evening, gaps, lunch };
}

/** 扣分（越低越好）。不含空堂的部分只會隨著加課變多，可以拿來提早剪枝。 */
export function planPenalty(metrics, prefs = DEFAULT_PREFS, { withGaps = true } = {}) {
  let total = 0;
  for (const key of ['early', 'evening', 'days', 'lunch']) total += metrics[key] * WEIGHT[key] * clampWeight(prefs[key]);
  if (withGaps) total += metrics.gaps * WEIGHT.gaps * clampWeight(prefs.gaps);
  return total;
}

/**
 * 依課號（不分班）把課程目錄分組。courses：要排的課（工作表上的課或搜尋加入的課）。
 * sameDept：只考慮和這門課同一個系所開的班（其他系所的班常常有修課限制）。
 * locked：課號 → 要鎖定的班（courseKey）。回傳 [{ id, name, options, locked }]。
 */
export function buildGroups(courses, catalog, { sameDept = true, locked = {} } = {}) {
  const groups = [];
  const seen = new Set();
  for (const course of courses || []) {
    const id = String(course.cos_id || course.baseId || '');
    if (!id || seen.has(id) || course.custom) continue;
    seen.add(id);
    const dept = String(course.dept_no || course.deptNo || '');
    const keys = new Set();
    let options = (catalog || []).filter((item) => String(item.cos_id) === id)
      .filter((item) => !sameDept || !dept || String(item.dept_no || '') === dept)
      .filter((item) => { const key = courseKey(item); if (keys.has(key)) return false; keys.add(key); return true; });
    if (!options.length) options = [course];
    const lockKey = locked[id];
    if (lockKey) options = options.filter((item) => courseKey(item) === lockKey);
    groups.push({ id, name: course.name || course.cos_cname || id, options: options.slice(0, PLANNER_LIMITS.sections), locked: Boolean(lockKey && options.length) });
  }
  return groups.slice(0, PLANNER_LIMITS.groups);
}

const better = (a, b) => (a.placed !== b.placed ? a.placed > b.placed : a.penalty < b.penalty);

/**
 * 找方案。groups：buildGroups 的結果；busy：不能排課的時段（自訂行程）；prefs：偏好。
 * 回傳 { plans: [{ courses, missing: [組名], metrics, penalty }], complete: 有沒有試完所有組合, unplaceable: [組名] }。
 * 方案依「排進去的課數」多到少、再依扣分少到多排序。排不進去的課會列在 missing。
 */
export function planSchedules(groups, { busy = [], prefs = DEFAULT_PREFS, limit = PLANNER_LIMITS.plans, maxNodes = PLANNER_LIMITS.nodes } = {}) {
  const daysOff = new Set((prefs.daysOff || []).map(Number));
  const blocked = new Set(busy);
  // 硬性條件先篩掉：和自訂行程衝堂、或排在不排課的那天的班。
  const prepared = (groups || []).map((group) => {
    const options = group.options
      .map((course) => ({ course, codes: timeCodes(course) }))
      .filter(({ codes }) => codes.every((code) => !blocked.has(code) && !daysOff.has(Math.floor(code / 100))))
      // 先試扣分少的班，節點用完時也比較可能已經找到好方案。
      .map((item) => ({ ...item, cost: planPenalty(planMetrics(item.codes), prefs) }))
      .sort((a, b) => a.cost - b.cost);
    return { group, options };
  });
  const unplaceable = prepared.filter((item) => !item.options.length).map((item) => item.group.name);
  // 選擇少的組先排，衝突越早發現越好。
  const order = prepared.filter((item) => item.options.length).sort((a, b) => a.options.length - b.options.length);
  const best = [];
  let nodes = 0;
  let complete = true;
  const chosen = [];
  const occupied = new Map();

  const record = () => {
    const codes = [...occupied.keys()];
    const metrics = planMetrics(codes);
    const candidate = { picks: [...chosen], placed: chosen.filter(Boolean).length, metrics, penalty: planPenalty(metrics, prefs) };
    // 只差在沒有時間的課（班別不同但時段相同）的方案視為重複，留第一個。
    const signature = codes.sort((a, b) => a - b).join(',') + '|' + candidate.placed;
    if (best.some((item) => item.signature === signature)) return;
    candidate.signature = signature;
    best.push(candidate);
    best.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
    if (best.length > limit) best.pop();
  };

  const visit = (index, placed) => {
    nodes += 1;
    if (nodes > maxNodes) { complete = false; return; }
    if (index === order.length) { record(); return; }
    const remaining = order.length - index;
    if (best.length >= limit) {
      const worst = best.at(-1);
      if (placed + remaining < worst.placed) return;
      if (placed + remaining === worst.placed && planPenalty(planMetrics([...occupied.keys()]), prefs, { withGaps: false }) >= worst.penalty) return;
    }
    for (const option of order[index].options) {
      if (option.codes.some((code) => occupied.has(code))) continue;
      option.codes.forEach((code) => occupied.set(code, true));
      chosen[index] = option.course;
      visit(index + 1, placed + 1);
      option.codes.forEach((code) => occupied.delete(code));
      chosen[index] = null;
      if (nodes > maxNodes) return;
    }
    // 這門課不排（所有班都衝堂時才會留下這種方案）。
    chosen[index] = null;
    visit(index + 1, placed);
  };
  visit(0, 0);

  const allNames = order.map((item) => item.group.name);
  const plans = best.map((item) => ({
    courses: item.picks.filter(Boolean),
    missing: [...unplaceable, ...allNames.filter((_, index) => !item.picks[index])],
    metrics: item.metrics,
    penalty: item.penalty,
  }));
  return { plans, complete, unplaceable };
}
