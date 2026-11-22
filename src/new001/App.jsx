import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarRange, Clock, Download, LayoutGrid, Menu, Moon, Plus, Search as SearchIcon, Sun, User, Wrench } from 'lucide-react';
import { termKey } from '../lib/termScheduleStore.js';
import { useWorkspace } from './useWorkspace.js';
import { useSeats } from './useSeats.js';
import { DAY_NAMES, courseName, parseShareHash, termLabel } from './model.js';
import { Dialog, DialogHead, ToastHost, useTheme, useToast } from './ui.jsx';
import { DayView, WeekGrid } from './Timetable.jsx';
import SearchPanel from './Search.jsx';
import CourseDetail from './CourseDetail.jsx';
import { ScheduleDialog, ShareDialog, ToolList } from './Tools.jsx';
import { Avatar, AvatarMenu, CalendarMark, ProfileDialog, SchoolLoginDialog, VaultDialog, Welcome, useProfile } from './Account.jsx';
import './new001.css';

const WELCOME_KEY = 'yzu_new001_welcomed_v1';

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

function conflictText(conflicts) {
  const byPair = new Map();
  for (const { code, courses } of conflicts) {
    const names = courses.map(courseName).join('與');
    const day = Math.floor(code / 100);
    const id = `${day}|${names}`;
    const entry = byPair.get(id) || { day, names, periods: [] };
    entry.periods.push(code % 100);
    byPair.set(id, entry);
  }
  return [...byPair.values()].map(({ day, names, periods }) => {
    const first = Math.min(...periods);
    const last = Math.max(...periods);
    return `週${DAY_NAMES[day - 1]}第 ${first}${last > first ? `–${last}` : ''} 節：${names}衝堂`;
  }).join('；');
}

function GoogleMark() {
  return <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: '50%', border: '1px dashed var(--accent)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--mono)', fontSize: 11 }}>G</span>;
}

