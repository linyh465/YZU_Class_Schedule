// src/new001/Me.jsx
// 「我的」的功能：課程追蹤（正在追蹤、追蹤歷史、追蹤設定）、email 通知設定、匯入 Portal 課表。
import React, { useEffect, useRef, useState } from 'react';
import { Bell, ExternalLink, FileUp, Mail, Send } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { courseName, parsePortalCourses } from './model.js';
import { notifyApi } from './seats.js';
import { NOTIFY_KINDS } from '../../shared/notifyKinds.js';
import { termKey } from '../lib/termScheduleStore.js';
import { errorMessage, useI18n } from './i18n.js';

const PORTAL_URL = 'https://portalx.yzu.edu.tw/';

const toDate = (value) => (value?.toDate ? value.toDate() : value ? new Date(value) : null);

function when(value, lang) {
  const date = toDate(value);
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

// ---------- 課程追蹤 ----------

export function TrackingDialog({ seats, ws, onOpenCourse, onSchool, onNotify, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [tab, setTab] = useState('now');
  const [busy, setBusy] = useState('');
  const watch = seats.permissions?.seatWatch || {};
  const tabs = t('trackTabs');
  const types = t('trackHistoryTypes');
  const sep = lang === 'en' ? ' · ' : '・';

  const stop = async (key) => {
    setBusy(key);
    try { await seats.unwatch(key); toast(t('watchStopped')); } catch (error) { toast(errorMessage(error, lang), 'error'); } finally { setBusy(''); }
  };

  return (
    <Dialog label={t('trackTitle')} onClose={onClose} wide>
      <DialogHead kicker={t('trackKicker')} title={t('trackTitle')} sub={t('trackCount', seats.watches.length, watch.maxWatches || 0)} onClose={onClose} />
      <div className="seg" role="tablist" aria-label={t('trackTitle')} style={{ marginBottom: 14 }}>
        {['now', 'history', 'settings'].map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>{tabs[id]}</button>
        ))}
      </div>

      {tab === 'now' && (
        <>
          {!seats.signedInSchool && (
            <div className="banner info" style={{ marginBottom: 12 }}>
              <span style={{ flex: 1 }}>{t('trackNeedSchool')}</span>
              <button type="button" className="btn" onClick={onSchool}>{t('trackSchool')}</button>
            </div>
          )}
          {!watch.activeNow && <p className="note warn">{t('trackPaused')}</p>}
          {!seats.watches.length ? <p className="note">{t('trackEmpty')}</p> : (
            <ul className="track-list">
              {seats.watches.map((item) => {
                const course = ws.catalogByKey.get(item.key);
                const name = course ? courseName(course, lang) : item.name;
                const last = item.lastSeat ? `${item.lastSeat.e}/${item.lastSeat.l}` : '';
                const open = item.lastSeat && item.lastSeat.l > 0 && item.lastSeat.e < item.lastSeat.l;
                return (
                  <li key={item.key} className="track-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="track-name">{name} <span className="mono">{item.key.replace('_', ' ')}</span></div>
                      <div className="note" style={{ margin: 0 }}>
                        {[t('trackEvery', item.intervalMin), item.lastCheckedAt ? t('trackChecked', when(item.lastCheckedAt, lang)) : t('trackNever'), item.notifiedAt ? t('trackNotified', when(item.notifiedAt, lang)) : ''].filter(Boolean).join(sep)}
                      </div>
                    </div>
                    {last && <span className={`seat ${open ? 'open' : 'full'}`}>{last}</span>}
                    {course && <button type="button" className="btn" onClick={() => onOpenCourse(course)}>{t('trackOpen')}</button>}
                    <button type="button" className="btn" disabled={busy === item.key} onClick={() => stop(item.key)}>{t('stop')}</button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {tab === 'history' && (
        !seats.history.length ? <p className="note">{t('trackHistoryEmpty')}</p> : (
          <ul className="track-history">
            {seats.history.map((entry, index) => (
              <li key={index} className={`hist ${entry.type}`}>
                <span className="mono">{when(entry.at, lang)}</span>
                <span><b>{types[entry.type] || types.info}</b>{entry.name ? `${sep}${entry.name}` : ''}{entry.key ? ` (${entry.key.replace('_', ' ')})` : ''}{entry.text ? `${sep}${entry.text}` : ''}</span>
              </li>
            ))}
          </ul>
        )
      )}

      {tab === 'settings' && (
        <>
          <dl className="data-rows">
            <dt>{t('trackWindow')}</dt>
            <dd>{!watch.validFrom && !watch.validUntil ? t('trackWindowAny') : t('trackWindowRange', when(watch.validFrom, lang), when(watch.validUntil, lang))}</dd>
            <dt>{t('trackMinInterval')}</dt><dd>{t('everyMinutes', watch.minIntervalMin || 10)}</dd>
            <dt>{t('trackMax')}</dt><dd>{t('trackMaxValue', watch.maxWatches || 0)}</dd>
          </dl>
          {!seats.permissions?.notify && <p className="note warn">{t('trackNotifyOff')}</p>}
          <div className="label" style={{ marginTop: 14 }}>{t('trackChannels')}</div>
          <div className="list">
            {seats.permissions?.notify && (
              <div className="row">
                <Send size={16} aria-hidden="true" style={{ color: 'var(--accent)' }} />
                <span style={{ flex: 1 }}>{seats.telegramLinked ? t('telegramLinked') : t('telegramOffer')}</span>
                {!seats.telegramLinked && <button type="button" className="btn" onClick={async () => {
                  try { const { url } = await seats.telegramLink(); window.open(url, '_blank', 'noopener'); } catch (error) { toast(errorMessage(error, lang), 'error'); }
                }}>{t('telegramLink')}</button>}
              </div>
            )}
            <div className="row">
              <Mail size={16} aria-hidden="true" style={{ color: 'var(--accent)' }} />
              <span style={{ flex: 1 }}>{t('notifyKicker')}</span>
              <button type="button" className="btn" onClick={onNotify}><Bell size={14} />{t('notifyItem')}</button>
            </div>
          </div>
        </>
      )}
    </Dialog>
  );
}

// ---------- 通知設定 ----------

export function NotifyDialog({ user, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const kinds = t('notifyKinds');

  useEffect(() => {
    let alive = true;
    notifyApi.get(user).then((result) => {
      if (!alive) return;
      setData(result);
      setForm(result.prefs);
    }).catch((e) => { if (alive) setError(errorMessage(e, lang)); });
    return () => { alive = false; };
  }, [user, lang]);

  const save = async () => {
    setBusy(true);
    try {
      const result = await notifyApi.put(user, form);
      setData(result);
      setForm(result.prefs);
      toast(t('notifySaved'));
    } catch (e) { toast(errorMessage(e, lang), 'error'); } finally { setBusy(false); }
  };

  // 只列出有權限的通知種類，沒有權限的隱藏。
  const allowed = data ? NOTIFY_KINDS.filter(({ key }) => data.allowed.includes(key)) : [];
  return (
    <Dialog label={t('notifyTitle')} onClose={onClose}>
      <DialogHead kicker={t('notifyKicker')} title={t('notifyTitle')} sub={data ? t('notifyEmailTo', data.email) : ''} onClose={onClose} />
      {error && <div className="alert" role="alert">{error}</div>}
      {!data && !error && <p className="note">{t('notifyLoading')}</p>}
      {data && form && (
        <>
          {!data.emailAvailable && <p className="note warn">{t('notifyEmailOff')}</p>}
          {!allowed.length ? <p className="note">{t('notifyNone')}</p> : (
            <>
              <label className="choice on" style={{ marginBottom: 10 }}>
                <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
                <span><b>{t('notifyMaster')}</b></span>
              </label>
              <div className="choice-list" aria-disabled={!form.enabled}>
                {allowed.map(({ key }) => (
                  <label key={key} className={`choice ${form.kinds[key] ? 'on' : ''}`} style={{ opacity: form.enabled ? 1 : 0.5 }}>
                    <input type="checkbox" disabled={!form.enabled} checked={Boolean(form.kinds[key])}
                      onChange={(e) => setForm({ ...form, kinds: { ...form.kinds, [key]: e.target.checked } })} />
                    <span><b>{kinds[key][0]}</b><small>{kinds[key][1]}</small></span>
                  </label>
                ))}
              </div>
            </>
          )}
          <dl className="data-rows" style={{ marginTop: 14 }}>
            <dt>{t('notifyTelegram')}</dt><dd>{data.telegramLinked ? t('notifyTelegramOn') : '—'}</dd>
            <dt>{t('notifyPush')}</dt><dd>{t('notifyPushCount', data.pushCount)}</dd>
          </dl>
          <div className="actions">
            {data.emailAvailable && allowed.length > 0 && <button type="button" className="btn" disabled={busy} onClick={async () => {
              setBusy(true);
              try { await notifyApi.test(user); toast(t('notifyTestSent')); } catch (e) { toast(errorMessage(e, lang), 'error'); } finally { setBusy(false); }
            }}><Mail size={14} />{t('notifyTest')}</button>}
            {allowed.length > 0 && <button type="button" className="btn primary" disabled={busy} onClick={save}>{busy ? t('working') : t('save')}</button>}
          </div>
        </>
      )}
    </Dialog>
  );
}

// ---------- 匯入 Portal 課表 ----------

export function PortalImportDialog({ ws, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const fileRef = useRef(null);

  const parse = (value = text) => {
    const parsed = parsePortalCourses(value, ws.catalog.courses);
    setResult(parsed);
    setPicked(new Set(parsed.found.map((course) => `${course.cos_id}_${course.cos_class}`)));
  };
  const onFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { const value = String(reader.result || ''); setText(value.slice(0, 20000)); parse(value); };
    reader.readAsText(file);
  };
  const chosen = result ? result.found.filter((course) => picked.has(`${course.cos_id}_${course.cos_class}`)) : [];
  const addToNewSheet = () => {
    ws.addSheet(t('portalSheetName'), chosen);
    toast(t('portalAdded', chosen.length));
    onClose();
  };
  const addToCurrent = () => {
    const count = ws.importCourses(chosen);
    toast(t('portalAdded', count));
    onClose();
  };

  return (
    <Dialog label={t('portalTitle')} onClose={onClose} wide>
      <DialogHead kicker={`${t('portalKicker')} · ${termKey(ws.term)}`} title={t('portalTitle')} onClose={onClose} />
      <ol className="steps">
        {t('portalSteps').map((step) => <li key={step}>{step}</li>)}
      </ol>
      <div className="row" style={{ paddingTop: 0 }}>
        <a className="btn" href={PORTAL_URL} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} />{t('portalOpen')}</a>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()}><FileUp size={14} />{t('portalFile')}</button>
        <input ref={fileRef} type="file" accept=".html,.htm,.txt,text/html,text/plain" hidden onChange={onFile} />
      </div>
      <label className="label" htmlFor="n1-portal-text">{t('portalPaste')}</label>
      <textarea id="n1-portal-text" className="field" rows={6} maxLength={20000} style={{ height: 'auto', padding: 12, resize: 'vertical' }}
        placeholder={t('portalPlaceholder')} value={text} onChange={(e) => { setText(e.target.value); setResult(null); }} />
      <p className="note">{t('portalPrivacy')}</p>
      {result && (
        <>
          {result.found.length ? <div className="label">{t('portalFound', result.found.length)}</div> : <div className="alert">{t('portalNone')}</div>}
          {result.ambiguous.length > 0 && <p className="note warn">{t('portalAmbiguous', result.ambiguous.join(lang === 'en' ? ', ' : '、'))}</p>}
          {result.found.length > 0 && (
            <div className="choice-list">
              {result.found.map((course) => {
                const key = `${course.cos_id}_${course.cos_class}`;
                const has = ws.hasCourse(course);
                return (
                  <label key={key} className={`choice ${picked.has(key) ? 'on' : ''}`}>
                    <input type="checkbox" checked={picked.has(key)} onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(key); else next.delete(key);
                      setPicked(next);
                    }} />
                    <span><b>{courseName(course, lang)}</b><small className="mono">{key.replace('_', ' ')}{has ? ` · ${t('inSchedule')}` : ''}</small></span>
                  </label>
                );
              })}
            </div>
          )}
        </>
      )}
      <div className="actions">
        {!result || !result.found.length
          ? <button type="button" className="btn primary" disabled={!text.trim() || ws.catalog.status !== 'ready'} onClick={() => parse()}>{t('portalParse')}</button>
          : (
            <>
              <button type="button" className="btn" disabled={!chosen.length} onClick={addToCurrent}>{t('portalAddCurrent')}</button>
              <button type="button" className="btn primary" disabled={!chosen.length} onClick={addToNewSheet}>{t('portalNewSheet')}</button>
            </>
          )}
      </div>
    </Dialog>
  );
}
