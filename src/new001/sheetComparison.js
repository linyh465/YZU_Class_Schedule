import { courseKey, credits, slotMap, conflictsIn } from './model.js';

export function sheetMetrics(courses) {
  const occupied = [...slotMap(courses).keys()].sort((a, b) => a - b);
  const days = new Set();
  let longestGap = 0;
  let previous = 0;
  for (const slot of occupied) {
    const day = Math.floor(slot / 100);
    if (days.has(day)) longestGap = Math.max(longestGap, slot - previous - 1);
    days.add(day);
    previous = slot;
  }
  return { credits: courses.reduce((sum, course) => sum + credits(course), 0), days: days.size, longestGap };
}

export function onlyInSheet(courses, other) {
  const keys = new Set(other.map(courseKey));
  return courses.filter((course) => !keys.has(courseKey(course)));
}

export function sheetImpact(sheets, catalog) {
  const latest = new Map(catalog.map((course) => [courseKey(course), course]));
  const result = new Map();
  for (const sheet of sheets) {
    const courses = sheet.courses || [];
    const current = courses.map((course) => latest.get(courseKey(course))).filter(Boolean);
    const clashes = new Set(conflictsIn(current).flatMap(({ courses: overlapping }) => overlapping.map(courseKey)));
    for (const course of courses) {
      const key = courseKey(course);
      if (!result.has(key)) result.set(key, []);
      result.get(key).push({ name: sheet.name, clash: clashes.has(key) });
    }
  }
  return result;
}
