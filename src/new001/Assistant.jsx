// src/new001/Assistant.jsx
// 「選課助手」（工具頁）：合併原本的「學校登入（餘額）」與「選課機器人」。
//  - 只有一個輸入學校帳密的地方；有「選課機器人」權限的人，帳密由伺服器加密保存，餘額查詢也直接用它連線（不必再輸入驗證碼）。
//  - 依權限顯示分頁：學校帳號（任一權限）、自動加選（選課機器人）、餘額追蹤（餘額查詢）；兩個權限都沒有時工具頁不會出現這個入口。
//  - 自動加選依衝堂自動分組：衝堂或同一門課不同班的課在同一組擇一，依清單順序優先；選上後該組停止，全部完成時自動停止。
//  - 加選或換班成功後直接更新 Portal 課表（不再向學校多查一次）。
//  - 退選列：和加選清單分開，但會連動。啟動前先同步一次 Portal 課表，和要加選的課衝堂（或同課號不同班）的已選課程
//    自動放進退選列；執行時一門一門處理：先退掉擋住它的課、立刻加選它，不會先全部退選再全部加選。
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, BellRing, Bot, CalendarPlus, Ban, Eye, History, KeyRound, Link2Off, ListChecks, LogOut, MinusCircle, Pause, Play, PlugZap, RefreshCw, RotateCcw, School, Trash2, X } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { courseKey, courseName } from './model.js';
import { isPortalSheet } from '../../shared/portalSchedule.js';
import { botApi } from './seats.js';
import { clearVault, hasVault, openVault, saveVault } from './vault.js';
import { termKey } from '../lib/termScheduleStore.js';
import { INTERVAL_CHOICES } from '../../shared/permissionRules.js';
import { errorMessage, useI18n } from './i18n.js';
import { DROP_LIMIT, autoGroups, conflictDrops, dropsFromBot, dropsPayload, findCourseByCode, limitProblem, manualDrop, mergeDrops, moveGroup, portalChangesFromBot, redetectDrops, previewRound, rowsFromBot, sheetPickList } from './assistant.js';

const STATUS_REFRESH_MS = 30_000;
const APPLIED_KEY = 'yzu_new001_bot_portal_applied_v2';
// BUG-004：進入選課機器人時自動同步實際選課狀態（距離上次同步 10 分鐘以上才同步；可在畫面上關閉）。
const AUTO_SYNC_KEY = 'yzu_new001_bot_autosync';
const AUTO_SYNC_AFTER_MS = 10 * 60_000;
// 使用者從退選列移除的課（這台裝置、依學期記住），不會再被衝堂比對自動加回來。
const DISMISSED_KEY = 'yzu_new001_bot_drop_dismissed_v1';

function readDismissed(term) {
  try { return new Set((JSON.parse(localStorage.getItem(DISMISSED_KEY) || '{}') || {})[term] || []); } catch { return new Set(); }
}
function writeDismissed(term, set) {
  try {
    const all = JSON.parse(localStorage.getItem(DISMISSED_KEY) || '{}') || {};
    localStorage.setItem(DISMISSED_KEY, JSON.stringify({ ...all, [term]: [...set].slice(-40) }));
  } catch { /* 只影響本機 */ }
}

function readAutoSync() {
  try { return localStorage.getItem(AUTO_SYNC_KEY) !== '0'; } catch { return true; }
}

/** 一門課在最近一次同步的課程清單裡的狀態：enrolled、not-enrolled，或沒同步過 unknown。 */
export function actualState(bot, key) {
  const enrollment = bot?.enrollment;
  if (!enrollment?.at || !(bot.groups || []).some((group) => group.courses.some((course) => course.key === key))) return 'unknown';
  return (enrollment.keys || []).includes(key) ? 'enrolled' : 'not-enrolled';
}

