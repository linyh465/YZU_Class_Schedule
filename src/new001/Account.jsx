import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell, BellRing, Bot, KeyRound, LogIn, LogOut, RefreshCw, School, Shield, User } from 'lucide-react';
import { Dialog, DialogHead, initialOf, useToast } from './ui.jsx';
import { clearVault, hasVault, openVault, saveVault } from './vault.js';
import { deptLabel } from './model.js';
import { LANG_NAMES, LANGS, errorMessage, useI18n } from './i18n.js';

const PROFILE_KEY = 'yzu_new001_profile';
const GRADE_VALUES = ['', '1', '2', '3', '4', '5', 'G'];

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

export function Avatar({ user, profile, onClick, buttonRef }) {
  const { t } = useI18n();
  return (
    <button ref={buttonRef} type="button" className="avatar" onClick={onClick} aria-label={t('accountMenu')} aria-haspopup="menu">
      {initialOf(user, profile, t('guestInitial'))}
    </button>
  );
}

/** 語言切換（中文／English），「我的」分頁與帳號選單共用。 */
export function LanguageSwitch() {
  const { t, lang, setLang } = useI18n();
  return (
    <div className="seg" role="group" aria-label={t('language')}>
      {LANGS.map((value) => (
        <button key={value} type="button" lang={value === 'en' ? 'en' : 'zh-Hant'} aria-pressed={lang === value} onClick={() => setLang(value)}>{LANG_NAMES[value]}</button>
      ))}
    </div>
  );
}

/** 主題切換（晝／夜／跟隨系統）。 */
export function ThemeSwitch({ theme }) {
  const { t } = useI18n();
  return (
    <div className="seg" role="group" aria-label={t('theme')}>
      <button type="button" aria-pressed={theme.mode === 'day'} onClick={() => theme.choose('day')}>{t('themeDay')}</button>
      <button type="button" aria-pressed={theme.mode === 'night'} onClick={() => theme.choose('night')}>{t('themeNight')}</button>
      <button type="button" aria-pressed={theme.mode === 'system'} onClick={() => theme.choose('system')}>{t('themeSystem')}</button>
    </div>
  );
}

export function AvatarMenu({ anchor, user, profile, departments, sync, theme, isAdmin, seats, courseBot = false, onClose, onProfile, onVault, onBot, onSchool, onTrack, onNotify, onSignIn, onSignOut }) {
  const { t, lang } = useI18n();
  const ref = useRef(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    const rect = anchor?.getBoundingClientRect();
    if (rect) setPosition({ top: rect.bottom + 8, left: Math.max(12, rect.right - 320) });
  }, [anchor]);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    const onDown = (event) => { if (!ref.current?.contains(event.target) && !anchor?.contains(event.target)) onClose(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [anchor, onClose]);
  const deptInfo = departments.find((d) => d.no === profile.dept);
  const dept = deptInfo ? deptLabel(deptInfo.no, deptInfo.name, lang).replace(/^\S+\s*/, '') : '';
  const grade = profile.grade ? t('grades')[profile.grade] : '';
  const pick = (fn) => () => { onClose(); fn(); };
  const sep = lang === 'en' ? ' · ' : '・';
  return (
    <div ref={ref} className="menu" role="menu" style={position}>
      <div className="menu-head">
        <span className="avatar" aria-hidden="true">{initialOf(user, profile, t('guestInitial'))}</span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700 }}>{profile.displayName || user?.displayName || t('guest')}</div>
          {(dept || grade) && <div className="note" style={{ lineHeight: 1.4 }}>{[dept, grade].filter(Boolean).join(sep)}</div>}
          <div className="note" style={{ lineHeight: 1.4 }}><span className={`dot ${sync.tone}`} /> {sync.label}</div>
        </div>
      </div>
      <button type="button" role="menuitem" className="menu-item" onClick={pick(onProfile)}><User size={16} />{t('profileItem')}</button>
      {seats.enabled && onTrack && <button type="button" role="menuitem" className="menu-item" onClick={pick(onTrack)}><BellRing size={16} />{t('trackItem')}</button>}
      {onNotify && <button type="button" role="menuitem" className="menu-item" onClick={pick(onNotify)}><Bell size={16} />{t('notifyItem')}</button>}
      {courseBot && user && onBot && <button type="button" role="menuitem" className="menu-item" onClick={pick(onBot)}><Bot size={16} />{t('botItem')}</button>}
      {courseBot && <button type="button" role="menuitem" className="menu-item" onClick={pick(onVault)}><KeyRound size={16} />{t('vaultItem')}</button>}
      {seats.enabled && <button type="button" role="menuitem" className="menu-item" onClick={pick(onSchool)}><School size={16} />{t('schoolItem')}{seats.signedInSchool ? t('schoolSignedIn') : ''}</button>}
      {sync.retry && <button type="button" role="menuitem" className="menu-item" onClick={pick(sync.retry)}><RefreshCw size={16} />{t('syncNow')}</button>}
      {isAdmin && <a role="menuitem" className="menu-item" href="/admin"><Shield size={16} />{t('adminItem')}</a>}
      <div className="menu-row"><span>{t('language')}</span><LanguageSwitch /></div>
      <div className="menu-row"><span>{t('theme')}</span><ThemeSwitch theme={theme} /></div>
      {user
        ? <button type="button" role="menuitem" className="menu-item danger" onClick={pick(onSignOut)}><LogOut size={16} />{t('signOut')}</button>
        : onSignIn && <button type="button" role="menuitem" className="menu-item" onClick={pick(onSignIn)}><LogIn size={16} />{t('signInGoogleLong')}</button>}
    </div>
  );
}

