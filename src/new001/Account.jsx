import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { KeyRound, LogOut, Moon, RefreshCw, School, Shield, Sun, User } from 'lucide-react';
import { Dialog, DialogHead, initialOf, useToast } from './ui.jsx';
import { clearVault, hasVault, openVault, saveVault } from './vault.js';

const PROFILE_KEY = 'yzu_new001_profile';
const GRADES = [['', '未填'], ['1', '大一'], ['2', '大二'], ['3', '大三'], ['4', '大四'], ['5', '大五以上'], ['G', '研究所']];

export function useProfile() {
  const [profile, setProfile] = useState(() => {
    try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}'); } catch { return {}; }
  });
  const save = (next) => {
    setProfile(next);
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(next)); } catch { /* 無痕模式 */ }
  };
  return [profile, save];
}

export function Avatar({ user, profile, onClick, label = '帳號選單' }) {
  return (
    <button type="button" className="avatar" onClick={onClick} aria-label={label} aria-haspopup="menu">
      {initialOf(user, profile)}
    </button>
  );
}

export function AvatarMenu({ anchor, user, profile, departments, sync, theme, isAdmin, seats, onClose, onProfile, onVault, onSchool, onSignOut }) {
  const ref = useRef(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    const rect = anchor?.getBoundingClientRect();
    if (rect) setPosition({ top: rect.bottom + 8, left: Math.max(12, rect.right - 300) });
  }, [anchor]);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    const onDown = (event) => { if (!ref.current?.contains(event.target) && !anchor?.contains(event.target)) onClose(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [anchor, onClose]);
  const dept = departments.find((d) => d.no === profile.dept)?.name?.replace(/^\d+\s*/, '');
  const grade = GRADES.find(([value]) => value === profile.grade)?.[1];
  const pick = (fn) => () => { onClose(); fn(); };
  return (
    <div ref={ref} className="menu" role="menu" style={position}>
      <div className="menu-head">
        <span className="avatar" aria-hidden="true">{initialOf(user, profile)}</span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700 }}>{profile.displayName || user?.displayName || '訪客'}</div>
          {(dept || grade) && <div className="note" style={{ lineHeight: 1.4 }}>{[dept, grade !== '未填' && grade].filter(Boolean).join('・')}</div>}
          <div className="note" style={{ lineHeight: 1.4 }}><span className={`dot ${sync.tone}`} /> {sync.label}</div>
        </div>
      </div>
      <button type="button" role="menuitem" className="menu-item" onClick={pick(onProfile)}><User size={16} />個人資料・系所・學號</button>
      <button type="button" role="menuitem" className="menu-item" onClick={pick(onVault)}><KeyRound size={16} />選課機器人帳密（本機）</button>
      {seats.enabled && <button type="button" role="menuitem" className="menu-item" onClick={pick(onSchool)}><School size={16} />學校登入（餘額）{seats.signedInSchool ? '・已登入' : ''}</button>}
      {sync.retry && <button type="button" role="menuitem" className="menu-item" onClick={pick(sync.retry)}><RefreshCw size={16} />立即同步</button>}
      <button type="button" role="menuitem" className="menu-item" onClick={pick(theme.toggle)}>{theme.theme === 'night' ? <Moon size={16} /> : <Sun size={16} />}主題：{theme.theme === 'night' ? '夜' : '晝'}（點選切換）</button>
      {isAdmin && <a role="menuitem" className="menu-item" href="/admin"><Shield size={16} />權限管理</a>}
      {user && <button type="button" role="menuitem" className="menu-item danger" onClick={pick(onSignOut)}><LogOut size={16} />登出</button>}
    </div>
  );
}

export function ProfileDialog({ user, profile, setProfile, departments, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState({ displayName: profile.displayName || user?.displayName || '', studentId: profile.studentId || '', dept: profile.dept || '', grade: profile.grade || '' });
  return (
    <Dialog label="個人資料" onClose={onClose}>
      <DialogHead kicker="PROFILE · 個人資料" title={form.displayName || '個人資料'} sub={user ? `${user.email}・以下欄位皆為選填` : '以下欄位皆為選填'} onClose={onClose}
        lead={<span className="avatar" style={{ width: 64, height: 64, fontSize: 26 }} aria-hidden="true">{initialOf(user, form)}</span>} />
      <div className="rule" />
      <div className="grid2">
        <div><label className="label" htmlFor="pf-name">顯示名稱</label><input id="pf-name" className="field" maxLength={30} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></div>
        <div><label className="label" htmlFor="pf-id">學號</label><input id="pf-id" className="field" maxLength={12} inputMode="numeric" placeholder="例如 11XXXXX" value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value.replace(/\s/g, '') })} /></div>
        <div><label className="label" htmlFor="pf-dept">系所</label>
          <select id="pf-dept" className="field" value={form.dept} onChange={(e) => setForm({ ...form, dept: e.target.value })}>
            <option value="">未填</option>
            {departments.map((d) => <option key={d.no} value={d.no}>{d.name}</option>)}
          </select></div>
        <div><label className="label" htmlFor="pf-grade">年級</label>
          <select id="pf-grade" className="field" value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })}>
            {GRADES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></div>
      </div>
      <p className="note">系所會預設成「找課」的系所篩選。個人資料只存在這台裝置。</p>
      <div className="actions"><button type="button" className="btn primary" onClick={() => { setProfile(form); toast('已儲存。'); onClose(); }}>儲存</button></div>
    </Dialog>
  );
}

