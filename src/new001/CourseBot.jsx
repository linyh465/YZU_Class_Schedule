import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, CalendarPlus, KeyRound, ListChecks, Pause, Play, RefreshCw, Trash2, X } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { courseKey, courseName } from './model.js';
import { isPortalSheet } from '../../shared/portalSchedule.js';
import { botApi } from './seats.js';
import { clearVault, hasVault, openVault, saveVault } from './vault.js';
import { termKey } from '../lib/termScheduleStore.js';
import { INTERVAL_CHOICES } from '../../shared/permissionRules.js';
import { errorMessage, useI18n } from './i18n.js';

/** 「EEA232B」「EEA232 B」「311,EEA232B」都可以；只找目前學期的課程目錄。 */
export function findCourseByCode(catalog, input) {
  const text = String(input || '').toUpperCase().replace(/^\s*[0-9A-Z]{2,4}\s*,/, '').replace(/[\s_-]+/g, '');
  if (!text) return null;
  return (catalog || []).find((course) => `${course.cos_id}${course.cos_class}`.toUpperCase() === text) || null;
}

// 最短 1 分鐘（1–4 分鐘，或 5 的倍數）。
const INTERVALS = INTERVAL_CHOICES;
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
      rows.push({ key: course.key, deptNo: course.deptNo, name: course.name, group: number, on: true, dropKey: course.dropKey || '', dropDeptNo: course.dropDeptNo || '' });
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
    list.push({ key: row.key, deptNo: row.deptNo, name: row.name, ...(row.dropKey ? { dropKey: row.dropKey, dropDeptNo: row.dropDeptNo || row.deptNo } : {}) });
    byGroup.set(row.group, list);
  }
  return [...byGroup.entries()].sort((a, b) => a[0] - b[0]).map(([group, courses]) => ({ id: `g${group}`, courses }));
}