export function ProfileDialog({ user, profile, setProfile, departments, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [form, setForm] = useState({ displayName: profile.displayName || user?.displayName || '', studentId: profile.studentId || '', dept: profile.dept || '', grade: profile.grade || '' });
  const grades = t('grades');
  return (
    <Dialog label={t('profile')} onClose={onClose}>
      <DialogHead kicker={t('profileKicker')} title={form.displayName || t('profile')} sub={t('profileSub', user?.email)} onClose={onClose}
        lead={<span className="avatar" style={{ width: 64, height: 64, fontSize: 26 }} aria-hidden="true">{initialOf(user, form, t('guestInitial'))}</span>} />
      <div className="rule" />
      <div className="grid2">
        <div><label className="label" htmlFor="pf-name">{t('displayName')}</label><input id="pf-name" className="field" maxLength={30} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></div>
        <div><label className="label" htmlFor="pf-id">{t('studentId')}</label><input id="pf-id" className="field" maxLength={12} inputMode="numeric" placeholder={t('studentIdHint')} value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value.replace(/\s/g, '') })} /></div>
        <div><label className="label" htmlFor="pf-dept">{t('dept')}</label>
          <select id="pf-dept" className="field" value={form.dept} onChange={(e) => setForm({ ...form, dept: e.target.value })}>
            <option value="">{t('notSet')}</option>
            {departments.map((d) => <option key={d.no} value={d.no}>{deptLabel(d.no, d.name, lang)}</option>)}
          </select></div>
        <div><label className="label" htmlFor="pf-grade">{t('year')}</label>
          <select id="pf-grade" className="field" value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })}>
            {GRADE_VALUES.map((value) => <option key={value} value={value}>{grades[value]}</option>)}
          </select></div>
      </div>
      <p className="note">{t('profileNote')}</p>
      <div className="actions"><button type="button" className="btn primary" onClick={() => { setProfile(form); toast(t('saved')); onClose(); }}>{t('save')}</button></div>
    </Dialog>
  );
}