export function VaultDialog({ onClose }) {
  const toast = useToast();
  const [saved, setSaved] = useState(hasVault());
  const [form, setForm] = useState({ account: '', password: '', passphrase: '' });
  const [busy, setBusy] = useState(false);
  return (
    <Dialog label="選課機器人帳密" onClose={onClose}>
      <DialogHead kicker="LOCAL VAULT · 本機加密" title="選課機器人帳密" onClose={onClose} />
      <p className="note">預留給 yzuCourseBot。以你的保管密語在這台裝置上加密，不上傳雲端；換裝置需重新輸入。{saved ? '目前已設定。' : '尚未設定。'}</p>
      <div className="grid3">
        <div><label className="label" htmlFor="v-acc">Portal 帳號</label><input id="v-acc" className="field" autoComplete="username" value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value })} /></div>
        <div><label className="label" htmlFor="v-pwd">Portal 密碼</label><input id="v-pwd" className="field" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
        <div><label className="label" htmlFor="v-pass">保管密語</label><input id="v-pass" className="field" type="password" autoComplete="new-password" placeholder="至少 8 字" value={form.passphrase} onChange={(e) => setForm({ ...form, passphrase: e.target.value })} /></div>
      </div>
      <div className="actions">
        {saved && <button type="button" className="btn" onClick={() => { clearVault(); setSaved(false); toast('已清除這台裝置的帳密。'); }}>清除這台裝置的帳密</button>}
        <button type="button" className="btn primary" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await saveVault(form, form.passphrase); setSaved(true); setForm({ account: '', password: '', passphrase: '' }); toast('已加密保存在這台裝置。'); } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
        }}>加密並保存在這台裝置</button>
      </div>
    </Dialog>
  );
}

export function SchoolLoginDialog({ seats, onClose }) {
  const toast = useToast();
  const [challenge, setChallenge] = useState(null);
  const [form, setForm] = useState({ account: '', password: '', code: '' });
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadCaptcha = async () => {
    setBusy(true); setError('');
    try { setChallenge(await seats.startLogin()); setForm((f) => ({ ...f, code: '' })); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  useEffect(() => { if (!seats.signedInSchool) loadCaptcha(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await seats.finishLogin({ loginId: challenge.loginId, ...form });
      setForm({ account: '', password: '', code: '' });
      toast('已登入學校查詢系統。');
      onClose();
    } catch (e) {
      setError(e.message);
      if (['seats/login-expired', 'seats/login-captcha', 'seats/login-failed', 'seats/login-credentials'].includes(e.code)) loadCaptcha();
    } finally { setBusy(false); }
  };

  return (
    <Dialog label="學校登入" onClose={onClose}>
      <DialogHead kicker="SEATS · 選課人數" title="學校登入（餘額）" onClose={onClose} />
      {seats.signedInSchool ? (
        <>
          <p>已登入 <b className="mono">{seats.accountHint}</b>，登入會保存到 {seats.expiresAt?.toLocaleDateString('zh-TW')}（第三階段結束）後自動刪除。</p>
          <WatchList seats={seats} />
          <TelegramRow seats={seats} />
          <div className="actions"><button type="button" className="btn danger" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await seats.logout(); toast('已登出並刪除保存的登入。'); onClose(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
          }}>登出並刪除</button></div>
        </>
      ) : (
        <form onSubmit={submit}>
          <p className="note" style={{ marginTop: 0 }}>
            登入的是「全校課程查詢系統」（帳號與密碼同電子郵件），驗證碼由你自己輸入。密碼只用這一次、不會保存；伺服器只加密保存登入後的狀態，第三階段結束自動刪除。學校提醒不要把密碼交給第三者，請自行斟酌。
          </p>
          <div className="grid2">
            <div><label className="label" htmlFor="s-acc">帳號</label><input id="s-acc" className="field" autoComplete="username" placeholder="s+學號" value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value.trim() })} required /></div>
            <div><label className="label" htmlFor="s-pwd">密碼</label><input id="s-pwd" className="field" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></div>
          </div>
          {hasVault() && (
            <div className="row">
              <input className="field" style={{ flex: 1 }} type="password" aria-label="保管密語" placeholder="用本機帳密：輸入保管密語" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
              <button type="button" className="btn" onClick={async () => {
                try { const v = await openVault(passphrase); setForm((f) => ({ ...f, account: v.account, password: v.password })); setPassphrase(''); } catch (e) { toast(e.message, 'error'); }
              }}>帶入</button>
            </div>
          )}
          <label className="label" htmlFor="s-code" style={{ marginTop: 14 }}>驗證碼</label>
          <div className="captcha">
            {challenge ? <img src={challenge.captcha} alt="驗證碼圖片" /> : <span className="note">{busy ? '取得驗證碼中…' : '尚未取得'}</span>}
            <input id="s-code" className="field" style={{ width: 140 }} autoComplete="off" inputMode="text" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.trim() })} required />
            <button type="button" className="btn" onClick={loadCaptcha} disabled={busy}>換一張</button>
          </div>
          {error && <div className="alert" role="alert" style={{ marginTop: 14 }}>{error}</div>}
          <div className="actions"><button type="submit" className="btn primary" disabled={busy || !challenge}>{busy ? '處理中…' : '登入'}</button></div>
        </form>
      )}
    </Dialog>
  );
}

