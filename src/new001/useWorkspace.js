// src/new001/useWorkspace.js
// /new001 的資料層：學期與課程目錄、依學期分開的工作表、加退課與衝堂。
// 訪客資料與舊版共用同一個 localStorage key；登入時由外層傳入雲端同步的 controller。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCatalogDirectory } from '../lib/catalogLocation.js';
import {
  TERM_SCHEDULES_STORAGE_KEY,
  getWorkspace,
  isValidTerm,
  loadTermScheduleState,
  termKey,
  updateWorkspace,
} from '../lib/termScheduleStore.js';
import { createScheduleBackup, parseScheduleBackup } from '../lib/scheduleBackup.js';
import { MAX_BACKUP_BYTES, WORKSPACE_BACKUP_FORMAT, mergeWorkspaceBackup, validateWorkspaceState } from '../lib/workspaceBackup.js';
import { conflictsIn, conflictsWith, courseKey, courseName, credits, toScheduleEntry } from './model.js';
import { translator } from './i18n.js';

const FALLBACK_TERM = { academicYear: '115', semester: '2' };
const ALLOW_CONFLICT_KEY = 'yzu_new001_allow_conflict';

function dataUrl(directory, file) {
  const base = import.meta.env?.BASE_URL || '/';
  return `${base}${String(directory).replace(/^\/+|\/+$/g, '')}/${file}`;
}

async function loadJson(file, signal, t = translator('zh')) {
  const response = await fetch(dataUrl(await getCatalogDirectory('data'), file), { signal });
  if (!response.ok) throw new Error(t('loadFileFailed', file, response.status));
  return response.json();
}

const fileFor = (prefix, term) => `${prefix}_${term.academicYear}_${term.semester}.json`;

function readGuestState() {
  try {
    return loadTermScheduleState({ storedValue: localStorage.getItem(TERM_SCHEDULES_STORAGE_KEY) }).state;
  } catch {
    return loadTermScheduleState().state;
  }
}

