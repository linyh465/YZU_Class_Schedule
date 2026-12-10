// src/new001/Portal.jsx
// F1：Portal 課表。固定在每個學期的第一個工作表，唯讀，可在「我的」隱藏。
//   A. 從選課系統查詢：用選課機器人的帳密讀「課程清單」（只有目前選課的學期）。這台裝置第一次開啟時自動查一次，之後手動按「重新查詢」。
//   B. 書籤小工具：在自己的瀏覽器登入 Portal 後，在「課表」（本學期）或「歷年成績」（過去學期）頁點書籤，資料經網址送回本站，確認後才寫入。
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark, CalendarCheck, Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { courseName, matchPortalExact, parsePortalCourses, parsePortalGrid } from './model.js';
import { botApi } from './seats.js';
import { BOOKMARKLET_VERSION, bookmarkletSource, groupPortalPayload, isOutdatedBookmarklet, parsePortalHash } from '../../shared/portalSchedule.js';
import { termKey } from '../lib/termScheduleStore.js';
import { errorMessage, useI18n } from './i18n.js';

const FETCHED_KEY = 'yzu_new001_portal_fetched_v1';
const HIDDEN_KEY = 'yzu_new001_portal_hidden';
const PORTAL_URL = 'https://portalx.yzu.edu.tw/';

function readJson(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}

/** Portal 課表的狀態：隱藏、這台裝置上次查詢、從選課系統查詢。 */
export function usePortal({ ws, user, canQuery }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [hidden, setHiddenState] = useState(() => { try { return localStorage.getItem(HIDDEN_KEY) === '1'; } catch { return false; } });
  const [fetched, setFetched] = useState(() => readJson(FETCHED_KEY));
  const [busy, setBusy] = useState(false);
  const autoRan = useRef(false);

  const setHidden = useCallback((value) => {
    setHiddenState(value);
    try { localStorage.setItem(HIDDEN_KEY, value ? '1' : '0'); } catch { /* 只影響本機 */ }
  }, []);
  const remember = useCallback((entry) => {
    setFetched(entry);
    try { localStorage.setItem(FETCHED_KEY, JSON.stringify(entry)); } catch { /* 只影響本機 */ }
  }, []);

  /** A：從選課系統查詢。quiet 時不顯示失敗訊息（第一次自動查詢）。 */
  const queryRegistration = useCallback(async ({ quiet = false } = {}) => {
    if (!user || !canQuery || busy) return false;
    setBusy(true);
    try {
      const result = await botApi.schedule(user);
      const catalog = await ws.loadTermCatalog(result.term);
      const { found, ambiguous } = parsePortalCourses(result.text, catalog);
      if (ambiguous.length) {
        remember({ at: result.fetchedAt, via: 'registration', ok: false, missing: ambiguous });
        if (!quiet) toast(t('portalMissing', ambiguous.join('、')), 'error');
        return false;
      }
      const count = ws.setPortalSheet(result.term, found, { via: 'registration', fetchedAt: result.fetchedAt });
      remember({ at: result.fetchedAt, via: 'registration', ok: true, terms: { [result.term]: count } });
      toast(t('portalFetched', result.term, count));
      return true;
    } catch (error) {
      remember({ at: new Date().toISOString(), via: 'registration', ok: false, code: error?.code || '' });
      if (!quiet) toast(errorMessage(error, lang), 'error');
      return false;
    } finally { setBusy(false); }
  }, [busy, canQuery, lang, remember, t, toast, user, ws]);

  /**
   * 選課助手啟用前：同步一次 Portal 課表（選課系統的課程清單），回傳已選的課（含上課時間）給衝堂比對用。
   * 不顯示訊息，由呼叫端決定；失敗時回傳 { ok: false, error }。
   */
  const fetchForBot = useCallback(async () => {
    if (!user || !canQuery) return { ok: false, found: null };
    try {
      const result = await botApi.schedule(user);
      const catalog = await ws.loadTermCatalog(result.term);
      const { found, ambiguous } = parsePortalCourses(result.text, catalog);
      if (ambiguous.length) {
        remember({ at: result.fetchedAt, via: 'registration', ok: false, missing: ambiguous });
        return { ok: false, term: result.term, found, ambiguous };
      }
      const count = ws.setPortalSheet(result.term, found, { via: 'registration', fetchedAt: result.fetchedAt });
      remember({ at: result.fetchedAt, via: 'registration', ok: true, terms: { [result.term]: count } });
      return { ok: true, term: result.term, found, count };
    } catch (error) {
      return { ok: false, found: null, error };
    }
  }, [canQuery, remember, user, ws]);

  // 這台裝置第一次（且可以查詢）時自動查一次；之後只能手動重新查詢。
  useEffect(() => {
    if (autoRan.current || fetched || !ws.ready || !user || !canQuery) return;
    autoRan.current = true;
    queryRegistration({ quiet: true });
  }, [canQuery, fetched, queryRegistration, user, ws.ready]);

  return { hidden, setHidden, fetched, remember, busy, queryRegistration, fetchForBot, canQuery };
}

