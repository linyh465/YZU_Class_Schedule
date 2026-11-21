import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { 
  Search, FileText, AlertCircle, Trash2, Database,
  ExternalLink, X, Clock, MapPin, User, Plus, Copy, Edit2, Check, QrCode,
  AlertTriangle, CircleSlash, Menu, MousePointerClick, Zap, ZapOff, WifiOff, Info, ArrowUpDown
} from 'lucide-react';
import toast, { Toaster } from 'react-hot-toast';
import LZString from 'lz-string';

import IconLogo from './components/IconLogo';
import QRCodeModal from './components/QRCodeModal';
import SyncImportModal from './components/SyncImportModal';
import NewExportTemplate from './components/NewExportTemplate';
import NoticeModal from './components/NoticeModal';
import { getRegistrationInfo, registrationEventStatus } from './lib/registrationInfo';
import ImportExportModal from './components/ImportExportModal';
import DataStatusModal from './components/DataStatusModal';
import MobileToolsDrawer from './components/MobileToolsDrawer';
import { createScheduleBackup, parseScheduleBackup } from './lib/scheduleBackup';
import { getCatalogDirectory } from './lib/catalogLocation';
import { MAX_BACKUP_BYTES, WORKSPACE_BACKUP_FORMAT, mergeWorkspaceBackup, validateWorkspaceState } from './lib/workspaceBackup';
import {
  LEGACY_SCHEDULE_STORAGE_KEY,
  LEGACY_SHEETS_STORAGE_KEY,
  TERM_SCHEDULES_STORAGE_KEY,
  getWorkspace,
  isValidTerm,
  loadTermScheduleState,
  termKey as getTermKey,
  updateWorkspace,
} from './lib/termScheduleStore';
import {
  appVersionUrl,
  currentAppBuildNumber,
  currentAppVersion,
  isNewerDeployment,
  normalizeDeploymentVersion,
} from './lib/appVersion';
import {
  NATIONAL_DEFENSE_COURSE_IDS,
  isNationalDefenseCourse,
} from './lib/courseWarnings';
import {
  DEFAULT_COURSE_PANE_WIDTH,
  DESKTOP_LAYOUT_BREAKPOINT,
  MIN_COURSE_PANE_WIDTH,
  clampCoursePaneWidth,
} from './lib/resizablePanels';

const STORAGE_ALLOW_CONFLICT_KEY = 'yzu_allow_conflict';
const STORAGE_HIDE_NOTICE_KEY = 'yzu_hide_notice_v1';
// This controls the website fallback, independently of the legacy 115-1 migration.
const DEFAULT_TERM = { academicYear: '115', semester: '2' };

function termFileName(prefix, term) {
  return `${prefix}_${term.academicYear}_${term.semester}.json`;
}

function normalizeDataDirectory(directory) {
  return String(directory || 'data').replace(/^\/+|\/+$/g, '') || 'data';
}

function dataFileUrl(directory, file) {
  const base = import.meta.env.BASE_URL || '/YZU_Class_Schedule/';
  return `${base}${normalizeDataDirectory(directory)}/${file}`;
}

async function fetchCatalogFile(directory, file, request) {
  return fetch(dataFileUrl(await getCatalogDirectory(directory), file), request);
}

function scopedStorageKey(namespace, key) {
  return namespace ? `${namespace}:${key}` : key;
}

function getSelectionMessage(course) {
  return String(course?.selection_message || course?.selectionMessage || '')
    .replace(/^選課訊息\s*[：:]\s*/, '')
    .trim();
}

function formatAppVersionTime(value) {
  if (!value) return '更新時間未提供';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-TW', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: false,
  }).format(date);
}

const DAYS = ['一', '二', '三', '四', '五', '六'];

// 1~13 節對應的開始時間
const PERIOD_START_TIMES = {
  1: '08:10',
  2: '09:10',
  3: '10:10',
  4: '11:10',
  5: '12:10',
  6: '13:10',
  7: '14:10',
  8: '15:10',
  9: '16:10',
  10: '17:10',
  11: '18:30',
  12: '19:30',
  13: '20:30'
};

const PERIODS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

// 莫蘭迪色票
const COLOR_PALETTE = [
  'bg-[#E8DFD3] border-[#BCA88F] text-[#423A30]',
  'bg-[#DDE3DD] border-[#95A895] text-[#2F3D2F]',
  'bg-[#E0DEE6] border-[#A8A0B8] text-[#342F4A]',
  'bg-[#EBDFDF] border-[#BA9797] text-[#5A3838]',
  'bg-[#DFE7ED] border-[#93AFCD] text-[#2A435C]',
  'bg-[#EAE1C8] border-[#BFA875] text-[#5C481A]',
  'bg-[#E0DDE0] border-[#A59DA5] text-[#403B42]',
  'bg-[#E6DFD5] border-[#BAA893] text-[#4F4439]',
];

const toastStyle = { 
  style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } 
};

const ADD_FIREWORK_PARTICLES = [
  { x: 0, y: -48, color: '#D96B55', delay: 0 },
  { x: 30, y: -37, color: '#E5A13D', delay: 24 },
  { x: 49, y: -10, color: '#6D9C83', delay: 48 },
  { x: 42, y: 27, color: '#7C95C5', delay: 12 },
  { x: 14, y: 46, color: '#D96B55', delay: 36 },
  { x: -20, y: 43, color: '#E5A13D', delay: 60 },
  { x: -45, y: 20, color: '#6D9C83', delay: 20 },
  { x: -48, y: -16, color: '#7C95C5', delay: 44 },
  { x: -26, y: -39, color: '#D96B55', delay: 8 },
  { x: 18, y: -24, color: '#E5A13D', delay: 32 },
  { x: 29, y: 17, color: '#6D9C83', delay: 56 },
  { x: -12, y: 26, color: '#7C95C5', delay: 16 },
];

function AddCourseFireworks({ fireworks }) {
  if (fireworks.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[200]" aria-hidden="true">
      {fireworks.map((firework) => (
        <span
          key={firework.id}
          className="add-course-firework"
          style={{ left: firework.x, top: firework.y }}
        >
          <span className="add-course-firework__core" />
          {ADD_FIREWORK_PARTICLES.map((particle, index) => (
            <span
              key={`${firework.id}-${index}`}
              className="add-course-firework__particle"
              style={{
                '--firework-x': `${particle.x}px`,
                '--firework-y': `${particle.y}px`,
                '--firework-color': particle.color,
                '--firework-delay': `${particle.delay}ms`,
              }}
            />
          ))}
        </span>
      ))}
    </div>
  );
}

function getCourseName(course) {
  const cname = String(course.name || course.cos_cname || course.cos_name || course.cos_id || '');
  return cname.replace(/^[^,]+,[^,]+,[^ ]+\s*/, '').trim() || course.cos_id || '未命名課程';
}

function getSyllabusLink(baseId, classCode, academicYear = DEFAULT_TERM.academicYear, semester = DEFAULT_TERM.semester) {
  const c = classCode === 'AB' ? 'A' : (classCode || 'A');
  return `https://portalfun.yzu.edu.tw/cosSelect/Cos_Plan.aspx?y=${academicYear}&s=${semester}&id=${baseId}&c=${c}`;
}

function formatTimes(times) {
  if (!times || !times.length) return '時間未定';
  
  const rawCodes = times.map(t => {
    if (typeof t === 'object' && t !== null) return t.schd_time;
    return t;
  }).filter(t => t && t !== '時間未定');

  if (!rawCodes.length) return '時間未定';

  const groups = {};
  rawCodes.forEach(t => {
    const code = String(t);
    const day = code.slice(0, 1);
    const period = Number(code.slice(1));
    if (!groups[day]) groups[day] = [];
    groups[day].push(period);
  });

  return Object.entries(groups)
    .map(([d, ps]) => `週${DAYS[Number(d) - 1] || d}(${ps.sort((a,b)=>a-b).join(',')})`)
    .join(' ');
}

function getCourseRooms(course, allCoursesList = []) {
  if (!course) return '地點未定';
  const rooms = new Set();

  if (course.roomsMap && typeof course.roomsMap === 'object') {
    Object.values(course.roomsMap).forEach(r => {
      if (r && r !== '地點未定') rooms.add(r);
    });
  }

  if (Array.isArray(course.times)) {
    course.times.forEach(t => {
      if (typeof t === 'object' && t !== null && t.room_id && t.room_id !== '地點未定') {
        rooms.add(t.room_id);
      }
    });
  }

  if (course.room && course.room !== '地點未定') {
    rooms.add(course.room);
  }

  if (rooms.size === 0 && allCoursesList.length > 0) {
    const baseId = course.baseId || course.cos_id;
    const classCode = course.classCode || course.cos_class || 'A';
    const found = allCoursesList.find(c => 
      (c.cos_id === baseId || c.baseId === baseId) && 
      (c.cos_class === classCode || c.classCode === classCode)
    );
    if (found && Array.isArray(found.times)) {
      found.times.forEach(t => {
        if (typeof t === 'object' && t !== null && t.room_id && t.room_id !== '地點未定') {
          rooms.add(t.room_id);
        }
      });
    }
  }

  return rooms.size > 0 ? Array.from(rooms).join('、') : '地點未定';
}

function getSlotRoom(course, code, allCoursesList = []) {
  if (!course) return '地點未定';
  
  if (course.roomsMap && course.roomsMap[code] && course.roomsMap[code] !== '地點未定') {
    return course.roomsMap[code];
  }
  
  if (Array.isArray(course.times)) {
    const foundSlot = course.times.find(t => typeof t === 'object' && t !== null && parseInt(t.schd_time, 10) === code);
    if (foundSlot && foundSlot.room_id && foundSlot.room_id !== '地點未定') {
      return foundSlot.room_id;
    }
  }
  
  if (allCoursesList.length > 0) {
    const baseId = course.baseId || course.cos_id;
    const classCode = course.classCode || course.cos_class || 'A';
    const found = allCoursesList.find(c => 
      (c.cos_id === baseId || c.baseId === baseId) && 
      (c.cos_class === classCode || c.classCode === classCode)
    );
    if (found && Array.isArray(found.times)) {
      const slot = found.times.find(t => typeof t === 'object' && parseInt(t.schd_time, 10) === code);
      if (slot && slot.room_id && slot.room_id !== '地點未定') return slot.room_id;
    }
  }

  return course.room || '地點未定';
}

function getCourseTypeInfo(course) {
  if (!course) return { label: '選修', className: 'bg-[#E4F2E4] text-[#2F4D2F] border-[#D9EAD9]' };
  const rawType = String(course.cos_type_name || course.type || '').trim();
  const deptNo = String(course.dept_no || '');
  const cosId = String(course.cos_id || course.baseId || '');

  if (rawType.includes('Required') || rawType === '必修' || rawType.includes('系必修') || rawType.includes('校定必修')) {
    return { label: '必修', className: 'bg-[#F2E4E4] text-[#7A3333] border-[#EAD9D9]' };
  }
  if (rawType.includes('General') || rawType === '通識' || rawType.includes('通識') || deptNo === '901' || ['FC', 'GN', 'GS', 'LE', 'LS'].some(p => cosId.startsWith(p))) {
    return { label: '通識', className: 'bg-[#E4E4F2] text-[#3B3B5C] border-[#D9D9EA]' };
  }
  if (rawType.includes('必選修') || rawType.includes('不必及格必選修')) {
    return { label: '必選修', className: 'bg-[#EAE1C8] text-[#5C481A] border-[#BFA875]' };
  }
  if (rawType.includes('Elective') || rawType === '選修' || rawType.includes('選修')) {
    return { label: '選修', className: 'bg-[#E4F2E4] text-[#2F4D2F] border-[#D9EAD9]' };
  }
  if (rawType) {
    return { label: rawType, className: 'bg-[#F9F7F1] text-[#5C5346] border-[#EAE3D9]' };
  }
  return { label: '選修', className: 'bg-[#E4F2E4] text-[#2F4D2F] border-[#D9EAD9]' };
}

