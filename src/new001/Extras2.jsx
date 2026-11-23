// src/new001/Extras2.jsx
// 第二批新功能的對話框：
//   F10 課表配色　F11 寫入 Google 日曆　F15 回報問題與建議　F16 鍵盤快捷鍵　F20 使用統計（公開、匿名）
import React, { useEffect, useState } from 'react';
import { BarChart3, CalendarPlus, Keyboard, MessageSquare, Palette } from 'lucide-react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { COLOR_CATS, COLOR_PRESETS } from './colors.js';
import { categoryLabel } from './model.js';
import { calendarEvents, calendarToken, pushToGoogleCalendar } from './googleCalendar.js';
import { getScheduleFirebase } from '../lib/firebaseSchedule.js';
import { getRegistrationInfo } from '../lib/registrationInfo.js';
import { termKey } from '../lib/termScheduleStore.js';
import { errorMessage, useI18n } from './i18n.js';

export { shortcutAction } from './insights.js';

export function ColorsDialog({ colors, onClose }) {
  const { t, lang } = useI18n();
  return (
    <Dialog label={t('colorsItem')} onClose={onClose}>
      <DialogHead kicker={t('colorsKicker')} title={t('colorsItem')} sub={t('colorsSub')} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><Palette size={22} /></span>} />
      {COLOR_CATS.map((cat) => (
        <div key={cat} className="color-row">
          <b>{categoryLabel(cat, lang)}</b>
          <div className="swatches" role="radiogroup" aria-label={categoryLabel(cat, lang)}>
            {COLOR_PRESETS.map((hex) => (
              <button key={hex} type="button" role="radio" aria-checked={colors.colors[cat] === hex} aria-label={hex} className={`swatch ${colors.colors[cat] === hex ? 'on' : ''}`}
                style={{ background: hex }} onClick={() => colors.setColor(cat, hex)} />
            ))}
            <input type="color" aria-label={t('colorsCustom')} value={colors.colors[cat] || '#8C6A2C'} onChange={(e) => colors.setColor(cat, e.target.value)} />
          </div>
          <span className={`color-sample block ${cat}`}>{t('colorsSample')}</span>
        </div>
      ))}
      <div className="actions">
        <button type="button" className="btn" onClick={colors.reset}>{t('colorsReset')}</button>
        <button type="button" className="btn primary" onClick={onClose}>{t('close')}</button>
      </div>
    </Dialog>
  );
}

export function GoogleCalendarDialog({ ws, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [busy, setBusy] = useState(false);
  const info = getRegistrationInfo(ws.term);
  const start = info?.events?.find((event) => event.id === 'classes-start')?.startDate;
  const startDate = start && new Date(`${start}T00:00:00+08:00`) > new Date() ? new Date(`${start}T00:00:00+08:00`) : new Date();
  const events = calendarEvents(ws.courses, ws.term, startDate, info?.holidays || [], lang);
  const go = async () => {
    const auth = getScheduleFirebase()?.auth;
    if (!auth) return;
    setBusy(true);
    try {
      const token = await calendarToken(auth);
      const result = await pushToGoogleCalendar(token, events, termKey(ws.term));
      toast(t('gcalDone', result.added, result.removed));
      onClose();
    } catch (error) {
      toast(error?.code === 'auth/popup-closed-by-user' ? t('gcalCancelled') : errorMessage(error, lang), 'error');
    } finally { setBusy(false); }
  };
  return (
    <Dialog label={t('googleCalendar')} onClose={onClose}>
      <DialogHead kicker="Google" title={t('googleCalendar')} sub={t('gcalSub', events.length, termKey(ws.term))} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><CalendarPlus size={22} /></span>} />
      <ul className="portal-steps">{t('gcalSteps').map((step) => <li key={step}>{step}</li>)}</ul>
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="btn primary" disabled={busy || !events.length} onClick={go}><CalendarPlus size={15} />{busy ? t('working') : t('gcalGo')}</button>
      </div>
    </Dialog>
  );
}

export const FEEDBACK_KINDS = ['bug', 'idea', 'data', 'other'];

