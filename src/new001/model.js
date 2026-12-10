// src/new001/model.js
// /new001 的純邏輯：課程欄位整理、衝堂、行事曆與分享連結。與舊版課表資料格式完全相容。
import { termKey } from '../lib/termScheduleStore.js';

export const DAY_NAMES = ['一', '二', '三', '四', '五', '六'];
export const DAY_EN = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAY_SHORT_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_LONG_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** 星期標籤。style：short（一／Mon）、week（週一／Mon）、long（週一／Monday）。 */
export function dayLabel(day, lang = 'zh', style = 'week') {
  const index = Number(day) - 1;
  if (lang === 'en') return (style === 'long' ? DAY_LONG_EN : DAY_SHORT_EN)[index] || String(day);
  const name = DAY_NAMES[index] || String(day);
  return style === 'short' ? name : `週${name}`;
}
export const PERIOD_TIMES = {
  1: ['08:10', '09:00'], 2: ['09:10', '10:00'], 3: ['10:10', '11:00'], 4: ['11:10', '12:00'],
  5: ['12:10', '13:00'], 6: ['13:10', '14:00'], 7: ['14:10', '15:00'], 8: ['15:10', '16:00'],
  9: ['16:10', '17:00'], 10: ['17:10', '18:00'], 11: ['18:30', '19:20'], 12: ['19:30', '20:20'],
  13: ['20:30', '21:20'],
};
const CHINESE_DIGITS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

export function courseKey(course) {
  return `${course.baseId || course.cos_id}_${course.classCode || course.cos_class || 'A'}`;
}

const stripPrefix = (name) => String(name || '').replace(/^[^,]+,[^,]+,[^ ]+\s*/, '').trim();
const hasHan = (text) => /[㐀-鿿]/.test(String(text || ''));

/** 課名。英文介面用官方英文課名（cos_name），沒有時才退回中文課名。 */
export function courseName(course, lang = 'zh') {
  if (course?.custom) return String(course.name || '');
  if (lang === 'en') {
    const english = stripPrefix(course?.cos_name);
    if (english && !hasHan(english)) return english;
  }
  const name = stripPrefix(course?.name || course?.cos_cname || course?.cos_name || course?.cos_id);
  return name || course?.cos_id || (lang === 'en' ? 'Untitled course' : '未命名課程');
}

const titleCase = (word) => String(word || '').toLowerCase().replace(/(^|[-\s])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());

/** 教師姓名。英文介面用括號內的拼音（例如「陳子秝(TZU-LI,CHEN)」→ Tzu-Li Chen）。 */
export function teacherName(course, lang = 'zh') {
  const raw = String(course?.teacher_name || course?.teacher || '');
  if (lang === 'en') {
    const romanized = [...raw.matchAll(/\(([^()]*)\)/g)]
      .map(([, inner]) => inner.trim())
      .filter((inner) => inner && !hasHan(inner))
      .map((inner) => {
        const [given, family] = inner.split(',').map((part) => part.trim());
        return family ? `${titleCase(given)} ${titleCase(family)}` : titleCase(given);
      });
    if (romanized.length) return romanized.join(', ');
    const plain = raw.replace(/\([^()]*\)/g, '').trim();
    return plain && !hasHan(plain) ? plain : 'TBA';
  }
  return raw.replace(/\([^()]*\)/g, '').trim() || '教師未定';
}

// ---------- 自訂行程（打工、社團）：畫在課表上、也一起檢查衝堂，但不算課程、不算學分、不會匯出或分享 ----------

/** 自訂行程 → 課表用的項目（custom: true）。courseKey 是「EVT-代碼_E」，不會和真的課號重複。 */
export function eventAsCourse(event) {
  const baseId = `EVT-${event.id}`;
  return {
    id: `evt-${event.id}`, eventId: event.id, custom: true,
    baseId, cos_id: baseId, classCode: 'E', cos_class: 'E',
    name: event.name, note: event.note || '', teacher: '', credits: 0, type: 'custom',
    times: [...(event.slots || [])], roomsMap: {},
  };
}

export const isCustomEvent = (course) => Boolean(course?.custom);

