// src/new001/insights.js
// 課程與學分的純計算（F3、F4、F5、F7、F8、F12、F18），供元件與測試共用。
import { conflictsWith, courseCategory, courseKey, credits, slotMap } from './model.js';
import { isPortalSheet } from '../../shared/portalSchedule.js';

/** F3：截止前 24 小時內回傳顯示用的時間文字，否則 null。 */
export function deadlineSoon(info, now = new Date()) {
  const event = info?.events?.find((item) => item.id === 'confirmation');
  if (!event) return null;
  const deadline = new Date(`${event.startDate}T${event.startTime || '23:59'}:00+08:00`);
  const left = deadline.getTime() - now.getTime();
  if (left <= 0 || left > 24 * 3_600_000) return null;
  return deadline.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 每個學期代表的工作表：有 Portal 課表用 Portal（實際修課），否則用第一張有課的工作表（規劃）。 */
export function termSheets(state) {
  return Object.entries(state?.workspaces || {})
    .map(([key, workspace]) => {
      const sheets = workspace.sheets || [];
      const portal = sheets.find(isPortalSheet);
      const sheet = portal || sheets.find((item) => (item.courses || []).length);
      return sheet ? { term: key, sheet, actual: Boolean(portal) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.term.localeCompare(b.term));
}

export function sumCredits(courses) {
  const result = { total: 0, req: 0, ele: 0, ge: 0 };
  for (const course of courses || []) {
    const value = credits(course);
    result.total += value;
    result[courseCategory(course)] += value;
  }
  return result;
}

/** 兩份課表都沒有課的節次（週一到週六、第 1–13 節）。 */
export function commonFree(mine, theirs, days = [1, 2, 3, 4, 5]) {
  const busy = new Set([...slotMap(mine).keys(), ...slotMap(theirs).keys()]);
  return days.map((day) => ({ day, periods: Array.from({ length: 13 }, (_, i) => i + 1).filter((period) => !busy.has(day * 100 + period)) }));
}

/** F4：同課號的其他班別，依「不衝堂優先」排序。 */
export function alternativesFor(course, catalog, scheduled) {
  const base = String(course.cos_id || course.baseId || '');
  const key = courseKey(course);
  const others = scheduled.filter((item) => courseKey(item) !== key);
  const seen = new Set();
  return (catalog || [])
    .filter((item) => String(item.cos_id) === base && courseKey(item) !== key)
    .filter((item) => { const k = courseKey(item); if (seen.has(k)) return false; seen.add(k); return true; })
    .map((item) => ({ course: item, clashes: conflictsWith(item, others) }))
    .sort((a, b) => a.clashes.length - b.clashes.length);
}

/** F8：最小平方法估計人數成長，回傳預估額滿的時間（毫秒）或 null。 */
export function estimateFull(points) {
  const recent = (points || []).slice(-12);
  if (recent.length < 3) return null;
  const [, , limit] = recent.at(-1);
  const latest = recent.at(-1)[1];
  if (!limit || latest >= limit) return null;
  const xs = recent.map((p) => p[0]);
  const ys = recent.map((p) => p[1]);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const den = xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
  if (!den) return null;
  const slope = xs.reduce((sum, x, i) => sum + (x - mx) * (ys[i] - my), 0) / den; // 人／秒
  if (slope <= 0) return null;
  const at = (recent.at(-1)[0] + (limit - latest) / slope) * 1000;
  return at - Date.now() > 60 * 86_400_000 ? null : at;
}

/** F12：教室代碼的第一碼是館別（6、7 館為五碼）。 */
export function buildingOf(room) {
  const match = String(room || '').match(/^(\d)\d{3,4}$/);
  return match ? Number(match[1]) : null;
}


// ---------- F13 課程評價 ----------

export const RATING_TAGS = ['interesting', 'practical', 'gradingFair', 'loadLight', 'loadHeavy', 'attendance'];

/** 評價文件的代碼：課號＋班別（不分學期，同一班通常同一位老師）。 */
export const ratingId = (course) => `${course.cos_id || course.baseId}_${course.cos_class || course.classCode || 'A'}`;

export const MAX_COMMENT = 300;
export const MAX_CUSTOM_TAGS = 3;
export const MAX_CUSTOM_TAG = 12;

/** 自訂標籤：以逗號、頓號或空白分隔，去掉 #、重複與過長的，最多 3 個。 */
export function parseCustomTags(text) {
  const seen = new Set();
  return String(text || '').split(/[,，、\s#]+/).map((tag) => tag.trim().slice(0, MAX_CUSTOM_TAG)).filter((tag) => {
    if (!tag || seen.has(tag.toLowerCase())) return false;
    seen.add(tag.toLowerCase());
    return true;
  }).slice(0, MAX_CUSTOM_TAGS);
}

export function summarizeRatings(votes) {
  const list = votes.filter((vote) => Number.isInteger(vote.score) && vote.score >= 1 && vote.score <= 5);
  const tags = {};
  const custom = {};
  for (const vote of list) {
    for (const tag of vote.tags || []) if (RATING_TAGS.includes(tag)) tags[tag] = (tags[tag] || 0) + 1;
    for (const tag of vote.custom || []) if (typeof tag === 'string' && tag) custom[tag] = (custom[tag] || 0) + 1;
  }
  const comments = list
    .filter((vote) => typeof vote.comment === 'string' && vote.comment.trim())
    .map((vote) => ({ uid: vote.uid, score: vote.score, comment: vote.comment.trim().slice(0, MAX_COMMENT), custom: vote.custom || [], at: vote.updatedAt?.toMillis?.() || vote.at || 0 }))
    .sort((a, b) => b.at - a.at);
  return { count: list.length, average: list.length ? list.reduce((sum, vote) => sum + vote.score, 0) / list.length : 0, tags, custom, comments };
}


// ---------- F16 鍵盤快捷鍵 ----------

/** F16：在沒有輸入框取得焦點時才觸發；回傳 null 表示不處理。 */
export function shortcutAction(event) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return null;
  const target = event.target;
  if (target?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return null;
  const key = event.key;
  if (key === '/') return 'search';
  if (key === '?') return 'help';
  const map = { n: 'newSheet', i: 'import', e: 'image', p: 'pdf', s: 'share' };
  return map[String(key).toLowerCase()] || null;
}