const when = (iso, lang) => (iso ? new Date(iso).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

function readApplied() {
  try { return JSON.parse(localStorage.getItem(APPLIED_KEY) || '{}') || {}; } catch { return {}; }
}

/**
 * 機器人選上（或換班退掉）的課寫進 Portal 課表。回傳變動的數量。
 * 同一台裝置依帳號與學期記住已處理到的時間（同一個瀏覽器換帳號登入時不會互相影響）；在別台裝置再處理一次也不會重複加入。
 */
export async function syncPortalFromBot(ws, bot, uid) {
  if (!bot?.term || !uid) return 0;
  const applied = readApplied();
  const mark = `${uid}|${bot.term}`;
  const { add, drop, latest } = portalChangesFromBot(bot, applied[mark] || '');
  if (!add.length && !drop.length) return 0;
  const catalog = bot.term === termKey(ws.term) ? ws.catalog.courses : await ws.loadTermCatalog(bot.term);
  const byKey = new Map((catalog || []).map((course) => [courseKey(course), course]));
  const count = ws.applyPortalChanges(bot.term, { add: add.map((key) => byKey.get(key)).filter(Boolean), drop }, { via: 'bot' });
  try { localStorage.setItem(APPLIED_KEY, JSON.stringify({ ...applied, [mark]: latest })); } catch { /* 只影響本機 */ }
  return count;
}

function StatusPill({ ok, label, detail }) {
  return (
    <div className={`assist-pill ${ok ? 'ok' : ''}`}>
      <span className={`dot ${ok ? 'ok' : 'warn'}`} aria-hidden="true" />
      <span><b>{label}</b><small>{detail}</small></span>
    </div>
  );
}

/** 學校帳號：一個表單同時設定餘額查詢與自動加選。 */
function AccountTab({ user, seats, bot, canSeat, canBot, reloadBot, setBot }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const credentialsSet = Boolean(bot?.credentialsSet);
  const signedIn = Boolean(seats?.signedInSchool);
  const [editing, setEditing] = useState(false);
  const [store, setStore] = useState(canBot);
  const [consent, setConsent] = useState(false);
  const [form, setForm] = useState({ account: '', password: '', code: '' });
  const [challenge, setChallenge] = useState(null);
  const [manual, setManual] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [keepLocal, setKeepLocal] = useState(false);
  const [localPass, setLocalPass] = useState('');
  const [localSaved, setLocalSaved] = useState(() => hasVault());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const showForm = editing || (canBot ? !credentialsSet : !signedIn);
  // 只連線餘額查詢、不儲存帳密時才需要驗證碼（自動辨識，失敗時手動輸入）。
  const needCaptcha = canSeat && !(canBot && store);
  const autoCode = Boolean(challenge?.autoCaptcha) && !manual;

  const loadCaptcha = useCallback(async () => {
    setError('');
    try { setChallenge(await seats.startLogin()); setForm((f) => ({ ...f, code: '' })); } catch (e) { setError(errorMessage(e, lang)); }
  }, [lang, seats]);
  useEffect(() => { if (showForm && needCaptcha && !challenge) loadCaptcha(); }, [showForm, needCaptcha]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (task, success) => {
    setBusy(true); setError('');
    try { await task(); if (success) toast(success); return true; } catch (e) { setError(errorMessage(e, lang)); return false; } finally { setBusy(false); }
  };

  const submit = async (event) => {
    event.preventDefault();
    const account = form.account.trim();
    const ok = await act(async () => {
      if (keepLocal) await saveVault({ account, password: form.password }, localPass).then(() => setLocalSaved(true));
      if (canBot && store) {
        setBot(await botApi.saveCredentials(user, account, form.password, consent));
        if (canSeat) {
          try { await seats.storedLogin(); } catch (e) { toast(`${t('assistantSeatConnectFailed')} ${errorMessage(e, lang)}`, 'error'); }
        }
      } else {
        await seats.finishLogin({ loginId: challenge?.loginId, account, password: form.password, code: autoCode ? '' : form.code });
      }
    }, canBot && store ? t('assistantSaved') : t('schoolSignedInToast'));
    if (ok) {
      setForm({ account: '', password: '', code: '' });
      setEditing(false); setKeepLocal(false); setLocalPass(''); setChallenge(null); setConsent(false);
    } else if (needCaptcha) {
      if (autoCode) setManual(true);
      loadCaptcha();
    }
  };

  const accountHint = bot?.accountHint || seats?.accountHint || '';
  const expires = seats?.expiresAt ? seats.expiresAt.toLocaleDateString(lang === 'en' ? 'en-US' : 'zh-TW') : '';
  const retention = bot?.retention;
  const retentionDate = retention?.purgeAt ? new Date(retention.purgeAt).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const retentionText = !canBot || !retention ? '' : retention.done ? t('botRetentionDone') : retention.approved ? t('botRetentionApproved', retentionDate) : t('botRetention', retentionDate);
  const needConsent = canBot && store;
  return (
    <div className="assist-tab">
      <div className="assist-status">
        {canSeat && <StatusPill ok={signedIn} label={t('assistantSeatLabel')} detail={signedIn ? t('assistantSeatOn', seats.accountHint, expires) : t('assistantSeatOff')} />}
        {canBot && <StatusPill ok={credentialsSet} label={t('assistantBotLabel')} detail={credentialsSet ? t('assistantBotOn', bot.accountHint) : t('assistantBotOff')} />}
      </div>
      {retentionText && <p className="note" style={{ marginTop: 0 }}>{retentionText}</p>}

      {!showForm && (
        <div className="assist-actions">
          {canSeat && !signedIn && credentialsSet && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => act(() => seats.storedLogin(), t('schoolSignedInToast'))}><PlugZap size={15} />{t('assistantConnect')}</button>
          )}
          {canSeat && !signedIn && !credentialsSet && (
            <button type="button" className="btn primary" onClick={() => setEditing(true)}><KeyRound size={15} />{t('assistantEnter')}</button>
          )}
          {canBot && credentialsSet && (
            <button type="button" className="btn" disabled={busy} title={t('botTestLoginHint')} onClick={() => act(async () => {
              const status = await botApi.testLogin(user);
              setBot(status);
              toast(status.test?.message || t('botRan'), status.test?.ok ? 'info' : 'error');
            })}><KeyRound size={14} />{t('botTestLogin')}</button>
          )}
          <button type="button" className="btn" onClick={() => setEditing(true)}>{t('assistantReplace')}</button>
          {canSeat && signedIn && (
            <button type="button" className="btn" disabled={busy} onClick={() => act(() => seats.logout(), t('schoolLoggedOut'))}><LogOut size={14} />{t('assistantSeatLogout')}</button>
          )}
          {canBot && credentialsSet && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => {
              if (window.confirm(t('botDeleteConfirm'))) act(async () => { setBot(await botApi.deleteCredentials(user)); }, t('botCredentialsDeleted'));
            }}><Trash2 size={14} />{t('botDeleteCredentials')}</button>
          )}
        </div>
      )}

      {showForm && (
        <form onSubmit={submit} className="assist-form">
          <p className="note" style={{ marginTop: 0 }}>{canBot ? t('assistantFormNoteBot') : t('schoolNote')}</p>
          <div className="grid2">
            <div><label className="label" htmlFor="as-acc">{t('account')}</label><input id="as-acc" className="field" autoComplete="username" placeholder={t('accountHint')} value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value.trim() })} required /></div>
            <div><label className="label" htmlFor="as-pwd">{t('password')}</label><input id="as-pwd" className="field" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></div>
          </div>
          {localSaved && (
            <div className="row">
              <input className="field" style={{ flex: 1 }} type="password" aria-label={t('passphrase')} placeholder={t('vaultUse')} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
              <button type="button" className="btn" onClick={async () => {
                try { const v = await openVault(passphrase); setForm((f) => ({ ...f, account: v.account, password: v.password })); setPassphrase(''); } catch (e) { toast(errorMessage(e, lang), 'error'); }
              }}>{t('fillIn')}</button>
            </div>
          )}
          {canBot && canSeat && (
            <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={store} onChange={(e) => setStore(e.target.checked)} />
              <span className="note" style={{ margin: 0 }}>{t('assistantStore')}</span>
            </label>
          )}
          {needCaptcha && (autoCode ? (
            <p className="note ok" style={{ marginTop: 10 }}>{t('captchaAuto')}{' '}<button type="button" className="btn ghost sm" onClick={() => setManual(true)}>{t('captchaManual')}</button></p>
          ) : (
            <>
              <label className="label" htmlFor="as-code" style={{ marginTop: 10 }}>{t('captcha')}</label>
              <div className="captcha">
                {challenge ? <img src={challenge.captcha} alt={t('captchaAlt')} /> : <span className="note">{t('captchaLoading')}</span>}
                <input id="as-code" className="field" style={{ width: 140 }} autoComplete="off" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.trim() })} required />
                <button type="button" className="btn" onClick={loadCaptcha} disabled={busy}>{t('captchaNew')}</button>
              </div>
            </>
          ))}
          <details className="assist-more">
            <summary>{t('assistantLocalVault')}</summary>
            <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={keepLocal} onChange={(e) => setKeepLocal(e.target.checked)} />
              <span className="note" style={{ margin: 0 }}>{t('botKeepLocal')}</span>
            </label>
            {keepLocal && <input className="field" type="password" autoComplete="new-password" aria-label={t('passphrase')} placeholder={t('passphraseHint')} value={localPass} onChange={(e) => setLocalPass(e.target.value)} required minLength={8} />}
            {localSaved && <p className="note">{t('botLocalSaved')} <button type="button" className="btn ghost sm" onClick={() => { clearVault(); setLocalSaved(false); toast(t('vaultCleared')); }}>{t('vaultClear')}</button></p>}
          </details>
          <p className="note">{canBot && store ? t('botCredentialsNote') : t('assistantNoStoreNote')}</p>
          {needConsent && (
            <label className="row" style={{ gap: 8, cursor: 'pointer', alignItems: 'flex-start' }}>
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required style={{ marginTop: 3 }} />
              <span className="note" style={{ margin: 0 }}>{t('botConsent')}</span>
            </label>
          )}
          <div className="actions">
            {(editing || accountHint) && <button type="button" className="btn" onClick={() => { setEditing(false); setError(''); }}>{t('cancel')}</button>}
            <button type="submit" className="btn primary" disabled={busy || (needCaptcha && !challenge) || (needConsent && !consent)} title={needConsent && !consent ? t('botConsentRequired') : undefined}><KeyRound size={15} />{busy ? t('working') : canBot && store ? t('assistantSaveConnect') : t('signInAction')}</button>
          </div>
        </form>
      )}
      {error && <div className="alert" role="alert" style={{ marginTop: 12 }}>{error}</div>}
      <p className="note assist-privacy">{t('assistantPrivacy')}</p>
      {canBot && <button type="button" className="btn ghost sm" onClick={reloadBot}><RefreshCw size={13} />{t('statsReload')}</button>}
    </div>
  );
}

