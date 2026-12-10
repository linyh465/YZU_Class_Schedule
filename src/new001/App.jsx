import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, BellRing, CalendarRange, ChevronDown, Clock, Download, LayoutGrid, Menu, Moon, MoreHorizontal, Plus, Search as SearchIcon, Sun, User, Wrench, X, Palette, BookOpenCheck, GraduationCap, History, Lock, Users as UsersIcon } from 'lucide-react';
import { termKey } from '../lib/termScheduleStore.js';
import { useWorkspace } from './useWorkspace.js';
import { useSeats } from './useSeats.js';
import { courseName, dayLabel, parseShareHash, termLabel } from './model.js';
import { Dialog, DialogHead, ToastHost, useAppUpdate, useTheme, useToast } from './ui.jsx';
import { DayView, WeekGrid } from './Timetable.jsx';
import SearchPanel from './Search.jsx';
import CourseDetail from './CourseDetail.jsx';
import { DataUpdateDialog, ExportDialog, ImportDialog, ScheduleDialog, ShareDialog, ToolList, ToolMenu, useToolGroups } from './Tools.jsx';
import { NotifyDialog, TrackingDialog } from './Me.jsx';
import { Avatar, AvatarMenu, CalendarMark, LanguageSwitch, ProfileDialog, ThemeSwitch, Welcome, useProfile } from './Account.jsx';
import { CompareSheetsDialog, InviteBanners, SheetMenu, ShareSheetDialog } from './Sheets.jsx';
import AssistantDialog, { syncPortalFromBot } from './Assistant.jsx';
import { InboxHistoryDialog, NoticeCenter } from './Inbox.jsx';
import { useInbox } from './inbox.js';
import { botApi } from './seats.js';
import { useManualConfig } from '../manual/manualConfig.js';

const ManualDialog = lazy(() => import('../manual/ManualDialog.jsx'));
import { useInvites } from './invites.js';
import { announcementId, linkifyAnnouncement, liveAnnouncements, maintenanceActive, siteFlag, useSiteConfig } from '../lib/siteConfig.js';
import { PortalDialog, PortalImportConfirm, takePortalHash, usePortal } from './Portal.jsx';
import { CreditsDialog, FriendsDialog, ReviewDialog, deadlineSoon } from './Extras.jsx';
import { resolveShortLink } from './shortLinks.js';
import { ColorsDialog, FeedbackDialog, GoogleCalendarDialog, ShortcutsDialog, StatsDialog, shortcutAction } from './Extras2.jsx';
import { useCourseColors } from './colors.js';
import { isPortalSheet } from './useWorkspace.js';
import { getRegistrationInfo } from '../lib/registrationInfo.js';
import { buildLabel, releaseLabel } from '../lib/appVersion.js';
import { usePublishedRegistration } from '../lib/publishedRegistration.js';
import { useI18n } from './i18n.js';
import { EventsDialog, PlannerDialog } from './Plan.jsx';
import { WhatsNewDialog } from './WhatsNew.jsx';
import { useWhatsNew } from './whatsNew.js';
import './new001.css';

const WELCOME_KEY = 'yzu_new001_welcomed_v1';
const NOTICE_KEY = 'yzu_new001_hidden_notices';
const FILTERS_KEY = 'yzu_new001_filters_v1';
const DEFAULT_FILTERS = { query: '', dept: 'ALL', grade: 'ALL', category: 'ALL', slots: [], slotMode: 'within', noConflict: false, favorites: false };

/** R28：找課條件存在這台裝置，下次開啟沿用。 */
function readFilters() {
  try { return { ...DEFAULT_FILTERS, ...JSON.parse(localStorage.getItem(FILTERS_KEY) || '{}') }; } catch { return { ...DEFAULT_FILTERS }; }
}
const TABS = ['schedule', 'search', 'tools', 'me'];

function useMedia(query) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = (event) => setMatch(event.matches);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);
  return match;
}

function conflictText(conflicts, t, lang) {
  const byPair = new Map();
  for (const { code, courses } of conflicts) {
    const names = courses.map((course) => courseName(course, lang));
    const day = Math.floor(code / 100);
    const id = `${day}|${names.join('|')}`;
    const entry = byPair.get(id) || { day, names, periods: [] };
    entry.periods.push(code % 100);
    byPair.set(id, entry);
  }
  return [...byPair.values()].map(({ day, names, periods }) => (
    t('conflictLine', dayLabel(day, lang, lang === 'en' ? 'long' : 'week'), Math.min(...periods), Math.max(...periods), names)
  )).join(t('conflictJoin'));
}

function GoogleMark() {
  return <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: '50%', border: '1px dashed var(--accent)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--mono)', fontSize: 11 }}>G</span>;
}

