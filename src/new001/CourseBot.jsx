import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, KeyRound, Pause, Play, RefreshCw, Trash2 } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { courseKey, courseName } from './model.js';
import { botApi } from './seats.js';
import { clearVault, hasVault, openVault, saveVault } from './vault.js';
import { termKey } from '../lib/termScheduleStore.js';
import { errorMessage, useI18n } from './i18n.js';

/** 「EEA232B」「EEA232 B」「311,EEA232B」都可以；只找目前學期的課程目錄。 */
export function findCourseByCode(catalog, input) {
  const text = String(input || '').toUpperCase().replace(/^\s*[0-9A-Z]{2,4}\s*,/, '').replace(/[\s_-]+/g, '');
  if (!text) return null;
  return (catalog || []).find((course) => `${course.cos_id}${course.cos_class}`.toUpperCase() === text) || null;
}

const INTERVALS = Array.from({ length: 12 }, (_, index) => (index + 1) * 5);
const GROUPS = Array.from({ length: 10 }, (_, index) => index + 1);
const STATUS_REFRESH_MS = 30_000;

const when = (iso, lang) => (iso ? new Date(iso).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/** 目前工作表的課＋機器人已設定的課，合成一張可勾選的清單（同組擇一）。 */
function buildRows(ws, bot, lang) {
  const rows = [];
  const seen = new Set();
  (bot?.groups || []).forEach((group, index) => {
    const number = Number(String(group.id).replace(/^g/, '')) || index + 1;
    for (const course of group.courses) {
      seen.add(course.key);
      rows.push({ key: course.key, deptNo: course.deptNo, name: course.name, group: number, on: true });
    }
  });
  let next = Math.max(0, ...rows.map((row) => row.group)) + 1;
  for (const course of ws.courses) {
    const key = courseKey(course);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ key, deptNo: String(course.deptNo || course.dept_no || ''), name: courseName(course, lang), group: Math.min(10, next), on: false });
    next += 1;
  }
  return rows;
}

function toGroups(rows) {
  const byGroup = new Map();
  for (const row of rows.filter((item) => item.on)) {
    const list = byGroup.get(row.group) || [];
    list.push({ key: row.key, deptNo: row.deptNo, name: row.name });
    byGroup.set(row.group, list);
  }
  return [...byGroup.entries()].sort((a, b) => a[0] - b[0]).map(([group, courses]) => ({ id: `g${group}`, courses }));
}