/** 課程 → 退選列用的資料（含上課時間，衝堂比對用）。 */
const asEnrolled = (course, lang) => ({
  key: courseKey(course), id: String(course.cos_id || course.baseId || ''), name: courseName(course, lang), deptNo: String(course.deptNo || course.dept_no || ''), times: course.times || [],
});

/** 已選的課（退選列用）：這學期的 Portal 課表；沒有的話用目前的工作表。 */
function enrolledCourses(ws, lang) {
  const portal = ws.sheets.find(isPortalSheet);
  return (portal ? portal.courses || [] : ws.courses).map((course) => asEnrolled(course, lang));
}

/** 1.9.3：衝堂比對用的是哪一份課表（顯示在退選列，方便確認）。 */
function enrolledSource(ws) {
  const portal = ws.sheets.find(isPortalSheet);
  return portal ? { portal: true, count: (portal.courses || []).length } : { portal: false, count: (ws.courses || []).length };
}

/** 退選列：已選、要退掉的課。連動的課只在加選它擋住的課（而且有名額）時才退；沒有連動的課在加選前先退。 */
function DropSection({ bot, drops, setDrops, rows, enrolled, busy, onDropNow, onDismiss, onAdd, source, onRedetect }) {
  const { t, lang } = useI18n();
  const [pick, setPick] = useState('');
  const nameOf = (key) => rows.find((row) => row.key === key)?.name || key.replace('_', ' ');
  const targetKeys = new Set(rows.map((row) => row.key));
  const choices = enrolled.filter((item) => !targetKeys.has(item.key) && !drops.some((drop) => drop.key === item.key));
  return (
    <section className="bot-section bot-drops">
      <div className="label"><MinusCircle size={15} aria-hidden="true" /> {t('botDropList')}</div>
      <p className="note" style={{ margin: 0 }}>{t('botDropListNote')}</p>
      {/* 1.9.3：比對對象與「重新比對衝堂」。 */}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <small className="note" style={{ flex: '1 1 220px', margin: 0 }}>{source?.portal ? t('botDropSourcePortal', source.count) : t('botDropSourceSheet', source?.count || 0)}</small>
        {rows.length > 0 && <button type="button" className="btn ghost sm" title={t('botDropRedetectHint')} onClick={onRedetect}><RefreshCw size={13} />{t('botDropRedetect')}</button>}
      </div>
      {!drops.length ? <p className="note">{t('botDropListEmpty')}</p> : (
        <div className="assist-group">
          {drops.map((drop) => {
            const state = bot.dropStatus?.[drop.key];
            return (
              <div key={drop.key} className="bot-row on">
                <span className="bot-name">{drop.name}<small className="mono">{drop.key.replace('_', ' ')}{drop.deptNo ? ` · ${drop.deptNo}` : ''}</small>
                  <small className="bot-msg">{drop.forKeys.length ? t('botDropLinked', drop.forKeys.map(nameOf).join('、')) : t('botDropAlone')}</small>
                  {state?.message && <small className={`bot-msg ${state.state === 'dropped' ? 'selected' : state.state === 'failed' ? 'failed' : ''}`}>{t('botLastResult')}：{when(state.at, lang)} {state.message}</small>}
                </span>
                {drop.forKeys.length > 0 && (
                  <button type="button" className="btn ghost sm" title={t('botDropUnlinkHint')} onClick={() => setDrops(drops.map((item) => (item.key === drop.key ? { ...item, forKeys: [], auto: false } : item)))}>
                    <Link2Off size={13} />{t('botDropUnlink')}
                  </button>
                )}
                <button type="button" className="btn ghost sm danger" disabled={busy || !bot.credentialsSet} title={t('botDropNowHint')} onClick={() => onDropNow(drop)}><Trash2 size={13} />{t('botDropAction')}</button>
                <button type="button" className="btn ghost sm icon" aria-label={t('botRemove', drop.name)} title={t('botRemove', drop.name)} onClick={() => onDismiss(drop.key)}><X size={14} /></button>
              </div>
            );
          })}
        </div>
      )}
      {choices.length > 0 && drops.length < DROP_LIMIT && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <select className="field sm" style={{ flex: '1 1 220px' }} aria-label={t('botDropAdd')} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{t('botDropPick')}</option>
            {choices.map((item) => <option key={item.key} value={item.key}>{item.key.replace('_', ' ')} {item.name}</option>)}
          </select>
          <button type="button" className="btn sm" disabled={!pick} onClick={() => { onAdd(choices.find((item) => item.key === pick)); setPick(''); }}>{t('botDropAdd')}</button>
        </div>
      )}
    </section>
  );
}

