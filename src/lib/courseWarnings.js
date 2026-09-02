export const NATIONAL_DEFENSE_COURSE_IDS = Object.freeze([
  'MT110',
  'MT111',
  'MT112',
  'MT114',
  'MT115',
]);

const nationalDefenseCourseIds = new Set(NATIONAL_DEFENSE_COURSE_IDS);

function normalizeCourseId(value) {
  return String(value || '').trim().toUpperCase();
}

export function isNationalDefenseCourse(course) {
  if (!course || typeof course !== 'object') return false;

  const directIds = [course.baseId, course.cos_id, course.courseId, course.course_id]
    .map(normalizeCourseId)
    .filter(Boolean);

  if (directIds.some((id) => nationalDefenseCourseIds.has(id))) return true;

  const compositeId = normalizeCourseId(course.id);
  return NATIONAL_DEFENSE_COURSE_IDS.some((id) => (
    compositeId === id || compositeId.startsWith(`${id}_`)
  ));
}