/** 一筆行程的時段：星期（1–6）× 第 start 到 end 節。 */
export function eventSlots(days, start, end) {
  const from = Math.max(1, Math.min(Number(start), Number(end)));
  const to = Math.min(13, Math.max(Number(start), Number(end)));
  return [...new Set(days)].filter((day) => day >= 1 && day <= 6).sort((a, b) => a - b)
    .flatMap((day) => Array.from({ length: to - from + 1 }, (_, index) => day * 100 + from + index));
}

export function selectionMessage(course) {
  return String(course?.selection_message || course?.selectionMessage || '').replace(/^選課訊息\s*[：:]\s*/, '').trim();
}

/** 時段代碼（103 = 週一第 3 節）整數陣列。 */
export function timeCodes(course) {
  return (course?.times || [])
    .map((t) => Number.parseInt(typeof t === 'object' && t !== null ? t.schd_time : t, 10))
    .filter((code) => Number.isInteger(code) && code > 100 && code % 100 >= 1 && code % 100 <= 13);
}

export function roomsByCode(course) {
  const rooms = {};
  if (course?.roomsMap && typeof course.roomsMap === 'object') Object.assign(rooms, course.roomsMap);
  for (const t of course?.times || []) {
    if (t && typeof t === 'object' && t.schd_time) rooms[Number.parseInt(t.schd_time, 10)] = t.room_id || '地點未定';
  }
  return rooms;
}

/** 每段上課時間的地點：[{ day, start, end, room }]（同一天連續、同教室的節次合併）。 */
export function roomSchedule(course) {
  const rooms = roomsByCode(course);
  const segments = [];
  for (const code of [...new Set(timeCodes(course))].sort((a, b) => a - b)) {
    const day = Math.floor(code / 100);
    const period = code % 100;
    const room = rooms[code] || '地點未定';
    const last = segments.at(-1);
    if (last && last.day === day && last.end === period - 1 && last.room === room) last.end = period;
    else segments.push({ day, start: period, end: period, room });
  }
  return segments;
}

/**
 * 課表項目的教室以課程目錄的最新資料為準（加入課表時教室常常還沒排定，存的是「地點未定」）。
 * 目錄裡還是未定的節次保留原本的值。
 */
export function freshRooms(saved, source) {
  const merged = { ...(saved?.roomsMap || {}) };
  for (const [code, room] of Object.entries(roomsByCode(source))) {
    if (room && room !== '地點未定') merged[code] = room;
    else if (!merged[code]) merged[code] = room || '地點未定';
  }
  return merged;
}

/** 必修、選修、通識（共同）三類，對應設計稿的三種顏色。 */
export function courseCategory(course) {
  const raw = String(course?.cos_type_name || course?.type || '');
  const id = String(course?.cos_id || course?.baseId || '');
  if (/通識|共同|General/.test(raw) || String(course?.dept_no || course?.deptNo) === '901' || /^(FC|GN|GS|LE|LS)/.test(id)) return 'ge';
  if (/必修|Required/.test(raw)) return 'req';
  return 'ele';
}

export const CATEGORY_LABEL = { req: '必修', ele: '選修', ge: '通識・共同' };
const CATEGORY_LABEL_EN = { req: 'Required', ele: 'Elective', ge: 'General & common' };

export function categoryLabel(category, lang = 'zh') {
  return (lang === 'en' ? CATEGORY_LABEL_EN : CATEGORY_LABEL)[category] || category;
}

/** 課別文字：中文沿用官方選別（院必修、系必修…），英文用三大類。 */
export function courseTypeLabel(course, lang = 'zh') {
  if (lang === 'en') return categoryLabel(courseCategory(course), 'en');
  return String(course?.cos_type_name || course?.type || '').replace('Required', '必修') || categoryLabel(courseCategory(course));
}

/** 教室；「地點未定」在英文介面顯示 TBA。 */
export function roomLabel(room, lang = 'zh') {
  if (!room || room === '地點未定') return lang === 'en' ? 'TBA' : '地點未定';
  return room;
}