/** 依學期比對書籤送來的資料；回傳 [{ term, courses, available }]。 */
async function matchPayload(ws, payload) {
  const grouped = groupPortalPayload(payload, termKey(ws.term));
  const available = new Set(ws.terms.map(termKey));
  const results = [];
  for (const [key, entry] of Object.entries(grouped.terms).sort((a, b) => b[0].localeCompare(a[0]))) {
    if (!available.has(key)) { results.push({ term: key, courses: [], available: false }); continue; }
    try {
      const catalog = await ws.loadTermCatalog(key);
      // 連結有精確的課號班別就直接用；課表格用星期與節次對班別；其他（歷年成績、清單）用純文字比對。
      const parsed = (entry.exact?.length && matchPortalExact(entry.exact, catalog))
        || (entry.rows && parsePortalGrid(entry.rows, catalog)) || parsePortalCourses(entry.text, catalog);
      results.push({ term: key, courses: parsed.found, available: true, missing: parsed.missing || parsed.ambiguous || [] });
    } catch {
      results.push({ term: key, courses: [], available: false });
    }
  }
  return { kind: grouped.kind, results };
}

/** 書籤送回來的資料：先預覽每個學期找到的課，按「寫入」才建立 Portal 課表。 */
/** 這台裝置上次用書籤匯入時，書籤的版本（0 = 舊版、沒有版本；null = 還沒用過）。 */
const BOOKMARKLET_SEEN_KEY = 'yzu_new001_bookmarklet_version';
function readBookmarkletSeen() {
  try { const value = localStorage.getItem(BOOKMARKLET_SEEN_KEY); return value === null ? null : Number(value) || 0; } catch { return null; }
}
function rememberBookmarklet(payload) {
  try { localStorage.setItem(BOOKMARKLET_SEEN_KEY, String(Number(payload?.bv) || 0)); } catch { /* 只影響提醒 */ }
}

export function PortalImportConfirm({ ws, portal, payload, onClose, onOpenPortal = null }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [preview, setPreview] = useState(null);
  // 1.9.0：舊版書籤（沒有版本或版本較舊）照樣匯入，但提醒重新加入書籤。
  const outdated = isOutdatedBookmarklet(payload);
  useEffect(() => { rememberBookmarklet(payload); }, [payload]);
  useEffect(() => {
    let alive = true;
    matchPayload(ws, payload).then((value) => { if (alive) setPreview(value); }).catch(() => { if (alive) setPreview({ kind: 'schedule', results: [] }); });
    return () => { alive = false; };
  }, [payload]); // eslint-disable-line react-hooks/exhaustive-deps
  const usable = (preview?.results || []).filter((item) => item.available && item.courses.length);
  const apply = () => {
    const terms = {};
    for (const item of usable) terms[item.term] = ws.setPortalSheet(item.term, item.courses, { via: 'bookmarklet' });
    portal.remember({ at: new Date().toISOString(), via: 'bookmarklet', ok: true, terms });
    toast(t('portalImported', Object.keys(terms).length));
    onClose();
  };
  return (
    <Dialog label={t('portalConfirmTitle')} onClose={onClose}>
      <DialogHead kicker="Portal" title={t('portalConfirmTitle')} sub={t('portalConfirmSub')} onClose={onClose} />
      {outdated && (
        <div className="banner" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ flex: '1 1 240px' }}>{t('bookmarkletOutdated')}</span>
          {onOpenPortal && <button type="button" className="btn sm" onClick={onOpenPortal}>{t('bookmarkletReinstall')}</button>}
        </div>
      )}
      {!preview ? <p className="muted" role="status">{t('working')}</p> : (
        <>
          {!preview.results.length && <p className="warn">{t('portalNothing')}</p>}
          <div className="list">
            {preview.results.map((item) => (
              <details key={item.term} className="portal-term" open={preview.results.length <= 2}>
                <summary>
                  <b className="mono">{item.term}</b>
                  <span className="note">{item.available ? t('portalTermCount', item.courses.length) : t('portalTermMissing')}</span>
                </summary>
                {item.missing?.length > 0 && <p className="note">{t('portalMissing', item.missing.join('、'))}</p>}
                {item.courses.length > 0 && (
                  <ul className="portal-courses">
                    {item.courses.map((course) => <li key={`${course.cos_id}${course.cos_class}`}><span className="mono">{course.cos_id} {course.cos_class}</span> {courseName(course, lang)}</li>)}
                  </ul>
                )}
              </details>
            ))}
          </div>
          <p className="note">{t('portalConfirmNote')}</p>
          <div className="actions">
            <button type="button" className="btn" onClick={onClose}>{t('cancel')}</button>
            <button type="button" className="btn primary" disabled={!usable.length} onClick={apply}><CalendarCheck size={15} />{t('portalApply', usable.length)}</button>
          </div>
        </>
      )}
    </Dialog>
  );
}