export function useWorkspace({ controller = null, t = translator('zh') } = {}) {
  // 文字依目前語言產生；用 ref 讓語言切換不會重建所有操作函式。
  const tRef = useRef(t);
  tRef.current = t;
  const [terms, setTerms] = useState([FALLBACK_TERM]);
  const [term, setTerm] = useState(FALLBACK_TERM);
  const [catalog, setCatalog] = useState({ status: 'loading', courses: [], departments: [], meta: null, changes: null });
  const [guestState, setGuestState] = useState(() => (controller ? null : readGuestState()));
  const [allowConflict, setAllowConflictState] = useState(() => {
    try { return localStorage.getItem(ALLOW_CONFLICT_KEY) === 'true'; } catch { return false; }
  });
  const detailsRef = useRef({ key: null, promise: null, value: null });

  const state = controller ? controller.state : guestState;
  const setState = controller ? controller.setState : setGuestState;

  // 訪客：每次變更寫回 localStorage（與舊版共用）。
  useEffect(() => {
    if (controller || !guestState) return;
    try { localStorage.setItem(TERM_SCHEDULES_STORAGE_KEY, JSON.stringify(guestState)); } catch { /* 儲存空間不足時保留記憶體狀態 */ }
  }, [controller, guestState]);

  // 其他分頁（例如舊版頁面）改了訪客課表時同步過來。
  useEffect(() => {
    if (controller) return undefined;
    const onStorage = (event) => {
      if (event.key === TERM_SCHEDULES_STORAGE_KEY && event.newValue) setGuestState(readGuestState());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [controller]);

  useEffect(() => {
    const controllerAbort = new AbortController();
    (async () => {
      let list = [FALLBACK_TERM];
      let current = FALLBACK_TERM;
      try {
        const available = await loadJson('available_terms.json', controllerAbort.signal);
        const valid = (available?.terms || []).filter(isValidTerm).map((t) => ({ academicYear: String(t.academicYear), semester: String(t.semester) }));
        if (valid.length) list = valid;
      } catch { /* 使用預設學期 */ }
      try {
        const configured = await loadJson('current_term.json', controllerAbort.signal);
        if (isValidTerm(configured)) current = { academicYear: String(configured.academicYear), semester: String(configured.semester) };
      } catch { /* 使用預設學期 */ }
      if (controllerAbort.signal.aborted) return;
      if (!list.some((t) => termKey(t) === termKey(current))) list = [current, ...list];
      setTerms(list);
      setTerm(current);
    })();
    return () => controllerAbort.abort();
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    setCatalog({ status: 'loading', courses: [], departments: [], meta: null, changes: null });
    detailsRef.current = { key: null, promise: null, value: null };
    (async () => {
      try {
        const courses = await loadJson(fileFor('courses', term), abort.signal, tRef.current);
        if (!Array.isArray(courses)) throw new Error(tRef.current('catalogFormat'));
        const departments = [...new Map(courses.filter((c) => c.dept_no).map((c) => [String(c.dept_no), c.dept_name_s || String(c.dept_no)])).entries()]
          .map(([no, name]) => ({ no, name })).sort((a, b) => a.no.localeCompare(b.no));
        const [meta, changes] = await Promise.all([
          loadJson(fileFor('course_metadata', term), abort.signal).catch(() => null),
          loadJson(fileFor('course_changes', term), abort.signal).catch(() => null),
        ]);
        if (!abort.signal.aborted) setCatalog({ status: 'ready', courses, departments, meta, changes });
      } catch (error) {
        if (error.name !== 'AbortError') setCatalog({ status: 'error', courses: [], departments: [], meta: null, changes: null, error: error.message });
      }
    })();
    return () => abort.abort();
  }, [term]);

  const workspace = useMemo(() => (state ? getWorkspace(state, term) : { sheets: [], activeSheetId: null }), [state, term]);
  const sheets = workspace.sheets;
  const activeSheet = useMemo(
    () => sheets.find((sheet) => sheet.id === workspace.activeSheetId) || sheets[0] || { id: 'sheet-default', name: tRef.current('defaultSheetName'), courses: [] },
    [sheets, workspace.activeSheetId],
  );
  const courses = useMemo(() => activeSheet.courses || [], [activeSheet]);

  const catalogByKey = useMemo(() => new Map(catalog.courses.map((course) => [courseKey(course), course])), [catalog.courses]);
  // 課表中的課加上目錄裡的最新資料（選課訊息、系所代碼），舊版存的項目也能顯示完整資訊。
  const enriched = useMemo(() => courses.map((course) => {
    const source = catalogByKey.get(courseKey(course));
    return source ? { ...course, deptNo: course.deptNo || source.dept_no, selection_message: source.selection_message, cos_name: source.cos_name } : course;
  }), [courses, catalogByKey]);

  const updateSheets = useCallback((updater) => {
    setState((previous) => updateWorkspace(previous, term, (ws) => {
      const nextSheets = updater(ws.sheets);
      const active = nextSheets.find((sheet) => sheet.id === ws.activeSheetId);
      return { sheets: nextSheets, activeSheetId: active ? active.id : nextSheets[0]?.id };
    }));
  }, [setState, term]);

  const setActiveSheet = useCallback((id) => {
    setState((previous) => updateWorkspace(previous, term, (ws) => ({
      ...ws,
      activeSheetId: ws.sheets.some((sheet) => sheet.id === id) ? id : ws.activeSheetId,
    })));
  }, [setState, term]);

  const updateCourses = useCallback((updater) => {
    updateSheets((list) => list.map((sheet) => (sheet.id === activeSheet.id ? { ...sheet, courses: updater(sheet.courses || []) } : sheet)));
  }, [updateSheets, activeSheet.id]);

  const conflicts = useMemo(() => conflictsIn(enriched), [enriched]);
  const totalCredits = useMemo(() => enriched.reduce((sum, course) => sum + credits(course), 0), [enriched]);

  const hasCourse = useCallback((course) => courses.some((item) => courseKey(item) === courseKey(course)), [courses]);

  const addCourse = useCallback((course) => {
    if (hasCourse(course)) return { ok: false, reason: 'exists' };
    const clashes = conflictsWith(course, courses);
    if (clashes.length && !allowConflict) return { ok: false, reason: 'conflict', clashes };
    updateCourses((list) => [...list, toScheduleEntry(course, term, list.length)]);
    return { ok: true, clashes };
  }, [allowConflict, courses, hasCourse, term, updateCourses]);

  const removeCourse = useCallback((course) => {
    const key = courseKey(course);
    updateCourses((list) => list.filter((item) => courseKey(item) !== key));
  }, [updateCourses]);

  const clearSheet = useCallback(() => updateCourses(() => []), [updateCourses]);

  /** 新增工作表（可直接帶入課程，例如 Portal 匯入）並切換過去。 */
  const addSheet = useCallback((name, initialCourses = []) => {
    const id = `sheet-${Date.now()}`;
    const entries = initialCourses.map((course, index) => toScheduleEntry(course, term, index));
    updateSheets((list) => [...list, { id, name: String(name || tRef.current('newSheetName', list.length + 1)).slice(0, 40), courses: entries }]);
    setActiveSheet(id);
  }, [setActiveSheet, term, updateSheets]);

  /** 把多門課加到目前的工作表（已在課表上的略過）；回傳加入的數量。 */
  const importCourses = useCallback((list) => {
    const fresh = list.filter((course) => !courses.some((item) => courseKey(item) === courseKey(course)));
    if (fresh.length) updateCourses((current) => [...current, ...fresh.map((course, index) => toScheduleEntry(course, term, current.length + index))]);
    return fresh.length;
  }, [courses, term, updateCourses]);

  const duplicateSheet = useCallback(() => {
    const id = `sheet-${Date.now()}`;
    updateSheets((list) => [...list, { id, name: `${activeSheet.name}${tRef.current('copySuffix')}`.slice(0, 40), courses: structuredClone(activeSheet.courses || []) }]);
    setActiveSheet(id);
  }, [activeSheet, setActiveSheet, updateSheets]);

  const renameSheet = useCallback((id, name) => {
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean) return;
    updateSheets((list) => list.map((sheet) => (sheet.id === id ? { ...sheet, name: clean } : sheet)));
  }, [updateSheets]);

  const deleteSheet = useCallback((id) => {
    if (sheets.length <= 1) return false;
    updateSheets((list) => list.filter((sheet) => sheet.id !== id));
    return true;
  }, [sheets.length, updateSheets]);

  const setAllowConflict = useCallback((value) => {
    setAllowConflictState(value);
    try { localStorage.setItem(ALLOW_CONFLICT_KEY, String(value)); } catch { /* 偏好只影響本機 */ }
  }, []);

  /** 由分享連結的課號建立工作表（只收錄目前學期目錄裡找得到的課）。 */
  const importShared = useCallback((shared, mode) => {
    const built = shared.sheets.map((sheet, index) => ({
      id: `sheet-shared-${Date.now()}-${index}`,
      name: mode === 'merge' ? `${tRef.current('sharedPrefix')}${sheet.name}`.slice(0, 40) : sheet.name,
      courses: sheet.keys.map((key) => catalogByKey.get(key)).filter(Boolean).map((course, i) => toScheduleEntry(course, term, i)),
    }));
    if (!built.length) return 0;
    updateSheets((list) => (mode === 'merge' ? [...list, ...built] : built));
    setActiveSheet(built[0].id);
    return built.length;
  }, [catalogByKey, setActiveSheet, term, updateSheets]);

  /** 收到別人分享的工作表：加到指定學期（可與目前學期不同），並切換過去。 */
  const addSharedSheet = useCallback((targetTermKey, { name, courses: shared }) => {
    const [academicYear, semester] = String(targetTermKey).split('-');
    const target = { academicYear, semester };
    if (!isValidTerm(target)) return false;
    const id = `sheet-invite-${Date.now()}`;
    setState((previous) => updateWorkspace(previous, target, (ws) => ({
      sheets: [...ws.sheets, { id, name: `${tRef.current('sharedPrefix')}${name}`.slice(0, 40), courses: structuredClone(shared) }],
      activeSheetId: id,
    })));
    if (termKey(target) !== termKey(term) && terms.some((item) => termKey(item) === termKey(target))) setTerm(target);
    return true;
  }, [setState, term, terms]);

  const exportBackup = useCallback(() => createScheduleBackup(sheets, term), [sheets, term]);

  /** 匯入舊版或新版的備份 JSON；回傳結果文字或丟出錯誤。 */
  const importBackup = useCallback((text) => {
    const tr = tRef.current;
    if (typeof text !== 'string' || !text.trim()) throw new Error(tr('backupEmptyFile'));
    if (text.length > MAX_BACKUP_BYTES) throw new Error(tr('backupTooLarge'));
    const data = JSON.parse(text);
    if (data?.format === WORKSPACE_BACKUP_FORMAT) {
      const imported = validateWorkspaceState(data);
      setState((previous) => mergeWorkspaceBackup(previous, imported));
      return tr('backupTerms', Object.keys(imported.workspaces).length);
    }
    const imported = parseScheduleBackup(data);
    if (isValidTerm(imported) && termKey(imported) !== termKey(term)) {
      throw new Error(tr('backupWrongTerm', termKey(imported)));
    }
    if (!imported.sheets.length) throw new Error(tr('backupNoSheets'));
    updateSheets(() => imported.sheets);
    setActiveSheet(imported.sheets[0].id);
    return tr('backupSheets', imported.sheets.length);
  }, [setActiveSheet, setState, term, updateSheets]);

  const loadDetails = useCallback(async () => {
    const key = termKey(term);
    if (detailsRef.current.key === key && detailsRef.current.value) return detailsRef.current.value;
    if (detailsRef.current.key === key && detailsRef.current.promise) return detailsRef.current.promise;
    const promise = loadJson(fileFor('allCourseDetails', term), undefined, tRef.current).then((value) => {
      if (detailsRef.current.key === key) detailsRef.current.value = value;
      return value;
    });
    detailsRef.current = { key, promise, value: null };
    return promise;
  }, [term]);

  return {
    ready: Boolean(state) && catalog.status !== 'loading',
    terms, term, setTerm, catalog, catalogByKey,
    sheets, activeSheet, setActiveSheet, addSheet, duplicateSheet, renameSheet, deleteSheet,
    courses: enriched, totalCredits, conflicts, hasCourse, addCourse, removeCourse, clearSheet,
    allowConflict, setAllowConflict, importShared, addSharedSheet, importCourses, exportBackup, importBackup, loadDetails,
    courseName,
  };
}