function Inner({ account }) {
  const { user, db, permissions, controller, sync, onSignIn, onSignOut, isAdmin } = account;
  const toast = useToast();
  const theme = useTheme();
  const ws = useWorkspace({ controller });
  const seats = useSeats({ user, db, permissions, term: ws.term });
  const [profile, setProfile] = useProfile();
  const phone = useMedia('(max-width: 767px)');
  const tablet = useMedia('(max-width: 1199px)');
  const [welcomed, setWelcomed] = useState(() => { try { return localStorage.getItem(WELCOME_KEY) === '1'; } catch { return true; } });
  const [filters, setFilters] = useState(() => ({ query: '', dept: 'ALL', category: 'ALL', day: 'ALL', noConflict: false }));
  const [openCourse, setOpenCourse] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [menuAnchor, setMenuAnchor] = useState(null);
  const [tab, setTab] = useState('schedule');
  const [drawer, setDrawer] = useState(false);
  const [view, setView] = useState('day');
  const [day, setDay] = useState(() => { const d = new Date().getDay(); return d >= 1 && d <= 5 ? d : 1; });
  const [renaming, setRenaming] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const searchRef = useRef(null);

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
      if (ws.terms.some((t) => termKey(t) === termKey(shared.term))) ws.setTerm(shared.term);
      else toast(`分享的課表屬於 ${termKey(shared.term)}，目前沒有該學期資料。`, 'error');
      return;
    }
    setIncoming(shared);
  }, [ws.catalog.status, ws.term]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleCourse = useCallback((course) => {
    if (ws.hasCourse(course)) {
      ws.removeCourse(course);
      toast(`已移出 ${courseName(course)}。`);
      return;
    }
    const result = ws.addCourse(course);
    if (result.ok) toast(result.clashes?.length ? `已加入 ${courseName(course)}（衝堂）。` : `已加入 ${courseName(course)}。`);
    else if (result.reason === 'conflict') toast(`與 ${courseName(result.clashes[0])} 衝堂。可在課表下方勾選「允許衝堂加選」。`, 'error');
  }, [toast, ws]);

  const sheetIndex = Math.max(0, ws.sheets.findIndex((sheet) => sheet.id === ws.activeSheet.id)) + 1;
  const clashPairs = new Set(ws.conflicts.flatMap(({ courses }) => courses.flatMap((a, i) => courses.slice(i + 1).map((b) => [a.id, b.id].sort().join('|')))));
  const stats = { courses: ws.courses.length, credits: ws.totalCredits, clashes: clashPairs.size };
  const unscheduled = ws.courses.filter((course) => !(course.times || []).length);
  const openSearch = () => {
    if (phone) setTab('search');
    else { setDrawer(true); setTimeout(() => document.getElementById('n1-q')?.focus(), 50); }
  };

  if (!welcomed) {
    return (
      <div className="n1" data-theme={theme.theme}>
        <Welcome theme={theme} onStart={() => { try { localStorage.setItem(WELCOME_KEY, '1'); } catch { /* 偏好只影響本機 */ } setWelcomed(true); }} />
      </div>
    );
  }

  const themeButton = (
    <button type="button" className="pill" onClick={theme.toggle} aria-label="切換晝夜主題">
      {theme.theme === 'night' ? <Moon size={14} style={{ color: 'var(--accent)' }} /> : <Sun size={14} style={{ color: 'var(--accent)' }} />}
      {theme.theme === 'night' ? '夜' : '晝'}
    </button>
  );

  const termPicker = (
    <div className="section" style={{ borderTop: 'none' }}>
      <label htmlFor="n1-term" className="kicker">Semester · 學期</label>
      <select id="n1-term" className="field" value={termKey(ws.term)} onChange={(event) => {
        const next = ws.terms.find((t) => termKey(t) === event.target.value);
        if (next) ws.setTerm(next);
      }}>
        {ws.terms.map((t) => <option key={termKey(t)} value={termKey(t)}>{termLabel(t)}（{termKey(t)}）</option>)}
      </select>
    </div>
  );

  const sheetPicker = (
    <div className="section">
      <div className="section-head">
        <span className="kicker">Worksheets · 工作表</span>
        <button type="button" className="btn icon" style={{ width: 28, height: 28 }} aria-label="新增工作表" onClick={() => { ws.addSheet(); toast('已新增工作表。'); }}><Plus size={13} /></button>
      </div>
      <div className="sheets">
        {ws.sheets.map((sheet) => (
          <button key={sheet.id} type="button" className={`chip ${sheet.id === ws.activeSheet.id ? 'active' : ''}`} onClick={() => ws.setActiveSheet(sheet.id)}
            onDoubleClick={() => setRenaming({ id: sheet.id, name: sheet.name })} title="點兩下重新命名">
            {sheet.name}
          </button>
        ))}
      </div>
      <span className="note" style={{ fontSize: 12 }}>點兩下工作表可重新命名</span>
    </div>
  );

  const searchSection = (
    <div className="section" ref={searchRef}>
      <span className="kicker">Search · 找課</span>
      <SearchPanel ws={ws} filters={filters} setFilters={setFilters} seats={seats.board} onOpen={setOpenCourse} onToggle={toggleCourse} />
    </div>
  );

  const toolsSection = (
    <div className="tools">
      <span className="kicker" style={{ marginBottom: 6 }}>Tools · 工具</span>
      <ToolList ws={ws} theme={theme.theme} onShare={() => setDialog('share')} onSchedule={() => setDialog('schedule')} onGuide={() => setDialog('guide')} />
    </div>
  );

  const header = (
    <div className="head">
      <div style={{ minWidth: 0 }}>
        <div className="kicker gold">{termKey(ws.term)} · {user ? `Worksheet ${String(sheetIndex).padStart(2, '0')}` : 'Guest · 存在這台裝置'}</div>
        {renaming?.id === ws.activeSheet.id ? (
          <form onSubmit={(event) => { event.preventDefault(); ws.renameSheet(renaming.id, renaming.name); setRenaming(null); }}>
            <input className="field" style={{ fontSize: 24, height: 48, marginTop: 6 }} autoFocus maxLength={40} aria-label="工作表名稱" value={renaming.name}
              onChange={(event) => setRenaming({ ...renaming, name: event.target.value })} onBlur={() => { ws.renameSheet(renaming.id, renaming.name); setRenaming(null); }} />
          </form>
        ) : (
          <button type="button" className="title" onClick={() => setRenaming({ id: ws.activeSheet.id, name: ws.activeSheet.name })} title="點一下重新命名">{ws.activeSheet.name}</button>
        )}
      </div>
      <div className="stats">
        {!phone && <div className="stat"><b>{stats.courses}</b><span>門課</span></div>}
        {!phone && <div className="stat"><b>{stats.credits}</b><span>學分</span></div>}
        {!phone && <div className={`stat ${stats.clashes ? 'bad' : ''}`}><b>{stats.clashes}</b><span>衝堂</span></div>}
        {!phone && <div className="divider" />}
        {user ? (
          <>
            {!phone && <span className="note" role="status" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><span className={`dot ${sync.tone}`} />{sync.short}</span>}
            <Avatar user={user} profile={profile} onClick={(event) => setMenuAnchor(menuAnchor ? null : event.currentTarget)} />
          </>
        ) : (
          <button type="button" className="pill" style={{ height: phone ? 36 : 42, padding: phone ? '0 12px' : '0 16px', fontSize: phone ? 13 : 14, borderColor: 'var(--accent)' }} onClick={onSignIn} disabled={!onSignIn}>
            <GoogleMark /> {phone ? '登入同步' : 'Google 登入同步'}
          </button>
        )}
      </div>
    </div>
  );

  const banners = (
    <>
      {sync.banner && <div className="banner" role="alert">{sync.banner}</div>}
      {ws.conflicts.length > 0 && <div className="banner" role="status">⚠ {conflictText(ws.conflicts)}，點選課程可移出。</div>}
      {ws.catalog.status === 'error' && <div className="banner" role="alert">課程資料載入失敗：{ws.catalog.error}</div>}
    </>
  );

  const legend = (
    <div className="legend">
      <span><i className="req" />必修</span><span><i className="ele" />選修</span><span><i className="ge" />通識・共同</span><span><i className="clash" />衝堂</span>
      <span className="spacer" />
      <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', color: 'var(--ink)' }}>
        <input type="checkbox" checked={ws.allowConflict} onChange={(event) => ws.setAllowConflict(event.target.checked)} /> 允許衝堂加選
      </label>
    </div>
  );

  const scheduleView = (
    <>
      {header}
      {banners}
      {phone ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span className="muted" style={{ fontSize: 15 }}>{stats.courses} 門課・{stats.credits} 學分{ws.conflicts.length ? <span className="warn">・有衝堂</span> : ''}</span>
            <div className="seg" role="group" aria-label="檢視方式">
              <button type="button" aria-pressed={view === 'day'} onClick={() => setView('day')}>日</button>
              <button type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>週</button>
            </div>
          </div>
          <div className="sheets">{ws.sheets.map((sheet) => <button key={sheet.id} type="button" className={`chip ${sheet.id === ws.activeSheet.id ? 'active' : ''}`} onClick={() => ws.setActiveSheet(sheet.id)}>{sheet.name}</button>)}
            <button type="button" className="chip" aria-label="新增工作表" onClick={() => ws.addSheet()}><Plus size={13} /></button></div>
          {view === 'day'
            ? <DayView courses={ws.courses} conflicts={ws.conflicts} day={day} setDay={setDay} onOpen={setOpenCourse} />
            : <div id="n1-grid"><WeekGrid courses={ws.courses} conflicts={ws.conflicts} onOpen={setOpenCourse} compact /></div>}
          <p className="note" style={{ textAlign: 'center' }}>點課程可看課綱與選課訊息。</p>
        </>
      ) : (
        <>
          <div id="n1-grid"><WeekGrid courses={ws.courses} conflicts={ws.conflicts} onOpen={setOpenCourse} compact={tablet} /></div>
          {legend}
        </>
      )}
      {unscheduled.length > 0 && <p className="unscheduled">時間未定：{unscheduled.map(courseName).join('、')}</p>}
      {!ws.courses.length && ws.catalog.status === 'ready' && (
        <div className="banner info">這張工作表還沒有課。<button type="button" className="btn" style={{ marginLeft: 'auto' }} onClick={openSearch}><SearchIcon size={14} /> 找課</button></div>
      )}
    </>
  );

  const meView = (
    <>
      <div className="kicker gold">Me · 我的</div>
      <h1 className="title" style={{ cursor: 'default' }}>{profile.displayName || user?.displayName || '訪客'}</h1>
      <div className="panel">
        <div className="list">
          {user && <div className="row"><span className={`dot ${sync.tone}`} /><span>{sync.label}</span>{sync.retry && <button type="button" className="btn" style={{ marginLeft: 'auto' }} onClick={sync.retry}>立即同步</button>}</div>}
          <button type="button" className="tool" onClick={() => setDialog('profile')}><User size={17} />個人資料・系所・學號</button>
          <button type="button" className="tool" onClick={() => setDialog('vault')}><Wrench size={17} />選課機器人帳密（本機）</button>
          {seats.enabled && <button type="button" className="tool" onClick={() => setDialog('school')}><Clock size={17} />學校登入（餘額）{seats.signedInSchool ? '・已登入' : ''}</button>}
          {isAdmin && <a className="tool" href="/admin" style={{ color: 'inherit', textDecoration: 'none' }}><Wrench size={17} />權限管理</a>}
        </div>
      </div>
      <div className="panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px' }}>
        <b>主題</b>
        <div className="seg" role="group" aria-label="主題">
          <button type="button" aria-pressed={theme.mode === 'day'} onClick={() => theme.choose('day')}>晝</button>
          <button type="button" aria-pressed={theme.mode === 'night'} onClick={() => theme.choose('night')}>夜</button>
          <button type="button" aria-pressed={theme.mode === 'system'} onClick={() => theme.choose('system')}>跟隨系統</button>
        </div>
      </div>
      {user
        ? <button type="button" className="btn danger" onClick={onSignOut}>登出</button>
        : <button type="button" className="btn primary" style={{ height: 48 }} onClick={onSignIn} disabled={!onSignIn}>使用 Google 登入同步</button>}
      <p className="note" style={{ textAlign: 'center' }}>{termKey(ws.term)}・<a href="/classic">回到舊版介面</a></p>
    </>
  );

  let main;
  if (phone && tab === 'search') {
    main = (
      <>
        <div className="kicker gold">Search · {termKey(ws.term)}</div>
        <h1 className="title" style={{ cursor: 'default' }}>找課</h1>
        <SearchPanel ws={ws} filters={filters} setFilters={setFilters} seats={seats.board} onOpen={setOpenCourse} onToggle={toggleCourse} autoFocus />
      </>
    );
  } else if (phone && tab === 'tools') {
    main = (
      <>
        <div className="kicker gold">Tools</div>
        <h1 className="title" style={{ cursor: 'default' }}>工具</h1>
        <ToolList ws={ws} theme={theme.theme} onShare={() => setDialog('share')} onSchedule={() => setDialog('schedule')} onGuide={() => setDialog('guide')} phone />
      </>
    );
  } else if (phone && tab === 'me') {
    main = meView;
  } else {
    main = scheduleView;
  }

  return (
    <div className="n1" data-theme={theme.theme}>
      <div className="layout">
        {tablet && !phone && (
          <nav className="rail" aria-label="主要功能">
            <span className="brand-mark" aria-hidden="true" style={{ marginBottom: 14 }}><CalendarMark /></span>
            <button type="button" aria-pressed={drawer} onClick={() => setDrawer(!drawer)}><Menu size={18} />選單</button>
            <button type="button" aria-pressed={!drawer} onClick={() => setDrawer(false)}><LayoutGrid size={18} />課表</button>
            <button type="button" onClick={openSearch}><SearchIcon size={18} />找課</button>
            <button type="button" onClick={() => setDialog('share')}><Download size={18} />分享</button>
            <button type="button" onClick={() => setDialog('schedule')}><Clock size={18} />時程</button>
            <span className="spacer" />
            <button type="button" onClick={theme.toggle} aria-label="切換晝夜主題">{theme.theme === 'night' ? <Moon size={18} /> : <Sun size={18} />}{theme.theme === 'night' ? '夜' : '晝'}</button>
          </nav>
        )}
        {!phone && (
          <aside className={`side ${drawer ? 'open' : ''}`} aria-label="工作區">
            <div className="brand">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span className="brand-mark" aria-hidden="true"><CalendarMark size={18} /></span>
                <div><div className="brand-name">元智排課</div><div className="kicker">YZU Classes</div></div>
              </div>
              {themeButton}
            </div>
            <div className="rule" style={{ margin: '0 22px' }} />
            <div className="side-scroll">
              {termPicker}
              {sheetPicker}
              {searchSection}
              {toolsSection}
            </div>
          </aside>
        )}
        <main className="main" onClick={() => { if (drawer && tablet) setDrawer(false); }}>
          {main}
        </main>
      </div>

      {phone && (
        <nav className="tabs" aria-label="主要功能">
          <button type="button" aria-pressed={tab === 'schedule'} onClick={() => setTab('schedule')}><CalendarRange size={20} />課表</button>
          <button type="button" aria-pressed={tab === 'search'} onClick={() => setTab('search')}><SearchIcon size={20} />找課</button>
          <button type="button" aria-pressed={tab === 'tools'} onClick={() => setTab('tools')}><Menu size={20} />工具</button>
          <button type="button" aria-pressed={tab === 'me'} onClick={() => setTab('me')}><User size={20} />我的</button>
        </nav>
      )}

      {menuAnchor && (
        <AvatarMenu anchor={menuAnchor} user={user} profile={profile} departments={ws.catalog.departments} sync={sync} theme={theme} isAdmin={isAdmin} seats={seats}
          onClose={() => setMenuAnchor(null)} onProfile={() => setDialog('profile')} onVault={() => setDialog('vault')} onSchool={() => setDialog('school')} onSignOut={onSignOut} />
      )}
      {openCourse && <CourseDetail course={openCourse} ws={ws} seatsCtx={seats.enabled ? seats : null} onClose={() => setOpenCourse(null)} onToggle={toggleCourse} />}
      {dialog === 'share' && <ShareDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'schedule' && <ScheduleDialog ws={ws} onClose={() => setDialog(null)} />}
      {dialog === 'profile' && <ProfileDialog user={user} profile={profile} setProfile={setProfile} departments={ws.catalog.departments} onClose={() => setDialog(null)} />}
      {dialog === 'vault' && <VaultDialog onClose={() => setDialog(null)} />}
      {dialog === 'school' && seats.enabled && <SchoolLoginDialog seats={seats} onClose={() => setDialog(null)} />}
      {dialog === 'guide' && (
        <Dialog label="使用說明與隱私權" onClose={() => setDialog(null)}>
          <DialogHead kicker="Guide · 使用說明" title="使用說明・隱私權" onClose={() => setDialog(null)} />
          <Welcome theme={theme} onStart={() => setDialog(null)} />
        </Dialog>
      )}
      {incoming && (
        <Dialog label="收到分享的課表" onClose={() => { setIncoming(null); window.history.replaceState(null, '', window.location.pathname); }}>
          <DialogHead kicker="SHARED · 分享" title="收到分享的課表" sub={incoming.sheets.map((s) => `${s.name}（${s.keys.length} 門）`).join('、')}
            onClose={() => { setIncoming(null); window.history.replaceState(null, '', window.location.pathname); }} />
          <p className="note">合併會加成新的工作表；覆蓋會取代 {termKey(ws.term)} 的所有工作表。</p>
          <div className="actions">
            {['merge', 'replace'].map((mode) => (
              <button key={mode} type="button" className={`btn ${mode === 'merge' ? 'primary' : ''}`} onClick={() => {
                if (mode === 'replace' && !window.confirm('確定覆蓋目前學期的所有工作表？')) return;
                const count = ws.importShared(incoming, mode);
                toast(count ? `已${mode === 'merge' ? '合併' : '覆蓋'} ${count} 張工作表。` : '分享內容沒有可用的課程。', count ? 'info' : 'error');
                setIncoming(null);
                window.history.replaceState(null, '', window.location.pathname);
              }}>{mode === 'merge' ? '合併' : '覆蓋'}</button>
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