// 官方資料只有中文系所簡稱，英文名稱在此對照（找不到時顯示系所代碼）。
const DEPT_EN = {
  300: 'College of Engineering', 302: 'Mechanical Engineering', 303: 'Chemical Engineering & Materials Science',
  304: 'Computer Science & Engineering', 305: 'Industrial Engineering & Management', 309: 'International Program in Engineering',
  310: 'International Program in Electrical & Communication Engineering', 311: 'Electrical Engineering (Group A)',
  312: 'Electrical Engineering (Group B)', 313: 'Electrical Engineering (Group C)', 322: 'Mechanical Engineering (Master)',
  323: 'Chemical Engineering & Materials Science (Master)', 325: 'Industrial Engineering & Management (Master)',
  326: 'Electrical Engineering (Master)', 329: 'Biotechnology (Master)', 331: 'Electrical Engineering (Master, Group A)',
  332: 'Electrical Engineering (Master, Group B)', 333: 'Electrical Engineering (Master, Group C)',
  340: 'Intelligent Electrical Engineering (Master)', 505: 'College of Management Bachelor Program',
  530: 'Business Administration (Master)', 531: 'Finance & Accounting (Master)', 532: 'Management (Executive Master)',
  554: 'Management (PhD)', 600: 'College of Humanities & Social Sciences', 601: 'Applied Foreign Languages',
  602: 'Chinese Linguistics & Literature', 603: 'Art & Design', 604: 'Social & Policy Sciences',
  608: 'International Program in Humanities & Social Sciences', 621: 'Applied Foreign Languages (Master)',
  622: 'Chinese Linguistics & Literature (Master)', 623: 'Art & Design (Master)', 624: 'Social & Policy Sciences (Master)',
  656: 'Cultural Industries (PhD)', 700: 'College of Informatics', 701: 'Information Management',
  702: 'Information Communication', 705: 'International Program in Informatics', 721: 'Information Management (Master)',
  722: 'Information Communication (Master)', 724: 'Computer Science & Engineering (Master)', 725: 'Biomedical Engineering (Master)',
  800: 'College of Electrical & Communication Engineering', 901: 'General Education', 903: 'Military Training Office',
  904: 'Physical Education Office', 906: 'International Language & Culture Center', 909: 'Interdisciplinary Exploration',
  910: 'AI Alliance', A00: 'College of Medicine & Nursing', A11: 'Nursing', A21: 'Graduate Institute of Medical Research',
};

/** 系所顯示名稱：中文用官方簡稱（含代碼），英文用對照表；對照表沒有的只顯示代碼。 */
export function deptLabel(no, zhName = '', lang = 'zh') {
  const code = String(no || '').trim();
  if (lang === 'en') return DEPT_EN[code] ? `${code} ${DEPT_EN[code]}` : `Dept. ${code}`;
  return zhName || code;
}

export function credits(course) {
  const value = Number(course?.credits ?? course?.credit ?? 0);
  return Number.isFinite(value) ? value : 0;
}

/** 由課程目錄資料建立課表項目（舊版同欄位，另存原始選別）。 */
export function toScheduleEntry(course, term, index = 0) {
  const codes = timeCodes(course);
  const rooms = roomsByCode(course);
  return {
    id: courseKey(course),
    baseId: course.cos_id || course.baseId,
    classCode: course.cos_class || course.classCode || 'A',
    name: courseName(course),
    teacher: course.teacher_name || course.teacher || '教師未定',
    credits: credits(course),
    type: course.cos_type_name || course.type || '選修',
    deptName: course.dept_name_s || course.deptName || '',
    deptNo: course.dept_no || course.deptNo || '',
    term: termKey(term),
    times: codes,
    roomsMap: rooms,
    colorClass: LEGACY_COLORS[index % LEGACY_COLORS.length],
  };
}

// 舊版介面仍依此欄位著色，維持兩邊同一份資料都能正常顯示。
const LEGACY_COLORS = [
  'bg-[#E8DFD3] border-[#BCA88F] text-[#423A30]',
  'bg-[#DDE3DD] border-[#95A895] text-[#2F3D2F]',
  'bg-[#E0DEE6] border-[#A8A0B8] text-[#342F4A]',
  'bg-[#EBDFDF] border-[#BA9797] text-[#5A3838]',
  'bg-[#DFE7ED] border-[#93AFCD] text-[#2A435C]',
  'bg-[#EAE1C8] border-[#BFA875] text-[#5C481A]',
];

