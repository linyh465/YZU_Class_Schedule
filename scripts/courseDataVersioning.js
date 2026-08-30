import crypto from 'node:crypto';

export function courseKey(course) {
  return `${course.cos_id || course.baseId || ''}_${course.cos_class || course.classCode || 'A'}`;
}

function courseName(course) {
  return course.cos_name || course.cos_cname || course.name || courseKey(course);
}

function normalizedTimes(course) {
  return (course.times || [])
    .map((time) => {
      if (typeof time === 'object' && time !== null) {
        return `${String(time.schd_time || '').trim()}:${String(time.room_id || '').trim()}`;
      }
      return String(time).trim();
    })
    .filter(Boolean)
    .sort();
}

function comparableCourse(course) {
  return {
    name: courseName(course),
    teacher: String(course.teacher_name || course.teacher || '').trim(),
    credit: String(course.credit || course.credits || '').trim(),
    type: String(course.cos_type_name || course.type || '').trim(),
    department: String(course.dept_no || course.deptName || '').trim(),
    degree: String(course.degree || '').trim(),
    times: normalizedTimes(course),
    selectionMessage: String(course.selection_message || course.selectionMessage || '').trim(),
  };
}

function changedFields(before, after) {
  const labels = {
    name: '課名',
    teacher: '教師',
    credit: '學分',
    type: '修別',
    department: '開課單位',
    degree: '年級',
    times: '時間／教室',
    selectionMessage: '選課訊息',
  };
  return Object.keys(labels).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map((key) => labels[key]);
}

function changeCourseSummary(course) {
  return {
    id: courseKey(course),
    name: courseName(course),
    department: course.dept_name_s || course.deptName || '',
  };
}

export function buildCourseChangeReport({ academicYear, semester, previousCourses, currentCourses, comparedTo = null, generatedAt = new Date().toISOString() }) {
  const previous = Array.isArray(previousCourses) ? previousCourses : [];
  const current = Array.isArray(currentCourses) ? currentCourses : [];
  if (previous.length === 0) {
    return {
      schemaVersion: 1,
      academicYear: String(academicYear),
      semester: String(semester),
      generatedAt,
      comparedTo: null,
      summary: { added: 0, updated: 0, removed: 0 },
      changes: [],
    };
  }

  const oldByKey = new Map(previous.map((course) => [courseKey(course), course]));
  const newByKey = new Map(current.map((course) => [courseKey(course), course]));
  const changes = [];

  for (const [key, course] of newByKey) {
    const previousCourse = oldByKey.get(key);
    if (!previousCourse) {
      changes.push({ type: 'added', course: changeCourseSummary(course), fields: [] });
      continue;
    }
    const fields = changedFields(comparableCourse(previousCourse), comparableCourse(course));
    if (fields.length > 0) changes.push({ type: 'updated', course: changeCourseSummary(course), fields });
  }

  for (const [key, course] of oldByKey) {
    if (!newByKey.has(key)) changes.push({ type: 'removed', course: changeCourseSummary(course), fields: [] });
  }

  const summary = {
    added: changes.filter((change) => change.type === 'added').length,
    updated: changes.filter((change) => change.type === 'updated').length,
    removed: changes.filter((change) => change.type === 'removed').length,
  };

  return {
    schemaVersion: 1,
    academicYear: String(academicYear),
    semester: String(semester),
    generatedAt,
    comparedTo,
    summary,
    changes: changes.slice(0, 200),
  };
}

export function buildCourseMetadata({ academicYear, semester, courses, syllabusCount = 0, generatedAt = new Date().toISOString(), source = {} }) {
  const safeCourses = Array.isArray(courses) ? courses : [];
  const departmentCount = new Set(safeCourses.map((course) => course.dept_no).filter(Boolean)).size;
  const unscheduledCourseCount = safeCourses.filter((course) => !Array.isArray(course.times)
    || course.times.length === 0
    || course.times.some((time) => String(typeof time === 'object' ? time.schd_time : time).trim() === '時間未定')).length;
  const selectionMessageCount = safeCourses.filter((course) => String(course.selection_message || course.selectionMessage || '').trim()).length;
  const fingerprint = safeCourses
    .map((course) => `${courseKey(course)}|${JSON.stringify(comparableCourse(course))}`)
    .sort()
    .join('\n');
  const hash = crypto.createHash('sha256').update(fingerprint).digest('hex').slice(0, 12);

  return {
    schemaVersion: 1,
    academicYear: String(academicYear),
    semester: String(semester),
    generatedAt,
    dataVersion: `${academicYear}-${semester}-${hash}`,
    source,
    statistics: {
      courseCount: safeCourses.length,
      departmentCount,
      syllabusCount,
      unscheduledCourseCount,
      selectionMessageCount,
    },
  };
}