/** 自動加選：清單（依優先順序）、依衝堂自動分組、設定與操作。 */
/** 1.9.0 退選列預演：這一輪依序會做什麼（不送出任何請求）。action 有值時顯示「確認並…」按鈕。 */
const DropPreview = React.forwardRef(function DropPreview({ preview, busy, onConfirm, onClose }, ref) {
  const { t } = useI18n();
  const code = (key) => key.replace('_', ' ');
  const names = (list) => list.map((item) => `${item.name}（${code(item.key)}）`).join('、');
  const line = (step) => {
    const label = `${step.name}（${code(step.key)}）`;
    if (step.kind === 'dropAlone') return t('previewDropAlone', label);
    if (step.kind === 'dropSkip') return t('previewDropSkip', label);
    if (step.kind === 'already') return t('previewAlready', label);
    if (step.kind === 'swap') return t('previewSwap', names(step.drops), label);
    if (step.kind === 'wait') return t('previewWait', names(step.drops), label, step.seat === false);
    return step.clashWith.length ? t('previewAddClash', label, step.clashWith.join('、')) : t('previewAdd', label);
  };
  const tone = (step) => (step.kind === 'dropAlone' || step.kind === 'swap' ? 'warn' : step.kind === 'wait' || step.kind === 'dropSkip' || step.kind === 'already' ? 'muted' : '');
  return (
    <section ref={ref} className="bot-section drop-preview" aria-live="polite" aria-label={t('previewTitle')}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
        <div className="label">{t('previewTitle')}</div>
        <button type="button" className="btn ghost sm" aria-label={t('close')} onClick={onClose}><X size={14} /></button>
      </div>
      <p className="note" style={{ margin: 0 }}>{t('previewNote')}</p>
      {!preview.steps.length ? <p className="note">{t('previewEmpty')}</p> : (
        <ol className="preview-steps">
          {preview.steps.map((step, index) => (
            <li key={`${step.kind}-${step.key}-${index}`} className={tone(step)}>
              {step.group ? <span className="mono preview-group">{t('previewGroup', step.group)}{step.fallback ? ` · ${t('previewFallback')}` : ''}</span> : null}
              <span>{line(step)}</span>
            </li>
          ))}
        </ol>
      )}
      {preview.warnings.includes('dropAlone') && <p className="note warn" style={{ margin: 0 }}>{t('previewWarnAlone')}</p>}
      {preview.warnings.includes('seatUnknown') && <p className="note" style={{ margin: 0 }}>{t('previewWarnSeat')}</p>}
      {preview.warnings.includes('addClash') && <p className="note" style={{ margin: 0 }}>{t('previewWarnClash')}</p>}
      {preview.action && (
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onClose}>{t('previewCancel')}</button>
          <button type="button" className="btn primary" disabled={busy} onClick={onConfirm}>{preview.action === 'start' ? t('previewConfirmStart') : t('previewConfirmRun')}</button>
        </div>
      )}
    </section>
  );
});

