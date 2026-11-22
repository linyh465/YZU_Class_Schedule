// src/new001/model.js
// /new001 的純邏輯：課程欄位整理、衝堂、行事曆與分享連結。與舊版課表資料格式完全相容。
import { termKey } from '../lib/termScheduleStore.js';

export const DAY_NAMES = ['一', '二', '三', '四', '五', '六'];
export const DAY_EN = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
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

export function courseName(course) {
  const name = String(course?.name || course?.cos_cname || course?.cos_name || course?.cos_id || '');
  return name.replace(/^[^,]+,[^,]+,[^ ]+\s*/, '').trim() || course?.cos_id || '未命名課程';
}

export function teacherName(course) {
  return String(course?.teacher_name || course?.teacher || '教師未定').replace(/\([^()]*\)/g, '').trim() || '教師未定';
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

/** 必修、選修、通識（共同）三類，對應設計稿的三種顏色。 */
export function courseCategory(course) {
  const raw = String(course?.cos_type_name || course?.type || '');
  const id = String(course?.cos_id || course?.baseId || '');
  if (/通識|共同|General/.test(raw) || String(course?.dept_no || course?.deptNo) === '901' || /^(FC|GN|GS|LE|LS)/.test(id)) return 'ge';
  if (/必修|Required/.test(raw)) return 'req';
  return 'ele';
}

export const CATEGORY_LABEL = { req: '必修', ele: '選修', ge: '通識・共同' };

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
export function formatTimes(course) {
  const byDay = new Map();
  for (const code of timeCodes(course)) {
    const day = Math.floor(code / 100);
    byDay.set(day, [...(byDay.get(day) || []), code % 100]);
  }
  if (!byDay.size) return '時間未定';
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([day, periods]) => {
    const sorted = [...new Set(periods)].sort((a, b) => a - b);
    const ranges = [];
    for (const p of sorted) {
      const last = ranges.at(-1);
      if (last && p === last[1] + 1) last[1] = p;
      else ranges.push([p, p]);
    }
    return `週${DAY_NAMES[day - 1] || day} ${ranges.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(',')}`;
  }).join('、');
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

export function termLabel(term) {
  const year = String(term?.academicYear || '');
  const words = year.split('').map((digit) => CHINESE_DIGITS[Number(digit)] || digit).join('');
  const semester = { 1: '上學期', 2: '下學期', 3: '暑期' }[String(term?.semester)] || '';
  return `${words}學年度　${semester}`;
}

export function filterCourses(allCourses, { query = '', dept = 'ALL', category = 'ALL', day = 'ALL', noConflictWith = null }) {
  const q = query.trim().toLowerCase();
  return allCourses.filter((course) => {
    if (dept !== 'ALL' && String(course.dept_no) !== dept) return false;
    if (category !== 'ALL' && courseCategory(course) !== category) return false;
    if (day !== 'ALL' && !timeCodes(course).some((code) => Math.floor(code / 100) === Number(day))) return false;
    if (q) {
      const haystack = `${courseName(course)} ${course.cos_name || ''} ${course.teacher_name || ''} ${course.cos_id || ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    if (noConflictWith && conflictsWith(course, noConflictWith).length) return false;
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

const ICS_TIMES = Object.fromEntries(Object.entries(PERIOD_TIMES).map(([p, [s, e]]) => [p, [s.replace(':', '') + '00', e.replace(':', '') + '00']]));

/** 每週重複 18 週的行事曆；startDate 為學期第一週任一天（台北時間）。 */
export function buildIcs(courses, term, startDate = new Date()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//YZU Classes//new001//ZH-TW', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:元智課表 ${termKey(term)}`];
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
      `SUMMARY:${courseName(block.course).replace(/[,;\\]/g, ' ')}`,
      `LOCATION:${String(room === '地點未定' ? '' : room).replace(/[,;\\]/g, ' ')}`,
      `DESCRIPTION:${courseKey(block.course).replace('_', ' ')}・${teacherName(block.course).replace(/[,;\\]/g, ' ')}`,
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
