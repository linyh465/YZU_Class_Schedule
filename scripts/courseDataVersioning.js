import crypto from 'node:crypto';
import { formatDepartmentName } from './departmentNames.js';

export function courseKey(course) {
  return `${course.cos_id || course.baseId || ''}_${course.cos_class || course.classCode || 'A'}`;
}

function courseName(course) {
  return course.cos_name || course.cos_cname || course.name || courseKey(course);
}

function displayCourseName(course) {
  const chineseName = String(course.cos_cname || '').trim();
  const legacyPrefix = `${course.cos_id || ''},${course.cos_class || 'A'},`;
  if (chineseName.startsWith(legacyPrefix)) {
    return chineseName.slice(legacyPrefix.length).replace(/^\S+\s+/, '').trim() || courseName(course);
  }
  return chineseName || courseName(course);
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

function comparableTeacher(value) {
  return String(value || '')
    .replace(/\([^()]*\)/g, '')
    .split('、')
    .map((teacher) => teacher.replace(/\s+/g, '').trim())
    .filter(Boolean)
    .join('、');
}

function comparableType(value) {
  const type = String(value || '').trim();
  if (/必選修/.test(type)) return 'required-or-elective';
  if (/general\s*course/i.test(type) || /通識/.test(type)) return 'general';
  if (/required/i.test(type) || /必修/.test(type)) return 'required';
  if (/elective/i.test(type) || /選修/.test(type)) return 'elective';
  return type;
}

function comparableSelectionMessage(value) {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  for (let repetitions = 5; repetitions >= 2; repetitions -= 1) {
    if (normalized.length % repetitions !== 0) continue;
    const unit = normalized.slice(0, normalized.length / repetitions);
    if (unit.length >= 8 && unit.repeat(repetitions) === normalized) return unit;
  }
  return normalized;
}

function comparableChangeCourse(course) {
  const comparable = comparableCourse(course);
  return {
    ...comparable,
    teacher: comparableTeacher(comparable.teacher),
    type: comparableType(comparable.type),
    selectionMessage: comparableSelectionMessage(comparable.selectionMessage),
  };
}

const changeFieldLabels = {
  name: '課名',
  teacher: '教師',
  credit: '學分',
  type: '修別',
  department: '開課單位',
  degree: '年級',
  times: '時間／教室',
  selectionMessage: '選課訊息',
};

function formatMeeting(value) {
  const [time = '', room = ''] = String(value || '').split(':');
  if (!time || time === '時間未定') return room && room !== '地點未定' ? `時間未定（${room}）` : '時間未定';
  const match = time.match(/^([1-7])(\d{2})$/);
  if (!match) return room ? `${time}（${room}）` : time;
  const dayNames = ['', '週一', '週二', '週三', '週四', '週五', '週六', '週日'];
  const period = Number.parseInt(match[2], 10);
  return `${dayNames[Number(match[1])]}第 ${period} 節${room ? `（${room}）` : ''}`;
}

function formatChangeValue(key, value, course) {
  if (key === 'department') return formatDepartmentName(value, course.dept_name_s || course.deptName || '');
  if (key === 'degree') return value ? `${value} 年級` : '未提供';
  if (key === 'times') return value.length > 0 ? value.map(formatMeeting).join('、') : '未排定';
  if (key === 'type') {
    return {
      'required-or-elective': '必選修',
      general: '通識',
      required: '必修',
      elective: '選修',
    }[value] || value || '未提供';
  }
  return String(value || '').trim() || '未提供';
}

function changedFieldDetails(beforeCourse, afterCourse) {
  const before = comparableChangeCourse(beforeCourse);
  const after = comparableChangeCourse(afterCourse);
  return Object.entries(changeFieldLabels)
    .filter(([key]) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(([key, field]) => ({
      field,
      before: formatChangeValue(key, before[key], beforeCourse),
      after: formatChangeValue(key, after[key], afterCourse),
    }));
}

function changeCourseSummary(course) {
  const code = String(course.cos_id || course.baseId || '').trim();
  const classCode = String(course.cos_class || course.classCode || 'A').trim();
  return {
    id: courseKey(course),
    code,
    classCode,
    name: displayCourseName(course),
    department: formatDepartmentName(course.dept_no || course.deptNo, course.dept_name_s || course.deptName || ''),
  };
}

export function buildCourseChangeReport({ academicYear, semester, previousCourses, currentCourses, comparedTo = null, generatedAt = new Date().toISOString() }) {
  const previous = Array.isArray(previousCourses) ? previousCourses : [];
  const current = Array.isArray(currentCourses) ? currentCourses : [];
  if (previous.length === 0) {
    return {
      schemaVersion: 2,
      academicYear: String(academicYear),
      semester: String(semester),
      generatedAt,
      comparedTo: null,
      summary: { added: 0, updated: 0, removed: 0 },
      fieldSummary: {},
      totalChangeRecords: 0,
      truncated: false,
      changes: [],
    };
  }

  const oldByKey = new Map(previous.map((course) => [courseKey(course), course]));
  const newByKey = new Map(current.map((course) => [courseKey(course), course]));
  const added = [];
  const updated = [];
  const removed = [];

  for (const [key, course] of newByKey) {
    const previousCourse = oldByKey.get(key);
    if (!previousCourse) {
      added.push({ type: 'added', course: changeCourseSummary(course), fields: [] });
      continue;
    }
    const details = changedFieldDetails(previousCourse, course);
    if (details.length > 0) {
      updated.push({
        type: 'updated',
        course: changeCourseSummary(course),
        fields: details.map((detail) => detail.field),
        details,
      });
    }
  }

  for (const [key, course] of oldByKey) {
    if (!newByKey.has(key)) removed.push({ type: 'removed', course: changeCourseSummary(course), fields: [] });
  }

  const summary = {
    added: added.length,
    updated: updated.length,
    removed: removed.length,
  };
  const changes = [...added, ...removed, ...updated];
  const fieldSummary = updated.flatMap((change) => change.fields).reduce((counts, field) => ({
    ...counts,
    [field]: (counts[field] || 0) + 1,
  }), {});

  return {
    schemaVersion: 2,
    academicYear: String(academicYear),
    semester: String(semester),
    generatedAt,
    comparedTo,
    summary,
    fieldSummary,
    totalChangeRecords: changes.length,
    truncated: false,
    changes,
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
