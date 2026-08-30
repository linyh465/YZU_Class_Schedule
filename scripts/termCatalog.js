const COURSE_FILE_PATTERN = /^courses_(\d{3})_([1-3])\.json$/;

function normalizeTerm(term) {
  const academicYear = String(term?.academicYear || '');
  const semester = String(term?.semester || '');
  if (!/^\d{3}$/.test(academicYear) || !/^[1-3]$/.test(semester)) return null;
  return { academicYear, semester };
}

function termKey(term) {
  return `${term.academicYear}-${term.semester}`;
}

function termFromCourseFileName(fileName) {
  const match = String(fileName || '').match(COURSE_FILE_PATTERN);
  return match ? { academicYear: match[1], semester: match[2] } : null;
}

/**
 * Builds the visible term catalog from the course catalogs present on disk.
 * This keeps historical terms discoverable after refreshing one newer term.
 */
export function buildAvailableTermCatalog({ existingCatalog, courseFileNames, defaultTerm } = {}) {
  const knownTerms = new Map();
  const existingTerms = Array.isArray(existingCatalog?.terms) ? existingCatalog.terms : [];
  const existingLabels = new Map(
    existingTerms
      .map((term) => {
        const normalized = normalizeTerm(term);
        return normalized ? [termKey(normalized), String(term.label || '')] : null;
      })
      .filter(Boolean),
  );

  const addTerm = (term) => {
    const normalized = normalizeTerm(term);
    if (!normalized) return;
    const key = termKey(normalized);
    knownTerms.set(key, {
      ...normalized,
      label: existingLabels.get(key) || key,
    });
  };

  (courseFileNames || []).forEach((fileName) => addTerm(termFromCourseFileName(fileName)));
  addTerm(defaultTerm);

  const terms = Array.from(knownTerms.values()).sort((left, right) => (
    Number(right.academicYear) - Number(left.academicYear)
    || Number(right.semester) - Number(left.semester)
  ));
  const normalizedDefaultTerm = normalizeTerm(defaultTerm) || terms[0] || null;

  return {
    defaultTerm: normalizedDefaultTerm,
    terms,
  };
}
