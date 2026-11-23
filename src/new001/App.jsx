import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellRing, Bot, CalendarRange, Clock, Download, LayoutGrid, Menu, Moon, MoreHorizontal, Plus, Search as SearchIcon, Sun, User, Wrench } from 'lucide-react';
import { termKey } from '../lib/termScheduleStore.js';
import { useWorkspace } from './useWorkspace.js';
import { useSeats } from './useSeats.js';
import { courseName, dayLabel, parseShareHash, termLabel } from './model.js';
import { Dialog, DialogHead, ToastHost, useTheme, useToast } from './ui.jsx';
import { DayView, WeekGrid } from './Timetable.jsx';
import SearchPanel from './Search.jsx';
import CourseDetail from './CourseDetail.jsx';
import { DataUpdateDialog, ExportDialog, ScheduleDialog, ShareDialog, ToolList, ToolMenu, useToolGroups } from './Tools.jsx';
import { NotifyDialog, PortalImportDialog, TrackingDialog } from './Me.jsx';
import { Avatar, AvatarMenu, CalendarMark, LanguageSwitch, ProfileDialog, SchoolLoginDialog, ThemeSwitch, VaultDialog, Welcome, useProfile } from './Account.jsx';
import { InviteBanners, SheetMenu, ShareSheetDialog } from './Sheets.jsx';
import CourseBotDialog from './CourseBot.jsx';
import { useInvites } from './invites.js';
import { useI18n } from './i18n.js';
import './new001.css';