export function slotMap(courses) {
  const map = new Map();
  for (const course of courses) {
    for (const code of timeCodes(course)) map.set(code, [...(map.get(code) || []), course]);
  }
  return map;
}

/** 目前課表中衝堂的時段：[{ code, courses }]。 */
export function conflictsIn(courses) {
  return [...slotMap(courses).entries()]
    .filter(([, list]) => list.length > 1)
    .map(([code, list]) => ({ code, courses: list }))
    .sort((a, b) => a.code - b.code);
}

/** 加入 course 會與 courses 中哪些課衝堂。 */
export function conflictsWith(course, courses) {
  const key = courseKey(course);
  const codes = new Set(timeCodes(course));
  return courses.filter((other) => courseKey(other) !== key && timeCodes(other).some((code) => codes.has(code)));
}

/** 「週二 8–10」這種精簡寫法；跨日以「、」分隔。 */
export function formatTimes(course, lang = 'zh') {
  const byDay = new Map();
  for (const code of timeCodes(course)) {
    const day = Math.floor(code / 100);
    byDay.set(day, [...(byDay.get(day) || []), code % 100]);
  }
  if (!byDay.size) return lang === 'en' ? 'TBA' : '時間未定';
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([day, periods]) => {
    const sorted = [...new Set(periods)].sort((a, b) => a - b);
    const ranges = [];
    for (const p of sorted) {
      const last = ranges.at(-1);
      if (last && p === last[1] + 1) last[1] = p;
      else ranges.push([p, p]);
    }
    return `${dayLabel(day, lang)} ${ranges.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(',')}`;
  }).join(lang === 'en' ? ', ' : '、');
}

/** 連續節次合併成一個區塊，供課表格線繪製。 */
export function blocksFor(courses) {
  const blocks = [];
  courses.forEach((course) => {
    const byDay = new Map();
    for (const code of timeCodes(course)) {
      const day = Math.floor(code / 100);
      byDay.set(day, [...(byDay.get(day) || []), code % 100]);
    }
    for (const [day, periods] of byDay) {
      const sorted = [...new Set(periods)].sort((a, b) => a - b);
      let start = sorted[0];
      for (let i = 1; i <= sorted.length; i += 1) {
        if (i === sorted.length || sorted[i] !== sorted[i - 1] + 1) {
          blocks.push({ course, day, start, end: sorted[i - 1] });
          start = sorted[i];
        }
      }
    }
  });
  return blocks;
}

export function termLabel(term, lang = 'zh') {
  const year = String(term?.academicYear || '');
  if (lang === 'en') return `AY ${year} ${{ 1: 'Fall', 2: 'Spring', 3: 'Summer' }[String(term?.semester)] || ''}`.trim();
  const words = year.split('').map((digit) => CHINESE_DIGITS[Number(digit)] || digit).join('');
  const semester = { 1: '上學期', 2: '下學期', 3: '暑期' }[String(term?.semester)] || '';
  return `${words}學年度　${semester}`;
}

// 搜尋用的正規化：全形轉半形、不分大小寫。
const normalizeText = (text) => String(text || '').normalize('NFKC').toLowerCase();
const haystackCache = new WeakMap();

/** 一門課可被搜尋到的文字：中英課名、課號（含班別的各種寫法）、教師（中文與拼音）、系所。 */
function searchText(course) {
  if (haystackCache.has(course)) return haystackCache.get(course);
  const id = course.cos_id || course.baseId || '';
  const cls = course.cos_class || course.classCode || '';
  const text = normalizeText([
    courseName(course), course.cos_cname, course.cos_name,
    course.teacher_name || course.teacher, teacherName(course, 'en'),
    id, `${id}${cls}`, `${id}_${cls}`, `${id} ${cls}`,
    course.dept_name_s || course.deptName, course.dept_no || course.deptNo,
  ].filter(Boolean).join(' | '));
  haystackCache.set(course, text);
  return text;
}