function BotTab({ user, ws, portal, bot, setBot, rows, setRows, drops, setDrops, onPortal, board = {} }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [intervalMin, setIntervalMin] = useState(bot.intervalMin || 5);
  const [windowOnly, setWindowOnly] = useState(bot.windowOnly !== false);
  const [rearm, setRearm] = useState(bot.rearmOnDrop === true);
  const [autoSync, setAutoSync] = useState(readAutoSync);
  const [quick, setQuick] = useState('');
  // 1.9.1「從工作表挑選」：null 表示沒打開；打開時是勾選中的課號。
  const [picker, setPicker] = useState(null);
  const [busy, setBusy] = useState(false);
  // 1.9.0 退選列預演：{ steps, warnings, action: 'start' | 'runNow' | null, list }。
  const [preview, setPreview] = useState(null);
  const previewRef = useRef(null);
  const lookup = useCallback((key) => ws.catalogByKey.get(key), [ws.catalogByKey]);
  const groups = useMemo(() => autoGroups(rows, lookup), [rows, lookup]);
  const problem = limitProblem(groups, t);
  const enrolled = useMemo(() => enrolledCourses(ws, lang), [ws, lang]);
  const pickList = useMemo(() => sheetPickList(ws, rows, new Set(enrolled.map((course) => course.key)), (course) => courseName(course, lang)), [ws, rows, enrolled, lang]);
  const term = termKey(ws.term);
  const [dismissed, setDismissed] = useState(() => readDismissed(term));
  // 已選的課和要加選的課衝堂（或同課號不同班）時，自動放進退選列並連動。
  useEffect(() => {
    const { drops: next } = mergeDrops(drops, conflictDrops(rows, enrolled, lookup), rows, dismissed);
    if (JSON.stringify(next) !== JSON.stringify(drops)) setDrops(next);
  }, [rows, enrolled, lookup, dismissed]); // eslint-disable-line react-hooks/exhaustive-deps
  // 只比較組的內容（舊設定的組代碼和自動分組的代碼不同，不算變更）。
  const signature = (list) => JSON.stringify(list.map((group) => group.courses.map((course) => course.key)));
  const dropSignature = (list) => JSON.stringify((list || []).map((drop) => `${drop.key}>${[...(drop.forKeys || [])].sort().join(',')}`).sort());
  const dirty = signature(groups) !== signature(bot.groups || []) || dropSignature(drops) !== dropSignature(dropsFromBot(bot))
    || intervalMin !== (bot.intervalMin || 5) || windowOnly !== (bot.windowOnly !== false) || rearm !== (bot.rearmOnDrop === true);
  const done = new Set(bot.doneGroups || []);
  const held = new Set(bot.heldGroups || []);
  // 畫面上的組對應到伺服器上課號相同的組（舊設定的組代碼可能不同；還沒儲存的組沒有伺服器狀態）。
  const serverIdOf = useMemo(() => {
    const byKeys = new Map((bot.groups || []).map((group) => [group.courses.map((course) => course.key).sort().join('|'), group.id]));
    return (group) => byKeys.get(group.courses.map((course) => course.key).sort().join('|')) || null;
  }, [bot.groups]);
  const syncError = bot.enrollment?.lastError && (!bot.enrollment.at || new Date(bot.enrollment.lastError.at) > new Date(bot.enrollment.at)) ? bot.enrollment.lastError : null;
  const checked = useMemo(() => new Map((bot.check?.results || []).map((item) => [item.key, item])), [bot]);

  const run = async (task, success) => {
    setBusy(true);
    try {
      const status = await task();
      if (status) { setBot(status); onPortal(status); }
      if (success) toast(success);
      return true;
    } catch (e) { toast(errorMessage(e, lang), 'error'); return false; } finally { setBusy(false); }
  };
  const payload = (active, list = drops) => ({
    term, intervalMin, groups: groups.map(({ id, courses }) => ({ id, courses: courses.map(({ key, deptNo, name }) => ({ key, deptNo, name })) })),
    drops: dropsPayload(list), active, windowOnly, rearmOnDrop: rearm,
  });
  const syncNow = async () => {
    setBusy(true);
    try {
      const status = await botApi.sync(user);
      setBot(status);
      onPortal(status);
      toast(t('botSynced', status.sync?.changes || 0));
    } catch (e) {
      // 同步失敗時伺服器已記下錯誤（畫面顯示「無法確認」），重新讀取狀態；選課狀態不會被改動。
      toast(e?.message || errorMessage(e, lang), 'error');
      try { setBot(await botApi.status(user)); } catch { /* 讀不到就維持畫面 */ }
    } finally { setBusy(false); }
  };
  // 進入頁面時自動同步一次（只讀課程清單）；失敗時伺服器會記下錯誤，畫面顯示「無法確認」，不會跳出錯誤。
  const autoSynced = useRef(false);
  // 1.9.4：你的年級還沒開放（機器人在等下一批開放）時，學校一定會拒絕登入：不自動同步、啟動前也不同步，
  // 避免每次打開選課助手或按啟動都多登入一次學校系統。
  const waitingOpen = bot.pauseReason === 'out-of-period' && Boolean(bot.pausedUntil) && new Date(bot.pausedUntil) > new Date();
  useEffect(() => {
    if (autoSynced.current || waitingOpen || !autoSync || !bot.credentialsSet || !(bot.groups || []).length) return;
    if (bot.lastSyncAt && Date.now() - new Date(bot.lastSyncAt).getTime() < AUTO_SYNC_AFTER_MS) return;
    autoSynced.current = true;
    botApi.sync(user, { auto: true }).then((status) => { if (status) { setBot(status); onPortal(status); } }).catch(() => {});
  }, [autoSync, waitingOpen, bot.credentialsSet, bot.groups, bot.lastSyncAt, onPortal, setBot, user]);
  const reschedule = (group) => {
    const name = group.courses.map((course) => course.name || course.key).join('／');
    if (!window.confirm(t('botRescheduleConfirm', name))) return;
    run(() => botApi.reschedule(user, group.id), t('botRescheduled'));
  };
  const cancel = () => {
    if (!window.confirm(t('botCancelConfirm'))) return;
    run(async () => {
      const status = await botApi.cancel(user);
      setRows([]);
      setDrops([]);
      return status;
    }, t('botCancelled'));
  };
  const save = async (active) => {
    if (problem) { toast(problem, 'error'); return; }
    if (active && !groups.length) { toast(t('botNeedTargets'), 'error'); return; }
    let list = drops;
    if (active) {
      // 啟用前先同步一次 Portal 課表，用最新的已選課程找出衝堂的課，放進退選列。
      setBusy(true);
      const synced = waitingOpen ? null : await portal?.fetchForBot?.().catch(() => null);
      setBusy(false);
      if (synced?.ok) toast(t('botPreSynced', synced.term, synced.count));
      else if (synced?.error && synced.error.code !== 'bot/too-soon') toast(t('botPreSyncFailed', errorMessage(synced.error, lang)), 'error');
      const fresh = synced?.found && synced.term === term ? synced.found.map((course) => asEnrolled(course, lang)) : enrolled;
      const merged = mergeDrops(drops, conflictDrops(rows, fresh, lookup), rows, dismissed);
      list = merged.drops;
      setDrops(list);
      // 有新的衝堂課放進退選列時先停下來，讓使用者確認後再按一次「啟動」。
      if (merged.added.length) { toast(t('botDropsAdded', merged.added.length), 'error'); return; }
      // 退選列有課時，先預演這一輪會退哪些、加哪些，使用者確認後才真的啟動（取代原本只問「沒有連動的課」的確認框）。
      if (list.length) { showPreview('start', list, fresh); return; }
    }
    run(() => botApi.saveConfig(user, payload(active, list)), active ? t('botStarted') : t('botSaved'));
  };
  const showPreview = (action, list = drops, enrolledList = enrolled) => {
    setPreview({ ...previewRound({ groups, drops: list, enrolled: enrolledList, dropStatus: bot.dropStatus || {}, board, lookup }), action, list });
    setTimeout(() => previewRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), 30);
  };
  const confirmPreview = () => {
    const { action, list } = preview;
    setPreview(null);
    if (action === 'start') run(() => botApi.saveConfig(user, payload(true, list)), t('botStarted'));
    else if (action === 'runNow') runNowConfirmed();
  };
  const dropNow = (course) => {
    if (!window.confirm(t('botDropConfirm', `${course.name}（${course.key.replace('_', ' ')}）`))) return;
    run(async () => {
      const status = await botApi.drop(user, course.key);
      const dropped = status.drop?.status === 'dropped';
      toast(status.drop?.message || t('botRan'), dropped ? 'info' : 'error');
      if (dropped && status.term && ws.applyPortalChanges(status.term, { drop: [course.key] }, { via: 'bot' })) toast(t('assistantPortalApplied', 1));
      if (dropped) setDrops(drops.filter((item) => item.key !== course.key));
      return status;
    });
  };
  const dismissDrop = (key) => {
    const next = new Set(dismissed);
    next.add(key);
    setDismissed(next);
    writeDismissed(term, next);
    setDrops(drops.filter((item) => item.key !== key));
  };
  const addDrop = (course) => {
    if (!course) return;
    const next = new Set(dismissed);
    next.delete(course.key);
    setDismissed(next);
    writeDismissed(term, next);
    // 1.9.3：和加選的課衝堂時直接連動（有名額才退），不再一律變成單獨退選。
    setDrops([...drops, manualDrop(course, conflictDrops(rows, enrolled, lookup))]);
  };
  // 1.9.3「重新比對衝堂」：清掉這學期的移除紀錄，衝堂的課全部改回自動連動。
  const redetect = () => {
    const suggested = conflictDrops(rows, enrolled, lookup);
    setDismissed(new Set());
    writeDismissed(term, new Set());
    setDrops(redetectDrops(drops, suggested, rows));
    toast(suggested.length ? t('botDropRedetected', suggested.length) : t('botDropRedetectNone'), 'info');
  };
  // 「立即執行」也會真的退選：退選列有課時先預演。
  const runNow = () => {
    // 1.9.4：等待開放時，立即執行只會被學校拒絕（還多登入一次），所以不送出。
    if (waitingOpen) { toast(t('botWaitingOpen', when(bot.pausedUntil, lang)), 'error'); return; }
    if (groups.length && !problem && drops.length) { showPreview('runNow'); return; }
    runNowConfirmed();
  };
  const runNowConfirmed = () => run(async () => {
    if (!groups.length) throw Object.assign(new Error(t('botNeedTargets')), { code: 'bot/no-targets' });
    if (problem) throw Object.assign(new Error(problem), { code: 'bot/limit' });
    if (dirty) await botApi.saveConfig(user, payload(Boolean(bot.active)));
    return botApi.runNow(user);
  }, t('botRan'));
  const move = (index, step) => {
    const group = groups.find((item) => item.courses.some((course) => course.key === rows[index].key));
    const keys = group.courses.map((course) => course.key);
    const position = keys.indexOf(rows[index].key) + step;
    if (position < 0 || position >= keys.length) return;
    const other = rows.findIndex((row) => row.key === keys[position]);
    const next = [...rows];
    [next[index], next[other]] = [next[other], next[index]];
    setRows(next);
  };
  const addQuick = (event) => {
    event.preventDefault();
    const course = findCourseByCode(ws.catalog.courses, quick);
    if (!course) { toast(t('botQuickMissing', quick.trim()), 'error'); return; }
    const key = courseKey(course);
    if (!rows.some((row) => row.key === key)) setRows([...rows, { key, deptNo: String(course.dept_no || course.deptNo || ''), name: courseName(course, lang), dropKey: '', dropDeptNo: '' }]);
    setQuick('');
    toast(t('botQuickAdded', courseName(course, lang)));
  };

  return (
    <div className="assist-tab">
      {bot.active && <p className="note assist-sub">{t('botSubActive', bot.intervalMin)}</p>}
      {bot.pausedUntil && new Date(bot.pausedUntil) > new Date() && (bot.pauseReason === 'out-of-period'
        ? <div className="banner info">{t('botWaitingOpen', when(bot.pausedUntil, lang))}</div>
        : <div className="banner">{t('botPausedUntil', when(bot.pausedUntil, lang))}</div>)}
      {!bot.credentialsSet && <div className="banner info">{t('assistantNeedAccount')}</div>}

      {/* BUG-004：實際選課狀態（學校課程清單）與排程狀態分開顯示。 */}
      <section className="bot-section bot-status-grid" aria-live="polite">
        <div className={`assist-pill ${bot.scheduleState === 'active' || bot.scheduleState === 'monitoring' ? 'ok' : ''}`}>
          <span className={`dot ${bot.scheduleState === 'active' || bot.scheduleState === 'monitoring' ? 'ok' : 'idle'}`} aria-hidden="true" />
          <span>
            <b>{t('botScheduleState')}：{t('botScheduleStates')[bot.scheduleState] || bot.scheduleState || '—'}</b>
            <small>{bot.nextRunAt ? t('botNextRun', when(bot.nextRunAt, lang)) : t('botNextRunNone')}{bot.lastRunAt ? ` · ${t('botLastRun', when(bot.lastRunAt, lang))}` : ''}</small>
          </span>
        </div>
        <div className={`assist-pill ${bot.enrollment?.at && !syncError ? 'ok' : ''}`}>
          <span className={`dot ${syncError ? 'warn' : bot.enrollment?.at ? 'ok' : 'idle'}`} aria-hidden="true" />
          <span style={{ flex: '1 1 220px', minWidth: 0 }}>
            <b>{t('botEnrollTitle')}</b>
            <small>{bot.enrollment?.at ? t('botEnrollAt', when(bot.enrollment.at, lang)) : t('botEnrollNever')}</small>
            {syncError && <small className="warn" role="status">{t('botEnrollFailed', when(syncError.at, lang), syncError.message || syncError.code)}</small>}
            <small>{t('botEnrollNote')}</small>
          </span>
          <button type="button" className="btn sm" disabled={busy || !bot.credentialsSet} title={t('botSyncHint')} onClick={syncNow}><RefreshCw size={14} />{t('botSyncNow')}</button>
        </div>
        <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={autoSync} onChange={(e) => {
            setAutoSync(e.target.checked);
            try { localStorage.setItem(AUTO_SYNC_KEY, e.target.checked ? '1' : '0'); } catch { /* 只影響本機 */ }
          }} />
          <span className="note" style={{ margin: 0 }}>{t('botSyncAuto')}</span>
        </label>
      </section>

      <DropSection bot={bot} drops={drops} setDrops={setDrops} rows={rows} enrolled={enrolled} busy={busy} onDropNow={dropNow} onDismiss={dismissDrop} onAdd={addDrop} source={enrolledSource(ws)} onRedetect={redetect} />

      <section className="bot-section">
        <div className="label">{t('assistantTargets')}</div>
        <p className="note" style={{ margin: 0 }}>{t('assistantGroupsNote')}</p>
        <form className="row" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={addQuick}>
          <input className="field sm" style={{ flex: '1 1 180px' }} aria-label={t('botQuickLabel')} placeholder={t('botQuickPlaceholder')} value={quick} onChange={(e) => setQuick(e.target.value)} />
          <button type="submit" className="btn sm" disabled={!quick.trim()}>{t('botQuickAdd')}</button>
          {ws.courses.length > 0 && <button type="button" className="btn sm" aria-expanded={Boolean(picker)} onClick={() => {
            // 1.9.1：不再一次把整張工作表加進來；先列出來讓使用者勾選（已選上的課預設不勾）。
            if (picker) { setPicker(null); return; }
            setPicker(new Set(pickList.filter((item) => !item.enrolled).map((item) => item.row.key)));
          }}><CalendarPlus size={14} />{t('botPickSheet')}</button>}
          {rows.length > 0 && <button type="button" className="btn ghost sm" onClick={() => setRows([])}>{t('botClearAll')}</button>}
        </form>
        {picker && (
          <div className="bot-pick" role="group" aria-label={t('botPickTitle')} style={{ border: '1px solid var(--line, #8884)', borderRadius: 8, padding: 10, display: 'grid', gap: 6 }}>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <strong style={{ flex: '1 1 auto' }}>{t('botPickTitle')}</strong>
              {pickList.length > 0 && <>
                <button type="button" className="btn ghost sm" onClick={() => setPicker(new Set(pickList.map((item) => item.row.key)))}>{t('botPickAll')}</button>
                <button type="button" className="btn ghost sm" onClick={() => setPicker(new Set())}>{t('botPickClear')}</button>
              </>}
            </div>
            {!pickList.length ? <p className="note" style={{ margin: 0 }}>{t('botPickEmpty')}</p> : pickList.map(({ row, enrolled: isEnrolled }) => (
              <label key={row.key} className="row" style={{ gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={picker.has(row.key)} onChange={(e) => {
                  const next = new Set(picker);
                  if (e.target.checked) next.add(row.key); else next.delete(row.key);
                  setPicker(next);
                }} />
                <span>{row.name} <small className="note">{row.key.replace('_', ' ')}</small>{isEnrolled && <small className="bot-msg selected" style={{ display: 'inline' }}> · {t('botPickEnrolled')}</small>}</span>
              </label>
            ))}
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn ghost sm" onClick={() => setPicker(null)}>{t('botPickCancel')}</button>
              <button type="button" className="btn sm" disabled={!picker.size} onClick={() => {
                const extra = pickList.filter((item) => picker.has(item.row.key)).map((item) => item.row);
                setRows([...rows, ...extra]);
                setPicker(null);
                toast(t('botSheetAdded', extra.length));
              }}>{t('botPickAdd', picker.size)}</button>
            </div>
          </div>
        )}
        {!rows.length ? <p className="note">{t('botNoCourses')}</p> : (
          <div className="assist-groups">
            {groups.map((group, groupIndex) => (
              <div key={group.id} className={`assist-group ${done.has(serverIdOf(group)) ? 'done' : ''} ${held.has(serverIdOf(group)) ? 'held' : ''}`}>
                <div className="assist-group-head">
                  <b>{t('assistantGroupN', groupIndex + 1)}</b>
                  <small>{group.courses.length > 1 ? t('assistantPickOne', group.courses.length) : t('assistantSingle')}{done.has(serverIdOf(group)) ? ` · ${t('assistantGroupDone')}` : ''}{held.has(serverIdOf(group)) ? ` · ${t('botGroupDropped')}` : ''}</small>
                  {held.has(serverIdOf(group)) && (
                    <button type="button" className="btn ghost sm" style={{ marginLeft: 'auto' }} disabled={busy} title={t('botRescheduleHint')} onClick={() => reschedule({ ...group, id: serverIdOf(group) })}><RotateCcw size={13} />{t('botReschedule')}</button>
                  )}
                  {/* 1.9.2：整組上移／下移（機器人依組的順序嘗試）。 */}
                  {groups.length > 1 && (
                    <span className="row" style={{ gap: 4, marginLeft: held.has(serverIdOf(group)) ? 0 : 'auto' }}>
                      <button type="button" className="btn ghost sm icon" disabled={groupIndex === 0} aria-label={t('assistantGroupUp', groupIndex + 1)} title={t('assistantGroupUp', groupIndex + 1)} onClick={() => setRows(moveGroup(rows, groups, groupIndex, -1))}><ArrowUp size={13} /></button>
                      <button type="button" className="btn ghost sm icon" disabled={groupIndex === groups.length - 1} aria-label={t('assistantGroupDown', groupIndex + 1)} title={t('assistantGroupDown', groupIndex + 1)} onClick={() => setRows(moveGroup(rows, groups, groupIndex, 1))}><ArrowDown size={13} /></button>
                    </span>
                  )}
                </div>
                {group.chained && <p className="note warn" style={{ margin: '0 0 6px' }}>{t('assistantChained')}</p>}
                {group.courses.map((course, position) => {
                  const index = rows.findIndex((row) => row.key === course.key);
                  const row = rows[index];
                  const state = bot.status?.[row.key];
                  const check = checked.get(row.key);
                  const stale = Boolean(check && state && bot.check?.at && new Date(bot.check.at) > new Date(state.at));
                  const actual = actualState(bot, row.key);
                  return (
                    <div key={row.key} className="bot-row on">
                      {group.courses.length > 1 && <span className="assist-rank mono" aria-label={t('assistantRank', position + 1)}>{position + 1}</span>}
                      <span className="bot-name">{row.name}<small className="mono">{row.key.replace('_', ' ')}{row.deptNo ? ` · ${row.deptNo}` : ''}</small>
                        {state?.message && !stale && <small className={`bot-msg ${state.state}`}>{t('botLastResult')}：{when(state.at, lang)} {state.message}</small>}
                        <small className="bot-msg">
                          <span className={`bot-actual ${actual}`}>{t('botEnrollTitle')}：{t('botEnrollState')[actual]}</span>
                          {state?.attempts ? ` · ${t('botAttempts', state.attempts)}` : ''}
                        </small>
                        {check && <small className={`bot-msg ${check.status === 'found' ? 'selected' : 'missing'}`}>{t('botCheckLine', when(bot.check.at, lang), check.message)}</small>}
                        {drops.some((drop) => drop.forKeys.includes(row.key)) && (
                          <small className="bot-msg">{t('botDropsFirst', drops.filter((drop) => drop.forKeys.includes(row.key)).map((drop) => drop.key.replace('_', ' ')).join('、'))}</small>
                        )}
                      </span>
                      {state && !stale && <span className={`bot-state ${state.state}`} title={state.message}>{t('botState')[state.state] || t('botStateExtra')[state.state] || state.state}</span>}
                      {group.courses.length > 1 && (
                        <span className="assist-move">
                          <button type="button" className="btn ghost sm icon" disabled={position === 0} aria-label={t('assistantUp')} title={t('assistantUp')} onClick={() => move(index, -1)}><ArrowUp size={13} /></button>
                          <button type="button" className="btn ghost sm icon" disabled={position === group.courses.length - 1} aria-label={t('assistantDown')} title={t('assistantDown')} onClick={() => move(index, 1)}><ArrowDown size={13} /></button>
                        </span>
                      )}
                      <button type="button" className="btn ghost sm icon" aria-label={t('botRemove', row.name)} title={t('botRemove', row.name)} onClick={() => setRows(rows.filter((_, i) => i !== index))}><X size={14} /></button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
        {problem && <p className="note warn" role="alert" style={{ margin: 0 }}>{problem}</p>}
      </section>

      <section className="bot-section">
        <div className="assist-settings">
          <label className="bot-group">
            <span>{t('botInterval')}</span>
            <select className="field sm" value={intervalMin} onChange={(e) => setIntervalMin(Number(e.target.value))}>
              {INTERVAL_CHOICES.map((n) => <option key={n} value={n}>{t('everyMinutes', n)}</option>)}
            </select>
          </label>
          <label className="row" style={{ gap: 8, cursor: 'pointer', flex: '1 1 240px' }}>
            <input type="checkbox" checked={windowOnly} onChange={(e) => setWindowOnly(e.target.checked)} />
            <span><b>{t('botWindowOnly')}</b><small className="note" style={{ display: 'block' }}>{t('botWindowOnlyNote')}</small></span>
          </label>
          <label className="row" style={{ gap: 8, cursor: 'pointer', flex: '1 1 240px' }}>
            <input type="checkbox" checked={rearm} onChange={(e) => setRearm(e.target.checked)} />
            <span><b>{t('botRearm')}</b><small className="note" style={{ display: 'block' }}>{t('botRearmNote')}</small></span>
          </label>
        </div>
        {bot.window?.start && <p className={`note ${bot.window.state === 'open' ? 'ok' : ''}`} style={{ margin: 0 }}>{t('botWindowState', bot.window.state, when(bot.window.start, lang), bot.window.end ? when(bot.window.end, lang) : '')}</p>}
        {bot.captchaFails > 0 && <p className="note warn" style={{ margin: 0 }}>{t('botCaptchaFails', bot.captchaFails)}</p>}
        <p className="note" style={{ margin: 0 }}>{t('assistantStopRule')}</p>
      </section>

      {dirty && <p className="note warn" role="status" style={{ margin: 0 }}>{t('botDirty')}</p>}
      {preview && <DropPreview ref={previewRef} preview={preview} busy={busy} onConfirm={confirmPreview} onClose={() => setPreview(null)} />}
      <section className="bot-section bot-controls">
        <button type="button" className="btn" disabled={busy || !groups.length} title={t('previewHint')} onClick={() => showPreview(null)}><Eye size={14} />{t('previewButton')}</button>
        <button type="button" className="btn" disabled={busy || !bot.credentialsSet} title={t('botCheckHint')} onClick={() => {
          const courses = groups.flatMap((group) => group.courses);
          if (!courses.length) { toast(t('botNeedTargets'), 'error'); return; }
          run(() => botApi.check(user, courses.slice(0, 10)), t('botChecked'));
        }}><ListChecks size={14} />{t('botCheck')}</button>
        <button type="button" className="btn" disabled={busy || !bot.credentialsSet} title={t('botRunNowHint')} onClick={runNow}><RefreshCw size={14} />{t('botRunNow')}</button>
        <span className="spacer" />
        {(bot.groups || []).length > 0 && <button type="button" className="btn ghost danger" disabled={busy} onClick={cancel}><Ban size={14} />{t('botCancel')}</button>}
        {bot.active
          ? <button type="button" className="btn" disabled={busy} onClick={() => save(false)}><Pause size={14} />{t('botPause')}</button>
          : <button type="button" className="btn" disabled={busy} onClick={() => save(false)}>{t('botSave')}</button>}
        <button type="button" className="btn primary" disabled={busy || !bot.credentialsSet} onClick={() => save(true)}><Play size={14} />{bot.active ? t('botUpdate') : t('botStart')}</button>
      </section>

      <details className="assist-more">
        <summary><History size={13} aria-hidden="true" /> {t('botHistory')}</summary>
        {bot.history?.length ? (
          <ol className="bot-log">
            {[...bot.history].reverse().slice(0, 20).map((entry, index) => (
              <li key={`${entry.at}-${index}`}><span className="mono">{when(entry.at, lang)}</span>{t('botHistoryEvent')[entry.event] || entry.event}{entry.key ? ` · ${entry.key.replace('_', ' ')}` : ''}</li>
            ))}
          </ol>
        ) : <p className="note" style={{ margin: 0 }}>{t('botHistoryEmpty')}</p>}
      </details>

      <details className="assist-more">
        <summary>{t('botLog')}</summary>
        {bot.log?.length ? (
          <ol className="bot-log">
            {[...bot.log].reverse().slice(0, 15).map((entry, index) => <li key={`${entry.at}-${index}`}><span className="mono">{when(entry.at, lang)}</span>{entry.text}</li>)}
          </ol>
        ) : <p className="note" style={{ margin: 0 }}>{t('botLogEmpty')}</p>}
      </details>
    </div>
  );
}

/** 餘額追蹤：正在追蹤的課與連結。 */
function SeatTab({ seats, ws, onOpenCourse, onTrack, onNotify, goAccount }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const watch = seats.permissions?.seatWatch || {};
  return (
    <div className="assist-tab">
      {!seats.signedInSchool && (
        <div className="banner info" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>{t('trackNeedSchool')}</span>
          <button type="button" className="btn sm" onClick={goAccount}>{t('assistantGoAccount')}</button>
        </div>
      )}
      {!watch.activeNow && <p className="note warn">{t('trackPaused')}</p>}
      <p className="note">{t('assistantSeatHow', watch.maxWatches || 0)}</p>
      {!seats.watches.length ? <p className="note">{t('trackEmpty')}</p> : (
        <ul className="track-list">
          {seats.watches.map((item) => {
            const course = ws.catalogByKey.get(item.key);
            const last = item.lastSeat ? `${item.lastSeat.e}/${item.lastSeat.l}` : '';
            const open = item.lastSeat && item.lastSeat.l > 0 && item.lastSeat.e < item.lastSeat.l;
            return (
              <li key={item.key} className="track-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="track-name">{course ? courseName(course, lang) : item.name} <span className="mono">{item.key.replace('_', ' ')}</span></div>
                  <div className="note" style={{ margin: 0 }}>{t('trackEvery', item.intervalMin)}</div>
                </div>
                {last && <span className={`seat ${open ? 'open' : 'full'}`}>{last}</span>}
                {course && <button type="button" className="btn sm" onClick={() => onOpenCourse(course)}>{t('trackOpen')}</button>}
                <button type="button" className="btn sm" onClick={async () => { try { await seats.unwatch(item.key); toast(t('watchStopped')); } catch (e) { toast(errorMessage(e, lang), 'error'); } }}>{t('stop')}</button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="assist-actions">
        <button type="button" className="btn" onClick={onTrack}><BellRing size={14} />{t('assistantTrackHistory')}</button>
        {onNotify && <button type="button" className="btn" onClick={onNotify}>{t('notifyItem')}</button>}
      </div>
    </div>
  );
}

export default function AssistantDialog({ user, ws, seats, portal, canSeat, canBot, onOpenCourse, onTrack, onNotify, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [bot, setBotState] = useState(null);
  const [rows, setRows] = useState(null);
  const [drops, setDrops] = useState([]);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(null);
  const portalRef = useRef(null);
  portalRef.current = async (status) => {
    try {
      const count = await syncPortalFromBot(ws, status, user?.uid);
      if (count) toast(t('assistantPortalApplied', count));
    } catch { /* Portal 課表更新失敗不影響機器人 */ }
  };
  const setBot = useCallback((status) => { setBotState(status); portalRef.current?.(status); }, []);
  const loadBot = useCallback(async ({ reset = false } = {}) => {
    if (!canBot) return;
    try {
      const status = await botApi.status(user);
      setBot(status);
      setError('');
      if (reset) { setRows(rowsFromBot(status)); setDrops(dropsFromBot(status)); }
    } catch (e) { setError(errorMessage(e, lang)); }
  }, [canBot, lang, setBot, user]);

  useEffect(() => {
    loadBot({ reset: true });
    if (!canBot) return undefined;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') loadBot(); }, STATUS_REFRESH_MS);
    return () => clearInterval(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 預設分頁：帳號還沒設定好時先到「學校帳號」。
  useEffect(() => {
    if (tab || (canBot && !bot && !error)) return;
    const accountReady = canBot ? Boolean(bot?.credentialsSet) : Boolean(seats?.signedInSchool);
    setTab(!accountReady ? 'account' : canBot ? 'bot' : 'seat');
  }, [bot, canBot, error, seats?.signedInSchool, tab]);

  const tabs = [['account', School, t('assistantTabAccount')], canBot && ['bot', Bot, t('assistantTabBot')], canSeat && ['seat', BellRing, t('assistantTabSeat')]].filter(Boolean);
  return (
    <Dialog label={t('assistantName')} onClose={onClose} wide>
      <DialogHead kicker={t('assistantKicker')} title={t('assistantName')} sub={t('assistantSub')} onClose={onClose}
        lead={<span className="avatar assist-lead" aria-hidden="true"><Bot size={22} /></span>} />
      {error && <div className="alert" role="alert">{error}</div>}
      {!tab ? <p className="muted" role="status">{t('botLoading')}</p> : (
        <>
          {tabs.length > 1 && (
            <div className="seg assist-tabs" role="tablist" aria-label={t('assistantName')}>
              {tabs.map(([id, Icon, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}><Icon size={14} aria-hidden="true" />{label}</button>
              ))}
            </div>
          )}
          {tab === 'account' && <AccountTab user={user} seats={seats} bot={bot} canSeat={canSeat} canBot={canBot} setBot={setBot} reloadBot={() => loadBot()} />}
          {tab === 'bot' && canBot && bot && rows && <BotTab user={user} ws={ws} portal={portal} bot={bot} setBot={setBotState} rows={rows} setRows={setRows} drops={drops} setDrops={setDrops} board={seats?.board || {}} onPortal={(status) => portalRef.current?.(status)} />}
          {tab === 'seat' && canSeat && <SeatTab seats={seats} ws={ws} onOpenCourse={onOpenCourse} onTrack={onTrack} onNotify={onNotify} goAccount={() => setTab('account')} />}
        </>
      )}
    </Dialog>
  );
}