export function VaultDialog({ onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [saved, setSaved] = useState(hasVault());
  const [form, setForm] = useState({ account: '', password: '', passphrase: '' });
  const [busy, setBusy] = useState(false);
  return (
    <Dialog label={t('vaultTitle')} onClose={onClose}>
      <DialogHead kicker={t('vaultKicker')} title={t('vaultTitle')} onClose={onClose} />
      <p className="note">{t('vaultNote')}{lang === 'en' ? ' ' : ''}{saved ? t('vaultSet') : t('vaultUnset')}</p>
      <div className="grid3">
        <div><label className="label" htmlFor="v-acc">{t('portalAccount')}</label><input id="v-acc" className="field" autoComplete="username" value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value })} /></div>
        <div><label className="label" htmlFor="v-pwd">{t('portalPassword')}</label><input id="v-pwd" className="field" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
        <div><label className="label" htmlFor="v-pass">{t('passphrase')}</label><input id="v-pass" className="field" type="password" autoComplete="new-password" placeholder={t('passphraseHint')} value={form.passphrase} onChange={(e) => setForm({ ...form, passphrase: e.target.value })} /></div>
      </div>
      <div className="actions">
        {saved && <button type="button" className="btn" onClick={() => { clearVault(); setSaved(false); toast(t('vaultCleared')); }}>{t('vaultClear')}</button>}
        <button type="button" className="btn primary" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await saveVault(form, form.passphrase); setSaved(true); setForm({ account: '', password: '', passphrase: '' }); toast(t('vaultSaved')); } catch (error) { toast(errorMessage(error, lang), 'error'); } finally { setBusy(false); }
        }}>{t('vaultSave')}</button>
      </div>
    </Dialog>
  );
}

export function SchoolLoginDialog({ seats, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [challenge, setChallenge] = useState(null);
  const [form, setForm] = useState({ account: '', password: '', code: '' });
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadCaptcha = async () => {
    setBusy(true); setError('');
    try { setChallenge(await seats.startLogin()); setForm((f) => ({ ...f, code: '' })); } catch (e) { setError(errorMessage(e, lang)); } finally { setBusy(false); }
  };
  useEffect(() => { if (!seats.signedInSchool) loadCaptcha(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await seats.finishLogin({ loginId: challenge.loginId, ...form });
      setForm({ account: '', password: '', code: '' });
      toast(t('schoolSignedInToast'));
      onClose();
    } catch (e) {
      setError(errorMessage(e, lang));
      if (['seats/login-expired', 'seats/login-captcha', 'seats/login-failed', 'seats/login-credentials'].includes(e.code)) loadCaptcha();
    } finally { setBusy(false); }
  };

  return (
    <Dialog label={t('schoolLabel')} onClose={onClose}>
      <DialogHead kicker={t('schoolKicker')} title={t('schoolTitle')} onClose={onClose} />
      {seats.signedInSchool ? (
        <>
          <p>{t('schoolSignedInText', seats.accountHint, seats.expiresAt?.toLocaleDateString(lang === 'en' ? 'en-US' : 'zh-TW'))}</p>
          <WatchList seats={seats} />
          <TelegramRow seats={seats} />
          <div className="actions"><button type="button" className="btn danger" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await seats.logout(); toast(t('schoolLoggedOut')); onClose(); } catch (e) { toast(errorMessage(e, lang), 'error'); } finally { setBusy(false); }
          }}>{t('schoolLogout')}</button></div>
        </>
      ) : (
        <form onSubmit={submit}>
          <p className="note" style={{ marginTop: 0 }}>{t('schoolNote')}</p>
          <div className="grid2">
            <div><label className="label" htmlFor="s-acc">{t('account')}</label><input id="s-acc" className="field" autoComplete="username" placeholder={t('accountHint')} value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value.trim() })} required /></div>
            <div><label className="label" htmlFor="s-pwd">{t('password')}</label><input id="s-pwd" className="field" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></div>
          </div>
          {hasVault() && (
            <div className="row">
              <input className="field" style={{ flex: 1 }} type="password" aria-label={t('passphrase')} placeholder={t('vaultUse')} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
              <button type="button" className="btn" onClick={async () => {
                try { const v = await openVault(passphrase); setForm((f) => ({ ...f, account: v.account, password: v.password })); setPassphrase(''); } catch (e) { toast(errorMessage(e, lang), 'error'); }
              }}>{t('fillIn')}</button>
            </div>
          )}
          <label className="label" htmlFor="s-code" style={{ marginTop: 14 }}>{t('captcha')}</label>
          <div className="captcha">
            {challenge ? <img src={challenge.captcha} alt={t('captchaAlt')} /> : <span className="note">{busy ? t('captchaLoading') : t('captchaNone')}</span>}
            <input id="s-code" className="field" style={{ width: 140 }} autoComplete="off" inputMode="text" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.trim() })} required />
            <button type="button" className="btn" onClick={loadCaptcha} disabled={busy}>{t('captchaNew')}</button>
          </div>
          {error && <div className="alert" role="alert" style={{ marginTop: 14 }}>{error}</div>}
          <div className="actions"><button type="submit" className="btn primary" disabled={busy || !challenge}>{busy ? t('working') : t('signInAction')}</button></div>
        </form>
      )}
    </Dialog>
  );
}