export function FeedbackDialog({ user, onClose }) {
  const toast = useToast();
  const { t, lang, uiLang } = useI18n();
  const [kind, setKind] = useState('bug');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (event) => {
    event.preventDefault();
    const db = getScheduleFirebase()?.db;
    if (!db || !user) return;
    setBusy(true);
    try {
      await addDoc(collection(db, 'feedback'), {
        kind, text: text.trim().slice(0, 1000), page: window.location.pathname.slice(0, 100), lang: uiLang || lang,
        uid: user.uid, email: String(user.email || '').toLowerCase(), status: 'new', createdAt: serverTimestamp(),
      });
      toast(t('feedbackSent'));
      onClose();
    } catch (error) {
      toast(errorMessage(error, lang), 'error');
    } finally { setBusy(false); }
  };
  return (
    <Dialog label={t('feedbackItem')} onClose={onClose}>
      <DialogHead kicker={t('feedbackKicker')} title={t('feedbackItem')} sub={t('feedbackSub')} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><MessageSquare size={22} /></span>} />
      {!user ? <p className="note">{t('feedbackSignIn')}</p> : (
        <form onSubmit={send}>
          <div className="seg" role="radiogroup" aria-label={t('feedbackKind')} style={{ marginBottom: 10 }}>
            {FEEDBACK_KINDS.map((value) => <button key={value} type="button" role="radio" aria-checked={kind === value} aria-pressed={kind === value} onClick={() => setKind(value)}>{t('feedbackKinds')[value]}</button>)}
          </div>
          <textarea className="field" rows={5} maxLength={1000} required placeholder={t('feedbackPlaceholder')} value={text} onChange={(e) => setText(e.target.value)} style={{ height: 'auto', padding: 12 }} />
          <p className="note">{t('feedbackPrivacy')}</p>
          <div className="actions">
            <button type="button" className="btn" onClick={onClose}>{t('cancel')}</button>
            <button type="submit" className="btn primary" disabled={busy || text.trim().length < 5}>{busy ? t('working') : t('feedbackSend')}</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

export function StatsDialog({ onClose }) {
  const { t, lang } = useI18n();
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch('/api/seats/public-stats', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('stats'))))
      .then((value) => { if (alive) setStats(value); })
      .catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, []);
  const tiles = stats ? [
    ['users', stats.users], ['active7d', stats.active7d], ['cloudSchedules', stats.cloudSchedules],
    ['watchers', stats.watchers], ['watchedCourses', stats.watchedCourses], ['bots', stats.bots], ['seatCourses', stats.seatCourses],
  ] : [];
  return (
    <Dialog label={t('statsItem')} onClose={onClose}>
      <DialogHead kicker={t('statsKicker')} title={t('statsItem')} sub={t('statsSub')} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><BarChart3 size={22} /></span>} />
      {error && <p className="warn">{t('statsFailed')}</p>}
      {!stats && !error && <div className="skeleton" style={{ height: 120 }} />}
      {stats && (
        <>
          <div className="admin-stats">
            {tiles.map(([key, value]) => <div key={key} className="admin-stat"><b>{value == null ? '—' : Number(value).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW')}</b><span>{t('statsLabels')[key]}</span></div>)}
          </div>
          <p className="note">{t('statsAt', new Date(stats.generatedAt).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</p>
        </>
      )}
    </Dialog>
  );
}

export const SHORTCUTS = [['/', 'shortcutSearch'], ['N', 'shortcutNewSheet'], ['I', 'shortcutImport'], ['E', 'shortcutImage'], ['P', 'shortcutPdf'], ['S', 'shortcutShare'], ['?', 'shortcutHelp'], ['Esc', 'shortcutClose']];

export function ShortcutsDialog({ onClose }) {
  const { t } = useI18n();
  return (
    <Dialog label={t('shortcutsItem')} onClose={onClose}>
      <DialogHead kicker={t('shortcutsKicker')} title={t('shortcutsItem')} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><Keyboard size={22} /></span>} />
      <dl className="shortcut-list">
        {SHORTCUTS.map(([key, label]) => <React.Fragment key={key}><dt><kbd>{key}</kbd></dt><dd>{t(label)}</dd></React.Fragment>)}
      </dl>
    </Dialog>
  );
}