/** 已選的課（換班、退選用）：這學期的 Portal 課表；沒有的話用目前的工作表。 */
function enrolledCourses(ws, lang) {
  const portal = ws.sheets.find(isPortalSheet);
  return (portal ? portal.courses || [] : ws.courses).map((course) => ({
    key: courseKey(course), id: String(course.cos_id || course.baseId || ''), name: courseName(course, lang), deptNo: String(course.deptNo || course.dept_no || ''),
  }));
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
  const [dropTarget, setDropTarget] = useState('');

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
  // 和伺服器上的設定比較：有沒有還沒儲存的變更（「立即執行」會先存再跑）。
  const enrolled = useMemo(() => enrolledCourses(ws, lang), [ws, lang]);
  const dirty = Boolean(bot) && (JSON.stringify(groups.map((g) => [g.id, g.courses.map((c) => `${c.key}>${c.dropKey || ''}`)])) !== JSON.stringify((bot.groups || []).map((g) => [g.id, g.courses.map((c) => `${c.key}>${c.dropKey || ''}`)]))
    || intervalMin !== (bot.intervalMin || 5) || windowOnly !== (bot.windowOnly !== false));
  const checked = useMemo(() => new Map((bot?.check?.results || []).map((item) => [item.key, item])), [bot]);
  const saveConfig = (active) => {
    if (active && !groups.length) { toast(t('botNeedTargets'), 'error'); return; }
    run(() => botApi.saveConfig(user, { term: termKey(ws.term), intervalMin, groups, active, windowOnly }), active ? t('botStarted') : t('botSaved'));
  };
  const runNow = () => run(async () => {
    if (!groups.length) throw Object.assign(new Error(t('botNeedTargets')), { code: 'bot/no-targets' });
    if (dirty) await botApi.saveConfig(user, { term: termKey(ws.term), intervalMin, groups, active: Boolean(bot?.active), windowOnly });
    return botApi.runNow(user);
  }, t('botRan'));
  const checkCourses = () => {
    const courses = (rows || []).filter((row) => row.on).map(({ key, deptNo, name, dropKey, dropDeptNo }) => ({ key, deptNo, name, ...(dropKey ? { dropKey, dropDeptNo: dropDeptNo || deptNo } : {}) }));
    if (!courses.length) { toast(t('botNeedTargets'), 'error'); return; }
    run(() => botApi.check(user, courses.slice(0, 10)), t('botChecked'));
  };
  const dropNow = () => {
    const course = enrolled.find((item) => item.key === dropTarget);
    if (!course) return;
    if (!window.confirm(t('botDropConfirm', `${course.name}（${course.key.replace('_', ' ')}）`))) return;
    run(async () => {
      const status = await botApi.drop(user, course.key);
      toast(status.drop?.message || t('botRan'), status.drop?.status === 'dropped' ? 'info' : 'error');
      setDropTarget('');
      return status;
    });
  };
  const addSheetCourses = () => {
    setRows((list) => (list || []).map((row) => (ws.courses.some((course) => courseKey(course) === row.key) ? { ...row, on: true } : row)));
    toast(t('botSheetAdded', ws.courses.length));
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
                return [...current, { key, deptNo: String(course.dept_no || course.deptNo || ''), name: courseName(course, lang), group: next, on: true }];
              });
              setQuick('');
              toast(t('botQuickAdded', courseName(course, lang)));
            }}>
              <input className="field sm" style={{ flex: '1 1 200px' }} aria-label={t('botQuickLabel')} placeholder={t('botQuickPlaceholder')} value={quick} onChange={(e) => setQuick(e.target.value)} />
              <button type="submit" className="btn sm" disabled={!quick.trim()}>{t('botQuickAdd')}</button>
              {ws.courses.length > 0 && <button type="button" className="btn sm" onClick={addSheetCourses}><CalendarPlus size={14} />{t('botAddSheet')}</button>}
              {rows?.some((row) => row.on) && <button type="button" className="btn ghost sm" onClick={() => setRows(rows.map((row) => ({ ...row, on: false })))}>{t('botClearAll')}</button>}
            </form>
            {rows && rows.length ? (
              <div className="bot-rows">
                {rows.map((row, index) => {
                  const state = bot.status?.[row.key];
                  const check = checked.get(row.key);
                  // 之後有較新的檢查結果時，不再顯示上一輪的舊訊息。
                  const stale = Boolean(check && state && bot.check?.at && new Date(bot.check.at) > new Date(state.at));
                  const onSheet = ws.courses.some((course) => courseKey(course) === row.key);
                  return (
                    <div key={row.key} className={`bot-row ${row.on ? 'on' : ''}`}>
                      <label className="bot-check">
                        <input type="checkbox" checked={row.on} onChange={(e) => setRows(rows.map((item, i) => (i === index ? { ...item, on: e.target.checked } : item)))} />
                        <span className="bot-name">{row.name}<small className="mono">{row.key.replace('_', ' ')}{row.deptNo ? ` · ${row.deptNo}` : ''}</small>
                          {state?.message && !stale && <small className={`bot-msg ${state.state}`}>{when(state.at, lang)} {state.message}</small>}
                          {check && <small className={`bot-msg ${check.status === 'found' ? 'selected' : 'missing'}`}>{t('botCheckLine', when(bot.check.at, lang), check.message)}</small>}
                        </span>
                      </label>
                      {state && !stale && <span className={`bot-state ${state.state}`} title={state.message}>{t('botState')[state.state] || state.state}</span>}
                      {!onSheet && (
                        <button type="button" className="btn ghost sm icon" aria-label={t('botRemove', row.name)} title={t('botRemove', row.name)}
                          onClick={() => setRows(rows.filter((_, i) => i !== index))}><X size={14} /></button>
                      )}
                      {row.on && enrolled.some((item) => item.key !== row.key) && (
                        <label className="bot-group bot-swap" title={t('botSwapHint')}>
                          <span>{t('botSwap')}</span>
                          <select className="field sm" value={row.dropKey || ''} onChange={(e) => {
                            const picked = enrolled.find((item) => item.key === e.target.value);
                            setRows(rows.map((item, i) => (i === index ? { ...item, dropKey: picked?.key || '', dropDeptNo: picked?.deptNo || '' } : item)));
                          }}>
                            <option value="">{t('botSwapNone')}</option>
                            {[...enrolled].filter((item) => item.key !== row.key)
                              .sort((a, b) => Number(b.id === row.key.split('_')[0]) - Number(a.id === row.key.split('_')[0]))
                              .map((item) => <option key={item.key} value={item.key}>{item.key.replace('_', ' ')} {item.name}</option>)}
                          </select>
                        </label>
                      )}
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

          {dirty && <p className="note warn" role="status" style={{ margin: 0 }}>{t('botDirty')}</p>}
          <section className="bot-section bot-controls">
            <label className="bot-group">
              <span>{t('botInterval')}</span>
              <select className="field sm" value={intervalMin} onChange={(e) => setIntervalMin(Number(e.target.value))}>
                {INTERVALS.map((n) => <option key={n} value={n}>{t('everyMinutes', n)}</option>)}
              </select>
            </label>
            <span className="spacer" />
            <button type="button" className="btn" disabled={busy || !bot.credentialsSet} title={t('botCheckHint')} onClick={checkCourses}><ListChecks size={14} />{t('botCheck')}</button>
            <button type="button" className="btn" disabled={busy || !bot.credentialsSet} title={t('botTestLoginHint')} onClick={async () => {
              setBusy(true);
              try {
                const status = await botApi.testLogin(user);
                setBot(status);
                toast(status.test?.message || t('botRan'), status.test?.ok ? 'info' : 'error');
              } catch (e) { toast(errorMessage(e, lang), 'error'); } finally { setBusy(false); }
            }}><KeyRound size={14} />{t('botTestLogin')}</button>
            <button type="button" className="btn" disabled={busy || !bot.credentialsSet} title={t('botRunNowHint')} onClick={runNow}><RefreshCw size={14} />{t('botRunNow')}</button>
            {bot.active
              ? <button type="button" className="btn" disabled={busy} onClick={() => saveConfig(false)}><Pause size={14} />{t('botPause')}</button>
              : <button type="button" className="btn" disabled={busy} onClick={() => saveConfig(false)}>{t('botSave')}</button>}
            <button type="button" className="btn primary" disabled={busy || !bot.credentialsSet} onClick={() => saveConfig(true)}><Play size={14} />{bot.active ? t('botUpdate') : t('botStart')}</button>
          </section>

          {enrolled.length > 0 && (
            <section className="bot-section">
              <div className="label">{t('botDropTitle')}</div>
              <p className="note" style={{ margin: 0 }}>{t('botDropNote')}</p>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <select className="field sm" style={{ flex: '1 1 220px' }} aria-label={t('botDropTitle')} value={dropTarget} onChange={(e) => setDropTarget(e.target.value)}>
                  <option value="">{t('botDropPick')}</option>
                  {enrolled.map((item) => <option key={item.key} value={item.key}>{item.key.replace('_', ' ')} {item.name}</option>)}
                </select>
                <button type="button" className="btn sm danger" disabled={busy || !dropTarget || !bot.credentialsSet} onClick={dropNow}><Trash2 size={14} />{t('botDropAction')}</button>
              </div>
            </section>
          )}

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
