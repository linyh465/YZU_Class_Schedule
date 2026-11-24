import React, { useState } from 'react';
import { INTERVAL_CHOICES } from '../../shared/permissionRules.js';
import { BellRing, ExternalLink, Star } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { categoryLabel, conflictsWith, courseCategory, courseKey, courseName, courseTypeLabel, credits, dayLabel, deptLabel, formatTimes, roomLabel, roomSchedule, selectionMessage, syllabusUrl, teacherName } from './model.js';
import { seatState, seatText } from './seats.js';
import { errorMessage, useI18n } from './i18n.js';
import { Alternatives, Ratings, RoomLinks, SeatHistory } from './courseInsights.jsx';
import { useFavorites } from './favorites.js';
import { SUPER_ADMIN_EMAIL } from '../../shared/permissionRules.js';

export default function CourseDetail({ course, ws, seatsCtx, user = null, onClose, onToggle }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const source = ws.catalogByKey.get(courseKey(course)) || course;
  const added = ws.hasCourse(source);
  const clashes = added ? [] : conflictsWith(source, ws.courses);
  const message = selectionMessage(source);
  const seat = seatsCtx?.board?.[courseKey(source)];
  const watching = seatsCtx?.watches?.some((item) => item.key === courseKey(source));
  const [busy, setBusy] = useState(false);
  const minInterval = seatsCtx?.permissions?.seatWatch?.minIntervalMin || 10;
  const [interval, setIntervalMin] = useState(Math.max(minInterval, 10));
  const name = courseName(source, lang);
  const deptNo = source.dept_no || source.deptNo || '';
  const dept = deptNo ? deptLabel(deptNo, source.dept_name_s || source.deptName || '', lang) : '';
  const locale = lang === 'en' ? 'en-US' : 'zh-TW';
  const favorites = useFavorites(ws.term);
  const starred = favorites.has(courseKey(source));

  const toggleWatch = async () => {
    setBusy(true);
    try {
      if (watching) await seatsCtx.unwatch(courseKey(source));
      // 追蹤清單的課名存中文（伺服器通知沿用），顯示時再依語言轉換。
      else await seatsCtx.watch({ key: courseKey(source), deptNo: String(deptNo), name: courseName(source), intervalMin: interval });
      toast(watching ? t('watchStopped') : t('watchStarted', interval));
    } catch (error) {
      toast(errorMessage(error, lang), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog label={name} onClose={onClose}>
      <DialogHead
        kicker={[courseKey(source).replace('_', ' '), dept, courseTypeLabel(source, lang)].filter(Boolean).join(' · ')}
        title={name}
        onClose={onClose}
      />
      <button type="button" className={`chip fav-chip ${starred ? 'on' : ''}`} aria-pressed={starred} onClick={() => favorites.toggle(courseKey(source))}>
        <Star size={12} aria-hidden="true" />{starred ? t('favorited') : t('favorite')}
      </button>
      <div className="facts">
        <div><small>{t('teacher')}</small><b>{teacherName(source, lang)}</b></div>
        <div><small>{t('time')}</small><b>{formatTimes(source, lang)}</b></div>
        <div><small>{t('creditsCategory')}</small><b>{credits(source)}{lang === 'en' ? ' · ' : '・'}{categoryLabel(courseCategory(source), lang)}</b></div>
      </div>
      <RoomFacts course={source} />
      <RoomLinks course={source} />

      {message && (
        <div style={{ marginTop: 16 }}>
          <div className="label">{t('selectionNotes')}</div>
          <p style={{ margin: 0, lineHeight: 1.8 }} lang="zh-Hant">{message}</p>
        </div>
      )}

      {seatsCtx?.permissions?.seatQuery && (
        <div style={{ marginTop: 16 }}>
          <div className="label">{t('enrolledLimit')}</div>
          <div className="row" style={{ paddingTop: 0 }}>
            {seat ? <span className={`seat ${seatState(seat)}`} style={{ fontSize: 14, padding: '3px 10px' }}>{seatText(seat)}</span> : <span className="muted">{t('noSeatData')}</span>}
            {seat?.at && <span className="note">{t('updatedAt', seat.at.toLocaleString(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</span>}
            <span style={{ flex: 1 }} />
            <button type="button" className="btn" disabled={busy || !seatsCtx.signedInSchool} onClick={async () => {
              setBusy(true);
              try { await seatsCtx.refresh([String(deptNo)]); toast(t('seatUpdated')); } catch (error) { toast(errorMessage(error, lang), 'error'); } finally { setBusy(false); }
            }}>{t('checkNow')}</button>
          </div>
          <SeatHistory course={source} term={ws.term} enabled />
          {!seatsCtx.signedInSchool && <p className="note" style={{ margin: 0 }}>{t('seatSignInHint')}</p>}
          {seatsCtx.signedInSchool && seatsCtx.permissions.seatWatch.activeNow && (
            <div className="row">
              <BellRing size={16} aria-hidden="true" style={{ color: 'var(--accent)' }} />
              <span>{watching ? t('watching') : t('watchIdle')}</span>
              <span style={{ flex: 1 }} />
              {!watching && (
                <select className="field" style={{ width: 130, height: 36 }} aria-label={t('watchInterval')} value={interval} onChange={(event) => setIntervalMin(Number(event.target.value))}>
                  {INTERVAL_CHOICES.filter((n) => n >= minInterval).map((n) => <option key={n} value={n}>{t('everyMinutes', n)}</option>)}
                </select>
              )}
              <button type="button" className="btn" disabled={busy} onClick={toggleWatch}>{watching ? t('stopWatch') : t('startWatch')}</button>
            </div>
          )}
        </div>
      )}

      {clashes.length > 0 && <div className="alert" style={{ marginTop: 16 }}>{t('clashList', clashes.map((item) => courseName(item, lang)))}</div>}
      {!added && <Alternatives course={source} ws={ws} onPick={(item) => { onClose(); onToggle(item); }} />}
      <Ratings course={source} user={user} isAdmin={user?.email === SUPER_ADMIN_EMAIL} />

      <div className="actions">
        <a className="btn" href={syllabusUrl(source, ws.term)} target="_blank" rel="noreferrer noopener"><ExternalLink size={15} /> {t('openSyllabus')}</a>
        <button type="button" className={`btn ${added ? 'danger' : 'primary'}`} disabled={!added && clashes.length > 0 && !ws.allowConflict} onClick={() => { onToggle(source); if (added) onClose(); }}>
          {added ? t('removeFromSchedule') : clashes.length ? (ws.allowConflict ? t('addAnyway') : t('clashCannotAdd')) : t('addToSchedule')}
        </button>
      </div>
    </Dialog>
  );
}

/** 每段上課時間的教室（例：週二 3–4　R7205）；全部未定時只顯示一次「地點未定」。 */
function RoomFacts({ course }) {
  const { t, lang } = useI18n();
  const segments = roomSchedule(course);
  const known = segments.some((segment) => segment.room && segment.room !== '地點未定');
  return (
    <div className="room-facts">
      <small>{t('roomFact')}</small>
      {!known ? <b>{roomLabel('', lang)}</b> : (
        <ul>
          {segments.map((segment) => (
            <li key={`${segment.day}-${segment.start}`}>
              <span className="mono">{dayLabel(segment.day, lang)} {segment.start}{segment.end > segment.start ? `–${segment.end}` : ''}</span>
              <b>{roomLabel(segment.room, lang)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