export default function NewApp({
  dataDirectory = 'data',
  courseDetailsDirectory = dataDirectory,
  storageNamespace = '',
  releaseLabel = '',
  enableCourseMessageReview = true,
  scheduleController = null,
  accountTools = null,
} = {}) {
  const normalizedDataDirectory = normalizeDataDirectory(dataDirectory);
  const normalizedCourseDetailsDirectory = normalizeDataDirectory(courseDetailsDirectory);
  const allowConflictStorageKey = scopedStorageKey(storageNamespace, STORAGE_ALLOW_CONFLICT_KEY);
  const noticePreferenceStorageKey = scopedStorageKey(storageNamespace, STORAGE_HIDE_NOTICE_KEY);
  const termSchedulesStorageKey = scopedStorageKey(storageNamespace, TERM_SCHEDULES_STORAGE_KEY);
  const [allCourses, setAllCourses] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [courseDetailsMap, setCourseDetailsMap] = useState({});
  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedGrade, setSelectedGrade] = useState('ALL');
  const [selectedType, setSelectedType] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [mobileTab, setMobileTab] = useState('courses');
  const [activeModalCourse, setActiveModalCourse] = useState(null);
  const [showImportExportModal, setShowImportExportModal] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);
  const [hideNoticeOnStartup, setHideNoticeOnStartup] = useState(() => {
    try {
      return localStorage.getItem(noticePreferenceStorageKey) === 'true';
    } catch {
      return false;
    }
  });
  const [showNoticeModal, setShowNoticeModal] = useState(() => !hideNoticeOnStartup);
  const [showDataStatus, setShowDataStatus] = useState(false);
  const [showMobileTools, setShowMobileTools] = useState(false);
  const [incomingShareData, setIncomingShareData] = useState(null);
  const [incomingShareTerm, setIncomingShareTerm] = useState(null);
  const [courseDataMeta, setCourseDataMeta] = useState(null);
  const [courseChanges, setCourseChanges] = useState(null);
  const [expandedSelectionMessageKey, setExpandedSelectionMessageKey] = useState(null);
  const [addFireworks, setAddFireworks] = useState([]);
  const addFireworkTimersRef = useRef(new Set());
  const [latestAppDeployment, setLatestAppDeployment] = useState(null);
  const [isCheckingAppVersion, setIsCheckingAppVersion] = useState(false);
  const [appVersionCheckError, setAppVersionCheckError] = useState(null);
  const [courseTerm, setCourseTerm] = useState(DEFAULT_TERM);
  const [availableTerms, setAvailableTerms] = useState([DEFAULT_TERM]);
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const courseDetailsPromiseRef = useRef(null);
  const courseTermKeyRef = useRef(getTermKey(DEFAULT_TERM));
  const workspaceRef = useRef(null);
  const courseModalRef = useRef(null);
  const resizePointerIdRef = useRef(null);
  const [coursePaneWidth, setCoursePaneWidth] = useState(DEFAULT_COURSE_PANE_WIDTH);
  const [workspaceWidth, setWorkspaceWidth] = useState(DESKTOP_LAYOUT_BREAKPOINT);
  const [isResizingCoursePane, setIsResizingCoursePane] = useState(false);

  const checkForAppUpdate = useCallback(async () => {
    if (typeof window === 'undefined' || !navigator.onLine) return null;

    setIsCheckingAppVersion(true);
    setAppVersionCheckError(null);
    try {
      const response = await fetch(appVersionUrl(), {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!response.ok) throw new Error(`版本資訊載入失敗（HTTP ${response.status}）`);
      const deployment = normalizeDeploymentVersion(await response.json());
      if (!deployment) throw new Error('版本資訊格式無效。');
      setLatestAppDeployment(deployment);

      // Prompt the browser to inspect sw.js as soon as a newer manifest is
      // discovered; the worker itself uses a different cache key per deploy.
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration()
          .then((registration) => registration?.update())
          .catch(() => {});
      }
      return deployment;
    } catch (error) {
      setAppVersionCheckError(error.message || '無法檢查版本。');
      return null;
    } finally {
      setIsCheckingAppVersion(false);
    }
  }, []);

  const applyAppUpdate = useCallback(async () => {
    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration();
        await registration?.update();
        registration?.waiting?.postMessage({ type: 'SKIP_WAITING' });
      }
    } catch (error) {
      console.warn('Failed to activate application update:', error);
    }
    window.location.reload();
  }, []);

  useEffect(() => {
    checkForAppUpdate();
    const intervalId = window.setInterval(checkForAppUpdate, 5 * 60 * 1000);
    const checkWhenVisible = () => {
      if (document.visibilityState === 'visible') checkForAppUpdate();
    };
    window.addEventListener('online', checkForAppUpdate);
    document.addEventListener('visibilitychange', checkWhenVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', checkForAppUpdate);
      document.removeEventListener('visibilitychange', checkWhenVisible);
    };
  }, [checkForAppUpdate]);

  const isAppUpdateAvailable = isNewerDeployment(currentAppBuildNumber, latestAppDeployment);

  useEffect(() => () => {
    addFireworkTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
  }, []);

  useEffect(() => {
    try {
      if (hideNoticeOnStartup) {
        localStorage.setItem(noticePreferenceStorageKey, 'true');
      } else {
        localStorage.removeItem(noticePreferenceStorageKey);
      }
    } catch {
      // Storage can be unavailable in privacy-restricted browser contexts.
    }
  }, [hideNoticeOnStartup, noticePreferenceStorageKey]);

  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return undefined;

    const keepPanesInBounds = () => {
      const containerWidth = workspace.getBoundingClientRect().width;
      setWorkspaceWidth(containerWidth);
      if (containerWidth < DESKTOP_LAYOUT_BREAKPOINT) return;
      setCoursePaneWidth((current) => clampCoursePaneWidth(current, containerWidth));
    };

    keepPanesInBounds();

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(keepPanesInBounds);
      observer.observe(workspace);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', keepPanesInBounds);
    return () => window.removeEventListener('resize', keepPanesInBounds);
  }, []);

  useEffect(() => {
    if (!isResizingCoursePane) return undefined;

    const previousUserSelect = document.body.style.userSelect;
    const previousCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    return () => {
      document.body.style.userSelect = previousUserSelect;
      document.body.style.cursor = previousCursor;
    };
  }, [isResizingCoursePane]);

  useEffect(() => {
    if (!activeModalCourse) return undefined;

    const previouslyFocused = document.activeElement;
    const modal = courseModalRef.current;
    if (!modal) return undefined;

    const focusableSelector = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusFrame = window.requestAnimationFrame(() => {
      modal.querySelector(focusableSelector)?.focus();
    });

    const handleModalKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setActiveModalCourse(null);
        return;
      }
      if (event.key !== 'Tab') return;

      const focusableElements = Array.from(modal.querySelectorAll(focusableSelector));
      if (focusableElements.length === 0) {
        event.preventDefault();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      const activeElement = document.activeElement;
      if (event.shiftKey && (activeElement === firstElement || !modal.contains(activeElement))) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener('keydown', handleModalKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handleModalKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [activeModalCourse]);

  const resizeCoursePaneAt = useCallback((clientX) => {
    const bounds = workspaceRef.current?.getBoundingClientRect();
    if (!bounds) return;
    setCoursePaneWidth(clampCoursePaneWidth(clientX - bounds.left, bounds.width));
  }, []);

  const handleDividerPointerDown = (event) => {
    if ((event.pointerType && event.pointerType !== 'mouse') || event.button !== 0) return;
    event.preventDefault();
    resizePointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsResizingCoursePane(true);
    resizeCoursePaneAt(event.clientX);
  };

  const handleDividerPointerMove = (event) => {
    if (resizePointerIdRef.current !== event.pointerId) return;
    event.preventDefault();
    resizeCoursePaneAt(event.clientX);
  };

  const stopCoursePaneResize = (event) => {
    if (resizePointerIdRef.current !== event.pointerId) return;
    resizePointerIdRef.current = null;
    setIsResizingCoursePane(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleDividerLostPointerCapture = (event) => {
    if (resizePointerIdRef.current !== event.pointerId) return;
    resizePointerIdRef.current = null;
    setIsResizingCoursePane(false);
  };

  const handleDividerKeyDown = (event) => {
    const containerWidth = workspaceRef.current?.getBoundingClientRect().width;
    if (!containerWidth) return;

    const step = event.shiftKey ? 40 : 16;
    let requestedWidth = null;
    if (event.key === 'ArrowLeft') requestedWidth = coursePaneWidth - step;
    if (event.key === 'ArrowRight') requestedWidth = coursePaneWidth + step;
    if (event.key === 'Home') requestedWidth = MIN_COURSE_PANE_WIDTH;
    if (event.key === 'End') requestedWidth = Number.MAX_SAFE_INTEGER;
    if (requestedWidth === null) return;

    event.preventDefault();
    setCoursePaneWidth(clampCoursePaneWidth(requestedWidth, containerWidth));
  };

  const resetCoursePaneWidth = () => {
    const containerWidth = workspaceRef.current?.getBoundingClientRect().width;
    setCoursePaneWidth(clampCoursePaneWidth(DEFAULT_COURSE_PANE_WIDTH, containerWidth));
  };

  // 允許衝堂開關
  const [allowConflict, setAllowConflict] = useState(() => {
    try {
      return localStorage.getItem(allowConflictStorageKey) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    localStorage.setItem(allowConflictStorageKey, String(allowConflict));
  }, [allowConflict, allowConflictStorageKey]);

  const toggleAllowConflict = () => {
    setAllowConflict((current) => {
      const next = !current;
      toast(next ? '已開啟允許衝堂功能' : '已關閉允許衝堂', {
        icon: next
          ? <Zap size={18} className="text-[#C4820A]" />
          : <CircleSlash size={18} className="text-[#8B7B6B]" />,
        ...toastStyle
      });
      return next;
    });
  };

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // 每一學期使用獨立的工作表工作區。既有資料只遷移到 115-1，避免歷史資料混入目前課表。
  const [guestScheduleState, setGuestScheduleState] = useState(() => {
    if (scheduleController) return loadTermScheduleState().state;
    try {
      return loadTermScheduleState({
        storedValue: localStorage.getItem(termSchedulesStorageKey),
        // The test route intentionally has its own blank workspace instead of
        // migrating a visitor's production schedule into the review build.
        legacySheetsValue: storageNamespace ? null : localStorage.getItem(LEGACY_SHEETS_STORAGE_KEY),
        legacyScheduleValue: storageNamespace ? null : localStorage.getItem(LEGACY_SCHEDULE_STORAGE_KEY),
      }).state;
    } catch {
      return loadTermScheduleState().state;
    }
  });
  const termScheduleState = scheduleController?.state ?? guestScheduleState;
  const setTermScheduleState = scheduleController?.setState ?? setGuestScheduleState;

  const [editingSheetId, setEditingSheetId] = useState(null);
  const [editingName, setEditingName] = useState('');

  const timetableRef = useRef(null);

  // 保存依學期隔離的工作表至 localStorage，保留舊 key 作為回復來源而不再覆寫。
  useEffect(() => {
    if (scheduleController) return;
    try {
      localStorage.setItem(termSchedulesStorageKey, JSON.stringify(guestScheduleState));
    } catch (e) {
      console.error('Save term schedules failed:', e);
    }
  }, [guestScheduleState, scheduleController, termSchedulesStorageKey]);

  const activeWorkspace = useMemo(
    () => getWorkspace(termScheduleState, courseTerm),
    [termScheduleState, courseTerm],
  );
  const sheets = activeWorkspace.sheets;
  const activeSheetId = activeWorkspace.activeSheetId;

  const setSheets = (nextSheets) => {
    setTermScheduleState((previous) => updateWorkspace(previous, courseTerm, (workspace) => {
      const sheetsForTerm = typeof nextSheets === 'function'
        ? nextSheets(workspace.sheets)
        : nextSheets;
      const activeSheet = sheetsForTerm.find((sheet) => sheet.id === workspace.activeSheetId);
      return {
        sheets: sheetsForTerm,
        activeSheetId: activeSheet ? activeSheet.id : sheetsForTerm[0]?.id,
      };
    }));
  };

  const setActiveSheetId = (sheetId) => {
    setTermScheduleState((previous) => updateWorkspace(previous, courseTerm, (workspace) => ({
      ...workspace,
      activeSheetId: workspace.sheets.some((sheet) => sheet.id === sheetId)
        ? sheetId
        : workspace.activeSheetId,
    })));
  };

  // 目前使用中的工作表
  const activeSheet = useMemo(
    () => sheets.find(s => s.id === activeSheetId) || sheets[0] || { id: 'sheet-default', name: '主要課表', courses: [] },
    [sheets, activeSheetId],
  );
  const mySchedule = useMemo(() => activeSheet.courses || [], [activeSheet]);

  const updateCurrentSchedule = (newCourses) => {
    setSheets(prev => prev.map(s => {
      if (s.id === activeSheet.id) {
        return { ...s, courses: typeof newCourses === 'function' ? newCourses(s.courses) : newCourses };
      }
      return s;
    }));
  };

  // 讀取可使用的學期與網站預設學期；舊版工作區仍保留在 115-1。
  useEffect(() => {
    const controller = new AbortController();
    const loadJson = (file) => fetchCatalogFile(normalizedDataDirectory, file, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`無法載入 ${file}（HTTP ${response.status}）`);
        return response.json();
      });

    const loadTerms = async () => {
      let terms = [DEFAULT_TERM];
      try {
        const catalog = await loadJson('available_terms.json');
        if (Array.isArray(catalog?.terms)) {
          const validTerms = catalog.terms.filter(isValidTerm).map((term) => ({
            academicYear: String(term.academicYear),
            semester: String(term.semester),
          }));
          if (validTerms.length > 0) terms = validTerms;
        }
      } catch (error) {
        if (error.name !== 'AbortError') console.warn('Failed to load available terms; using fallback term.', error);
      }

      let configuredTerm = DEFAULT_TERM;
      try {
        const currentTerm = await loadJson('current_term.json');
        if (isValidTerm(currentTerm)) {
          configuredTerm = {
            academicYear: String(currentTerm.academicYear),
            semester: String(currentTerm.semester),
          };
        }
      } catch (error) {
        if (error.name !== 'AbortError') console.warn('Failed to load current term; using fallback term.', error);
      }

      if (controller.signal.aborted) return;
      if (!terms.some((term) => getTermKey(term) === getTermKey(configuredTerm))) {
        terms = [configuredTerm, ...terms];
      }
      setAvailableTerms(terms);
      setCourseTerm(configuredTerm);
    };

    loadTerms();
    return () => controller.abort();
  }, [normalizedDataDirectory]);

  // 載入目前選擇學期的課程資料與資料版本資訊。完整課綱在使用者匯出時才按需載入，避免首屏多下載 5MB 以上資料。
  useEffect(() => {
    const controller = new AbortController();
    const loadJson = (file) => fetchCatalogFile(normalizedDataDirectory, file, { signal: controller.signal })
      .then(r => {
        if (!r.ok) throw new Error(`無法載入 ${file}（HTTP ${r.status}）`);
        return r.json();
      });

    const loadCourseData = async () => {
      setLoading(true);
      setAllCourses([]);
      setDepartments([]);
      setCourseDetailsMap({});
      setCourseDataMeta(null);
      setCourseChanges(null);
      courseDetailsPromiseRef.current = null;
      courseTermKeyRef.current = getTermKey(courseTerm);

      loadJson(termFileName('courses', courseTerm))
        .then(data => {
          if (!Array.isArray(data)) throw new Error('課程資料格式錯誤');
          setAllCourses(data);
          const deptMap = new Map();
          data.forEach(c => {
            if (c.dept_name_s && !deptMap.has(c.dept_no)) {
              deptMap.set(c.dept_no, c.dept_name_s);
            }
          });
          const depts = Array.from(deptMap.entries())
            .map(([no, name]) => ({ dept_no: no, dept_name_s: name }))
            .sort((a, b) => a.dept_no.localeCompare(b.dept_no));
          setDepartments(depts);
          setLoading(false);
        })
        .catch(err => {
          if (err.name === 'AbortError') return;
          console.error('Failed to load courses:', err);
          setLoading(false);
        });

      loadJson(termFileName('course_metadata', courseTerm)).then(setCourseDataMeta).catch(err => {
        if (err.name !== 'AbortError') console.warn('Failed to load course metadata:', err);
      });
      loadJson(termFileName('course_changes', courseTerm)).then(setCourseChanges).catch(err => {
        if (err.name !== 'AbortError') console.warn('Failed to load course changes:', err);
      });
    };

    loadCourseData();

    return () => controller.abort();
  }, [courseTerm, normalizedDataDirectory]);

  const loadCourseDetails = async () => {
    if (Object.keys(courseDetailsMap).length > 0) return courseDetailsMap;
    if (courseDetailsPromiseRef.current) return courseDetailsPromiseRef.current;

    const requestTermKey = getTermKey(courseTerm);
    courseDetailsPromiseRef.current = fetchCatalogFile(normalizedCourseDetailsDirectory, termFileName('allCourseDetails', courseTerm))
      .then(r => {
        if (!r.ok) throw new Error(`無法載入課綱資料（HTTP ${r.status}）`);
        return r.json();
      })
      .then(details => {
        if (!details || Array.isArray(details)) throw new Error('課綱資料格式錯誤');
        if (courseTermKeyRef.current !== requestTermKey) return {};
        setCourseDetailsMap(details);
        return details;
      })
      .finally(() => {
        courseDetailsPromiseRef.current = null;
      });
    return courseDetailsPromiseRef.current;
  };

  const syllabusLink = (baseId, classCode) => getSyllabusLink(baseId, classCode, courseTerm.academicYear, courseTerm.semester);

  // 檢查 URL 中的共享課表 Hash (支援 #s= 超極簡格式 與 #share= 完整格式)
  useEffect(() => {
    const checkShareHash = () => {
      const hash = window.location.hash;
      const sharedTermMatch = hash.match(/(?:#|&)t=(\d{3})-([1-3])(?:&|$)/);
      const sharedTerm = sharedTermMatch
        ? { academicYear: sharedTermMatch[1], semester: sharedTermMatch[2] }
        : courseTerm;

      if (sharedTermMatch && getTermKey(sharedTerm) !== getTermKey(courseTerm)) {
        if (!availableTerms.some((term) => getTermKey(term) === getTermKey(sharedTerm))) {
          toast.error(`此分享連結需要 ${getTermKey(sharedTerm)} 課程資料，目前無法開啟。`, toastStyle);
          return;
        }
        setCourseTerm(sharedTerm);
        return;
      }
      
      // 1. 新版超極簡格式 (#t=學期&s=...)
      const sMatch = hash.match(/(?:#|&)s=([^&]+)/);
      if (sMatch && sMatch[1]) {
        try {
          const compactStr = sMatch[1];
          const sheetParts = compactStr.split('|');
          const restored = sheetParts.map((part, sIdx) => {
            const [rawName, rawKeys] = part.split('~');
            const sheetName = decodeURIComponent(rawName || `課表 ${sIdx + 1}`);
            const keys = (rawKeys || '').split(',').filter(Boolean);

            const courses = keys.map((key, cIdx) => {
              const [baseId, classCode = 'A'] = key.split('_');
              const found = allCourses.find(c => 
                (c.cos_id === baseId || c.baseId === baseId) && 
                (c.cos_class === classCode || c.classCode === classCode)
              );
              const colorClass = COLOR_PALETTE[cIdx % COLOR_PALETTE.length];

              if (found) {
                const parsedTimes = getParsedTimeCodes(found);
                const roomsMap = {};
                if (Array.isArray(found.times)) {
                  found.times.forEach(t => {
                    if (typeof t === 'object' && t !== null && t.schd_time) {
                      roomsMap[parseInt(t.schd_time, 10)] = t.room_id || '地點未定';
                    }
                  });
                }
                const typeInfo = getCourseTypeInfo(found);
                return {
                  id: `${baseId}_${classCode}`,
                  baseId,
                  classCode,
                  name: getCourseName(found),
                  teacher: found.teacher_name || found.teacher || '教師未定',
                  credits: Number(found.credit || found.credits || 0),
                  type: typeInfo.label,
                  deptName: found.dept_name_s || '',
                  term: getTermKey(sharedTerm),
                  times: parsedTimes,
                  roomsMap,
                  colorClass
                };
              } else {
                return {
                  id: `${baseId}_${classCode}`,
                  baseId,
                  classCode,
                  name: baseId,
                  teacher: '教師未定',
                  credits: 0,
                  type: '選修',
                  deptName: '',
                  term: getTermKey(sharedTerm),
                  times: [],
                  roomsMap: {},
                  colorClass
                };
              }
            });

            return {
              id: `sheet-synced-${Date.now()}-${sIdx}`,
              name: sheetName,
              courses
            };
          });

          setIncomingShareData(restored);
          setIncomingShareTerm(getTermKey(sharedTerm));
          return;
        } catch (e) {
          console.error('Failed to parse compact schedule share:', e);
        }
      }

      // 2. 舊版相容格式 (#share=...)
      const match = hash.match(/(?:#|&)share=([^&]+)/);
      if (match && match[1]) {
        try {
          const decompressed = LZString.decompressFromEncodedURIComponent(match[1]);
          if (decompressed) {
            const data = JSON.parse(decompressed);
            setIncomingShareData(data);
            setIncomingShareTerm(getTermKey(sharedTerm));
          }
        } catch (e) {
          console.error('Failed to decode shared schedule:', e);
        }
      }
    };

    if (allCourses.length > 0) {
      checkShareHash();
    }
    window.addEventListener('hashchange', checkShareHash);
    return () => window.removeEventListener('hashchange', checkShareHash);
  }, [allCourses, availableTerms, courseTerm]);

  // 處理接收到的分享課表
  const handleSyncOverwrite = () => {
    if (!incomingShareData) return;
    if (incomingShareTerm && incomingShareTerm !== getTermKey(courseTerm)) {
      toast.error(`分享課表屬於 ${incomingShareTerm}，不能覆蓋目前的 ${getTermKey(courseTerm)} 課表。`, toastStyle);
      return;
    }
    let newSheets = [];
    if (Array.isArray(incomingShareData) && incomingShareData.length > 0 && incomingShareData[0].courses !== undefined) {
      newSheets = incomingShareData;
    } else {
      newSheets = [{ id: 'sheet-shared-' + Date.now(), name: '分享的課表', courses: Array.isArray(incomingShareData) ? incomingShareData : [] }];
    }
    setSheets(newSheets);
    setActiveSheetId(newSheets[0].id);
    setIncomingShareData(null);
    setIncomingShareTerm(null);
    window.history.replaceState(null, '', window.location.pathname);
    toast.success('已成功覆蓋並載入分享的課表！', toastStyle);
  };

  const handleSyncMerge = () => {
    if (!incomingShareData) return;
    if (incomingShareTerm && incomingShareTerm !== getTermKey(courseTerm)) {
      toast.error(`分享課表屬於 ${incomingShareTerm}，不能合併至目前的 ${getTermKey(courseTerm)} 課表。`, toastStyle);
      return;
    }
    let incomingSheets = [];
    if (Array.isArray(incomingShareData) && incomingShareData.length > 0 && incomingShareData[0].courses !== undefined) {
      incomingSheets = incomingShareData.map((s, idx) => ({
        ...s,
        id: `sheet-imported-${Date.now()}-${idx}`,
        name: s.name ? `[同步] ${s.name}` : `[同步] 課表 ${idx + 1}`
      }));
    } else {
      incomingSheets = [{
        id: 'sheet-imported-' + Date.now(),
        name: `[同步] 課表 (${new Date().toLocaleDateString()})`,
        courses: Array.isArray(incomingShareData) ? incomingShareData : []
      }];
    }
    setSheets(prev => [...prev, ...incomingSheets]);
    setActiveSheetId(incomingSheets[0].id);
    setIncomingShareData(null);
    setIncomingShareTerm(null);
    window.history.replaceState(null, '', window.location.pathname);
    toast.success(`已將 ${incomingSheets.length} 個分享工作表合併加入！`, toastStyle);
  };

  const courseKey = (c) => `${c.baseId || c.cos_id}_${c.classCode || c.cos_class || 'A'}`;

  // 轉換時段代碼陣列為標準整數 [103, 104, ...]
  const getParsedTimeCodes = (course) => {
    if (!course.times) return [];
    return course.times.map(t => {
      if (typeof t === 'object' && t !== null) {
        return parseInt(t.schd_time, 10);
      }
      return parseInt(t, 10);
    }).filter(code => !isNaN(code) && code > 0);
  };

  // 整理已選課程佔用的時段代碼
  const selectedTimeSlots = useMemo(() => {
    const map = new Map();
    mySchedule.forEach(course => {
      const codes = getParsedTimeCodes(course);
      codes.forEach(code => {
        map.set(code, [...(map.get(code) || []), course]);
      });
    });
    return map;
  }, [mySchedule]);

  // 檢查目前課表是否存在任何衝堂課程（禁止匯出之判定條件）
  const hasCurrentConflicts = useMemo(() => {
    for (const courses of selectedTimeSlots.values()) {
      if (courses.length > 1) {
        return true;
      }
    }
    return false;
  }, [selectedTimeSlots]);

  // 取得目前衝堂的課程名稱清單
  const conflictCourseNames = useMemo(() => {
    const set = new Set();
    for (const courses of selectedTimeSlots.values()) {
      if (courses.length > 1) {
        courses.forEach(c => set.add(getCourseName(c)));
      }
    }
    return Array.from(set);
  }, [selectedTimeSlots]);

  // 檢查衝堂
  const checkConflicts = (course) => {
    const codes = getParsedTimeCodes(course);
    return codes.flatMap(code => {
      return (selectedTimeSlots.get(code) || [])
        .filter(ex => courseKey(ex) !== courseKey(course))
        .map(ex => ({ timeCode: code, course: ex }));
    });
  };

  // 加入課程
  const addCourse = (course) => {
    const key = courseKey(course);
    if (mySchedule.some(c => courseKey(c) === key)) {
      toast.error('此課程已在您的課表中', toastStyle);
      return false;
    }
    const conflicts = checkConflicts(course);
    if (conflicts.length > 0 && !allowConflict) {
      toast.error(`加選失敗！與【${getCourseName(conflicts[0].course)}】衝堂 (可開啟允許衝堂)`, toastStyle);
      return false;
    }
    const colorClass = COLOR_PALETTE[mySchedule.length % COLOR_PALETTE.length];
    
    const parsedTimes = getParsedTimeCodes(course);
    const roomsMap = {};
    if (Array.isArray(course.times)) {
      course.times.forEach(t => {
        if (typeof t === 'object' && t !== null && t.schd_time) {
          roomsMap[parseInt(t.schd_time, 10)] = t.room_id || '地點未定';
        }
      });
    }

    const typeInfo = getCourseTypeInfo(course);
    const newCourse = {
      id: key,
      baseId: course.cos_id || course.baseId,
      classCode: course.cos_class || course.classCode || 'A',
      name: getCourseName(course),
      teacher: course.teacher_name || course.teacher || '教師未定',
      credits: Number(course.credit || course.credits || 0),
      type: typeInfo.label,
      deptName: course.dept_name_s || '',
      term: getTermKey(courseTerm),
      times: parsedTimes,
      roomsMap: course.roomsMap || roomsMap,
      colorClass
    };

    updateCurrentSchedule(prev => [...prev, newCourse]);
    if (isNationalDefenseCourse(newCourse)) {
      setActiveModalCourse(newCourse);
    }
    if (conflicts.length > 0) {
      toast(`已排入衝堂課程【${getCourseName(course)}】`, {
        icon: <AlertTriangle size={18} className="text-[#C4820A]" />,
        ...toastStyle
      });
    } else {
      toast.success(`已將【${getCourseName(course)}】排入課表`, toastStyle);
    }
    return true;
  };

  const showAddCourseFirework = (position) => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const firework = {
      id: `course-add-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      x: position.x,
      y: position.y,
    };

    setAddFireworks((current) => [...current, firework].slice(-4));
    const timerId = window.setTimeout(() => {
      setAddFireworks((current) => current.filter((item) => item.id !== firework.id));
      addFireworkTimersRef.current.delete(timerId);
    }, 780);
    addFireworkTimersRef.current.add(timerId);
  };

  const handleAddCourse = (course, event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (addCourse(course)) {
      showAddCourseFirework({
        x: Math.round(rect.left + (rect.width / 2)),
        y: Math.round(rect.top + (rect.height / 2)),
      });
    }
  };

  // 移除課程
  const removeCourse = (course) => {
    const key = courseKey(course);
    updateCurrentSchedule(prev => prev.filter(c => courseKey(c) !== key));
    if (activeModalCourse && courseKey(activeModalCourse) === key) {
      setActiveModalCourse(null);
    }
    toast.success(`已將【${getCourseName(course)}】移出課表`, toastStyle);
  };

  // 清空課表
  const clearSchedule = () => {
    if (window.confirm(`確定要清空【${activeSheet.name}】中的所有課程嗎？`)) {
      updateCurrentSchedule([]);
      setActiveModalCourse(null);
      toast.success('課表已清空', toastStyle);
    }
  };

  // --- 工作表管理操作 ---
  const addNewSheet = () => {
    const newId = 'sheet-' + Date.now();
    const newSheet = {
      id: newId,
      name: `課表 ${sheets.length + 1}`,
      courses: []
    };
    setSheets(prev => [...prev, newSheet]);
    setActiveSheetId(newId);
    toast.success(`已新增工作表【${newSheet.name}】`, toastStyle);
  };

  const duplicateCurrentSheet = () => {
    const newId = 'sheet-' + Date.now();
    const newSheet = {
      id: newId,
      name: `${activeSheet.name} (複製)`,
      courses: JSON.parse(JSON.stringify(activeSheet.courses || []))
    };
    setSheets(prev => [...prev, newSheet]);
    setActiveSheetId(newId);
    toast.success(`已複製工作表【${newSheet.name}】`, toastStyle);
  };

  const deleteSheet = (sheetId, e) => {
    if (e) e.stopPropagation();
    if (sheets.length <= 1) {
      toast.error('至少需保留一個課表工作表', toastStyle);
      return;
    }
    const target = sheets.find(s => s.id === sheetId);
    if (window.confirm(`確定要刪除工作表【${target?.name}】嗎？`)) {
      const filtered = sheets.filter(s => s.id !== sheetId);
      setSheets(filtered);
      if (activeSheetId === sheetId) {
        setActiveSheetId(filtered[0].id);
      }
      toast.success('工作表已刪除', toastStyle);
    }
  };

  const startRename = (sheet, e) => {
    if (e) e.stopPropagation();
    setEditingSheetId(sheet.id);
    setEditingName(sheet.name);
  };

  const saveRename = () => {
    if (!editingName.trim()) return;
    setSheets(prev => prev.map(s => s.id === editingSheetId ? { ...s, name: editingName.trim() } : s));
    setEditingSheetId(null);
  };

  const validateIncomingTerm = (term, courses = []) => {
    const currentTermKey = getTermKey(courseTerm);
    if (isValidTerm(term) && getTermKey(term) !== currentTermKey) {
      toast.error(`這份課表屬於 ${getTermKey(term)}，不能匯入目前的 ${currentTermKey} 工作區。`, toastStyle);
      return false;
    }

    const taggedTerms = new Set(courses.map((course) => course?.term).filter(Boolean));
    if (taggedTerms.size > 1 || (taggedTerms.size === 1 && !taggedTerms.has(currentTermKey))) {
      toast.error(`課程資料的學期與目前 ${currentTermKey} 工作區不一致，已停止匯入。`, toastStyle);
      return false;
    }
    return true;
  };

  // --- 匯出功能 ---
  const exportJSON = () => {
    if (hasCurrentConflicts) {
      toast.error(`課表上有衝堂之課程（${conflictCourseNames.join('、')}），禁止匯出資料！請先移出衝堂課程。`, { duration: 5000, ...toastStyle });
      return;
    }
    const backup = createScheduleBackup(sheets, {
      academicYear: courseDataMeta?.academicYear || courseTerm.academicYear,
      semester: courseDataMeta?.semester || courseTerm.semester,
    });
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backup, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute("href", dataStr);
    dlAnchor.setAttribute("download", `YZU_${courseDataMeta?.academicYear || courseTerm.academicYear}-${courseDataMeta?.semester || courseTerm.semester}_課表備份.json`);
    dlAnchor.click();
    toast.success('已匯出完整課表 JSON 資料', toastStyle);
  };

  const handleImportContent = (content) => {
    try {
      if (!content || typeof content !== 'string') {
        toast.error('未讀取到有效的課表內容', toastStyle);
        return false;
      }
      if (content.length > MAX_BACKUP_BYTES) {
        toast.error('備份檔案過大，請使用較小的課表備份。', toastStyle);
        return false;
      }
      // 1. PDF 內嵌資料辨識
      const startMarker = "###YZU_SCHEDULE_DATA###";
      const endMarker = "###YZU_SCHEDULE_DATA_END###";
      const startIndex = content.lastIndexOf(startMarker);
      const endIndex = content.lastIndexOf(endMarker);

      if (startIndex !== -1 && endIndex !== -1 && startIndex < endIndex) {
        const jsonStr = content.substring(startIndex + startMarker.length, endIndex).trim();
        const data = JSON.parse(jsonStr);
        if (Array.isArray(data)) {
          if (!validateIncomingTerm(null, data)) return false;
          updateCurrentSchedule(data);
          toast.success(`成功從 PDF 匯入 ${data.length} 門課程！`, toastStyle);
          return true;
        }
        const importedPdf = parseScheduleBackup(data);
        const pdfCourses = importedPdf.sheets.flatMap((sheet) => sheet.courses || []);
        if (!validateIncomingTerm({ academicYear: importedPdf.academicYear, semester: importedPdf.semester }, pdfCourses)) {
          return false;
        }
        if (importedPdf.sheets.length === 0) {
          toast.error('PDF 中沒有可匯入的工作表', toastStyle);
          return false;
        }
        setSheets(importedPdf.sheets);
        setActiveSheetId(importedPdf.sheets[0].id);
        toast.success(`成功從 PDF 匯入 ${importedPdf.sheets.length} 個工作表！`, toastStyle);
        return true;
      }

      // 2. 直接 JSON 格式解析
      const data = JSON.parse(content.trim());
      if (data?.format === WORKSPACE_BACKUP_FORMAT) {
        const imported = validateWorkspaceState(data);
        setTermScheduleState((previous) => mergeWorkspaceBackup(previous, imported));
        toast.success(`已帶入 ${Object.keys(imported.workspaces).length} 個學期的工作表。`, toastStyle);
        return true;
      }
      const isSingleScheduleArray = Array.isArray(data) && (data.length === 0 || data[0]?.courses === undefined);
      const imported = parseScheduleBackup(data);
      const importedCourses = imported.sheets.flatMap((sheet) => sheet.courses || []);
      if (!validateIncomingTerm({ academicYear: imported.academicYear, semester: imported.semester }, importedCourses)) {
        return false;
      }
      if (isSingleScheduleArray) {
        const courses = imported.sheets[0]?.courses || [];
        updateCurrentSchedule(courses);
        toast.success(`成功匯入 ${courses.length} 門課程！`, toastStyle);
        return true;
      }

      if (imported.sheets.length === 0) {
        toast.error('備份中沒有可匯入的工作表', toastStyle);
        return false;
      }
      setSheets(imported.sheets);
      setActiveSheetId(imported.sheets[0].id);
      toast.success(`成功匯入 ${imported.sheets.length} 個工作表！`, toastStyle);
      return true;
    } catch {
      toast.error('解析檔案失敗，請確認是否為本系統匯出之 JSON 或 PDF 檔案', toastStyle);
      return false;
    }
  };

  const handleImportFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) {
      toast.error('備份檔案過大，請使用較小的課表備份。', toastStyle);
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target.result;
      handleImportContent(content);
    };
    reader.readAsText(file);
    e.target.value = null;
  };

  const exportPNG = async () => {
    if (!mySchedule.length) {
      toast.error('目前課表無任何課程可匯出圖片', toastStyle);
      return;
    }
    if (hasCurrentConflicts) {
      toast.error(`課表上有衝堂之課程（${conflictCourseNames.join('、')}），禁止匯出課表！請先移出衝堂課程。`, { duration: 5000, ...toastStyle });
      return;
    }
    const toastId = toast.loading('正在產生高畫質課表圖片...', toastStyle);
    
    const p1El = document.getElementById('export-page-1');
    if (!p1El) {
      toast.error('找不到課表樣板', { id: toastId, ...toastStyle });
      return;
    }

    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position: fixed; top: 0; left: -99999px; width: 1300px; height: 1400px; border: 0; visibility: hidden; pointer-events: none; z-index: -9999;';
    document.body.appendChild(iframe);

    try {
      const { default: html2canvas } = await import('html2canvas');
      const doc = iframe.contentWindow.document;
      doc.open();
      const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]')).map(el => el.outerHTML).join('\n');
      doc.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <link rel="preconnect" href="https://fonts.googleapis.com">
            <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
            <link href="https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@400;500;600;700;900&display=swap" rel="stylesheet">
            ${styles}
          </head>
          <body style="margin: 0; padding: 0; background: #FAF8F5; font-family: 'Noto Serif TC', serif; width: 1300px;">
            <div id="sandbox-target"></div>
          </body>
        </html>
      `);
      doc.close();
      await doc.fonts.ready;

      const sandbox = doc.getElementById('sandbox-target');
      sandbox.appendChild(p1El.cloneNode(true));

      const canvas = await html2canvas(sandbox.firstElementChild, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#FAF8F5',
        logging: false,
        windowWidth: 1300
      });

      const link = document.createElement('a');
      link.download = `YZU_${getTermKey(courseTerm)}_${activeSheet.name || '課表'}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
      toast.success('課表圖片匯出成功！', { id: toastId, ...toastStyle });
    } catch (err) {
      console.error(err);
      toast.error('圖片匯出失敗', { id: toastId, ...toastStyle });
    } finally {
      if (iframe.parentNode) {
        document.body.removeChild(iframe);
      }
    }
  };

  // 匯出 PDF（支援完整大綱版與秒速精簡版）
  const exportPDF = async (includeSyllabi = true) => {
    if (!mySchedule.length) {
      toast.error('目前課表無任何課程可匯出 PDF', toastStyle);
      return;
    }
    if (hasCurrentConflicts) {
      toast.error(`課表上有衝堂之課程（${conflictCourseNames.join('、')}），禁止匯出課表！請先移出衝堂課程。`, { duration: 5000, ...toastStyle });
      return;
    }
    const toastId = toast.loading(includeSyllabi ? '正在產生完整 PDF（含各科課綱）...' : '正在產生精簡版 PDF...', toastStyle);

    if (includeSyllabi && Object.keys(courseDetailsMap).length === 0) {
      try {
        await loadCourseDetails();
        // 等待 React 將按需載入的課綱渲染至隱藏的匯出樣板。
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      } catch (err) {
        console.error(err);
        toast.error('完整課綱資料載入失敗，請確認網路後重試', { id: toastId, ...toastStyle });
        return;
      }
    }

    const p1El = document.getElementById('export-page-1');
    const p2El = document.getElementById('export-page-2');
    if (!p1El || !p2El) {
      toast.error('找不到課表樣板', { id: toastId, ...toastStyle });
      return;
    }

    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position: fixed; top: 0; left: -99999px; width: 1300px; height: 1400px; border: 0; visibility: hidden; pointer-events: none; z-index: -9999;';
    document.body.appendChild(iframe);

    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import('html2canvas'),
        import('jspdf'),
      ]);
      const doc = iframe.contentWindow.document;
      doc.open();
      const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]')).map(el => el.outerHTML).join('\n');
      doc.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <link rel="preconnect" href="https://fonts.googleapis.com">
            <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
            <link href="https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@400;500;600;700;900&display=swap" rel="stylesheet">
            ${styles}
          </head>
          <body style="margin: 0; padding: 0; background: #FAF8F5; font-family: 'Noto Serif TC', serif; width: 1300px;">
            <div id="sandbox-target"></div>
          </body>
        </html>
      `);
      doc.close();
      await doc.fonts.ready;

      const sandbox = doc.getElementById('sandbox-target');
      const pdf = new jsPDF('p', 'mm', 'a4');
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();

      // 將超出 A4 高度的匯出畫布切成連續頁，避免課程進度或清單被裁掉。
      const addCanvasPages = (canvas, imageType, quality, addPageBefore) => {
        const imageData = canvas.toDataURL(imageType, quality);
        const imageHeight = (canvas.height * pdfWidth) / canvas.width;
        const pageCount = Math.max(1, Math.ceil(imageHeight / pdfHeight));

        for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
          if (addPageBefore || pageIndex > 0) {
            pdf.addPage();
          }
          pdf.addImage(imageData, imageType, 0, -(pageIndex * pdfHeight), pdfWidth, imageHeight);
        }
      };

      // 1. Page 1: 課表網格 (Ultra-HD 2x 超高畫質)
      sandbox.innerHTML = '';
      sandbox.appendChild(p1El.cloneNode(true));
      const canvas1 = await html2canvas(sandbox.firstElementChild, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#FAF8F5',
        logging: false,
        windowWidth: 1300
      });
      addCanvasPages(canvas1, 'PNG', undefined, false);

      // 2. Page 2: 已選課程清單與純文字代碼 (Ultra-HD 2x 超高畫質)
      sandbox.innerHTML = '';
      sandbox.appendChild(p2El.cloneNode(true));
      const canvas2 = await html2canvas(sandbox.firstElementChild, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#FAF8F5',
        logging: false,
        windowWidth: 1300
      });
      addCanvasPages(canvas2, 'PNG', undefined, true);

      // 3. Page 3+: 課程大綱詳細頁（僅在完整版時匯出，高清晰 1.6x）
      if (includeSyllabi) {
        for (let i = 0; i < mySchedule.length; i++) {
          const detailEl = document.getElementById(`export-page-details-${i}`);
          if (detailEl) {
            try {
              sandbox.innerHTML = '';
              sandbox.appendChild(detailEl.cloneNode(true));
              const canvasDetail = await html2canvas(sandbox.firstElementChild, {
                scale: 1.6,
                useCORS: true,
                backgroundColor: '#FAF8F5',
                logging: false,
                windowWidth: 1300
              });
              addCanvasPages(canvasDetail, 'PNG', undefined, true);
            } catch (e) {
              console.warn(`Failed to capture details ${i}:`, e);
            }
          }
        }
      }

      // 內嵌 JSON Metadata（支援重新匯入還原）
      const pdfBlob = pdf.output('blob');
      const jsonString = JSON.stringify(createScheduleBackup([activeSheet], {
        academicYear: courseTerm.academicYear,
        semester: courseTerm.semester,
      }));
      const marker = "\n###YZU_SCHEDULE_DATA###\n";
      const endMarker = "\n###YZU_SCHEDULE_DATA_END###\n";
      const blobWithData = new Blob([pdfBlob, marker, jsonString, endMarker], { type: 'application/pdf' });

      const url = URL.createObjectURL(blobWithData);
      const link = document.createElement('a');
      link.href = url;
      link.download = `YZU_${getTermKey(courseTerm)}_${activeSheet.name || '課表'}${includeSyllabi ? '_完整課綱版' : ''}.pdf`;
      link.click();
      URL.revokeObjectURL(url);

      toast.success(includeSyllabi ? '完整 PDF 匯出成功！' : '精簡版 PDF 匯出成功！', { id: toastId, ...toastStyle });
    } catch (err) {
      console.error(err);
      toast.error('PDF 匯出失敗', { id: toastId, ...toastStyle });
    } finally {
      if (iframe.parentNode) {
        document.body.removeChild(iframe);
      }
    }
  };

  // 匯出行事曆 ICS
  const exportICS = () => {
    if (mySchedule.length === 0) {
      toast.error('目前課表無任何課程可匯出。', toastStyle);
      return;
    }
    if (hasCurrentConflicts) {
      toast.error(`課表上有衝堂之課程（${conflictCourseNames.join('、')}），禁止匯出行事曆！請先移出衝堂課程。`, { duration: 5000, ...toastStyle });
      return;
    }

    const timeMap = {
      1: { start: '081000', end: '090000' },
      2: { start: '091000', end: '100000' },
      3: { start: '101000', end: '110000' },
      4: { start: '111000', end: '120000' },
      5: { start: '121000', end: '130000' },
      6: { start: '131000', end: '140000' },
      7: { start: '141000', end: '150000' },
      8: { start: '151000', end: '160000' },
      9: { start: '161000', end: '170000' },
      10: { start: '171000', end: '180000' },
      11: { start: '183000', end: '192000' },
      12: { start: '193000', end: '202000' },
      13: { start: '203000', end: '212000' }
    };

    const today = new Date();
    const currentDay = today.getDay();

    let icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//YZU Class Schedule//ZH-TW',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:元智大學課表'
    ];

    mySchedule.forEach(course => {
      const times = getParsedTimeCodes(course);
      if (!times.length) return;

      const daySlots = {};
      times.forEach(t => {
        const d = Math.floor(t / 100);
        const s = t % 100;
        if (!daySlots[d]) daySlots[d] = [];
        daySlots[d].push(s);
      });

      Object.entries(daySlots).forEach(([dStr, slots]) => {
        const d = parseInt(dStr, 10);
        slots.sort((a, b) => a - b);
        
        const firstSlot = slots[0];
        const lastSlot = slots[slots.length - 1];
        if (!timeMap[firstSlot] || !timeMap[lastSlot]) return;

        let dayDiff = d - currentDay;
        if (dayDiff < 0) dayDiff += 7;
        const eventDate = new Date(today);
        eventDate.setDate(today.getDate() + dayDiff);
        
        const y = eventDate.getFullYear();
        const m = String(eventDate.getMonth() + 1).padStart(2, '0');
        const dt = String(eventDate.getDate()).padStart(2, '0');
        const dateStr = `${y}${m}${dt}`;

        const dtStart = `${dateStr}T${timeMap[firstSlot].start}`;
        const dtEnd = `${dateStr}T${timeMap[lastSlot].end}`;
        const uid = `${getTermKey(courseTerm)}-${courseKey(course)}-${d}-${firstSlot}@yzu.edu.tw`;

        icsContent.push(
          'BEGIN:VEVENT',
          `UID:${uid}`,
          `DTSTAMP:${dateStr}T000000Z`,
          `DTSTART;TZID=Asia/Taipei:${dtStart}`,
          `DTEND;TZID=Asia/Taipei:${dtEnd}`,
          'RRULE:FREQ=WEEKLY;COUNT=18',
          `SUMMARY:${course.name}`,
          `DESCRIPTION:學期: ${getTermKey(courseTerm)}\\n授課教師: ${course.teacher}\\n課號: ${course.baseId} (${course.classCode})\\n學分: ${course.credits}`,
          'STATUS:CONFIRMED',
          'END:VEVENT'
        );
      });
    });

    icsContent.push('END:VCALENDAR');
    const blob = new Blob([icsContent.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `YZU_${getTermKey(courseTerm)}_${activeSheet.name || '課表'}.ics`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success('行事曆 (.ics) 匯出成功！', toastStyle);
  };

  // 生成超精簡共享 URL（僅保留課號-班別，字串長度縮減90%，QR Code 顆粒超大超好掃）
  const generateShareUrl = () => {
    try {
      const parts = sheets.map(s => {
        const keys = (s.courses || []).map(c => {
          const bId = c.baseId || c.cos_id || c.id?.split('_')[0];
          const cCode = c.classCode || c.cos_class || c.id?.split('_')[1] || 'A';
          return `${bId}_${cCode}`;
        });
        return `${encodeURIComponent(s.name)}~${keys.join(',')}`;
      });
      const compactStr = parts.join('|');
      return `${window.location.origin}${window.location.pathname}#t=${getTermKey(courseTerm)}&s=${compactStr}`;
    } catch {
      return window.location.href;
    }
  };

  // 篩選課程清單
  const filteredCourses = useMemo(() => {
    return allCourses.filter(c => {
      if (selectedDept !== 'ALL' && c.dept_no !== selectedDept) return false;
      if (selectedGrade !== 'ALL' && String(c.degree) !== String(selectedGrade)) return false;
      if (selectedType !== 'ALL') {
        const tInfo = getCourseTypeInfo(c);
        if (tInfo.label !== selectedType) return false;
      }
      if (search) {
        const q = search.toLowerCase();
        const name = getCourseName(c).toLowerCase();
        const teacher = (c.teacher_name || '').toLowerCase();
        const id = (c.cos_id || '').toLowerCase();
        if (!name.includes(q) && !teacher.includes(q) && !id.includes(q)) return false;
      }
      return true;
    });
  }, [allCourses, selectedDept, selectedGrade, selectedType, search]);

  const totalCredits = mySchedule.reduce((sum, c) => sum + Number(c.credit || c.credits || 0), 0);

  // 取得未排定時段課程
  const unscheduledCourses = mySchedule.filter(c => {
    const codes = getParsedTimeCodes(c);
    return codes.length === 0;
  });

  // 動態偵測是否有排入週六課程（預設無週六欄，加入週六課時自動擴展顯示週六）
  const hasSaturday = useMemo(() => {
    return mySchedule.some(course => {
      const codes = getParsedTimeCodes(course);
      return codes.some(t => Math.floor(t / 100) === 6 || String(t).startsWith('6'));
    });
  }, [mySchedule]);

  const activeDays = useMemo(() => {
    return hasSaturday ? ['一', '二', '三', '四', '五', '六'] : ['一', '二', '三', '四', '五'];
  }, [hasSaturday]);

  const registrationInfo = getRegistrationInfo(courseTerm);
  const priorityReview = registrationInfo?.events.find((event) => event.id === 'priority-review');
  const isPriorityReviewPending = priorityReview && registrationEventStatus(priorityReview) !== 'ended';

  return (
    <>
      <Toaster position="top-center" toastOptions={{ duration: 2500 }} />
      <AddCourseFireworks fireworks={addFireworks} />
      
      {/* 注意事項與系統聲明公告彈窗（依使用者的本機偏好決定是否自動開啟） */}
      <NoticeModal 
        isOpen={showNoticeModal} 
        onClose={() => setShowNoticeModal(false)}
        term={courseTerm}
        doNotShowAgain={hideNoticeOnStartup}
        onDoNotShowAgainChange={setHideNoticeOnStartup}
      />

      {showDataStatus && (
        <DataStatusModal
          metadata={courseDataMeta}
          changes={courseChanges}
          isOnline={isOnline}
          currentAppVersion={currentAppVersion}
          latestAppDeployment={latestAppDeployment}
          isCheckingAppVersion={isCheckingAppVersion}
          appVersionCheckError={appVersionCheckError}
          isAppUpdateAvailable={isAppUpdateAvailable}
          onCheckAppVersion={checkForAppUpdate}
          onApplyAppUpdate={applyAppUpdate}
          onClose={() => setShowDataStatus(false)}
        />
      )}

      {/* 課表匯入與匯出彈窗 */}
      <ImportExportModal 
        isOpen={showImportExportModal}
        onClose={() => setShowImportExportModal(false)}
        hasConflicts={hasCurrentConflicts}
        conflictCourseNames={conflictCourseNames}
        courseCount={mySchedule.length}
        onExportPNG={exportPNG}
        onExportPDFSimple={() => exportPDF(false)}
        onExportPDFDetailed={() => exportPDF(true)}
        onExportICS={exportICS}
        onExportJSON={exportJSON}
        onImportFile={handleImportFile}
        onImportJsonText={handleImportContent}
      />

      <MobileToolsDrawer
        isOpen={showMobileTools}
        onClose={() => setShowMobileTools(false)}
        allowConflict={allowConflict}
        hasConflicts={hasCurrentConflicts}
        isOnline={isOnline}
        hasCourses={mySchedule.length > 0}
        onToggleConflict={toggleAllowConflict}
        onOpenQRCode={() => setShowQRModal(true)}
        onOpenDataStatus={() => setShowDataStatus(true)}
        onOpenImportExport={() => setShowImportExportModal(true)}
        onClear={clearSchedule}
      />

      {/* 共享 QR Code 彈窗 */}
      {showQRModal && (
        <QRCodeModal 
          shareUrl={generateShareUrl()} 
          onClose={() => setShowQRModal(false)}
          scheduleName={activeSheet.name}
          courseCount={mySchedule.length}
          totalCredits={totalCredits}
        />
      )}

      {/* 接收到外部分享課表時的確認彈窗 */}
      {incomingShareData && (
        <SyncImportModal 
          incomingData={incomingShareData}
          onOverwrite={handleSyncOverwrite}
          onMerge={handleSyncMerge}
          onCancel={() => {
            setIncomingShareData(null);
            window.history.replaceState(null, '', window.location.pathname);
          }}
        />
      )}

      {/* 隱藏但即時同步渲染的匯出樣板（零延遲，保證截圖與 PDF 快速成功） */}
      <div 
        id="export-live-container" 
        style={{ 
          position: 'absolute', 
          left: '-99999px', 
          top: 0, 
          width: '1300px', 
          pointerEvents: 'none',
          zIndex: -9999
        }}
      >
        <NewExportTemplate 
          mySchedule={mySchedule} 
          scheduleTitle={activeSheet.name} 
          courseDetailsMap={courseDetailsMap}
          academicTerm={courseTerm}
        />
      </div>

      <div className="bg-[#FAF8F5] text-[#3A352F] h-screen flex flex-col overflow-hidden tracking-wide font-serif">
        {accountTools}
        
        {/* Header 頂部導覽 */}
        <header className="bg-[#FAF8F5] text-[#3A352F] px-3 md:px-4 py-2.5 border-b border-[#EAE3D9] flex justify-between items-center shrink-0 relative z-[70] gap-2">
          <div className="flex items-center gap-2 md:gap-3">
            <h1 className="text-base md:text-xl font-bold flex items-center gap-1.5 md:gap-2">
              <IconLogo className="h-6 w-6 md:h-7 md:w-7 text-[#8B7B6B] shrink-0" />
              <span className="leading-tight md:leading-normal whitespace-nowrap">
                <span className="sm:hidden">元智排課</span>
                <span className="hidden sm:inline">元智大學 模擬排課系統</span>
                <span className="text-xs ml-2 bg-[#EAE3D9]/60 text-[#5C5346] px-2 py-0.5 rounded font-normal hidden sm:inline border border-[#D9CFC1]">
                  {courseDataMeta ? `${courseDataMeta.academicYear}-${courseDataMeta.semester} 全校版` : `${courseTerm.academicYear}-${courseTerm.semester} 資料載入中`}
                </span>
                {releaseLabel && (
                  <span className="text-xs ml-1.5 bg-[#FDF3D7] text-[#8A651C] px-2 py-0.5 rounded font-bold hidden sm:inline border border-[#E6C687]">
                    {releaseLabel}
                  </span>
                )}
              </span>
            </h1>

            {/* 學分統計 */}
            <div className="bg-[#EAE3D9]/50 px-2 py-1 md:px-3 md:py-1.5 rounded text-xs md:text-sm font-bold text-[#5C5346] border border-[#D9CFC1] whitespace-nowrap flex items-center gap-1.5">
              <span className="text-[10px] md:text-xs font-normal text-[#7A7268]">已選</span>
              <span>{totalCredits} 學分</span>
            </div>

            <label className="flex items-center gap-1.5 rounded border border-[#D9CFC1] bg-white px-2 py-1 text-xs text-[#5C5346]" title="每個學期有獨立課表，切換不會影響其他學期">
              <span className="hidden text-[#7A7268] sm:inline">學期</span>
              <select
                aria-label="選擇課程學期"
                value={getTermKey(courseTerm)}
                onChange={(event) => {
                  const nextTerm = availableTerms.find((term) => getTermKey(term) === event.target.value);
                  if (!nextTerm || getTermKey(nextTerm) === getTermKey(courseTerm)) return;
                  setCourseTerm(nextTerm);
                  setActiveModalCourse(null);
                  setEditingSheetId(null);
                }}
                className="max-w-20 bg-transparent font-bold outline-none sm:max-w-28"
              >
                {availableTerms.map((term) => (
                  <option key={getTermKey(term)} value={getTermKey(term)}>
                    {getTermKey(term)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* 桌面版右側操作按鈕區 */}
          <div className="hidden lg:flex gap-1.5 md:gap-2 items-center flex-wrap justify-end">
            {/* 允許衝堂開關 */}
            <button 
              onClick={toggleAllowConflict}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs md:text-sm border transition-all duration-300 ${
                allowConflict 
                  ? 'bg-[#EAE1C8] border-[#BFA875] text-[#5C481A] font-bold shadow-sm' 
                  : 'bg-transparent border-[#EAE3D9] text-[#7A7268] hover:bg-[#F9F7F1]'
              }`}
              title={allowConflict ? '點擊關閉允許衝堂' : '點擊開啟允許衝堂'}
            >
              {allowConflict ? <Zap size={15} className="text-[#8B7B6B]" /> : <ZapOff size={15} />}
              <span className="hidden sm:inline">允許衝堂</span>
            </button>

            {/* 分享 QR Code 按鈕 */}
            <button 
              onClick={() => setShowQRModal(true)}
              className="flex items-center gap-1.5 bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white p-1.5 md:px-3 md:py-1.5 rounded text-xs md:text-sm transition-colors duration-300"
              title="生成跨裝置同步 QR Code"
            >
              <QrCode size={16} /> <span className="hidden lg:inline">分享課表</span>
            </button>

            {/* 課程資料更新與異動 */}
            <button
              onClick={() => setShowDataStatus(true)}
              className={`flex items-center gap-1.5 bg-transparent border p-1.5 md:px-3 md:py-1.5 rounded text-xs md:text-sm transition-colors duration-300 ${
                isOnline
                  ? 'border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white'
                  : 'border-[#8A651C] text-[#8A651C] hover:bg-[#8A651C] hover:text-white'
              }`}
              title="查看課程資料更新與最近異動"
            >
              {isOnline ? <Database size={16} /> : <WifiOff size={16} />}
              <span className="hidden lg:inline">資料更新</span>
            </button>

            {/* 注意事項按鈕 */}
            <button 
              onClick={() => setShowNoticeModal(true)}
              className="flex items-center gap-1.5 bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white p-1.5 md:px-3 md:py-1.5 rounded text-xs md:text-sm transition-colors duration-300"
              title="查看選課時程、優選資格、規則與注意事項"
            >
              <Info size={16} /> <span className="hidden sm:inline">選課資訊</span>
            </button>

            {/* 匯入 / 匯出 整合彈窗按鈕 */}
            <button 
              onClick={() => setShowImportExportModal(true)}
              className={`flex items-center gap-1.5 bg-transparent border ${
                hasCurrentConflicts 
                  ? 'border-[#9C5A5A] text-[#9C5A5A] hover:bg-[#9C5A5A] hover:text-white' 
                  : 'border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white'
              } p-1.5 md:px-3 md:py-1.5 rounded text-xs md:text-sm transition-colors duration-300 cursor-pointer`}
              title={hasCurrentConflicts ? `課表內有衝堂課程（${conflictCourseNames.join('、')}），匯出已鎖定` : "匯入與匯出課表"}
            >
              {hasCurrentConflicts ? <AlertTriangle size={16} className="text-[#9C5A5A]" /> : <ArrowUpDown size={15} />}
              <span className="hidden sm:inline">匯入 / 匯出</span>
              {hasCurrentConflicts && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#9C5A5A] animate-pulse"></span>
              )}
            </button>

            {/* 桌面版清空按鈕 */}
            {mySchedule.length > 0 && (
              <button 
                onClick={clearSchedule} 
                className="hidden lg:flex items-center gap-1.5 bg-transparent border border-[#9C5A5A] text-[#9C5A5A] hover:bg-[#9C5A5A] hover:text-white p-1.5 md:px-3 md:py-1.5 rounded text-xs md:text-sm transition-colors duration-300"
                title="清空目前課表"
              >
                <Trash2 size={16} /> <span className="hidden md:inline">清空</span>
              </button>
            )}
          </div>

          {/* 手機版僅保留獨立注意事項與整合功能選單 */}
          <div className="flex lg:hidden items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowNoticeModal(true)}
              className="flex items-center justify-center rounded border border-[#8B7B6B] p-2 text-[#8B7B6B] transition-colors hover:bg-[#8B7B6B] hover:text-white"
              title="查看選課時程、優選資格、規則與注意事項"
              aria-label="選課資訊"
            >
              <Info size={16} />
              <span className="text-xs font-bold sm:hidden">選課</span>
              <span className="hidden text-sm font-bold sm:inline">選課資訊</span>
            </button>
            <button
              type="button"
              onClick={() => setShowMobileTools(true)}
              className={`relative flex items-center justify-center rounded border p-2 transition-colors ${
                hasCurrentConflicts
                  ? 'border-[#9C5A5A] text-[#9C5A5A] hover:bg-[#9C5A5A] hover:text-white'
                  : 'border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white'
              }`}
              title="開啟功能選單"
              aria-label="開啟功能選單"
              aria-expanded={showMobileTools}
            >
              <Menu size={18} />
              {hasCurrentConflicts && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#9C5A5A] ring-2 ring-[#FAF8F5]" />}
            </button>
          </div>
        </header>

        {registrationInfo && (
          <button
            type="button"
            onClick={() => setShowNoticeModal(true)}
            className="flex shrink-0 items-center justify-center gap-2 border-b border-[#D9CFC1] bg-[#EDE7DC] px-3 py-2 text-left text-[11px] text-[#5C5346] hover:bg-[#E6DECF] sm:text-xs"
          >
            <Info size={14} className="shrink-0" />
            <span><strong>115-2 選課資訊</strong>・{isPriorityReviewPending ? '優選資格疑義請於 115/11/05 前反映' : '選課時程／優選資格／抽籤與規則公告'}</span>
            <span className="shrink-0 font-bold">查看 →</span>
          </button>
        )}

        {isAppUpdateAvailable && (
          <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-[#E6C687] bg-[#FDF3D7] px-3 py-2 text-xs text-[#72571D]" role="status">
            <span>
              偵測到新版：目前 {currentAppVersion}，最新 {latestAppDeployment.version}（{formatAppVersionTime(latestAppDeployment.publishedAt)}）
            </span>
            <button
              type="button"
              onClick={applyAppUpdate}
              className="rounded-md bg-[#8A651C] px-2.5 py-1 font-bold text-white transition-colors hover:bg-[#72571D]"
            >
              立即更新
            </button>
          </div>
        )}

        {/* 多工作表 Sheet 頁籤列 */}
        <div className="bg-[#F2ECE4]/70 border-b border-[#EAE3D9] px-3 py-1 flex items-center gap-1.5 overflow-x-auto shrink-0 no-scrollbar">
          <div className="flex items-center gap-1">
            {sheets.map((sheet) => {
              const isActive = sheet.id === activeSheet.id;
              const isEditing = editingSheetId === sheet.id;

              return (
                <div
                  key={sheet.id}
                  onClick={() => setActiveSheetId(sheet.id)}
                  onDoubleClick={(e) => startRename(sheet, e)}
                  className={`group relative px-3 py-1.5 rounded-t-lg text-xs md:text-sm flex items-center gap-2 cursor-pointer transition-all border border-b-0 ${
                    isActive 
                      ? 'bg-white text-[#8B7B6B] border-[#EAE3D9] border-t-2 border-t-[#8B7B6B] font-bold shadow-sm -mb-[5px] pb-2' 
                      : 'bg-[#FAF8F5]/60 text-[#7A7268] border-transparent hover:bg-white/80 hover:text-[#3A352F]'
                  }`}
                >
                  {isEditing ? (
                    <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                      <input
                        type="text"
                        value={editingName}
                        onChange={e => setEditingName(e.target.value)}
                        onBlur={saveRename}
                        onKeyDown={e => { if (e.key === 'Enter') saveRename(); }}
                        autoFocus
                        className="w-24 px-1.5 py-0.5 text-xs bg-white border border-[#8B7B6B] rounded outline-none"
                      />
                      <button onClick={saveRename} className="text-[#6B8B7B] hover:text-[#5C5346]">
                        <Check size={14} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="truncate max-w-[120px]">{sheet.name}</span>
                      <span className="text-[10px] opacity-75 font-normal">
                        ({sheet.courses?.length || 0})
                      </span>
                      
                      {/* 重新命名按鈕 */}
                      <button 
                        onClick={(e) => startRename(sheet, e)}
                        className="opacity-0 group-hover:opacity-100 text-[#A89F91] hover:text-[#3A352F] transition-opacity p-0.5"
                        title="重新命名"
                      >
                        <Edit2 size={12} />
                      </button>

                      {/* 刪除工作表按鈕 */}
                      {sheets.length > 1 && (
                        <button 
                          onClick={(e) => deleteSheet(sheet.id, e)}
                          className="opacity-0 group-hover:opacity-100 text-[#A89F91] hover:text-[#9C5A5A] transition-opacity p-0.5"
                          title="刪除此課表"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* 新增工作表按鈕 */}
          <button
            onClick={addNewSheet}
            className="p-1 text-[#7A7268] hover:text-[#3A352F] hover:bg-white/80 rounded transition-colors"
            title="新增課表工作表"
          >
            <Plus size={16} />
          </button>

          {/* 複製目前工作表按鈕 */}
          <button
            onClick={duplicateCurrentSheet}
            className="p-1 text-[#7A7268] hover:text-[#3A352F] hover:bg-white/80 rounded transition-colors hidden sm:block"
            title="複製目前課表"
          >
            <Copy size={14} />
          </button>
        </div>

        {/* 行動版頁籤切換 */}
        <div className="lg:hidden flex items-center justify-between border-b border-[#EAE3D9] bg-white shrink-0">
          <div className="flex flex-1">
            <button 
              className={`flex-1 py-2.5 text-center text-xs sm:text-sm font-bold transition-colors ${mobileTab === 'courses' ? 'text-[#8B7B6B] border-b-2 border-[#8B7B6B] bg-[#F9F7F1]' : 'text-[#A89F91]'}`} 
              onClick={() => setMobileTab('courses')}
            >
              待選課程 ({filteredCourses.length})
            </button>
            <button 
              className={`flex-1 py-2.5 text-center text-xs sm:text-sm font-bold transition-colors ${mobileTab === 'timetable' ? 'text-[#8B7B6B] border-b-2 border-[#8B7B6B] bg-[#F9F7F1]' : 'text-[#A89F91]'}`} 
              onClick={() => setMobileTab('timetable')}
            >
              {activeSheet.name} ({mySchedule.length})
            </button>
          </div>

        </div>

        {/* 主工作區 */}
        <main
          ref={workspaceRef}
          className={`flex-1 flex flex-col lg:flex-row overflow-hidden relative ${isResizingCoursePane ? 'select-none' : ''}`}
          style={{ '--course-pane-width': `${coursePaneWidth}px` }}
        >

          {/* 左側：待選課程清單 (Sidebar) */}
          <aside className={`${mobileTab === 'courses' ? 'flex' : 'hidden'} lg:flex w-full lg:w-[var(--course-pane-width)] flex-col shrink-0 border-r border-[#EAE3D9] h-full bg-[#FDFBF7]`}>
            
            {/* 篩選控制器 */}
            <div className="p-3 border-b border-[#EAE3D9] bg-[#F9F7F1] flex flex-col gap-2.5 shrink-0">
              <div className="grid grid-cols-1 gap-2">
                <select 
                  value={selectedDept} 
                  onChange={e => setSelectedDept(e.target.value)} 
                  className="text-xs md:text-sm border border-[#EAE3D9] rounded bg-white text-[#5C5346] p-2 focus:ring-2 focus:ring-[#8B7B6B]/30 focus:outline-none"
                >
                  <option value="ALL">全部開課單位</option>
                  {departments.map(d => (
                    <option key={d.dept_no} value={d.dept_no}>{d.dept_name_s}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select 
                  value={selectedGrade} 
                  onChange={e => setSelectedGrade(e.target.value)} 
                  className="text-xs md:text-sm border border-[#EAE3D9] rounded bg-white text-[#5C5346] p-2 focus:ring-2 focus:ring-[#8B7B6B]/30 focus:outline-none"
                >
                  <option value="ALL">全部年級</option>
                  <option value="1">一年級</option>
                  <option value="2">二年級</option>
                  <option value="3">三年級</option>
                  <option value="4">四年級</option>
                </select>

                <select 
                  value={selectedType} 
                  onChange={e => setSelectedType(e.target.value)} 
                  className="text-xs md:text-sm border border-[#EAE3D9] rounded bg-white text-[#5C5346] p-2 focus:ring-2 focus:ring-[#8B7B6B]/30 focus:outline-none font-medium"
                >
                  <option value="ALL">全部修別</option>
                  <option value="必修">必修</option>
                  <option value="選修">選修</option>
                  <option value="通識">通識</option>
                  <option value="必選修">必選修</option>
                </select>
              </div>

              <div className="relative">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A89F91]" />
                <input 
                  type="text" 
                  placeholder="搜尋課名、課號或教師..." 
                  value={search} 
                  onChange={e => setSearch(e.target.value)} 
                  className="w-full pl-9 pr-3 py-2 text-xs md:text-sm border border-[#EAE3D9] bg-white rounded focus:ring-2 focus:ring-[#8B7B6B]/30 focus:outline-none placeholder-[#C4BCB3]" 
                />
              </div>

              <div className="flex justify-between items-center text-xs text-[#A89F91] px-1">
                <span>共找到 <strong>{filteredCourses.length}</strong> 門課程</span>
                <span className="inline-flex items-center gap-1">
                  {allowConflict
                    ? <Zap size={13} className="text-[#C4820A]" />
                    : <CircleSlash size={13} className="text-[#8B7B6B]" />}
                  {allowConflict ? '衝堂可加選' : '衝堂不可加選'}
                </span>
              </div>
            </div>

            {/* 課程清單滾動區 */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-2.5">
              {loading ? (
                <div className="text-center text-[#A89F91] py-16 text-sm">
                  正在載入全校 {getTermKey(courseTerm)} 課程資料庫...
                </div>
              ) : filteredCourses.length === 0 ? (
                <div className="text-center text-[#A89F91] py-16 text-sm">
                  找不到符合條件的課程
                </div>
              ) : (
                filteredCourses.map(course => {
                  const key = courseKey(course);
                  const isSelected = mySchedule.some(c => courseKey(c) === key);
                  const conflicts = isSelected ? [] : checkConflicts(course);
                  const hasConflict = conflicts.length > 0;
                  const syllabusUrl = syllabusLink(course.cos_id, course.cos_class);
                  const typeInfo = getCourseTypeInfo(course);
                  const selectionMessage = getSelectionMessage(course);

                  return (
                    <div 
                      key={key} 
                      className={`p-3 border rounded bg-white transition-all duration-200 shadow-sm relative ${
                        isSelected ? 'opacity-50 border-[#EAE3D9] bg-[#FDFBF7]' :
                        hasConflict ? 'border-[#E6C687] bg-[#FDFBF2]' :
                        'hover:border-[#8B7B6B] hover:shadow border-[#EAE3D9]'
                      }`}
                    >
                      <div className="flex justify-between items-start gap-2.5">
                        <div className="relative flex-1 min-w-0">
                          
                          {/* 課名、課綱、選課訊息標示 */}
                          <div className="font-bold text-sm md:text-base text-[#3A352F] flex items-center gap-1.5 mb-1.5">
                            <span className="truncate">{getCourseName(course)}</span>
                            
                            <a 
                              href={syllabusUrl} 
                              target="_blank" 
                              rel="noreferrer" 
                              className="text-[#8B7B6B] hover:text-[#5C5346] p-0.5 shrink-0" 
                              title="開啟課綱" 
                              onClick={e => e.stopPropagation()}
                            >
                              <FileText size={15} />
                            </a>

                            {enableCourseMessageReview && selectionMessage && (
                              <div className="group/message inline-flex shrink-0">
                                <button
                                  type="button"
                                  className="inline-flex items-center p-0.5 text-[#C4820A] transition-colors hover:text-[#995B00]"
                                  title="選課訊息"
                                  aria-label="查看選課訊息"
                                  aria-expanded={expandedSelectionMessageKey === key}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setExpandedSelectionMessageKey((current) => current === key ? null : key);
                                  }}
                                >
                                  <AlertCircle size={16} />
                                </button>
                                <div
                                  role="tooltip"
                                  className={`absolute inset-x-0 top-7 z-50 max-h-48 overflow-y-auto rounded-xl border border-white/15 bg-[#3A352F] p-3 text-xs text-white shadow-2xl animate-in fade-in ${
                                    expandedSelectionMessageKey === key ? 'block' : 'hidden group-hover/message:block group-focus-within/message:block'
                                  }`}
                                >
                                  <div className="mb-1 flex items-center gap-1 font-bold text-[#E6C687]">
                                    <AlertCircle size={14} className="text-[#E6C687]" /> 選課訊息
                                  </div>
                                  <p className="leading-relaxed break-words">{selectionMessage}</p>
                                </div>
                              </div>
                            )}
                            {!enableCourseMessageReview && hasConflict && (
                              <div className="group/alert inline-block shrink-0">
                                <span className="cursor-pointer text-[#C4820A] hover:text-[#995B00] transition-colors p-0.5 inline-flex items-center" title="衝堂警示">
                                  <AlertCircle size={16} />
                                </span>
                                <div className="absolute left-2 right-2 top-8 hidden group-hover/alert:block p-3 bg-[#3A352F] text-white text-xs rounded-xl shadow-2xl z-50 pointer-events-none animate-in fade-in border border-white/15">
                                  <div className="font-bold text-[#E6C687] mb-1 flex items-center gap-1">
                                    <AlertTriangle size={14} className="text-[#E6C687]" /> 衝堂警示：
                                  </div>
                                  <div className="leading-snug text-white font-medium">與【{getCourseName(conflicts[0].course)}】時段衝突</div>
                                  <div className="text-[11px] text-[#D9CFC1] mt-1.5 pt-1.5 border-t border-white/10">
                                    {allowConflict ? '✓ 目前已開啟允許衝堂，可直接加選' : '✕ 目前禁止衝堂，請開啟「允許衝堂」後即可加選'}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* 標籤群 */}
                          <div className="flex flex-wrap gap-1 text-xs mb-1.5 items-center">
                            {/* 修別標籤 (必修 / 選修 / 通識 / 必選修) */}
                            <span className={`px-1.5 py-0.5 rounded font-bold border text-[11px] ${typeInfo.className}`}>
                              {typeInfo.label}
                            </span>
                            <span className="bg-[#F9F7F1] px-1.5 py-0.5 rounded border border-[#EAE3D9] text-[#5C5346]">
                              {course.cos_id || course.baseId}-{course.cos_class || course.classCode || 'A'}
                            </span>
                            <span className="bg-[#F9F7F1] px-1.5 py-0.5 rounded border border-[#EAE3D9] text-[#5C5346]">
                              {course.credit || course.credits || 0}學分
                            </span>
                            {course.dept_name_s && (
                              <span className="bg-[#F2ECE4] text-[#5C5346] px-1.5 py-0.5 rounded border border-[#EAE3D9]">
                                {course.dept_name_s}
                              </span>
                            )}
                          </div>

                          {/* 教師、時間、地點 */}
                          <div className="text-xs text-[#7A7268] flex items-center gap-1 mt-1">
                            <User size={12} className="shrink-0 text-[#8B7B6B]" />
                            <span>{course.teacher_name || '教師未定'}</span>
                          </div>

                          <div className="text-xs text-[#5C5346] flex items-center gap-1 mt-0.5">
                            <Clock size={12} className="shrink-0 text-[#8B7B6B]" />
                            <span>{formatTimes(course.times)}</span>
                          </div>

                          {course.times?.some(t => t.room_id && t.room_id !== '地點未定') && (
                            <div className="text-xs text-[#7A7268] flex items-center gap-1 mt-0.5">
                              <MapPin size={12} className="shrink-0 text-[#8B7B6B]" />
                              <span className="truncate">
                                {[...new Set(course.times.map(t => t.room_id).filter(r => r && r !== '地點未定'))].join('、')}
                              </span>
                            </div>
                          )}
                        </div>

                        {enableCourseMessageReview ? (
                          /* 衝堂提示與加選操作維持在同一個按鈕旁，避免與選課訊息混淆。 */
                          <div className={hasConflict ? 'group/conflict relative shrink-0' : 'relative shrink-0'} tabIndex={hasConflict ? 0 : undefined}>
                            <button
                              disabled={!isSelected && hasConflict && !allowConflict}
                              onClick={isSelected ? () => removeCourse(course) : (event) => handleAddCourse(course, event)}
                              className={`flex items-center gap-1 text-xs px-3 py-2 rounded font-medium transition-all shadow-sm active:scale-95 ${
                                isSelected ? 'bg-[#9C5A5A] hover:bg-[#834747] text-white' :
                                hasConflict && !allowConflict ? 'bg-[#D4A3A3] text-white cursor-not-allowed shadow-none' :
                                hasConflict && allowConflict ? 'bg-[#C4820A] hover:bg-[#A86E06] text-white' :
                                'bg-[#8B7B6B] hover:bg-[#736354] text-white'
                              }`}
                            >
                              {hasConflict && <AlertCircle size={14} aria-hidden="true" />}
                              {isSelected ? '刪除' : hasConflict ? (allowConflict ? '衝堂加選' : '衝堂') : '加選'}
                            </button>
                            {hasConflict && (
                              <div
                                role="tooltip"
                                className="pointer-events-none absolute right-0 top-full z-50 mt-2 hidden w-64 rounded-xl border border-white/15 bg-[#3A352F] p-3 text-xs text-white shadow-2xl animate-in fade-in group-hover/conflict:block group-focus-within/conflict:block"
                              >
                                <div className="mb-1 flex items-center gap-1 font-bold text-[#E6C687]">
                                  <AlertTriangle size={14} className="text-[#E6C687]" /> 衝堂警示
                                </div>
                                <div className="font-medium leading-snug">與【{getCourseName(conflicts[0].course)}】時段衝突</div>
                                <div className="mt-1.5 border-t border-white/10 pt-1.5 text-[11px] text-[#D9CFC1]">
                                  {allowConflict ? '✓ 目前已開啟允許衝堂，可直接加選' : '✕ 目前禁止衝堂，請開啟「允許衝堂」後即可加選'}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <button
                            disabled={!isSelected && hasConflict && !allowConflict}
                            onClick={isSelected ? () => removeCourse(course) : (event) => handleAddCourse(course, event)}
                            className={`shrink-0 text-xs px-3 py-2 rounded font-medium transition-all shadow-sm active:scale-95 ${
                              isSelected ? 'bg-[#9C5A5A] hover:bg-[#834747] text-white' :
                              hasConflict && !allowConflict ? 'bg-[#D4A3A3] text-white cursor-not-allowed shadow-none' :
                              hasConflict && allowConflict ? 'bg-[#C4820A] hover:bg-[#A86E06] text-white' :
                              'bg-[#8B7B6B] hover:bg-[#736354] text-white'
                            }`}
                          >
                            {isSelected ? '刪除' : hasConflict ? (allowConflict ? '衝堂加選' : '衝堂') : '加選'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          <div
            className="desktop-pane-divider group relative w-3 shrink-0 cursor-col-resize touch-none items-stretch justify-center bg-[#FAF8F5] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#8B7B6B]/40"
            role="separator"
            aria-label="調整待選課程清單與課表寬度"
            aria-orientation="vertical"
            aria-valuemin={MIN_COURSE_PANE_WIDTH}
            aria-valuemax={Math.round(clampCoursePaneWidth(Number.MAX_SAFE_INTEGER, workspaceWidth))}
            aria-valuenow={Math.round(coursePaneWidth)}
            aria-valuetext={`待選課程清單寬度 ${Math.round(coursePaneWidth)} 像素`}
            tabIndex={0}
            title="拖曳調整欄寬；可用左右方向鍵微調，雙擊還原"
            onPointerDown={handleDividerPointerDown}
            onPointerMove={handleDividerPointerMove}
            onPointerUp={stopCoursePaneResize}
            onPointerCancel={stopCoursePaneResize}
            onLostPointerCapture={handleDividerLostPointerCapture}
            onKeyDown={handleDividerKeyDown}
            onDoubleClick={resetCoursePaneWidth}
          >
            <span className="w-px bg-[#D9CFC1] transition-colors group-hover:bg-[#8B7B6B] group-focus-visible:bg-[#8B7B6B]" />
            <span className={`pointer-events-none absolute top-1/2 w-1 -translate-y-1/2 rounded-full shadow-sm transition-all group-hover:h-24 group-hover:bg-[#8B7B6B] group-focus-visible:h-24 group-focus-visible:bg-[#8B7B6B] ${isResizingCoursePane ? 'h-24 bg-[#8B7B6B]' : 'h-16 bg-[#B8AA99]'}`} />
          </div>

          {/* 右側：我的課表 (Timetable) */}
          <section className="flex-1 min-w-0 bg-[#FAF8F5] p-2 md:p-4 overflow-hidden flex flex-col relative w-full">
            <div className="bg-white shadow-sm border border-[#EAE3D9] flex-1 flex flex-col overflow-hidden relative w-full rounded">
              
              <div ref={timetableRef} className="flex-1 overflow-auto relative" id="timetable-container">
                <table className="w-full border-collapse text-center min-w-[700px] table-fixed h-full">
                  
                  {/* 課表格頭：週一~週五（若加入週六課程則自動擴展顯示週六） */}
                  <thead className="sticky top-0 z-50 shadow-sm">
                    <tr>
                      <th className="border-b border-r border-[#EAE3D9] bg-[#F9F7F1] text-[#5C5346] py-2 md:py-3 w-[60px] md:w-[80px] sticky left-0 z-50 font-bold text-xs md:text-sm">
                        節次
                      </th>
                      {activeDays.map((dayName, idx) => (
                        <th key={idx} className={`${hasSaturday ? 'w-1/6' : 'w-1/5'} border-b border-r last:border-r-0 border-[#EAE3D9] bg-[#FDFBF7] text-[#5C5346] py-2 md:py-3 font-bold text-xs md:text-base`}>
                          週{dayName}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  {/* 課表格子內容：1~13 節次 */}
                  <tbody>
                    {PERIODS.map(period => (
                      <tr key={period} className="hover:bg-[#FDFBF7]/50 transition-colors group">
                        
                        {/* 左欄：節次與開始時間 (僅顯示開始時間) */}
                        <td className="border-b border-r border-[#EAE3D9] bg-[#FDFBF7]/90 backdrop-blur py-1.5 px-1 text-center sticky left-0 z-30 align-middle">
                          <div className="text-[#3A352F] font-bold text-sm md:text-base mb-0.5">{period}</div>
                          <div className="text-[10px] md:text-xs font-semibold text-[#8B7B6B] tracking-tight">
                            {PERIOD_START_TIMES[period]}
                          </div>
                        </td>

                        {/* 週一 ~ 週五 (及動態週六) 各時段方格 */}
                        {activeDays.map((_, dayIdx) => {
                          const dayNum = dayIdx + 1;
                          const code = dayNum * 100 + period;
                          
                          // 尋找在此時段的課程
                          const matchingCourses = mySchedule.filter(c => {
                            const times = getParsedTimeCodes(c);
                            return times.includes(code);
                          });

                          const isConflictSlot = matchingCourses.length > 1;

                          return (
                            <td 
                              key={code} 
                              className="border-b border-r last:border-r-0 border-[#EAE3D9] p-0 relative h-16 md:h-24 align-middle bg-white transition-colors"
                            >
                              {/* 浮水印背景代碼 */}
                              <div className="text-[#EAE3D9] text-xs md:text-sm absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 select-none pointer-events-none">
                                {code}
                              </div>

                              {/* 衝堂多課程顯示 */}
                              {matchingCourses.map((course, cIdx) => {
                                const roomName = getSlotRoom(course, code, allCourses);

                                // 多課重疊或並排排版
                                const style = isConflictSlot 
                                  ? {
                                      width: `${100 / matchingCourses.length}%`,
                                      left: `${(100 / matchingCourses.length) * cIdx}%`,
                                      position: 'absolute',
                                      top: '2px',
                                      bottom: '2px'
                                    }
                                  : {};

                                return (
                                  <button
                                    type="button"
                                    key={courseKey(course)}
                                    onClick={() => setActiveModalCourse(course)}
                                    aria-label={`查看${getCourseName(course)}課程資訊`}
                                    style={style}
                                    className={`${isConflictSlot ? 'relative' : 'absolute inset-0'} ${course.colorClass || 'bg-[#DFE7ED] border-[#93AFCD] text-[#2A435C]'} border m-[1.5px] p-1 md:p-1.5 flex flex-col justify-center items-center text-sm leading-tight transition-all duration-300 cursor-pointer hover:scale-[1.03] hover:shadow-lg hover:z-30 rounded group/course overflow-visible`}
                                  >
                                    {/* 懸浮時的動態「點我!」提示標籤 */}
                                    <span className="absolute -top-2 -right-1 opacity-0 group-hover/course:opacity-100 scale-75 group-hover/course:scale-100 transition-all duration-200 bg-[#3A352F] text-[#FAF8F5] text-[9px] font-black px-1.5 py-0.5 rounded-full shadow-lg pointer-events-none flex items-center gap-0.5 animate-bounce z-40 border border-white/40">
                                      <MousePointerClick size={11} />
                                      點我
                                    </span>

                                    {/* 衝堂角落警示 */}
                                    {isConflictSlot && (
                                      <span className="absolute top-0.5 right-0.5 text-[#C4820A]" title="此時段有衝堂">
                                        <AlertTriangle size={12} strokeWidth={2.5} />
                                      </span>
                                    )}

                                    {/* 課名 */}
                                    <span className="font-bold mb-0.5 truncate w-full text-center text-xs md:text-sm group-hover/course:text-[#8B7B6B] transition-colors">
                                      {getCourseName(course)}
                                    </span>
                                    
                                    {/* 教師姓名 */}
                                    <span className="opacity-85 truncate w-full text-center text-[10px] md:text-xs">
                                      {course.teacher || '教師未定'}
                                    </span>

                                    {/* 授課地點 */}
                                    <span className="opacity-80 truncate w-full text-center text-[9px] md:text-[11px] font-medium">
                                      {roomName}
                                    </span>
                                  </button>
                                );
                              })}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* 未排定時段課程專區 */}
              {unscheduledCourses.length > 0 && (
                <div className="border-t border-[#EAE3D9] bg-[#FDFBF7] p-2 md:p-3 flex items-center gap-2 flex-wrap shrink-0">
                  <span className="text-xs font-bold text-[#7A7268] flex items-center gap-1">
                    📌 未排定時段課程：
                  </span>
                  <div className="flex gap-2 flex-wrap items-center">
                    {unscheduledCourses.map(course => (
                      <div
                        key={courseKey(course)}
                        className={`group/unscheduled relative px-2.5 py-1 rounded border text-xs flex items-center gap-2 ${course.colorClass || 'bg-[#DFE7ED] border-[#93AFCD] text-[#2A435C]'} shadow-sm transition-all hover:scale-[1.03] hover:shadow-md`}
                      >
                        {/* 懸浮時的動態「點我!」提示標籤 */}
                        <span className="absolute -top-2 -right-1 opacity-0 group-hover/unscheduled:opacity-100 scale-75 group-hover/unscheduled:scale-100 transition-all duration-200 bg-[#3A352F] text-[#FAF8F5] text-[8px] font-black px-1.5 py-0.5 rounded-full shadow-lg pointer-events-none flex items-center gap-0.5 animate-bounce z-40 border border-white/40">
                          點我! ✨
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveModalCourse(course)}
                          aria-label={`查看${getCourseName(course)}課程資訊`}
                          className="cursor-pointer font-semibold transition-colors group-hover/unscheduled:text-[#8B7B6B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B7B6B]/50"
                        >
                          {getCourseName(course)} ({course.teacher || '教師未定'})
                        </button>
                        <button
                          type="button"
                          onClick={() => removeCourse(course)}
                          className="ml-1 text-sm font-bold leading-none transition-colors hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9C5A5A]/50"
                          title="移出課表"
                          aria-label={`將${getCourseName(course)}移出課表`}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>
          </section>
        </main>

        {/* 課程詳細資訊彈窗 (Course Modal / Tooltip) */}
        {activeModalCourse && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-4">
            <div 
              className="absolute inset-0 bg-[#3A352F]/40 backdrop-blur-sm animate-in fade-in duration-300"
              onClick={() => setActiveModalCourse(null)}
            />
            <div ref={courseModalRef} className="relative z-10 my-auto w-full max-w-md rounded-xl border border-[#D9CFC1] bg-[#FDFBF7] p-6 text-[#3A352F] shadow-2xl animate-in fade-in zoom-in duration-300 ease-out" role="dialog" aria-modal="true" aria-labelledby="course-modal-title">
              
              <button 
                type="button"
                onClick={() => setActiveModalCourse(null)}
                className="absolute top-4 right-4 text-[#A89F91] hover:text-[#3A352F] transition-colors p-1"
                aria-label="關閉課程資訊"
              >
                <X size={20} />
              </button>
              
              <h2 id="course-modal-title" className="font-bold text-xl mb-3 pb-3 pr-6 border-b border-[#EAE3D9]">
                {getCourseName(activeModalCourse)}
              </h2>

              {isNationalDefenseCourse(activeModalCourse) && (
                <div role="alert" className="mb-4 rounded-2xl border border-[#E6C687] bg-[#FFF8E7] p-4 text-[#5C481A] shadow-sm">
                  <div className="mb-2 flex items-center gap-2 font-bold text-[#7B5A13]">
                    <AlertTriangle size={18} className="shrink-0" />
                    <span>全民國防課程學分提醒</span>
                  </div>
                  <p className="text-sm leading-relaxed">
                    自 106 學年度起，軍訓課程已由必修改為選修。此課程學分會納入當學期修課學分數，<strong>但不納入畢業總學分</strong>。
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-[#72571D]">
                    適用課號：{NATIONAL_DEFENSE_COURSE_IDS.join('、')}
                  </p>
                  <a
                    href="https://www.yzu.edu.tw/admin/aa/index.php/tw/news-tw/634-106-6"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#72571D] underline decoration-[#BFA875] underline-offset-4 hover:text-[#4D390F]"
                  >
                    查看元智大學教務處公告 <ExternalLink size={13} />
                  </a>
                </div>
              )}

              <div className="text-[#5C5346] text-sm md:text-base mb-6 flex flex-col gap-2.5">
                <div className="flex gap-2">
                  <span className="text-[#A89F91] w-12 shrink-0">教師</span> 
                  <span className="font-medium">{activeModalCourse.teacher || activeModalCourse.teacher_name || '教師未定'}</span>
                </div>
                <div className="flex gap-2">
                  <span className="text-[#A89F91] w-12 shrink-0">時間</span> 
                  <span>{formatTimes(activeModalCourse.times)}</span>
                </div>
                <div className="flex gap-2">
                  <span className="text-[#A89F91] w-12 shrink-0">地點</span> 
                  <span className="font-medium text-[#3A352F]">
                    {getCourseRooms(activeModalCourse, allCourses)}
                  </span>
                </div>
                <div className="flex gap-2 items-center">
                  <span className="text-[#A89F91] w-12 shrink-0">修別</span> 
                  <span className={`px-2 py-0.5 rounded font-bold border text-xs ${getCourseTypeInfo(activeModalCourse).className}`}>
                    {getCourseTypeInfo(activeModalCourse).label}
                  </span>
                  <span className="text-[#5C5346] text-xs font-medium ml-1">
                    {activeModalCourse.credits || activeModalCourse.credit || 0} 學分
                  </span>
                </div>
                <div className="flex gap-2">
                  <span className="text-[#A89F91] w-12 shrink-0">代碼</span> 
                  <span>{activeModalCourse.baseId || activeModalCourse.cos_id} ({activeModalCourse.classCode || activeModalCourse.cos_class || 'A'})</span>
                </div>
              </div>

              <div className="flex gap-3">
                <a 
                  href={syllabusLink(activeModalCourse.baseId || activeModalCourse.cos_id, activeModalCourse.classCode || activeModalCourse.cos_class)}
                  target="_blank" 
                  rel="noreferrer" 
                  className="flex-1 flex justify-center items-center gap-1.5 bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white py-2.5 rounded font-medium text-sm md:text-base transition-colors duration-300"
                >
                  <ExternalLink size={18}/> 課綱
                </a>
                <button 
                  onClick={() => removeCourse(activeModalCourse)} 
                  className="flex-1 flex justify-center items-center gap-1.5 bg-transparent border border-[#9C5A5A] text-[#9C5A5A] hover:bg-[#9C5A5A] hover:text-white py-2.5 rounded font-medium text-sm md:text-base transition-colors duration-300"
                >
                  <Trash2 size={18}/> 刪除
                </button>
              </div>

            </div>
          </div>
        )}

      </div>
    </>
  );
}