/** 搜尋字串拆成關鍵詞（空白、逗號、頓號分隔）；每個關鍵詞都要對上。 */
export function searchTokens(query) {
  return normalizeText(query).split(/[\s,，、;；]+/).filter(Boolean);
}

export function matchesQuery(course, query) {
  const tokens = Array.isArray(query) ? query : searchTokens(query);
  if (!tokens.length) return true;
  const text = searchText(course);
  return tokens.every((token) => text.includes(token));
}

/** 時段篩選：within＝每一節都落在所選時段內；any＝至少一節在所選時段內。沒有時間的課不列入。 */
export function matchesSlots(course, slots, mode = 'within') {
  const chosen = slots instanceof Set ? slots : new Set(slots || []);
  if (!chosen.size) return true;
  const codes = timeCodes(course);
  if (!codes.length) return false;
  return mode === 'any' ? codes.some((code) => chosen.has(code)) : codes.every((code) => chosen.has(code));
}

/** 所有可選的時段代碼：101（週一第 1 節）到 613（週六第 13 節）。 */
export const ALL_SLOTS = Array.from({ length: 6 }, (_, d) => Array.from({ length: 13 }, (__, p) => (d + 1) * 100 + p + 1)).flat();

/** 時段篩選的精簡說明：整天選取時寫「週一」，其餘寫節數。 */
export function slotSummary(slots, lang = 'zh') {
  const chosen = new Set(slots || []);
  if (!chosen.size) return '';
  if (chosen.size === ALL_SLOTS.length) return lang === 'en' ? 'Any time' : '全部時段';
  const fullDays = [];
  let rest = 0;
  for (let day = 1; day <= 6; day += 1) {
    const codes = ALL_SLOTS.filter((code) => Math.floor(code / 100) === day);
    const picked = codes.filter((code) => chosen.has(code)).length;
    if (picked === codes.length) fullDays.push(dayLabel(day, lang, 'week'));
    else rest += picked;
  }
  const parts = [...fullDays];
  if (rest) parts.push(lang === 'en' ? `${rest} period${rest === 1 ? '' : 's'}` : `${rest} 節`);
  return parts.join(lang === 'en' ? ', ' : '、');
}

/** R13：同一門課（同課號班別）在目錄裡可能分成多列（跨年級合開）；回傳 課號 → 年級集合。 */
export function gradesByKey(allCourses) {
  const map = new Map();
  for (const course of allCourses || []) {
    const key = courseKey(course);
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(String(course.degree ?? ''));
  }
  return map;
}

export function filterCourses(allCourses, { query = '', dept = 'ALL', grade = 'ALL', category = 'ALL', slots = [], slotMode = 'within', noConflictWith = null, favorites = null, grades = null }) {
  const tokens = searchTokens(query);
  const chosen = new Set(slots);
  // R14：衝堂檢查先把已排的節次做成集合，每門課只要查自己的節次。
  const busy = noConflictWith ? new Map([...slotMap(noConflictWith).entries()].map(([code, list]) => [code, new Set(list.map(courseKey))])) : null;
  const byKey = grade !== 'ALL' ? (grades || gradesByKey(allCourses)) : null;
  return allCourses.filter((course) => {
    if (dept !== 'ALL' && String(course.dept_no) !== dept) return false;
    if (byKey && !byKey.get(courseKey(course))?.has(grade)) return false;
    if (favorites && !favorites.has(courseKey(course))) return false;
    if (category !== 'ALL' && courseCategory(course) !== category) return false;
    if (chosen.size && !matchesSlots(course, chosen, slotMode)) return false;
    if (tokens.length && !matchesQuery(course, tokens)) return false;
    if (busy) {
      const key = courseKey(course);
      if (timeCodes(course).some((code) => [...(busy.get(code) || [])].some((other) => other !== key))) return false;
    }
    return true;
  });
}

export function shareUrl(sheets, term, base = `${window.location.origin}${window.location.pathname}`) {
  const parts = sheets.map((sheet) => {
    const keys = (sheet.courses || []).map((course) => courseKey(course));
    return `${encodeURIComponent(sheet.name)}~${keys.join(',')}`;
  });
  return `${base}#t=${termKey(term)}&s=${parts.join('|')}`;
}

