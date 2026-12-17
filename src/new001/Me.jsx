// src/new001/Me.jsx
// 「我的」的功能：課程追蹤（正在追蹤、追蹤歷史、追蹤設定）、email 通知設定、匯入 Portal 課表。
import React, { useEffect, useState } from 'react';
import { Bell, BellRing, Inbox, Mail } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { courseName } from './model.js';
import { notifyApi } from './seats.js';
import { NOTIFY_KINDS } from '../../shared/notifyKinds.js';
import { errorMessage, useI18n } from './i18n.js';
import { currentPushSubscription, pushSupported, sendTestPush, subscribePush, unsubscribePush } from '../lib/webPush.js';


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
          {!seats.signedInSchool && seats.reconnecting && (
            <div className="banner info" style={{ marginBottom: 12 }} role="status">
              <span style={{ flex: 1 }}>{t('trackReconnecting', seats.reconnectNextAt ? when(seats.reconnectNextAt, lang) : '')}</span>
              <button type="button" className="btn" onClick={onSchool}>{t('trackSchool')}</button>
            </div>
          )}
          {!seats.signedInSchool && !seats.reconnecting && (
            <div className="banner info" style={{ marginBottom: 12 }}>
              <span style={{ flex: 1 }}>{t('trackNeedSchoolAuto')}</span>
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
            <div className="row">
              <Mail size={16} aria-hidden="true" style={{ color: 'var(--accent)' }} />
              <span style={{ flex: 1 }}>{t('trackChannelsNote')}</span>
              <button type="button" className="btn" onClick={onNotify}><Bell size={14} />{t('notifyItem')}</button>
            </div>
          </div>
        </>
      )}
    </Dialog>
  );
}

// ---------- 通知設定 ----------

/** 網頁通知（這台裝置的瀏覽器推播）：開啟、關閉、測試。 */
function PushRow({ user, available }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const supported = pushSupported();
  const [on, setOn] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    currentPushSubscription().then((sub) => { if (alive) setOn(Boolean(sub)); }).catch(() => { if (alive) setOn(false); });
    return () => { alive = false; };
  }, []);
  const act = async (task, success) => {
    setBusy(true);
    try { await task(); if (success) toast(success); } catch (error) { toast(errorMessage(error, lang), 'error'); } finally { setBusy(false); }
  };
  if (!available) return <p className="note">{t('pushUnavailable')}</p>;
  if (!supported) return <p className="note">{t('pushUnsupported')}</p>;
  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
      <span style={{ flex: '1 1 200px' }}>{on ? t('pushOn') : t('pushOff')}</span>
      {on ? (
        <>
          <button type="button" className="btn sm" disabled={busy} onClick={() => act(() => sendTestPush(user), t('pushTestSent'))}>{t('pushTest')}</button>
          <button type="button" className="btn sm" disabled={busy} onClick={() => act(async () => { await unsubscribePush(user); setOn(false); }, t('pushDisabled'))}>{t('pushDisable')}</button>
        </>
      ) : (
        <button type="button" className="btn sm primary" disabled={busy || on === null} onClick={() => act(async () => { await subscribePush(user); setOn(true); }, t('pushEnabled'))}><BellRing size={14} />{t('pushEnable')}</button>
      )}
    </div>
  );
}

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

  // Email：只有管理員開放「Email 通知」權限的人看得到；種類也只列出有權限的。
  const allowed = data ? NOTIFY_KINDS.filter(({ key }) => data.allowed.includes(key)) : [];
  const emailAllowed = Boolean(data?.emailAllowed);
  return (
    <Dialog label={t('notifyTitle')} onClose={onClose}>
      <DialogHead kicker={t('notifyKicker')} title={t('notifyTitle')} sub={t('notifySubV6')} onClose={onClose} />
      {error && <div className="alert" role="alert">{error}</div>}
      {!data && !error && <p className="note">{t('notifyLoading')}</p>}
      {data && form && (
        <>
          <section className="notify-section">
            <div className="label"><Inbox size={14} aria-hidden="true" /> {t('notifyInboxTitle')}</div>
            <p className="note" style={{ margin: 0 }}>{t('notifyInboxNote')}</p>
          </section>
          <section className="notify-section">
            <div className="label"><BellRing size={14} aria-hidden="true" /> {t('pushTitle')}</div>
            <p className="note" style={{ margin: '0 0 6px' }}>{t('pushNote')}</p>
            <PushRow user={user} available={data.pushAvailable !== false} />
          </section>
          {emailAllowed && (
            <section className="notify-section">
              <div className="label"><Mail size={14} aria-hidden="true" /> {t('notifyEmailTitle')}</div>
              <p className="note" style={{ margin: '0 0 8px' }}>{t('notifyEmailTo', data.email)}</p>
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
              <div className="actions">
                {data.emailAvailable && allowed.length > 0 && <button type="button" className="btn" disabled={busy} onClick={async () => {
                  setBusy(true);
                  try { await notifyApi.test(user); toast(t('notifyTestSent')); } catch (e) { toast(errorMessage(e, lang), 'error'); } finally { setBusy(false); }
                }}><Mail size={14} />{t('notifyTest')}</button>}
                {allowed.length > 0 && <button type="button" className="btn primary" disabled={busy} onClick={save}>{busy ? t('working') : t('save')}</button>}
              </div>
            </section>
          )}
        </>
      )}
    </Dialog>
  );
}
