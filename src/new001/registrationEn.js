// src/new001/registrationEn.js
// 選課時程與規則的英文摘要（翻譯自 src/lib/registrationInfo.js 的官方整理）。以官方中文公告為準。
// 事件依 id 對應，規則依官方整理的順序對應；沒有翻譯的項目不在英文介面顯示內文。

const EVENTS_115_2 = {
  'priority-review': ['Priority eligibility appeal deadline', 'If you dispute the eligibility list, contact the Teaching Services Section by 2026/11/05. No deadline time was announced.'],
  'selection-1': ['Phase 1 registration', 'All students. No enrollment caps in this phase; oversubscribed courses are settled by lottery.'],
  'lottery-1-announcement': ['Phase 1 lottery courses announced', 'Lists the oversubscribed courses that priority students must enter a lottery for. No release time was announced.'],
  'lottery-1': ['Phase 1 computer lottery', 'Only students with priority registration, and only for courses they are eligible to draw.'],
  'lottery-2-announcement': ['Phase 2 lottery courses announced', 'Lists the courses that require a lottery for all students. No release time was announced.'],
  'lottery-2': ['Phase 2 computer lottery', 'All students, including priority students who were not drawn in phase 1.'],
  'selection-2-senior': ['Phase 2 priority registration opens', 'Day one is limited to 4th/5th-year and extended students, graduate students and research students.'],
  'selection-2-all': ['Phase 2 registration for all students', 'Year 3 and below join from noon on 12/18. Enrollment caps apply again.'],
  'reduced-load': ['Reduced credit load application', 'Apply on Portal; after the department chair approves, you still have to drop the course yourself in the registration system.'],
  'selection-3-senior': ['Phase 3 priority registration opens', 'Day one is limited to 4th/5th-year and extended students, graduate students and research students; confirm your course list at the same time.'],
  'selection-3-all': ['Phase 3 registration for all students', 'Year 3 and below join from noon on 2/19. Check each course\'s registration notes for cross-department rules.'],
  'course-problems': ['Registration problem requests', 'After phase 3 ends, only the five special cases listed in the notice are accepted.'],
  'classes-start': ['Classes begin', 'Attend from the first day of the semester; not having finished registration is not an excuse for absence.'],
  confirmation: ['Course list confirmation deadline', 'Portal → Academic Affairs → Course Registration → Course list. Raise any questions with the Curriculum Section before the deadline.'],
  withdrawal: ['Course withdrawal application', 'Portal → Learning Portfolio → Withdrawal. It cannot be changed once submitted, and you must still meet the minimum credit load.'],
};

const RULES_115_2 = [
  ['Pre-registration, lotteries and actual enrollment', 'Phase 1 has no caps. For oversubscribed electives and general-education courses you must enter the computer lottery yourself; not entering counts as giving up. Priority students still have to act on the announced courses and times.'],
  ['Assigned required courses and full courses', 'Do not drop required courses assigned to your class: once dropped they cannot be re-added. In phases 2 and 3, seats freed in full courses are released later at random.'],
  ['Credit limits and overload', 'Years 1–3: 16–25 credits per semester; year 4: 9–25 credits. Except in the first semester of year 1, prerequisite credits count. Students who qualify for an overload (previous-semester average of 80+, credit programs, approved minor or double major, etc.) may add up to 6 credits, as set by the system.'],
  ['Reduced load and the phase 3 deadline', 'A reduced load needs the department chair\'s approval first; then you drop the course yourself. You cannot go down to zero credits; apart from exchange students you must keep at least one required course other than PE, military training and service learning. Overloads and reductions must be finished within phase 3.'],
  ['Conflicts, prerequisites and other departments', 'Courses with time conflicts are not allowed, and prerequisite and department restrictions apply. Some departments open seats to other departments in the last two days of phase 3 — check each course\'s official registration notes. Adding a course here does not mean you are eligible to register for it.'],
  ['The five cases handled after phase 3', 'Only: late-registering freshmen, transfer students and students changing department; conflicts caused by time changes in phase 3; cancelled courses; being unable to take a course because of prerequisite rules; or documented illness. Apply to the offering unit and collect the required signatures.'],
  ['PE and distance courses', 'PE is required with zero credits. Year 1 takes PE with their class and cannot join interest-based PE; you cannot take two PE courses in one semester. Distance courses, including transferred credits, may total at most half of the credits needed to graduate.'],
  ['Course changes and final confirmation', 'If a time change causes a conflict, drop one of the courses within that phase. Your official enrollment is the Portal course list — confirm it before 2027/03/16 16:00.'],
];

const BY_TERM = { '115-2': { events: EVENTS_115_2, rules: RULES_115_2 } };

/** 回傳 { events: { id: [title, text] }, rules: [[title, text]] }，沒有翻譯時回傳 null。 */
export function registrationEnglish(termKey) {
  return BY_TERM[termKey] || null;
}

/** 英文介面的日期用西元年（中文介面維持民國年）。 */
export function formatGregorianDate(value) {
  return String(value || '').replaceAll('-', '/');
}