function WatchList({ seats }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  if (!seats.watches.length) {
    return <p className="note">{t('watchNone', !seats.permissions.seatWatch.activeNow)}</p>;
  }
  return (
    <div className="list" style={{ margin: '8px 0' }}>
      {seats.watches.map((item) => {
        const last = item.lastSeat;
        return (
          <div key={item.key} className="row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{item.name}</div>
              <div className="note">{t('watchMeta', item.key.replace('_', ' '), item.intervalMin, last ? `${last.e}/${last.l}` : '')}</div>
            </div>
            <button type="button" className="btn" onClick={async () => { try { await seats.unwatch(item.key); } catch (e) { toast(errorMessage(e, lang), 'error'); } }}>{t('stop')}</button>
          </div>
        );
      })}
    </div>
  );
}

function TelegramRow({ seats }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  return (
    <div className="row">
      <span style={{ flex: 1 }}>{seats.telegramLinked ? t('telegramLinked') : t('telegramOffer')}</span>
      {!seats.telegramLinked && <button type="button" className="btn" onClick={async () => {
        try { const { url } = await seats.telegramLink(); window.open(url, '_blank', 'noopener'); } catch (e) { toast(errorMessage(e, lang), 'error'); }
      }}>{t('telegramLink')}</button>}
    </div>
  );
}

export function Welcome({ onStart, theme }) {
  const { t, lang, setLang } = useI18n();
  const [first, second] = t('welcomeTitle');
  return (
    <div className="welcome">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span className="brand-mark" style={{ width: 46, height: 46 }} aria-hidden="true"><CalendarMark /></span>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="pill" lang={lang === 'en' ? 'zh-Hant' : 'en'} onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}>{LANG_NAMES[lang === 'en' ? 'zh' : 'en']}</button>
          <button type="button" className="pill" onClick={theme.toggle} aria-label={t('themeToggle')}>{theme.theme === 'night' ? t('themeNight') : t('themeDay')}</button>
        </div>
      </div>
      <div className="kicker gold">{t('welcomeKicker')}</div>
      <h1>{first}<br />{second}</h1>
      <div className="rule" style={{ width: 56 }} />
      <ol>
        {t('welcomeSteps').map(([title, text], index) => (
          <li key={title}><span>{String(index + 1).padStart(2, '0')}</span><span><b>{title}</b>{lang === 'en' ? ' — ' : '　'}{text}</span></li>
        ))}
      </ol>
      <div className="privacy">
        <div className="kicker">{t('privacyTitle')}</div>
        <ul>
          {t('privacyPoints').map((point) => <li key={point}>{point}</li>)}
        </ul>
      </div>
      <div style={{ flex: 1 }} />
      <button type="button" className="btn primary" style={{ height: 52, fontSize: 17, letterSpacing: lang === 'en' ? 1 : 4 }} onClick={onStart}>{t('getStarted')}</button>
      <p className="note" style={{ textAlign: 'center', margin: 0 }}>{t('consentNote')}</p>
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