/** 解析分享連結的 #t=&s=；回傳 { term, sheets:[{ name, keys }] } 或 null。 */
export function parseShareHash(hash) {
  const termMatch = String(hash).match(/(?:#|&)t=(\d{3})-([1-3])(?:&|$)/);
  const sheetMatch = String(hash).match(/(?:#|&)s=([^&]+)/);
  if (!sheetMatch) return null;
  try {
    const sheets = sheetMatch[1].split('|').map((part, index) => {
      const [rawName, rawKeys] = part.split('~');
      return {
        name: decodeURIComponent(rawName || `課表 ${index + 1}`).slice(0, 40),
        keys: (rawKeys || '').split(',').filter((key) => /^[A-Za-z0-9-]+_[A-Za-z0-9]+$/.test(key)).slice(0, 40),
      };
    }).slice(0, 10);
    return { term: termMatch ? { academicYear: termMatch[1], semester: termMatch[2] } : null, sheets };
  } catch {
    return null;
  }
}

export function semesterStart(info, fallback = '') {
  const value = info?.events?.find((event) => event.id === 'classes-start')?.startDate || fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T12:00:00');
  if (Number.isNaN(date.getTime())) return null;
  const [year, month, day] = value.split('-').map(Number);
  return date.getFullYear() === year && date.getMonth() + 1 === month && date.getDate() === day ? date : null;
}

const ICS_TIMES = Object.fromEntries(Object.entries(PERIOD_TIMES).map(([p, [s, e]]) => [p, [s.replace(':', '') + '00', e.replace(':', '') + '00']]));

/** 每週重複 18 週的行事曆；startDate 為學期第一週任一天（台北時間）。 */
/**
 * R26：holidays 為停課日（YYYY-MM-DD，台北時間）；落在某堂課的星期時，以 EXDATE 排除那一週。
 */
export function buildIcs(courses, term, startDate = new Date(), lang = 'zh', holidays = []) {
  const calendarName = lang === 'en' ? `YZU schedule ${termKey(term)}` : `元智課表 ${termKey(term)}`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//YZU Classes//new001//${lang === 'en' ? 'EN' : 'ZH-TW'}`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${calendarName}`];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const weekday = startDate.getDay() || 7;
  for (const block of blocksFor(courses)) {
    const date = new Date(startDate);
    date.setDate(startDate.getDate() + ((block.day - weekday + 7) % 7));
    const ymd = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
    const room = roomsByCode(block.course)[block.day * 100 + block.start] || '';
    lines.push(
      'BEGIN:VEVENT',
      `UID:${termKey(term)}-${courseKey(block.course)}-${block.day}-${block.start}@yzu-class.piyou.me`,
      `DTSTAMP:${stamp}`,
      `DTSTART;TZID=Asia/Taipei:${ymd}T${ICS_TIMES[block.start][0]}`,
      `DTEND;TZID=Asia/Taipei:${ymd}T${ICS_TIMES[block.end][1]}`,
      'RRULE:FREQ=WEEKLY;COUNT=18',
      ...holidays
        .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
        .filter((day) => new Date(`${day}T12:00:00Z`).getUTCDay() === new Date(`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}T12:00:00Z`).getUTCDay())
        .map((day) => day.replace(/-/g, ''))
        .filter((day) => day >= ymd)
        .map((day) => `EXDATE;TZID=Asia/Taipei:${day}T${ICS_TIMES[block.start][0]}`),
      `SUMMARY:${courseName(block.course, lang).replace(/[,;\\]/g, ' ')}`,
      `LOCATION:${String(room === '地點未定' ? '' : room).replace(/[,;\\]/g, ' ')}`,
      `DESCRIPTION:${courseKey(block.course).replace('_', ' ')}${lang === 'en' ? ' · ' : '・'}${teacherName(block.course, lang).replace(/[,;\\]/g, ' ')}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function syllabusUrl(course, term) {
  const c = (course.classCode || course.cos_class || 'A') === 'AB' ? 'A' : (course.classCode || course.cos_class || 'A');
  return `https://portalfun.yzu.edu.tw/cosSelect/Cos_Plan.aspx?y=${term.academicYear}&s=${term.semester}&id=${course.baseId || course.cos_id}&c=${c}`;
}

/**
 * 從 Portal「個人課表／選課清單」複製的文字（或另存的網頁、本系統的純文字代碼清單）找出本學期目錄裡的課。
 * 課號後面若有班別（「CS354 A」「CS354A」「CS354_A」）就用班別比對；同課號只有一個班時直接採用。
 * @returns {{ found: object[], ambiguous: string[] }}
 */
export function parsePortalCourses(text, catalog) {
  const byBase = new Map();
  for (const course of catalog || []) {
    const base = String(course.cos_id || course.baseId || '').toUpperCase();
    if (!base) continue;
    if (!byBase.has(base)) byBase.set(base, []);
    // 跨年級合開的課會重複出現，同一班只留一筆。
    if (!byBase.get(base).some((item) => courseKey(item) === courseKey(course))) byBase.get(base).push(course);
  }
  const classOf = (course) => String(course.cos_class || course.classCode || 'A').toUpperCase();
  const source = String(text || '').normalize('NFKC').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ');
  const found = new Map();
  const ambiguous = new Set();
  const pattern = /[A-Za-z]{2,5}\d{2,5}[A-Za-z0-9]{0,3}/g;
  for (const match of source.matchAll(pattern)) {
    const token = match[0].toUpperCase();
    let picked = null;
    for (let cut = token.length; cut >= 4 && !picked; cut -= 1) {
      const list = byBase.get(token.slice(0, cut));
      if (!list) continue;
      const rest = token.slice(cut);
      if (rest) {
        picked = list.find((course) => classOf(course) === rest);
        if (!picked) ambiguous.add(`${token.slice(0, cut)} ${rest}`);
        break;
      }
      // A class is a separate token. Keep titles such as “AI程式” and credit counts out.
      const after = source.slice(match.index + match[0].length);
      const section = after.match(/^[ \t]*\(([A-Za-z][A-Za-z0-9]?)\)/) || after.match(/^[ \t,_–/-]+([A-Za-z0-9]{1,2})(?![\p{L}\p{N}])/u);
      const cls = section?.[1]?.toUpperCase();
      picked = cls ? list.find((course) => classOf(course) === cls) : list.length === 1 ? list[0] : null;
      if (!picked) ambiguous.add(cls ? `${token} ${cls}` : token);
      break;
    }
    if (picked) found.set(courseKey(picked), picked);
  }
  const foundBases = new Set([...found.values()].map((course) => String(course.cos_id || course.baseId).toUpperCase()));
  return { found: [...found.values()], ambiguous: [...ambiguous].filter((base) => !foundBases.has(base)) };
}

const WEEKDAY_HEADERS = [
  [/^(mon|monday|週一|星期一|一)$/i, 1], [/^(tue|tuesday|週二|星期二|二)$/i, 2], [/^(wed|wednesday|週三|星期三|三)$/i, 3],
  [/^(thu|thursday|週四|星期四|四)$/i, 4], [/^(fri|friday|週五|星期五|五)$/i, 5], [/^(sat|saturday|週六|星期六|六)$/i, 6],
  [/^(sun|sunday|週日|星期日|日)$/i, 7],
];

/**
 * Portal 課表格（列＝節次、欄＝星期）→ 課程。格子裡常只有「EEA224(3) 微電腦系統」（括號是學分，沒有班別），
 * 同課號有多個班別時，用格子的星期與節次找出時間相符的那一班。
 * 不是課表格（找不到星期標題）時回傳 null，由呼叫端改用純文字比對。
 */
export function parsePortalGrid(rows, catalog) {
  const headerIndex = (rows || []).findIndex((cells) => cells.filter((cell) => WEEKDAY_HEADERS.some(([re]) => re.test(String(cell).trim()))).length >= 3);
  if (headerIndex < 0) return null;
  const dayOfColumn = rows[headerIndex].map((cell) => WEEKDAY_HEADERS.find(([re]) => re.test(String(cell).trim()))?.[1] || 0);
  const byBase = new Map();
  for (const course of catalog || []) {
    const base = String(course.cos_id || '').toUpperCase();
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(course);
  }
  const found = new Map();
  const ambiguous = new Set();
  const votes = new Map(); // 課號 → Map(班別 key → 命中的格子數)
  for (const cells of rows.slice(headerIndex + 1)) {
    const period = Number(String(cells[0] || '').match(/第?\s*(\d{1,2})\s*節?/)?.[1]);
    cells.forEach((cell, column) => {
      const day = dayOfColumn[column];
      if (!day || day > 6) return;
      for (const match of String(cell).normalize('NFKC').matchAll(/[A-Za-z]{2,5}\d{2,5}[A-Za-z0-9]{0,3}/g)) {
        const token = match[0].toUpperCase();
        let base = '';
        let list = null;
        for (let cut = token.length; cut >= 4 && !list; cut -= 1) { list = byBase.get(token.slice(0, cut)) || null; if (list) base = token.slice(0, cut); }
        if (!list) continue;
        const tail = String(cell).normalize('NFKC').slice(match.index + match[0].length);
        const separate = tail.match(/^[ \t]*\(([A-Za-z][A-Za-z0-9]?)\)/) || tail.match(/^[ \t,_–/-]+([A-Za-z][A-Za-z0-9]?)(?![\p{L}\p{N}])/u);
        const suffix = token.slice(base.length) || separate?.[1]?.toUpperCase();
        const explicit = suffix && list.find((course) => String(course.cos_class).toUpperCase() === suffix);
        if (suffix && !explicit) { ambiguous.add(base + ' ' + suffix); continue; }
        const code = period ? day * 100 + period : 0;
        const timed = code ? list.filter((course) => timeCodes(course).includes(code)) : [];
        // 跨年級合開的課在目錄裡會重複出現，先依課號＋班別去重。
        const unique = (items) => [...new Map(items.map((course) => [courseKey(course), course])).values()];
        const sections = unique(list);
        const pick = explicit ? [explicit] : unique(timed).length ? unique(timed) : sections.length === 1 ? sections : [];
        if (pick.length === 1) {
          const tally = votes.get(base) || new Map();
          tally.set(courseKey(pick[0]), (tally.get(courseKey(pick[0])) || 0) + 1);
          votes.set(base, tally);
          found.set(courseKey(pick[0]), pick[0]);
        } else if (!pick.length || pick.length > 1) {
          if (!votes.has(base)) ambiguous.add(base);
        }
      }
    });
  }
  const foundBases = new Set([...found.values()].map((course) => String(course.cos_id).toUpperCase()));
  return { found: [...found.values()], ambiguous: [...ambiguous].filter((base) => !foundBases.has(base)) };
}

/**
 * Portal 課表連結裡的精確課號與班別（[{ id, c }]）→ 目錄裡的課。對不到的回傳在 missing。
 * 同課號只有一個班時，班別寫法不同也採用。
 */
export function matchPortalExact(list, catalog) {
  const found = new Map();
  const missing = [];
  for (const { id, c } of list || []) {
    const base = String(id || '').toUpperCase();
    const cls = String(c || '').toUpperCase();
    const sections = [...new Map((catalog || []).filter((course) => String(course.cos_id || '').toUpperCase() === base)
      .map((course) => [courseKey(course), course])).values()];
    const picked = sections.find((course) => String(course.cos_class || '').toUpperCase() === cls) || (sections.length === 1 ? sections[0] : null);
    if (picked) found.set(courseKey(picked), picked); else missing.push(`${base} ${cls}`);
  }
  return { found: [...found.values()], ambiguous: [], missing };
}

/**
 * 匯入「新增為新的工作表」：給新的 id（避免與原本的重複），名稱重複時加上 (2)、(3)……（R43：抽出來方便測試）。
 */
export function appendSheets(list, sheets, stamp = Date.now()) {
  const names = new Set(list.map((sheet) => sheet.name));
  return [...list, ...sheets.map((sheet, index) => {
    let name = sheet.name;
    for (let n = 2; names.has(name); n += 1) name = `${sheet.name} (${n})`.slice(0, 40);
    names.add(name);
    return { ...sheet, id: `sheet-import-${stamp}-${index}`, name };
  })];
}