/** 「我的 → Portal 課表」：查詢、書籤小工具、顯示或隱藏。 */
export function PortalDialog({ portal, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const linkRef = useRef(null);
  const code = bookmarkletSource(window.location.origin);
  // React 不允許 javascript: 網址，直接設定在 DOM 上，讓使用者能把它拖到書籤列。
  useEffect(() => { linkRef.current?.setAttribute('href', code); }, [code]);
  const seen = readBookmarkletSeen();
  const when = portal.fetched?.at ? new Date(portal.fetched.at).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  return (
    <Dialog label={t('portalTitle')} onClose={onClose} wide>
      <DialogHead kicker="Portal" title={t('portalTitle')} sub={t('portalSub')} onClose={onClose} />
      <div className="setting-row" style={{ padding: '8px 0' }}>
        <b>{t('portalShow')}</b>
        <div className="seg" role="group" aria-label={t('portalShow')}>
          <button type="button" aria-pressed={!portal.hidden} onClick={() => portal.setHidden(false)}>{t('show')}</button>
          <button type="button" aria-pressed={portal.hidden} onClick={() => portal.setHidden(true)}>{t('hide')}</button>
        </div>
      </div>
      <p className="note" style={{ marginTop: 0 }}>{when ? t('portalLast', when, portal.fetched.via === 'registration' ? t('portalViaRegistration') : t('portalViaBookmarklet'), portal.fetched.ok) : t('portalNever')}</p>

      {portal.fetched?.missing?.length > 0 && <p className="warn">{t('portalMissing', portal.fetched.missing.join('、'))}</p>}
      <section className="share-block">
        <div className="label"><RefreshCw size={15} aria-hidden="true" /> {t('portalFromRegistration')}</div>
        <p className="note" style={{ marginTop: 0 }}>{portal.canQuery ? t('portalRegistrationNote') : t('portalRegistrationLocked')}</p>
        <button type="button" className="btn primary" disabled={!portal.canQuery || portal.busy} onClick={() => portal.queryRegistration()}>
          <RefreshCw size={14} />{portal.busy ? t('working') : t('portalQuery')}
        </button>
      </section>

      <div className="rule" />

      <section className="share-block">
        <div className="label"><Bookmark size={15} aria-hidden="true" /> {t('portalBookmarklet')}</div>
        <ol className="portal-steps">{t('portalBookmarkletSteps').map((step) => <li key={step}>{step}</li>)}</ol>
        <p className={`note ${seen !== null && seen < BOOKMARKLET_VERSION ? 'warn' : ''}`} role="status">
          {seen === null ? t('bookmarkletVersionNever', BOOKMARKLET_VERSION) : seen < BOOKMARKLET_VERSION ? t('bookmarkletVersionOld', BOOKMARKLET_VERSION) : t('bookmarkletVersionOk', BOOKMARKLET_VERSION)}
        </p>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {/* eslint-disable-next-line jsx-a11y/anchor-is-valid */}
          <a ref={linkRef} className="btn bookmarklet" draggable="true" onClick={(event) => { event.preventDefault(); toast(t('portalDragHint')); }}>
            <Bookmark size={14} />{t('portalBookmarkletName')}
          </a>
          <button type="button" className="btn" onClick={async () => {
            try { await navigator.clipboard.writeText(code); toast(t('portalCodeCopied')); } catch { toast(t('copyFailed'), 'error'); }
          }}><Copy size={14} />{t('portalCopyCode')}</button>
          <a className="btn" href={PORTAL_URL} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} />{t('portalOpen')}</a>
        </div>
        <p className="note">{t('portalPrivacy')}</p>
      </section>
    </Dialog>
  );
}

/** 讀網址的 #portal=...（書籤送來的資料）；讀到後清掉網址。 */
export function takePortalHash() {
  const payload = parsePortalHash(window.location.hash);
  if (payload) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return payload;
}
