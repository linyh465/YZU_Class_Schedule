// src/new001/useWorkspace.js
// /new001 的資料層：學期與課程目錄、依學期分開的工作表、加退課與衝堂。
// 訪客資料與舊版共用同一個 localStorage key；登入時由外層傳入雲端同步的 controller。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCatalogDirectory } from '../lib/catalogLocation.js';
import {
  MAX_EVENTS,
  TERM_SCHEDULES_STORAGE_KEY,
  createTermScheduleState,
  getWorkspace,
  isValidTerm,
  loadTermScheduleState,
  normalizeEvents,
  termKey,
  updateWorkspace,
} from '../lib/termScheduleStore.js';
import { createScheduleBackup, parseScheduleBackup } from '../lib/scheduleBackup.js';
import { MAX_BACKUP_BYTES, WORKSPACE_BACKUP_FORMAT, mergeWorkspaceBackup, validateWorkspaceState } from '../lib/workspaceBackup.js';
import { appendSheets, conflictsIn, conflictsWith, courseKey, courseName, credits, eventAsCourse, freshRooms, toScheduleEntry } from './model.js';
import { translator } from './i18n.js';
import { PORTAL_SHEET_ID, isPortalSheet } from '../../shared/portalSchedule.js';

/** 每個學期最多幾張工作表（R24：雲端同步文件上限 250 KB）。 */
export const MAX_SHEETS = 30;
export { isPortalSheet };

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
    return source ? { ...course, deptNo: course.deptNo || source.dept_no, selection_message: source.selection_message, cos_name: source.cos_name, roomsMap: freshRooms(course, source) } : course;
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

  // Portal 課表唯讀：任何改動課程的路徑都不會寫進它。
  const updateCourses = useCallback((updater) => {
    updateSheets((list) => list.map((sheet) => (sheet.id === activeSheet.id && !isPortalSheet(sheet) ? { ...sheet, courses: updater(sheet.courses || []) } : sheet)));
  }, [updateSheets, activeSheet.id]);

  // 自訂行程（打工、社團）：這個學期的每張工作表都會顯示，也一起檢查衝堂。
  const events = useMemo(() => workspace.events || [], [workspace.events]);
  const eventCourses = useMemo(() => events.map(eventAsCourse), [events]);
  const conflicts = useMemo(() => conflictsIn([...enriched, ...eventCourses]), [enriched, eventCourses]);
  // 找課、課程詳情的衝堂判斷：課程加上自訂行程。
  const busyCourses = useMemo(() => (eventCourses.length ? [...enriched, ...eventCourses] : enriched), [enriched, eventCourses]);
  // 只有課程之間的衝堂（匯出用：匯出的課表不畫自訂行程）。
  const courseConflicts = useMemo(() => (eventCourses.length ? conflictsIn(enriched) : conflicts), [conflicts, enriched, eventCourses.length]);
  const totalCredits = useMemo(() => enriched.reduce((sum, course) => sum + credits(course), 0), [enriched]);

  const hasCourse = useCallback((course) => courses.some((item) => courseKey(item) === courseKey(course)), [courses]);

  const readOnly = isPortalSheet(activeSheet);

  const addCourse = useCallback((course) => {
    if (readOnly) return { ok: false, reason: 'readonly' };
    if (hasCourse(course)) return { ok: false, reason: 'exists' };
    const clashes = conflictsWith(course, [...courses, ...eventCourses]);
    if (clashes.length && !allowConflict) return { ok: false, reason: 'conflict', clashes };
    updateCourses((list) => [...list, toScheduleEntry(course, term, list.length)]);
    return { ok: true, clashes };
  }, [allowConflict, courses, eventCourses, hasCourse, readOnly, term, updateCourses]);

  /** 新增或修改自訂行程（id 相同就取代）。回傳 false 表示格式不對或已達上限。 */
  const saveEvent = useCallback((event) => {
    const id = event.id || `e${Date.now().toString(36)}`;
    const [clean] = normalizeEvents([{ ...event, id }]);
    if (!clean) return false;
    const exists = events.some((item) => item.id === id);
    if (!exists && events.length >= MAX_EVENTS) return false;
    setState((previous) => updateWorkspace(previous, term, (ws) => {
      const list = ws.events || [];
      return { ...ws, events: list.some((item) => item.id === id) ? list.map((item) => (item.id === id ? clean : item)) : [...list, clean] };
    }));
    return true;
  }, [events, setState, term]);

  const removeEvent = useCallback((id) => {
    setState((previous) => updateWorkspace(previous, term, (ws) => ({ ...ws, events: (ws.events || []).filter((item) => item.id !== id) })));
  }, [setState, term]);

  const removeCourse = useCallback((course) => {
    if (readOnly) return false;
    const key = courseKey(course);
    updateCourses((list) => list.filter((item) => courseKey(item) !== key));
    return true;
  }, [readOnly, updateCourses]);

  /** 清空目前的工作表；Portal 課表（唯讀）不能清空，回傳 false。 */
  const clearSheet = useCallback(() => {
    if (readOnly) return false;
    updateCourses(() => []);
    return true;
  }, [readOnly, updateCourses]);

  /** 新增工作表（可直接帶入課程，例如 Portal 匯入）並切換過去。 */
  const addSheet = useCallback((name, initialCourses = []) => {
    if (sheets.length >= MAX_SHEETS) throw Object.assign(new Error(tRef.current('sheetLimit', MAX_SHEETS)), { code: 'sheet/limit' });
    const id = `sheet-${Date.now()}`;
    const entries = initialCourses.map((course, index) => toScheduleEntry(course, term, index));
    updateSheets((list) => [...list, { id, name: String(name || tRef.current('newSheetName', list.length + 1)).slice(0, 40), courses: entries }]);
    setActiveSheet(id);
  }, [setActiveSheet, sheets.length, term, updateSheets]);

  /** R23：拖曳調整工作表順序（Portal 課表固定在第一個）。 */
  const moveSheet = useCallback((fromId, toId) => {
    if (fromId === toId) return;
    updateSheets((list) => {
      const from = list.findIndex((sheet) => sheet.id === fromId);
      const to = list.findIndex((sheet) => sheet.id === toId);
      if (from < 0 || to < 0 || isPortalSheet(list[from]) || isPortalSheet(list[to])) return list;
      const next = [...list];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, [updateSheets]);

  /**
   * F1：把 Portal 課表寫成指定學期的第一個工作表（已有就取代）。list 為該學期目錄裡的課。
   * 回傳加入的課數。
   */
  const setPortalSheet = useCallback((targetTermKey, list, { via = 'bookmarklet', fetchedAt = new Date().toISOString() } = {}) => {
    const [academicYear, semester] = String(targetTermKey).split('-');
    const target = { academicYear, semester };
    if (!isValidTerm(target)) return 0;
    const entries = list.map((course, index) => toScheduleEntry(course, target, index));
    setState((previous) => updateWorkspace(previous, target, (current) => {
      const others = current.sheets.filter((sheet) => !isPortalSheet(sheet));
      const portal = { id: PORTAL_SHEET_ID, name: tRef.current('portalSheetName'), courses: entries, source: 'portal', via, fetchedAt };
      // 只有一張空白的預設工作表時，直接讓 Portal 課表成為目前的工作表。
      const onlyBlank = others.length === 1 && !(others[0].courses || []).length;
      const keepActive = others.some((sheet) => sheet.id === current.activeSheetId) && !onlyBlank;
      return { sheets: [portal, ...others], activeSheetId: keepActive ? current.activeSheetId : PORTAL_SHEET_ID };
    }));
    return entries.length;
  }, [setState]);

  /**
   * 選課助手加退選成功後直接更新 Portal 課表（不再向學校查詢）：加入 add（課程目錄的課）、移除 drop（課號）。
   * 不切換目前的工作表；這個學期還沒有 Portal 課表時建立一張。回傳實際變動的數量。
   */
  const applyPortalChanges = useCallback((targetTermKey, { add = [], drop = [] } = {}, { via = 'bot', fetchedAt = new Date().toISOString() } = {}) => {
    const [academicYear, semester] = String(targetTermKey).split('-');
    const target = { academicYear, semester };
    if (!isValidTerm(target) || (!add.length && !drop.length)) return 0;
    const plan = (current) => {
      const existing = current.sheets.find(isPortalSheet);
      const dropped = new Set(drop);
      const kept = (existing?.courses || []).filter((course) => !dropped.has(courseKey(course)));
      const fresh = add.filter((course) => !kept.some((item) => courseKey(item) === courseKey(course)));
      return { existing, kept, fresh, changed: (existing?.courses || []).length - kept.length + fresh.length };
    };
    // 先用目前的狀態算出會變動幾門（setState 的更新函式不一定立刻執行）。
    const preview = state ? plan(getWorkspace(state, target)).changed : 0;
    setState((previous) => updateWorkspace(previous, target, (current) => {
      const { existing, kept, fresh, changed } = plan(current);
      if (!changed) return current;
      const courses = [...kept, ...fresh.map((course, index) => toScheduleEntry(course, target, kept.length + index))];
      const portal = { ...(existing || { id: PORTAL_SHEET_ID, name: tRef.current('portalSheetName'), source: 'portal' }), courses, via, fetchedAt };
      const others = current.sheets.filter((sheet) => !isPortalSheet(sheet));
      return { ...current, sheets: [portal, ...others] };
    }));
    return preview;
  }, [setState, state]);

  /** 載入任一學期的課程目錄（Portal 匯入過去學期時用）。 */
  const loadTermCatalog = useCallback(async (targetTermKey) => {
    if (targetTermKey === termKey(term) && catalog.status === 'ready') return catalog.courses;
    const [academicYear, semester] = String(targetTermKey).split('-');
    const list = await loadJson(fileFor('courses', { academicYear, semester }), undefined, tRef.current);
    return Array.isArray(list) ? list : [];
  }, [catalog.courses, catalog.status, term]);

  /** 把多門課加到目前的工作表（已在課表上的略過）；回傳加入的數量。 */
  const importCourses = useCallback((list) => {
    if (readOnly) return 0;
    const fresh = list.filter((course) => !courses.some((item) => courseKey(item) === courseKey(course)));
    if (fresh.length) updateCourses((current) => [...current, ...fresh.map((course, index) => toScheduleEntry(course, term, current.length + index))]);
    return fresh.length;
  }, [readOnly, courses, term, updateCourses]);

  const duplicateSheet = useCallback(() => {
    if (sheets.length >= MAX_SHEETS) throw Object.assign(new Error(tRef.current('sheetLimit', MAX_SHEETS)), { code: 'sheet/limit' });
    const id = `sheet-${Date.now()}`;
    updateSheets((list) => [...list, { id, name: `${activeSheet.name}${tRef.current('copySuffix')}`.slice(0, 40), courses: structuredClone(activeSheet.courses || []) }]);
    setActiveSheet(id);
  }, [activeSheet, setActiveSheet, sheets.length, updateSheets]);

  // Portal 課表不能重新命名或刪除（要隱藏請到「我的 → Portal 課表」）。
  const renameSheet = useCallback((id, name) => {
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean || isPortalSheet(sheets.find((sheet) => sheet.id === id))) return false;
    updateSheets((list) => list.map((sheet) => (sheet.id === id && !isPortalSheet(sheet) ? { ...sheet, name: clean } : sheet)));
    return true;
  }, [sheets, updateSheets]);

  const deleteSheet = useCallback((id) => {
    if (sheets.length <= 1 || isPortalSheet(sheets.find((sheet) => sheet.id === id))) return false;
    updateSheets((list) => list.filter((sheet) => sheet.id !== id || isPortalSheet(sheet)));
    return true;
  }, [sheets, updateSheets]);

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
    // 覆蓋只換掉一般工作表，Portal 課表保留。
    updateSheets((list) => (mode === 'merge' ? [...list, ...built] : [...list.filter(isPortalSheet), ...built]));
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

  /**
   * 匯入舊版或新版的備份 JSON（PDF 內附的資料也是這個格式）；回傳結果文字或丟出錯誤。
   * mode = 'append'：加成新的工作表，原本的都保留（預設）；'replace'：覆蓋同學期的所有工作表。
   */
  const importBackup = useCallback((text, mode = 'append') => {
    const tr = tRef.current;
    if (typeof text !== 'string' || !text.trim()) throw new Error(tr('backupEmptyFile'));
    if (text.length > MAX_BACKUP_BYTES) throw new Error(tr('backupTooLarge'));
    const data = JSON.parse(text);
    if (data?.format === WORKSPACE_BACKUP_FORMAT) {
      const imported = validateWorkspaceState(data);
      setState((previous) => (mode === 'replace'
        ? createTermScheduleState({ ...previous.workspaces, ...imported.workspaces })
        : mergeWorkspaceBackup(previous, imported)));
      return tr('backupTerms', Object.keys(imported.workspaces).length);
    }
    const imported = parseScheduleBackup(data);
    if (isValidTerm(imported) && termKey(imported) !== termKey(term)) {
      throw new Error(tr('backupWrongTerm', termKey(imported)));
    }
    if (!imported.sheets.length) throw new Error(tr('backupNoSheets'));
    if (mode === 'replace') {
      // Portal 課表固定在第一個，覆蓋時保留。
      updateSheets((list) => [...list.filter(isPortalSheet), ...imported.sheets.filter((sheet) => !isPortalSheet(sheet))]);
      setActiveSheet(imported.sheets[0].id);
      return tr('backupSheets', imported.sheets.length);
    }
    if (sheets.length + imported.sheets.length > MAX_SHEETS) throw new Error(tr('sheetLimit', MAX_SHEETS));
    const stamp = Date.now();
    const fresh = appendSheets([], imported.sheets.filter((sheet) => !isPortalSheet(sheet)), stamp);
    if (!fresh.length) throw new Error(tr('backupNoSheets'));
    updateSheets((list) => appendSheets(list, imported.sheets.filter((sheet) => !isPortalSheet(sheet)), stamp));
    setActiveSheet(fresh[0].id);
    return tr('backupAppended', fresh.length);
  }, [setActiveSheet, setState, sheets.length, term, updateSheets]);

  /** R25：匯入前預覽（不改任何資料）。回傳 [{ term, sheets: [{ name, count }] }]。 */
  const previewBackup = useCallback((text) => {
    const tr = tRef.current;
    if (typeof text !== 'string' || !text.trim()) throw new Error(tr('backupEmptyFile'));
    if (text.length > MAX_BACKUP_BYTES) throw new Error(tr('backupTooLarge'));
    const data = JSON.parse(text);
    if (data?.format === WORKSPACE_BACKUP_FORMAT) {
      const imported = validateWorkspaceState(data);
      return Object.entries(imported.workspaces).map(([key, workspace]) => ({ term: key, sheets: workspace.sheets.map((sheet) => ({ name: sheet.name, count: (sheet.courses || []).length })) }));
    }
    const imported = parseScheduleBackup(data);
    if (isValidTerm(imported) && termKey(imported) !== termKey(term)) throw new Error(tr('backupWrongTerm', termKey(imported)));
    if (!imported.sheets.length) throw new Error(tr('backupNoSheets'));
    return [{ term: termKey(term), sheets: imported.sheets.map((sheet) => ({ name: sheet.name, count: (sheet.courses || []).length })) }];
  }, [term]);

  /** R11：覆蓋前的快照，10 秒內可以復原。 */
  const [undo, setUndo] = useState(null);
  const snapshot = useCallback((label) => {
    setUndo({ label, state, expires: Date.now() + 10_000 });
  }, [state]);
  const restoreUndo = useCallback(() => {
    if (!undo || undo.expires < Date.now()) { setUndo(null); return false; }
    setState(() => undo.state);
    setUndo(null);
    return true;
  }, [setState, undo]);
  useEffect(() => {
    if (!undo) return undefined;
    const timer = setTimeout(() => setUndo(null), Math.max(0, undo.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [undo]);

  const loadDetails = useCallback(async () => {
    const key = termKey(term);
    if (detailsRef.current.key === key && detailsRef.current.value) return detailsRef.current.value;
    if (detailsRef.current.key === key && detailsRef.current.promise) return detailsRef.current.promise;
    const promise = loadJson(fileFor('allCourseDetails', term), undefined, tRef.current).then((value) => {
      if (detailsRef.current.key === key) detailsRef.current.value = value;
      return value;
    }, (error) => {
      // 失敗時不保留這次的結果，「重試」或重新打開時才會真的再載入一次。
      if (detailsRef.current.promise === promise) detailsRef.current = { key: null, promise: null, value: null };
      throw error;
    });
    detailsRef.current = { key, promise, value: null };
    return promise;
  }, [term]);

  return {
    ready: Boolean(state) && catalog.status !== 'loading',
    terms, term, setTerm, catalog, catalogByKey,
    sheets, activeSheet, setActiveSheet, addSheet, duplicateSheet, renameSheet, deleteSheet, moveSheet, readOnly,
    courses: enriched, totalCredits, conflicts, courseConflicts, hasCourse, addCourse, removeCourse, clearSheet,
    events, eventCourses, busyCourses, saveEvent, removeEvent,
    allowConflict, setAllowConflict, importShared, addSharedSheet, importCourses, exportBackup, importBackup, previewBackup, loadDetails,
    setPortalSheet, applyPortalChanges, loadTermCatalog, state, undo, snapshot, restoreUndo,
    courseName,
  };
}