export default function CourseBotDialog({ user, ws, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [bot, setBot] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState(null);
  const [intervalMin, setIntervalMin] = useState(5);
  const [windowOnly, setWindowOnly] = useState(true);
  const [quick, setQuick] = useState('');
  const [editingCredentials, setEditingCredentials] = useState(false);
  const [form, setForm] = useState({ account: '', password: '' });
  const [passphrase, setPassphrase] = useState('');
  const [keepLocal, setKeepLocal] = useState(false);
  const [localPass, setLocalPass] = useState('');
  const [localSaved, setLocalSaved] = useState(() => hasVault());

  const load = useCallback(async ({ resetForm = false } = {}) => {
    try {
      const status = await botApi.status(user);
      setBot(status);
      setError('');
      if (resetForm) {
        setRows(buildRows(ws, status, lang));
        setIntervalMin(status.intervalMin || 5);
        setWindowOnly(status.windowOnly !== false);
      }
    } catch (e) {
      setError(errorMessage(e, lang));
    }
  }, [user, ws, lang]);

  useEffect(() => {
    load({ resetForm: true });
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, STATUS_REFRESH_MS);
    return () => clearInterval(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (task, success) => {
    setBusy(true);
    try {
      const status = await task();
      if (status) setBot(status);
      if (success) toast(success);
      return true;
    } catch (e) {
      toast(errorMessage(e, lang), 'error');
      return false;
    } finally { setBusy(false); }
  };

  const groups = useMemo(() => toGroups(rows || []), [rows]);
  const saveConfig = (active) => {
    if (active && !groups.length) { toast(t('botNeedTargets'), 'error'); return; }
    run(() => botApi.saveConfig(user, { term: termKey(ws.term), intervalMin, groups, active, windowOnly }), active ? t('botStarted') : t('botSaved'));
  };
  const saveCredentials = async (event) => {
    event.preventDefault();
    if (keepLocal) {
      // 先在本機加密保存（密語不足 8 字等錯誤時不送出），再存到伺服器。
      try { await saveVault({ account: form.account.trim(), password: form.password }, localPass); setLocalSaved(true); } catch (e) { toast(errorMessage(e, lang), 'error'); return; }
    }
    const ok = await run(() => botApi.saveCredentials(user, form.account.trim(), form.password), keepLocal ? `${t('botCredentialsSaved')} ${t('vaultSaved')}` : t('botCredentialsSaved'));
    if (ok) { setForm({ account: '', password: '' }); setEditingCredentials(false); setKeepLocal(false); setLocalPass(''); }
  };

  const credentialsForm = (
    <form onSubmit={saveCredentials}>
      <div className="grid2">
        <div><label className="label" htmlFor="bot-acc">{t('portalAccount')}</label><input id="bot-acc" className="field" autoComplete="username" value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value })} required /></div>
        <div><label className="label" htmlFor="bot-pwd">{t('portalPassword')}</label><input id="bot-pwd" className="field" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></div>
      </div>
      {localSaved && (
        <div className="row">
          <input className="field" style={{ flex: 1 }} type="password" aria-label={t('passphrase')} placeholder={t('vaultUse')} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          <button type="button" className="btn" onClick={async () => {
            try { const v = await openVault(passphrase); setForm({ account: v.account, password: v.password }); setPassphrase(''); } catch (e) { toast(errorMessage(e, lang), 'error'); }
          }}>{t('fillIn')}</button>
        </div>
      )}
      <label className="row" style={{ gap: 8, marginTop: 8, cursor: 'pointer' }}>
        <input type="checkbox" checked={keepLocal} onChange={(e) => setKeepLocal(e.target.checked)} />
        <span className="note" style={{ margin: 0 }}>{t('botKeepLocal')}</span>
      </label>
      {keepLocal && (
        <div style={{ marginTop: 6 }}>
          <label className="label" htmlFor="bot-pass">{t('passphrase')}</label>
          <input id="bot-pass" className="field" type="password" autoComplete="new-password" placeholder={t('passphraseHint')} value={localPass} onChange={(e) => setLocalPass(e.target.value)} required minLength={8} />
        </div>
      )}
      <p className="note" style={{ margin: '6px 0 0' }}>{t('botCredentialsNote')}</p>
      {localSaved && (
        <p className="note" style={{ margin: '4px 0 0' }}>{t('botLocalSaved')}{' '}
          <button type="button" className="btn ghost sm" onClick={() => { clearVault(); setLocalSaved(false); toast(t('vaultCleared')); }}>{t('vaultClear')}</button>
        </p>
      )}
      <div className="actions" style={{ marginTop: 10 }}>
        {bot?.credentialsSet && <button type="button" className="btn" onClick={() => setEditingCredentials(false)}>{t('cancel')}</button>}
        <button type="submit" className="btn primary" disabled={busy}><KeyRound size={15} />{t('botSaveCredentials')}</button>
      </div>
    </form>
  );

  const sync = bot?.sync;
  const sub = bot ? `${bot.active ? t('botSubActive', bot.intervalMin) : t('botSubPaused')}${bot.lastRunAt ? `${lang === 'en' ? ' · ' : '・'}${t('botLastRun', when(bot.lastRunAt, lang))}` : ''}` : '';
  return (
    <Dialog label={t('botTitle')} onClose={onClose} wide>
      <DialogHead kicker={t('botKicker')} title={t('botTitle')} sub={sub} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><Bot size={22} /></span>} />
      {error && <div className="alert" role="alert">{error}</div>}
      {!bot && !error && <p className="muted" role="status">{t('botLoading')}</p>}
      {bot && (
        <div className="bot">
          {bot.pausedUntil && new Date(bot.pausedUntil) > new Date() && <div className="banner">{t('botPausedUntil', when(bot.pausedUntil, lang))}</div>}

          <section className="bot-section">
            <div className="label">{t('botCredentials')}</div>
            {bot.credentialsSet && !editingCredentials ? (
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <span style={{ flex: '1 1 260px' }} className="note">{t('botCredentialsSet', bot.accountHint)}</span>
                <button type="button" className="btn ghost sm" onClick={() => setEditingCredentials(true)}>{t('botReplaceCredentials')}</button>
                <button type="button" className="btn ghost sm danger" disabled={busy} onClick={() => {
                  if (window.confirm(t('botDeleteConfirm'))) run(() => botApi.deleteCredentials(user), t('botCredentialsDeleted'));
                }}><Trash2 size={14} />{t('botDeleteCredentials')}</button>
              </div>
            ) : credentialsForm}
          </section>

          <section className="bot-section">
            <div className="label">{t('botTargets')}</div>
            <p className="note" style={{ margin: 0 }}>{t('botTargetsNote')}</p>
            <form className="row" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={(event) => {
              event.preventDefault();
              const course = findCourseByCode(ws.catalog.courses, quick);
              if (!course) { toast(t('botQuickMissing', quick.trim()), 'error'); return; }
              const key = courseKey(course);
              setRows((list) => {
                const current = list || [];
                if (current.some((row) => row.key === key)) return current.map((row) => (row.key === key ? { ...row, on: true } : row));
                const next = Math.min(10, Math.max(0, ...current.map((row) => row.group)) + 1);
                return [...current, { key, deptNo: String(course.dept_no || ''), name: courseName(course, lang), group: next, on: true }];
              });
              setQuick('');
              toast(t('botQuickAdded', courseName(course, lang)));
            }}>
              <input className="field sm" style={{ flex: '1 1 200px' }} aria-label={t('botQuickLabel')} placeholder={t('botQuickPlaceholder')} value={quick} onChange={(e) => setQuick(e.target.value)} />
              <button type="submit" className="btn sm" disabled={!quick.trim()}>{t('botQuickAdd')}</button>
            </form>
            {rows && rows.length ? (
              <div className="bot-rows">
                {rows.map((row, index) => {
                  const state = bot.status?.[row.key];
                  return (
                    <div key={row.key} className={`bot-row ${row.on ? 'on' : ''}`}>
                      <label className="bot-check">
                        <input type="checkbox" checked={row.on} onChange={(e) => setRows(rows.map((item, i) => (i === index ? { ...item, on: e.target.checked } : item)))} />
                        <span className="bot-name">{row.name}<small className="mono">{row.key.replace('_', '')}</small></span>
                      </label>
                      {state && <span className={`bot-state ${state.state}`} title={state.message}>{t('botState')[state.state] || state.state}</span>}
                      <label className="bot-group">
                        <span>{t('botGroup')}</span>
                        <select className="field sm" value={row.group} disabled={!row.on}
                          onChange={(e) => setRows(rows.map((item, i) => (i === index ? { ...item, group: Number(e.target.value) } : item)))}>
                          {GROUPS.map((n) => <option key={n} value={n}>{n}</option>)}
                        </select>
                      </label>
                    </div>
                  );
                })}
              </div>
            ) : <p className="note">{t('botNoCourses')}</p>}
            {bot.doneGroups?.length > 0 && <p className="note ok" style={{ margin: 0 }}>{t('botDoneGroups', bot.doneGroups.map((id) => id.replace(/^g/, '')).join(lang === 'en' ? ', ' : '、'))}</p>}
          </section>

          <section className="bot-section">
            <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={windowOnly} onChange={(e) => setWindowOnly(e.target.checked)} />
              <span><b>{t('botWindowOnly')}</b><small className="note" style={{ display: 'block' }}>{t('botWindowOnlyNote')}</small></span>
            </label>
            {bot.window?.start && (
              <p className={`note ${bot.window.state === 'open' ? 'ok' : ''}`} style={{ margin: 0 }}>
                {t('botWindowState', bot.window.state, when(bot.window.start, lang), bot.window.end ? when(bot.window.end, lang) : '')}
              </p>
            )}
            {bot.captchaFails > 0 && <p className="note warn" style={{ margin: 0 }}>{t('botCaptchaFails', bot.captchaFails)}</p>}
          </section>

          <section className="bot-section bot-controls">
            <label className="bot-group">
              <span>{t('botInterval')}</span>
              <select className="field sm" value={intervalMin} onChange={(e) => setIntervalMin(Number(e.target.value))}>
                {INTERVALS.map((n) => <option key={n} value={n}>{t('everyMinutes', n)}</option>)}
              </select>
            </label>
            <span className="spacer" />
            <button type="button" className="btn" disabled={busy || !bot.credentialsSet} title={t('botTestLoginHint')} onClick={async () => {
              setBusy(true);
              try {
                const status = await botApi.testLogin(user);
                setBot(status);
                toast(status.test?.message || t('botRan'), status.test?.ok ? 'info' : 'error');
              } catch (e) { toast(errorMessage(e, lang), 'error'); } finally { setBusy(false); }
            }}><KeyRound size={14} />{t('botTestLogin')}</button>
            <button type="button" className="btn" disabled={busy || !bot.credentialsSet} onClick={() => run(() => botApi.runNow(user), t('botRan'))}><RefreshCw size={14} />{t('botRunNow')}</button>
            {bot.active
              ? <button type="button" className="btn" disabled={busy} onClick={() => saveConfig(false)}><Pause size={14} />{t('botPause')}</button>
              : <button type="button" className="btn" disabled={busy} onClick={() => saveConfig(false)}>{t('botSave')}</button>}
            <button type="button" className="btn primary" disabled={busy || !bot.credentialsSet} onClick={() => saveConfig(true)}><Play size={14} />{bot.active ? t('botUpdate') : t('botStart')}</button>
          </section>

          {sync && <section className="bot-section">
            <div className="label">{t('botSync')}</div>
            <p className="note" style={{ margin: 0 }}>
              {sync?.syncedDepts ? t('botSyncStatus', sync.syncedDepts, sync.totalDepts || sync.syncedDepts, when(sync.newestAt, lang), when(sync.oldestAt, lang)) : t('botSyncNone')}
            </p>
            <p className={`note ${sync?.sessionOk ? '' : 'warn'}`} style={{ margin: 0 }}>{sync?.sessionOk ? t('botSyncOk') : t('botSyncNoSession')}</p>
          </section>}

          <section className="bot-section">
            <div className="label">{t('botLog')}</div>
            {bot.log?.length ? (
              <ol className="bot-log">
                {[...bot.log].reverse().slice(0, 12).map((entry, index) => (
                  <li key={`${entry.at}-${index}`}><span className="mono">{when(entry.at, lang)}</span>{entry.text}</li>
                ))}
              </ol>
            ) : <p className="note" style={{ margin: 0 }}>{t('botLogEmpty')}</p>}
          </section>
        </div>
      )}
    </Dialog>
  );
}