function WatchList({ seats }) {
  const toast = useToast();
  if (!seats.watches.length) {
    return <p className="note">目前沒有追蹤的課。到課程詳情按「開始追蹤」{seats.permissions.seatWatch.activeNow ? '' : '（管理員尚未開放定時查詢）'}。</p>;
  }
  return (
    <div className="list" style={{ margin: '8px 0' }}>
      {seats.watches.map((item) => {
        const last = item.lastSeat;
        return (
          <div key={item.key} className="row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{item.name}</div>
              <div className="note">{item.key.replace('_', ' ')}・每 {item.intervalMin} 分鐘{last ? `・最近 ${last.e}/${last.l}` : ''}</div>
            </div>
            <button type="button" className="btn" onClick={async () => { try { await seats.unwatch(item.key); } catch (e) { toast(e.message, 'error'); } }}>停止</button>
          </div>
        );
      })}
    </div>
  );
}

function TelegramRow({ seats }) {
  const toast = useToast();
  return (
    <div className="row">
      <span style={{ flex: 1 }}>{seats.telegramLinked ? 'Telegram 通知已連結。' : '有名額時用 Telegram 通知我'}</span>
      {!seats.telegramLinked && <button type="button" className="btn" onClick={async () => {
        try { const { url } = await seats.telegramLink(); window.open(url, '_blank', 'noopener'); } catch (e) { toast(e.message, 'error'); }
      }}>連結 Telegram</button>}
    </div>
  );
}

export function Welcome({ onStart, theme }) {
  return (
    <div className="welcome">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="brand-mark" style={{ width: 46, height: 46 }} aria-hidden="true"><CalendarMark /></span>
        <button type="button" className="pill" onClick={theme.toggle} aria-label="切換晝夜主題">{theme.theme === 'night' ? '夜' : '晝'}</button>
      </div>
      <div className="kicker gold">YZU Classes · 元智排課</div>
      <h1>一張課表，<br />從選課到開學。</h1>
      <div className="rule" style={{ width: 56 }} />
      <ol>
        <li><span>01</span><span><b>找課</b>　以課名、課號或教師搜尋全校課程，點選查看課綱與選課訊息。</span></li>
        <li><span>02</span><span><b>排課</b>　加入課表會自動檢查衝堂；同一學期可建多張工作表比較。</span></li>
        <li><span>03</span><span><b>同步</b>　以 Google 登入後，課表會在你的裝置間同步。</span></li>
      </ol>
      <div className="privacy">
        <div className="kicker">Privacy · 隱私權重點</div>
        <ul>
          <li>未登入時，課表只存在這台裝置。</li>
          <li>登入後，課表存在 Google Cloud（台灣），只有你本人可讀寫。</li>
          <li>選課機器人帳密只在本機加密保存，不會上傳。</li>
          <li>經管理員開放的餘額查詢：學校密碼不保存，登入狀態加密保存至第三階段結束。</li>
          <li>不放廣告、不使用追蹤分析；可隨時刪除雲端資料。</li>
        </ul>
      </div>
      <div style={{ flex: 1 }} />
      <button type="button" className="btn primary" style={{ height: 52, fontSize: 17, letterSpacing: 4 }} onClick={onStart}>開始使用</button>
      <p className="note" style={{ textAlign: 'center', margin: 0 }}>按下「開始使用」即表示你同意上述隱私權重點與使用說明。</p>
    </div>
  );
}

export function CalendarMark({ size = 20 }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="3" y="4" width="18" height="17" /><path d="M3 10h18M8 2v4M16 2v4M9 14h2M13 14h2M9 17h2" />
    </svg>
  );
}