function Inner({ account }) {
  const { user, db, permissions, controller, sync, syncChoice = null, onSignIn, onSignOut, isAdmin } = account;
  // 全站設定：公告、維護模式、管理員關閉的功能。
  const site = useSiteConfig(db).config;
  const courseBot = Boolean(permissions?.courseBot) && siteFlag(site, 'courseBot');
  const notifyOn = siteFlag(site, 'notify');
  const { t, lang } = useI18n();
  const toast = useToast();
  const theme = useTheme();
  const ws = useWorkspace({ controller, t });
  // FEATURE-001：管理員審核發布的選課時程與規則覆蓋內建資料（改變時重新繪製）。
  usePublishedRegistration(ws.term);
  const seatsRaw = useSeats({ user, db, permissions, term: ws.term });
  const seatsAllowed = siteFlag(site, 'seatWatch');
  const seats = useMemo(() => (seatsAllowed ? seatsRaw : { ...seatsRaw, enabled: false }), [seatsAllowed, seatsRaw]);
  const [hiddenNotices, setHiddenNotices] = useState(() => { try { return JSON.parse(localStorage.getItem(NOTICE_KEY) || '[]'); } catch { return []; } });
  const portal = usePortal({ ws, user, canQuery: courseBot && Boolean(user) });
  const canAssistant = Boolean(user) && (seats.enabled || courseBot);
  // 使用說明書：管理員開放後才出現在工具頁。
  const manual = useManualConfig(db).config;
  // 選課助手加退選成功後直接更新 Portal 課表：開站時同步一次，之後收到「選課成功」通知時再同步。
  const portalSync = useRef(null);
  portalSync.current = async () => {
    if (!user || !courseBot) return;
    try {
      const count = await syncPortalFromBot(ws, await botApi.status(user), user.uid);
      if (count) toast(t('assistantPortalApplied', count));
    } catch { /* 不影響其他功能 */ }
  };
  useEffect(() => { if (ws.ready && ws.catalog.status === 'ready' && user && courseBot) portalSync.current?.(); }, [ws.ready, ws.catalog.status, user, courseBot]);
  const inbox = useInbox({ user, db, onArrive: (fresh) => {
    toast(t('inboxArrived', fresh[0].title, fresh.length));
    if (fresh.some((item) => item.kind === 'botSelected')) portalSync.current?.();
  } });
  // 公告：按 × 收進右上角的鈴鐺，鈴鐺裡可以再看或放回頂端。
  const liveNotices = liveAnnouncements(site);
  const tuckedCount = liveNotices.filter((item) => hiddenNotices.includes(announcementId(item))).length;
  const saveHiddenNotices = useCallback((list) => {
    const next = [...new Set(list)].slice(-30);
    setHiddenNotices(next);
    try { localStorage.setItem(NOTICE_KEY, JSON.stringify(next)); } catch { /* 只影響本機 */ }
  }, []);
  const [portalPayload, setPortalPayload] = useState(null);
  const update = useAppUpdate();
  const courseColors = useCourseColors();
  const [dragSheet, setDragSheet] = useState(null);
  const invites = useInvites({ user, db });
  const [profile, setProfile] = useProfile();
  const phone = useMedia('(max-width: 767px)');
  const tablet = useMedia('(max-width: 1199px)');
  const [welcomed, setWelcomed] = useState(() => { try { return localStorage.getItem(WELCOME_KEY) === '1'; } catch { return true; } });
  // 1.9.0：更新後第一次打開時顯示「本版新功能」（第一次來的人不跳出）。
  const whatsNew = useWhatsNew(welcomed);
  const [filters, setFilters] = useState(readFilters);
  useEffect(() => { try { localStorage.setItem(FILTERS_KEY, JSON.stringify(filters)); } catch { /* 只影響本機 */ } }, [filters]);
  const [openCourse, setOpenCourse] = useState(null);
  // 自訂行程的區塊點了打開編輯，課程才打開課程詳情。
  const [eventEdit, setEventEdit] = useState(null);
  const openItem = useCallback((course) => {
    if (course?.custom) { setEventEdit(course.eventId); setDialog('events'); } else setOpenCourse(course);
  }, []);
  const [dialog, setDialog] = useState(null);
  const [menuAnchor, setMenuAnchor] = useState(null);
  const [sheetMenu, setSheetMenu] = useState(null);
  const [tab, setTab] = useState('schedule');
  const [drawer, setDrawer] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [view, setView] = useState('day');
  const [day, setDay] = useState(() => { const d = new Date().getDay(); return d >= 1 && d <= 5 ? d : 1; });
  const [renaming, setRenaming] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const toolsButtonRef = useRef(null);

  // 書籤小工具送來的 Portal 課表（#portal=...）：目錄載入後先預覽，使用者確認才寫入。
  useEffect(() => {
    if (ws.catalog.status !== 'ready' || portalPayload) return;
    const payload = takePortalHash();
    if (payload) setPortalPayload(payload);
  }, [ws.catalog.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Portal 課表隱藏時，不停留在它上面。
  const visibleSheets = portal.hidden ? ws.sheets.filter((sheet) => !isPortalSheet(sheet)) : ws.sheets;
  useEffect(() => {
    if (portal.hidden && isPortalSheet(ws.activeSheet) && visibleSheets[0]) ws.setActiveSheet(visibleSheets[0].id);
  }, [portal.hidden, ws.activeSheet.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 個人資料的系所當作找課預設篩選。
  useEffect(() => {
    if (profile.dept) setFilters((previous) => (previous.dept === 'ALL' && !previous.query ? { ...previous, dept: profile.dept } : previous));
  }, [profile.dept]);

  // 分享連結（含 R12 短網址 #l=代碼）：目錄載入後詢問要覆蓋還是合併。
  useEffect(() => {
    if (ws.catalog.status !== 'ready') return undefined;
    let alive = true;
    (async () => {
      let hash = window.location.hash;
      const resolved = await resolveShortLink(hash);
      if (resolved) { hash = resolved; window.history.replaceState(null, '', `${window.location.pathname}${resolved}`); }
      const shared = parseShareHash(hash);
      if (!alive || !shared) return;
      if (shared.term && termKey(shared.term) !== termKey(ws.term)) {
        if (ws.terms.some((item) => termKey(item) === termKey(shared.term))) ws.setTerm(shared.term);
        else toast(t('sharedTermMissing', termKey(shared.term)), 'error');
        return;
      }
      setIncoming(shared);
    })();
    return () => { alive = false; };
  }, [ws.catalog.status, ws.term]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleCourse = useCallback((course) => {
    const name = courseName(course, lang);
    if (ws.readOnly) { toast(t('portalReadOnly'), 'error'); return; }
    if (ws.hasCourse(course)) {
      ws.removeCourse(course);
      toast(t('removed', name));
      return;
    }
    const result = ws.addCourse(course);
    if (result.ok) toast(result.clashes?.length ? t('addedClash', name) : t('added', name));
    else if (result.reason === 'conflict') toast(t('blockedClash', courseName(result.clashes[0], lang)), 'error');
  }, [lang, t, toast, ws]);

  const startRename = useCallback(() => {
    if (ws.readOnly) { toast(t('portalCannotRename'), 'error'); return; }
    setTab('schedule');
    setRenaming({ id: ws.activeSheet.id, name: ws.activeSheet.name });
  }, [t, toast, ws.activeSheet.id, ws.activeSheet.name, ws.readOnly]);
  const finishRename = () => {
    if (!renaming) return;
    const changed = renaming.name.trim() && renaming.name.trim() !== ws.sheets.find((sheet) => sheet.id === renaming.id)?.name;
    ws.renameSheet(renaming.id, renaming.name);
    setRenaming(null);
    if (changed) toast(t('sheetRenamed'));
  };
  const addSheet = () => { try { ws.addSheet(t('newSheetName', ws.sheets.length + 1)); toast(t('sheetAdded')); } catch (error) { toast(error.message, 'error'); } };
  const duplicateSheet = () => { try { ws.duplicateSheet(); toast(t('sheetDuplicated')); } catch (error) { toast(error.message, 'error'); } };
  const deleteSheet = () => {
    if (ws.readOnly) { toast(t('portalCannotDelete'), 'error'); return; }
    if (window.confirm(t('deleteSheetConfirm', ws.activeSheet.name)) && ws.deleteSheet(ws.activeSheet.id)) toast(t('sheetDeleted'));
  };

  const toolProps = {
    ws,
    onShare: () => setDialog('share'),
    onShareSheet: () => setDialog('shareSheet'),
    onSchedule: () => setDialog('schedule'),
    onGuide: () => setDialog('guide'),
    onRename: startRename,
    onExport: (kind) => setDialog(kind === 'pdf' ? 'exportPdf' : 'exportImage'),
    onCompare: () => setDialog('compare'),
    onDataLog: () => setDialog('data'),
    onImport: () => setDialog('import'),
    exportAllowed: siteFlag(site, 'export'),
    onGoogleCalendar: user ? () => setDialog('gcal') : null,
    onFeedback: () => setDialog('feedback'),
    onStats: () => setDialog('stats'),
    onShortcuts: () => setDialog('shortcuts'),
    onAssistant: canAssistant ? () => setDialog('assistant') : null,
    onPlanner: () => setDialog('planner'),
    onEvents: () => { setEventEdit(null); setDialog('events'); },
    eventsEnd: ws.events.length ? String(ws.events.length) : '',
    onWhatsNew: whatsNew.available ? whatsNew.show : null,
    onManual: manual.enabled && manual.notes.length ? () => setDialog('manual') : null,
    assistantEnd: seats.signedInSchool ? t('assistantConnectedShort') : '',
  };
  // 電腦版果凍選單的工具放在這一層。
  const desktopTools = useToolGroups(toolProps);

  // F16：鍵盤快捷鍵（輸入框或對話框裡不觸發）。
  const shortcutRef = useRef(null);
  shortcutRef.current = (action) => {
    if (action === 'search') openSearch();
    else if (action === 'help') setDialog('shortcuts');
    else if (action === 'newSheet') addSheet();
    else if (action === 'import') setDialog('import');
    else if (action === 'share') setDialog('share');
    else if ((action === 'image' || action === 'pdf') && siteFlag(site, 'export') && ws.courses.length) setDialog(action === 'pdf' ? 'exportPdf' : 'exportImage');
  };
  useEffect(() => {
    const onKey = (event) => {
      const action = shortcutAction(event);
      if (!action) return;
      event.preventDefault();
      shortcutRef.current?.(action);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const sheetIndex = Math.max(0, ws.sheets.findIndex((sheet) => sheet.id === ws.activeSheet.id)) + 1;
  const clashPairs = new Set(ws.conflicts.flatMap(({ courses }) => courses.flatMap((a, i) => courses.slice(i + 1).map((b) => [a.id, b.id].sort().join('|')))));
  const stats = { courses: ws.courses.length, credits: ws.totalCredits, clashes: clashPairs.size };
  const unscheduled = ws.courses.filter((course) => !(course.times || []).length);
  const openSearch = () => {
    setToolsOpen(false);
    if (phone) setTab('search');
    else {
      setDrawer(true);
      // 觸控裝置（平板）不自動聚焦，避免一打開就跳出鍵盤；有滑鼠時才直接把游標放進搜尋框。
      if (window.matchMedia?.('(pointer: fine)').matches) setTimeout(() => document.getElementById('n1-q')?.focus(), 50);
    }
  };
  const openTools = () => {
    if (tablet && !phone) setDrawer(true);
    setToolsOpen((open) => !open);
  };

  if (maintenanceActive(site) && !isAdmin) {
    const until = site.maintenance.until ? new Date(site.maintenance.until).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    return (
      <div className="n1" data-theme={theme.theme}>
        <div className="maintenance" role="alert">
          <span className="brand-mark" aria-hidden="true"><CalendarMark /></span>
          <div className="kicker gold">{t('maintenanceKicker')}</div>
          <h1 className="title" style={{ cursor: 'default' }}>{t('maintenanceTitle')}</h1>
          <p className="note" style={{ whiteSpace: 'pre-line' }}>{site.maintenance.message || t('maintenanceDefault')}</p>
          {until && <p className="note">{t('maintenanceUntil', until)}</p>}
          {!user && onSignIn && <button type="button" className="btn ghost sm" onClick={onSignIn}>{t('maintenanceAdminSignIn')}</button>}
        </div>
      </div>
    );
  }

  if (!welcomed) {
    return (
      <div className="n1" data-theme={theme.theme}>
        <Welcome theme={theme} onStart={() => { try { localStorage.setItem(WELCOME_KEY, '1'); } catch { /* 偏好只影響本機 */ } setWelcomed(true); }} />
      </div>
    );
  }

  const themeIcon = theme.theme === 'night' ? <Moon size={14} style={{ color: 'var(--accent)' }} /> : <Sun size={14} style={{ color: 'var(--accent)' }} />;

  const changeTerm = (event) => {
    const next = ws.terms.find((item) => termKey(item) === event.target.value);
    if (next) ws.setTerm(next);
  };
  const termPicker = (
    <div className="section" style={{ borderTop: 'none' }}>
      <label htmlFor="n1-term" className="kicker">{t('semester')}</label>
      <select id="n1-term" className="field" value={termKey(ws.term)} onChange={changeTerm}>
        {ws.terms.map((item) => <option key={termKey(item)} value={termKey(item)}>{termLabel(item, lang)} ({termKey(item)})</option>)}
      </select>
    </div>
  );
  // 手機版沒有側欄：學期改成標題上方的小選單（每個學期有自己的工作表與 Portal 課表）。
  const termMini = (
    <span className="term-mini">
      <select aria-label={t('semester')} value={termKey(ws.term)} onChange={changeTerm}>
        {ws.terms.map((item) => <option key={termKey(item)} value={termKey(item)} title={termLabel(item, lang)}>{termKey(item)}</option>)}
      </select>
      <ChevronDown size={12} aria-hidden="true" />
    </span>
  );

  const searchSection = (
    <div className="section">
      <span className="kicker">{t('search')}</span>
      <SearchPanel ws={ws} filters={filters} setFilters={setFilters} seats={seats.board} onOpen={setOpenCourse} onToggle={toggleCourse} myGrade={profile.grade} />
    </div>
  );

  // 課表上方的工作表列：切換、新增（重新命名、複製、刪除、分享在標題旁的「⋯」）。
  const sheetBar = (
    <div className="sheetbar" role="toolbar" aria-label={t('worksheets')}>
      <div className="sheets" aria-label={t('worksheets')}>
        {visibleSheets.map((sheet) => {
          const pinned = isPortalSheet(sheet);
          return (
            <button key={sheet.id} type="button" className={`chip ${sheet.id === ws.activeSheet.id ? 'active' : ''} ${pinned ? 'portal-chip' : ''} ${dragSheet === sheet.id ? 'dragging' : ''}`}
              aria-pressed={sheet.id === ws.activeSheet.id} title={pinned ? t('portalChipTitle') : t('dragToReorder')}
              draggable={!pinned} onDragStart={(event) => { setDragSheet(sheet.id); event.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(event) => { if (dragSheet && !pinned) event.preventDefault(); }}
              onDrop={(event) => { event.preventDefault(); if (dragSheet) ws.moveSheet(dragSheet, sheet.id); setDragSheet(null); }}
              onDragEnd={() => setDragSheet(null)}
              onClick={() => ws.setActiveSheet(sheet.id)} onDoubleClick={() => { if (!pinned) setRenaming({ id: sheet.id, name: sheet.name }); }}>
              {pinned && <Lock size={11} aria-hidden="true" />}{sheet.name}
            </button>
          );
        })}
        <button type="button" className="chip" aria-label={t('addSheet')} title={t('addSheet')} onClick={addSheet}><Plus size={13} /></button>
      </div>
    </div>
  );

  const header = (
    <div className="head">
      <div style={{ minWidth: 0 }}>
        <div className="kicker gold">{phone ? termMini : termKey(ws.term)} · {user ? t('worksheetNo', sheetIndex) : t('guestKicker')}</div>
        {renaming ? (
          <form className="rename" onSubmit={(event) => { event.preventDefault(); finishRename(); }}>
            <input className="field" autoFocus maxLength={40} aria-label={t('sheetName')} value={renaming.name}
              onChange={(event) => setRenaming({ ...renaming, name: event.target.value })} onBlur={finishRename}
              onKeyDown={(event) => { if (event.key === 'Escape') setRenaming(null); }} />
          </form>
        ) : (
          <div className="title-row">
            <button type="button" className="title" onClick={startRename} title={ws.readOnly ? t('portalChipTitle') : t('renameHint')}>{ws.activeSheet.name}</button>
            <button type="button" className={`more-btn ${sheetMenu ? 'open' : ''}`} aria-label={t('sheetActions')} title={t('sheetActions')} aria-haspopup="menu" aria-expanded={Boolean(sheetMenu)}
              onClick={(event) => setSheetMenu(sheetMenu ? null : event.currentTarget)}><MoreHorizontal size={18} /></button>
          </div>
        )}
      </div>
      <div className="stats">
        {!phone && <div className="stat"><b>{stats.courses}</b><span>{t('statCourses')}</span></div>}
        {!phone && <div className="stat"><b>{stats.credits}</b><span>{t('statCredits')}</span></div>}
        {!phone && <div className={`stat ${stats.clashes ? 'bad' : ''}`}><b>{stats.clashes}</b><span>{t('statClashes')}</span></div>}
        {!phone && <div className="divider" />}
        {user && !phone && <span className="note" role="status" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><span className={`dot ${sync.tone}`} />{sync.short}</span>}
        {!user && (
          <button type="button" className="pill" style={{ height: phone ? 36 : 42, padding: phone ? '0 12px' : '0 16px', fontSize: phone ? 13 : 14, borderColor: 'var(--accent)' }} onClick={onSignIn} disabled={!onSignIn}>
            <GoogleMark /> {phone ? t('signIn') : t('signInGoogle')}
          </button>
        )}
        {(user || liveNotices.length > 0) && (
          <button type="button" className={`pill icon-pill bell-btn ${inbox.unread || tuckedCount ? 'has' : ''}`} aria-label={t('inboxBell', inbox.unread, tuckedCount)} title={t('inboxBell', inbox.unread, tuckedCount)} onClick={() => setDialog('notices')}>
            <Bell size={16} aria-hidden="true" />{inbox.unread > 0 && <span key={inbox.unread} className="bell-badge">{inbox.unread > 99 ? '99+' : inbox.unread}</span>}
          </button>
        )}
        {(user || !phone) && <Avatar user={user} profile={profile} onClick={(event) => setMenuAnchor(menuAnchor ? null : event.currentTarget)} />}
      </div>
    </div>
  );

  const banners = (
    <>
      <InviteBanners invites={invites} ws={ws} />
      {update.latest && (
        <div className="banner info" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1 }}>{t('updateAvailable', update.latest.version)}</span>
          <button type="button" className="btn sm primary" onClick={update.apply}>{t('updateNow')}</button>
        </div>
      )}
      {maintenanceActive(site) && isAdmin && <div className="banner" role="status">{t('maintenanceAdmin')}</div>}
      {liveNotices.filter((item) => !hiddenNotices.includes(announcementId(item))).map((item) => (
        <div key={item.id} className={`banner announce ${item.level === 'warn' ? '' : 'info'}`} role="status">
          <span style={{ whiteSpace: 'pre-line', flex: 1 }}>
            {linkifyAnnouncement(item.text).map((part, index) => (part.href
              ? <a key={index} href={part.href} target="_blank" rel="noreferrer noopener">{part.text}</a>
              : <React.Fragment key={index}>{part.text}</React.Fragment>))}
          </span>
          <button type="button" className="btn ghost sm" aria-label={t('noticeToBell')} title={t('noticeToBell')} onClick={() => {
            saveHiddenNotices([...hiddenNotices, announcementId(item)]);
            toast(t('noticeMoved'));
          }}><X size={13} /></button>
        </div>
      ))}
      {deadlineSoon(getRegistrationInfo(ws.term)) && <div className="banner" role="status">{t('deadlineBanner', deadlineSoon(getRegistrationInfo(ws.term)))}</div>}
      {ws.undo && (
        <div className="banner info" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1 }}>{ws.undo.label}</span>
          <button type="button" className="btn sm" onClick={() => { if (ws.restoreUndo()) toast(t('undoDone')); }}>{t('undo')}</button>
        </div>
      )}
      {ws.readOnly && <div className="banner info" role="status">{t('portalReadOnlyBanner', ws.activeSheet.fetchedAt ? new Date(ws.activeSheet.fetchedAt).toLocaleDateString(lang === 'en' ? 'en-US' : 'zh-TW') : '')}</div>}
      {sync.banner && <div className="banner" role="alert">{sync.banner}</div>}
      {ws.conflicts.length > 0 && <div className="banner" role="status">⚠ {conflictText(ws.conflicts, t, lang)}{t('conflictTail')}</div>}
      {ws.catalog.status === 'error' && <div className="banner" role="alert">{t('catalogError', ws.catalog.error)}</div>}
    </>
  );

  const legend = (
    <div className="legend">
      <span><i className="req" />{t('legendReq')}</span><span><i className="ele" />{t('legendEle')}</span><span><i className="ge" />{t('legendGe')}</span><span><i className="clash" />{t('legendClash')}</span>
    </div>
  );

  const scheduleView = (
    <>
      {header}
      {banners}
      {sheetBar}
      {phone ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span className="muted" style={{ fontSize: 15 }}>{t('phoneSummary', stats.courses, stats.credits)}{ws.conflicts.length ? <span className="warn">{t('phoneHasClash')}</span> : ''}</span>
            <div className="seg" role="group" aria-label={t('viewMode')}>
              <button type="button" aria-pressed={view === 'day'} onClick={() => setView('day')}>{t('viewDay')}</button>
              <button type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>{t('viewWeek')}</button>
            </div>
          </div>
          {view === 'day'
            ? <DayView courses={ws.busyCourses} conflicts={ws.conflicts} day={day} setDay={setDay} onOpen={openItem} />
            : <div id="n1-grid"><WeekGrid courses={ws.busyCourses} conflicts={ws.conflicts} onOpen={openItem} compact /></div>}
          <p className="note" style={{ textAlign: 'center' }}>{t('tapHint')}</p>
        </>
      ) : (
        <>
          <div id="n1-grid"><WeekGrid courses={ws.busyCourses} conflicts={ws.conflicts} onOpen={openItem} compact={tablet} /></div>
          {legend}
        </>
      )}
      {unscheduled.length > 0 && <p className="unscheduled">{t('unscheduled', unscheduled.map((course) => courseName(course, lang)))}</p>}
      {!ws.courses.length && ws.catalog.status === 'ready' && (
        <div className="banner info">{t('emptySheet')}<button type="button" className="btn" style={{ marginLeft: 'auto' }} onClick={openSearch}><SearchIcon size={14} /> {t('search')}</button></div>
      )}
    </>
  );

  const meView = (
    <>
      <div className="kicker gold">{t('me')}</div>
      <h1 className="title" style={{ cursor: 'default' }}>{profile.displayName || user?.displayName || t('guest')}</h1>
      <div className="panel">
        <div className="list">
          {user && <div className="row"><span className={`dot ${sync.tone}`} /><span>{sync.label}</span>{sync.retry && <button type="button" className="btn" style={{ marginLeft: 'auto' }} onClick={sync.retry}>{t('syncNow')}</button>}</div>}
          <button type="button" className="tool" onClick={() => setDialog('profile')}><User size={17} />{t('profileItem')}</button>
          <button type="button" className="tool" onClick={() => setDialog('portal')}><BookOpenCheck size={17} />{t('portalTitle')}{portal.hidden ? <span className="end">{t('hidden')}</span> : null}</button>
          <button type="button" className="tool" onClick={() => setDialog('credits')}><GraduationCap size={17} />{t('creditsItem')}</button>
          <button type="button" className="tool" onClick={() => setDialog('friends')}><UsersIcon size={17} />{t('friendsItem')}</button>
          <button type="button" className="tool" onClick={() => setDialog('review')}><History size={17} />{t('reviewItem')}</button>
          <button type="button" className="tool" onClick={() => setDialog('colors')}><Palette size={17} />{t('colorsItem')}</button>
          {seats.enabled && <button type="button" className="tool" onClick={() => setDialog('track')}><BellRing size={17} />{t('trackItem')}{seats.watches.length ? <span className="end">{seats.watches.length}</span> : null}</button>}
          {user && db && notifyOn && <button type="button" className="tool" onClick={() => setDialog('notify')}><Bell size={17} />{t('notifyItem')}</button>}
          {user && db && <button type="button" className="tool" onClick={() => setDialog('inboxHistory')}><History size={17} />{t('inboxHistory')}{inbox.history.length ? <span className="end">{inbox.history.length}</span> : null}</button>}
          {isAdmin && <a className="tool" href="/admin" style={{ color: 'inherit', textDecoration: 'none' }}><Wrench size={17} />{t('adminItem')}</a>}
        </div>
      </div>
      <div className="panel setting-row">
        <b>{t('language')}</b>
        <LanguageSwitch />
      </div>
      <div className="panel setting-row">
        <b>{t('theme')}</b>
        <ThemeSwitch theme={theme} />
      </div>
      {user
        ? <button type="button" className="btn danger" onClick={onSignOut}>{t('signOut')}</button>
        : <button type="button" className="btn primary" style={{ height: 48 }} onClick={onSignIn} disabled={!onSignIn}>{t('signInGoogleLong')}</button>}
      <p className="note" style={{ textAlign: 'center' }} title={buildLabel()}>{termKey(ws.term)}{releaseLabel() ? ` · ${t('appVersionLabel', releaseLabel())}` : ''}</p>
    </>
  );

  let main;
  if (phone && tab === 'search') {
    main = (
      <>
        <div className="kicker gold">{termMini}</div>
        <h1 className="title" style={{ cursor: 'default' }}>{t('search')}</h1>
        <SearchPanel ws={ws} filters={filters} setFilters={setFilters} seats={seats.board} onOpen={setOpenCourse} onToggle={toggleCourse} myGrade={profile.grade} />
      </>
    );
  } else if (phone && tab === 'tools') {
    main = (
      <>
        <div className="kicker gold">{termKey(ws.term)}</div>
        <h1 className="title" style={{ cursor: 'default' }}>{t('tools')}</h1>
        <ToolList {...toolProps} />
      </>
    );
  } else if (phone && tab === 'me') {
    main = meView;
  } else {
    main = scheduleView;
  }

  return (
    <div className="n1" data-theme={theme.theme} style={courseColors.style}>
      <div className="layout">
        {tablet && !phone && (
          <nav className="rail" aria-label={t('mainNav')}>
            <span className="brand-mark" aria-hidden="true" style={{ marginBottom: 14 }}><CalendarMark /></span>
            <button type="button" aria-pressed={drawer && !toolsOpen} onClick={() => { setToolsOpen(false); setDrawer(!drawer); }}><Menu size={18} />{t('navMenu')}</button>
            <button type="button" aria-pressed={!drawer} onClick={() => { setToolsOpen(false); setDrawer(false); }}><LayoutGrid size={18} />{t('navSchedule')}</button>
            <button type="button" onClick={openSearch}><SearchIcon size={18} />{t('navSearch')}</button>
            <button type="button" aria-pressed={toolsOpen} onClick={openTools}><Wrench size={18} />{t('navTools')}</button>
            <button type="button" onClick={() => setDialog('share')}><Download size={18} />{t('navShare')}</button>
            <button type="button" onClick={() => setDialog('schedule')}><Clock size={18} />{t('navDates')}</button>
            <span className="spacer" />
            <button type="button" onClick={theme.toggle} aria-label={t('themeToggle')}>{theme.theme === 'night' ? <Moon size={18} /> : <Sun size={18} />}{theme.theme === 'night' ? t('themeNight') : t('themeDay')}</button>
          </nav>
        )}
        {!phone && (
          <aside className={`side ${drawer ? 'open' : ''}`} aria-label={t('workspace')}>
            <div className="brand">
              <button ref={toolsButtonRef} type="button" className="tools-pill" aria-expanded={toolsOpen} aria-haspopup="dialog" aria-label={t('toolsOpen')} onClick={() => setToolsOpen((open) => !open)}>
                <Wrench size={15} aria-hidden="true" /><span>{t('tools')}</span>
              </button>
              <div className="brand-text">
                <div className="brand-name">{t('brandName')}</div>
                <div className="kicker" title={buildLabel()}>{t('brandSub')}{releaseLabel() ? <> · <span style={{ textTransform: 'none' }}>{releaseLabel()}</span></> : null}</div>
              </div>
              <button type="button" className="pill icon-pill" onClick={theme.toggle} aria-label={t('themeToggle')} title={t('themeToggle')}>{themeIcon}</button>
            </div>
            <div className="rule" style={{ margin: '0 22px' }} />
            <div className="side-scroll">
              {termPicker}
              {searchSection}
            </div>
            {toolsOpen && <ToolMenu groups={desktopTools.groups} anchorRef={toolsButtonRef} onClose={() => setToolsOpen(false)} />}
          </aside>
        )}
        <main className="main" onClick={() => { if (drawer && tablet) { setDrawer(false); setToolsOpen(false); } }}>
          {main}
        </main>
      </div>

      {phone && (
        <nav className="tabs" aria-label={t('mainNav')} style={{ '--tab': TABS.indexOf(tab), '--tabs': TABS.length }}>
          <span className="tab-blob" aria-hidden="true"><i key={tab} /></span>
          <button type="button" aria-pressed={tab === 'schedule'} onClick={() => setTab('schedule')}><CalendarRange size={20} />{t('navSchedule')}</button>
          <button type="button" aria-pressed={tab === 'search'} onClick={() => setTab('search')}><SearchIcon size={20} />{t('navSearch')}</button>
          <button type="button" aria-pressed={tab === 'tools'} onClick={() => setTab('tools')}><Menu size={20} />{t('navTools')}</button>
          <button type="button" aria-pressed={tab === 'me'} onClick={() => setTab('me')}><User size={20} />{t('navMe')}</button>
        </nav>
      )}

      {menuAnchor && (
        <AvatarMenu anchor={menuAnchor} user={user} profile={profile} departments={ws.catalog.departments} sync={sync} theme={theme} isAdmin={isAdmin} seats={seats} courseBot={courseBot}
          onClose={() => setMenuAnchor(null)} onProfile={() => setDialog('profile')} onPortal={() => setDialog('portal')} onCredits={() => setDialog('credits')} onFriends={() => setDialog('friends')} onReview={() => setDialog('review')} onColors={() => setDialog('colors')} onHistory={user && db ? () => setDialog('inboxHistory') : null}
          onTrack={() => setDialog('track')} onNotify={user && db && notifyOn ? () => setDialog('notify') : null}
          onSignIn={onSignIn} onSignOut={onSignOut} />
      )}
      {openCourse && <CourseDetail course={openCourse} ws={ws} user={user} isAdmin={Boolean(isAdmin)} seatsCtx={seats.enabled ? seats : null} onClose={() => setOpenCourse(null)} onToggle={toggleCourse} />}
      {dialog === 'share' && <ShareDialog ws={ws} user={user} onClose={() => setDialog(null)} />}
      {dialog === 'shareSheet' && <ShareSheetDialog ws={ws} sheet={ws.activeSheet} user={user} invites={invites} onSignIn={onSignIn} emailAllowed={siteFlag(site, 'shareInvite')} onClose={() => setDialog(null)} />}
      {sheetMenu && (
        <SheetMenu anchor={sheetMenu} canDelete={ws.sheets.length > 1} readOnly={ws.readOnly} onClose={() => setSheetMenu(null)}
          onRename={startRename} onDuplicate={duplicateSheet} onDelete={deleteSheet} onShare={() => setDialog('shareSheet')} />
      )}
      {dialog === 'schedule' && <ScheduleDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'events' && <EventsDialog ws={ws} editId={eventEdit} onClose={() => { setDialog(null); setEventEdit(null); }} />}
      {dialog === 'planner' && <PlannerDialog ws={ws} onClose={() => setDialog(null)} />}
      {whatsNew.open && !dialog && !portalPayload && <WhatsNewDialog entries={whatsNew.entries} onClose={whatsNew.close} />}
      {(dialog === 'exportImage' || dialog === 'exportPdf') && <ExportDialog ws={ws} kind={dialog === 'exportPdf' ? 'pdf' : 'image'} theme={theme.theme} onClose={() => setDialog(null)} />}
      {dialog === 'compare' && <CompareSheetsDialog sheets={ws.sheets} activeId={ws.activeSheet.id} onClose={() => setDialog(null)} />}
      {dialog === 'data' && <DataUpdateDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'portal' && <PortalDialog portal={portal} onClose={() => setDialog(null)} />}
      {dialog === 'notices' && (
        <NoticeCenter inbox={inbox} notices={liveNotices} hiddenNotices={hiddenNotices} saveHiddenNotices={saveHiddenNotices}
          signedIn={Boolean(user && db)} onSignIn={onSignIn} onHistory={() => setDialog('inboxHistory')}
          onSettings={user && db && notifyOn ? () => setDialog('notify') : null} onClose={() => setDialog(null)} />
      )}
      {dialog === 'inboxHistory' && user && db && <InboxHistoryDialog inbox={inbox} onClose={() => setDialog(null)} />}
      {syncChoice && (
        <Dialog label={t('syncChoiceTitle')} onClose={() => syncChoice.choose('cloud')}>
          <DialogHead kicker={t('syncChoiceKicker')} title={t('syncChoiceTitle')} sub={t('syncChoiceSub')} onClose={() => syncChoice.choose('cloud')} />
          <div className="sync-compare">
            <div><small>{t('syncChoiceLocal')}</small><b>{t('syncChoiceCount', syncChoice.local.sheets, syncChoice.local.courses)}</b></div>
            <div><small>{t('syncChoiceCloud')}</small><b>{t('syncChoiceCount', syncChoice.cloud.sheets, syncChoice.cloud.courses)}</b></div>
          </div>
          <div className="choice-list">
            {['merge', 'cloud', 'local'].map((value) => (
              <button key={value} type="button" className={`choice ${value === 'merge' ? 'on' : ''}`} style={{ textAlign: 'left', cursor: 'pointer' }}
                onClick={() => { if (value === 'local' && !window.confirm(t('syncChoiceLocalConfirm'))) return; syncChoice.choose(value); toast(t('syncChoiceDone')[value]); }}>
                <span><b>{t('syncChoiceOptions')[value][0]}</b><small>{t('syncChoiceOptions')[value][1]}</small></span>
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {dialog === 'manual' && manual.enabled && <Suspense fallback={null}><ManualDialog published={manual.notes} onClose={() => setDialog(null)} /></Suspense>}
      {dialog === 'credits' && <CreditsDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'friends' && <FriendsDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'review' && <ReviewDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'colors' && <ColorsDialog colors={courseColors} onClose={() => setDialog(null)} />}
      {dialog === 'gcal' && user && <GoogleCalendarDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'feedback' && <FeedbackDialog user={user} onClose={() => setDialog(null)} />}
      {dialog === 'stats' && <StatsDialog courseCount={ws.catalog.courses.length} onClose={() => setDialog(null)} />}
      {dialog === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {portalPayload && <PortalImportConfirm ws={ws} portal={portal} payload={portalPayload} onClose={() => setPortalPayload(null)} onOpenPortal={() => { setPortalPayload(null); setDialog('portal'); }} />}
      {dialog === 'track' && seats.enabled && (
        <TrackingDialog seats={seats} ws={ws} onClose={() => setDialog(null)}
          onOpenCourse={(course) => { setDialog(null); setOpenCourse(course); }}
          onSchool={() => setDialog('assistant')} onNotify={() => setDialog('notify')} />
      )}
      {dialog === 'notify' && user && db && notifyOn && <NotifyDialog user={user} onClose={() => setDialog(null)} />}
      {dialog === 'profile' && <ProfileDialog user={user} profile={profile} setProfile={setProfile} departments={ws.catalog.departments} onClose={() => setDialog(null)} />}
      {dialog === 'assistant' && canAssistant && (
        <AssistantDialog user={user} ws={ws} seats={seats} portal={portal} canSeat={seats.enabled} canBot={courseBot}
          onOpenCourse={(course) => { setDialog(null); setOpenCourse(course); }} onTrack={() => setDialog('track')}
          onNotify={user && db && notifyOn ? () => setDialog('notify') : null} onClose={() => setDialog(null)} />
      )}
      {dialog === 'guide' && (
        <Dialog label={t('guideLabel')} onClose={() => setDialog(null)}>
          <DialogHead kicker={t('guideKicker')} title={t('guideTitle')} onClose={() => setDialog(null)} />
          <Welcome theme={theme} onStart={() => setDialog(null)} />
        </Dialog>
      )}
      {incoming && (
        <Dialog label={t('incomingLabel')} onClose={() => { setIncoming(null); window.history.replaceState(null, '', window.location.pathname); }}>
          <DialogHead kicker={t('incomingKicker')} title={t('incomingLabel')} sub={incoming.sheets.map((sheet) => t('incomingSheet', sheet.name, sheet.keys.length)).join(t('incomingJoin'))}
            onClose={() => { setIncoming(null); window.history.replaceState(null, '', window.location.pathname); }} />
          <p className="note">{t('incomingNote', termKey(ws.term))}</p>
          <div className="actions">
            {['merge', 'replace'].map((mode) => (
              <button key={mode} type="button" className={`btn ${mode === 'merge' ? 'primary' : ''}`} onClick={() => {
                if (mode === 'replace' && !window.confirm(t('replaceConfirm'))) return;
                const count = ws.importShared(incoming, mode);
                toast(count ? t(mode === 'merge' ? 'mergedCount' : 'replacedCount', count) : t('sharedEmpty'), count ? 'info' : 'error');
                setIncoming(null);
                window.history.replaceState(null, '', window.location.pathname);
              }}>{mode === 'merge' ? t('merge') : t('replace')}</button>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}

export default function New001App({ account }) {
  return <ToastHost><Inner account={account} /></ToastHost>;
}