const WELCOME_KEY = 'yzu_new001_welcomed_v1';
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
  const { user, db, permissions, controller, sync, onSignIn, onSignOut, isAdmin } = account;
  const courseBot = Boolean(permissions?.courseBot);
  const { t, lang } = useI18n();
  const toast = useToast();
  const theme = useTheme();
  const ws = useWorkspace({ controller, t });
  const seats = useSeats({ user, db, permissions, term: ws.term });
  const invites = useInvites({ user, db });
  const [profile, setProfile] = useProfile();
  const phone = useMedia('(max-width: 767px)');
  const tablet = useMedia('(max-width: 1199px)');
  const [welcomed, setWelcomed] = useState(() => { try { return localStorage.getItem(WELCOME_KEY) === '1'; } catch { return true; } });
  const [filters, setFilters] = useState(() => ({ query: '', dept: 'ALL', category: 'ALL', slots: [], slotMode: 'within', noConflict: false }));
  const [openCourse, setOpenCourse] = useState(null);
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
  const sep = lang === 'en' ? ' · ' : '・';

  // 個人資料的系所當作找課預設篩選。
  useEffect(() => {
    if (profile.dept) setFilters((previous) => (previous.dept === 'ALL' && !previous.query ? { ...previous, dept: profile.dept } : previous));
  }, [profile.dept]);

  // 分享連結：目錄載入後詢問要覆蓋還是合併。
  useEffect(() => {
    if (ws.catalog.status !== 'ready') return;
    const shared = parseShareHash(window.location.hash);
    if (!shared) return;
    if (shared.term && termKey(shared.term) !== termKey(ws.term)) {
      if (ws.terms.some((item) => termKey(item) === termKey(shared.term))) ws.setTerm(shared.term);
      else toast(t('sharedTermMissing', termKey(shared.term)), 'error');
      return;
    }
    setIncoming(shared);
  }, [ws.catalog.status, ws.term]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleCourse = useCallback((course) => {
    const name = courseName(course, lang);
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
    setTab('schedule');
    setRenaming({ id: ws.activeSheet.id, name: ws.activeSheet.name });
  }, [ws.activeSheet.id, ws.activeSheet.name]);
  const finishRename = () => {
    if (!renaming) return;
    const changed = renaming.name.trim() && renaming.name.trim() !== ws.sheets.find((sheet) => sheet.id === renaming.id)?.name;
    ws.renameSheet(renaming.id, renaming.name);
    setRenaming(null);
    if (changed) toast(t('sheetRenamed'));
  };
  const addSheet = () => { ws.addSheet(t('newSheetName', ws.sheets.length + 1)); toast(t('sheetAdded')); };
  const duplicateSheet = () => { ws.duplicateSheet(); toast(t('sheetDuplicated')); };
  const deleteSheet = () => {
    if (window.confirm(t('deleteSheetConfirm', ws.activeSheet.name))) { ws.deleteSheet(ws.activeSheet.id); toast(t('sheetDeleted')); }
  };

  const toolProps = {
    ws,
    onShare: () => setDialog('share'),
    onShareSheet: () => setDialog('shareSheet'),
    onSchedule: () => setDialog('schedule'),
    onGuide: () => setDialog('guide'),
    onRename: startRename,
    onExport: (kind) => setDialog(kind === 'pdf' ? 'exportPdf' : 'exportImage'),
    onDataLog: () => setDialog('data'),
    onPortal: () => setDialog('portal'),
  };
  // 電腦版果凍選單的工具與檔案選擇框放在這一層，選單關閉後匯入仍能收到檔案。
  const desktopTools = useToolGroups(toolProps);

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

  if (!welcomed) {
    return (
      <div className="n1" data-theme={theme.theme}>
        <Welcome theme={theme} onStart={() => { try { localStorage.setItem(WELCOME_KEY, '1'); } catch { /* 偏好只影響本機 */ } setWelcomed(true); }} />
      </div>
    );
  }

  const themeIcon = theme.theme === 'night' ? <Moon size={14} style={{ color: 'var(--accent)' }} /> : <Sun size={14} style={{ color: 'var(--accent)' }} />;

  const termPicker = (
    <div className="section" style={{ borderTop: 'none' }}>
      <label htmlFor="n1-term" className="kicker">{t('semester')}</label>
      <select id="n1-term" className="field" value={termKey(ws.term)} onChange={(event) => {
        const next = ws.terms.find((item) => termKey(item) === event.target.value);
        if (next) ws.setTerm(next);
      }}>
        {ws.terms.map((item) => <option key={termKey(item)} value={termKey(item)}>{termLabel(item, lang)} ({termKey(item)})</option>)}
      </select>
    </div>
  );

  const searchSection = (
    <div className="section">
      <span className="kicker">{t('search')}</span>
      <SearchPanel ws={ws} filters={filters} setFilters={setFilters} seats={seats.board} onOpen={setOpenCourse} onToggle={toggleCourse} />
    </div>
  );

  // 課表上方的工作表列：切換、新增（重新命名、複製、刪除、分享在標題旁的「⋯」）。
  const sheetBar = (
    <div className="sheetbar" role="toolbar" aria-label={t('worksheets')}>
      <div className="sheets" aria-label={t('worksheets')}>
        {ws.sheets.map((sheet) => (
          <button key={sheet.id} type="button" className={`chip ${sheet.id === ws.activeSheet.id ? 'active' : ''}`} aria-pressed={sheet.id === ws.activeSheet.id}
            onClick={() => ws.setActiveSheet(sheet.id)} onDoubleClick={() => setRenaming({ id: sheet.id, name: sheet.name })}>
            {sheet.name}
          </button>
        ))}
        <button type="button" className="chip" aria-label={t('addSheet')} title={t('addSheet')} onClick={addSheet}><Plus size={13} /></button>
      </div>
    </div>
  );

  const header = (
    <div className="head">
      <div style={{ minWidth: 0 }}>
        <div className="kicker gold">{termKey(ws.term)} · {user ? t('worksheetNo', sheetIndex) : t('guestKicker')}</div>
        {renaming ? (
          <form className="rename" onSubmit={(event) => { event.preventDefault(); finishRename(); }}>
            <input className="field" autoFocus maxLength={40} aria-label={t('sheetName')} value={renaming.name}
              onChange={(event) => setRenaming({ ...renaming, name: event.target.value })} onBlur={finishRename}
              onKeyDown={(event) => { if (event.key === 'Escape') setRenaming(null); }} />
          </form>
        ) : (
          <div className="title-row">
            <button type="button" className="title" onClick={startRename} title={t('renameHint')}>{ws.activeSheet.name}</button>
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
        {(user || !phone) && <Avatar user={user} profile={profile} onClick={(event) => setMenuAnchor(menuAnchor ? null : event.currentTarget)} />}
      </div>
    </div>
  );

  const banners = (
    <>
      <InviteBanners invites={invites} ws={ws} />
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
            ? <DayView courses={ws.courses} conflicts={ws.conflicts} day={day} setDay={setDay} onOpen={setOpenCourse} />
            : <div id="n1-grid"><WeekGrid courses={ws.courses} conflicts={ws.conflicts} onOpen={setOpenCourse} compact /></div>}
          <p className="note" style={{ textAlign: 'center' }}>{t('tapHint')}</p>
        </>
      ) : (
        <>
          <div id="n1-grid"><WeekGrid courses={ws.courses} conflicts={ws.conflicts} onOpen={setOpenCourse} compact={tablet} /></div>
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
          {seats.enabled && <button type="button" className="tool" onClick={() => setDialog('track')}><BellRing size={17} />{t('trackItem')}{seats.watches.length ? <span className="end">{seats.watches.length}</span> : null}</button>}
          {user && db && <button type="button" className="tool" onClick={() => setDialog('notify')}><Bell size={17} />{t('notifyItem')}</button>}
          {courseBot && user && <button type="button" className="tool" onClick={() => setDialog('bot')}><Bot size={17} />{t('botItem')}</button>}
          {courseBot && <button type="button" className="tool" onClick={() => setDialog('vault')}><Wrench size={17} />{t('vaultItem')}</button>}
          {seats.enabled && <button type="button" className="tool" onClick={() => setDialog('school')}><Clock size={17} />{t('schoolItem')}{seats.signedInSchool ? t('schoolSignedIn') : ''}</button>}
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
      <p className="note" style={{ textAlign: 'center' }}>{termKey(ws.term)}{sep}<a href="/classic">{t('backToClassic')}</a></p>
    </>
  );

  let main;
  if (phone && tab === 'search') {
    main = (
      <>
        <div className="kicker gold">{termKey(ws.term)}</div>
        <h1 className="title" style={{ cursor: 'default' }}>{t('search')}</h1>
        <SearchPanel ws={ws} filters={filters} setFilters={setFilters} seats={seats.board} onOpen={setOpenCourse} onToggle={toggleCourse} />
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
    <div className="n1" data-theme={theme.theme}>
      {!phone && desktopTools.input}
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
                <div className="kicker">{t('brandSub')}</div>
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
          onClose={() => setMenuAnchor(null)} onProfile={() => setDialog('profile')} onVault={() => setDialog('vault')} onBot={() => setDialog('bot')} onSchool={() => setDialog('school')}
          onTrack={() => setDialog('track')} onNotify={user && db ? () => setDialog('notify') : null}
          onSignIn={onSignIn} onSignOut={onSignOut} />
      )}
      {openCourse && <CourseDetail course={openCourse} ws={ws} seatsCtx={seats.enabled ? seats : null} onClose={() => setOpenCourse(null)} onToggle={toggleCourse} />}
      {dialog === 'share' && <ShareDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'shareSheet' && <ShareSheetDialog ws={ws} sheet={ws.activeSheet} user={user} invites={invites} onSignIn={onSignIn} onClose={() => setDialog(null)} />}
      {sheetMenu && (
        <SheetMenu anchor={sheetMenu} canDelete={ws.sheets.length > 1} onClose={() => setSheetMenu(null)}
          onRename={startRename} onDuplicate={duplicateSheet} onDelete={deleteSheet} onShare={() => setDialog('shareSheet')} />
      )}
      {dialog === 'schedule' && <ScheduleDialog ws={ws} onClose={() => setDialog(null)} />}
      {(dialog === 'exportImage' || dialog === 'exportPdf') && <ExportDialog ws={ws} kind={dialog === 'exportPdf' ? 'pdf' : 'image'} theme={theme.theme} onClose={() => setDialog(null)} />}
      {dialog === 'data' && <DataUpdateDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'portal' && <PortalImportDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'track' && seats.enabled && (
        <TrackingDialog seats={seats} ws={ws} onClose={() => setDialog(null)}
          onOpenCourse={(course) => { setDialog(null); setOpenCourse(course); }}
          onSchool={() => setDialog('school')} onNotify={() => setDialog('notify')} />
      )}
      {dialog === 'notify' && user && db && <NotifyDialog user={user} onClose={() => setDialog(null)} />}
      {dialog === 'profile' && <ProfileDialog user={user} profile={profile} setProfile={setProfile} departments={ws.catalog.departments} onClose={() => setDialog(null)} />}
      {dialog === 'vault' && courseBot && <VaultDialog onClose={() => setDialog(null)} />}
      {dialog === 'bot' && courseBot && user && <CourseBotDialog user={user} ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'school' && seats.enabled && <SchoolLoginDialog seats={seats} onClose={() => setDialog(null)} />}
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
