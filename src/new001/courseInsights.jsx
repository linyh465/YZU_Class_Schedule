// src/new001/courseInsights.jsx
// 課程詳細頁的延伸區塊：
//   F4  其他班別／替代課（同課號的其他班，標示是否衝堂）
//   F8  選課人數歷史曲線與預估額滿時間（seatHistory/{學期}_{系所}，需要餘額查詢權限）
//   F12 教室位置（依教室代碼的館別開啟地圖）
import React, { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { collection, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc } from 'firebase/firestore';
import { getScheduleFirebase } from '../lib/firebaseSchedule.js';
import { courseKey, formatTimes, teacherName } from './model.js';
import { RATING_TAGS, alternativesFor, buildingOf, estimateFull, ratingId, summarizeRatings } from './insights.js';
import { termKey } from '../lib/termScheduleStore.js';
import { useI18n } from './i18n.js';

export function Alternatives({ course, ws, onPick }) {
  const { t, lang } = useI18n();
  const list = alternativesFor(course, ws.catalog.courses, ws.courses);
  if (!list.length) return null;
  return (
    <div style={{ marginTop: 16 }}>
      <div className="label">{t('altTitle')}</div>
      <div className="list">
        {list.slice(0, 8).map(({ course: item, clashes }) => (
          <button key={courseKey(item)} type="button" className="alt-row" onClick={() => onPick(item)}>
            <span className="mono">{item.cos_id} {item.cos_class}</span>
            <span className="alt-meta">{teacherName(item, lang)}・{formatTimes(item, lang)}</span>
            <span className={`alt-state ${clashes.length ? 'warn' : 'ok'}`}>{clashes.length ? t('altClash') : t('altFree')}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function SeatHistory({ course, term, enabled }) {
  const { t, lang } = useI18n();
  const [points, setPoints] = useState(undefined);
  const deptNo = String(course.dept_no || course.deptNo || '');
  useEffect(() => {
    if (!enabled || !deptNo) return undefined;
    let alive = true;
    const db = getScheduleFirebase()?.db;
    if (!db) { setPoints(null); return undefined; }
    getDoc(doc(db, 'seatHistory', `${termKey(term)}_${deptNo}`))
      .then((snap) => { if (alive) setPoints(snap.data()?.courses?.[courseKey(course)] || []); })
      .catch(() => { if (alive) setPoints(null); });
    return () => { alive = false; };
  }, [course, deptNo, enabled, term]);
  if (!enabled) return null;
  if (points === undefined) return <div className="skeleton" style={{ height: 70, marginTop: 12 }} aria-label={t('loading')} />;
  if (!points || points.length < 2) return <p className="note">{t('historyEmpty')}</p>;
  const w = 320; const h = 70;
  const t0 = points[0][0]; const t1 = points.at(-1)[0] || t0 + 1;
  const max = Math.max(...points.map((p) => p[2] || p[1]), 1);
  const x = (s) => ((s - t0) / Math.max(1, t1 - t0)) * (w - 8) + 4;
  const y = (v) => h - 6 - (v / max) * (h - 12);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  const full = estimateFull(points);
  const fmt = (ms) => new Date(ms).toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <div className="seat-history">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={t('historyAria', points.length)}>
        <line x1="4" x2={w - 4} y1={y(points.at(-1)[2] || max)} y2={y(points.at(-1)[2] || max)} className="limit" />
        <path d={line} className="trend" />
      </svg>
      <div className="note">{t('historyRange', fmt(t0 * 1000), fmt(t1 * 1000))}{full ? `${lang === 'en' ? ' · ' : '・'}${t('historyFull', fmt(full))}` : ''}</div>
    </div>
  );
}

export function RoomLinks({ course }) {
  const { t } = useI18n();
  const buildings = [...new Set((course.times || []).map((time) => buildingOf(time?.room_id ?? '')).filter(Boolean))];
  const fromMap = Object.values(course.roomsMap || {}).map(buildingOf).filter(Boolean);
  const all = [...new Set([...buildings, ...fromMap])];
  if (!all.length) return null;
  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
      {all.map((n) => (
        <a key={n} className="chip" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`元智大學 ${n}館`)}`} target="_blank" rel="noreferrer noopener">
          <MapPin size={12} aria-hidden="true" />{t('buildingN', n)}
        </a>
      ))}
    </div>
  );
}

// ---------- F13：課程評價（1–5 星＋最多 3 個標籤，不收文字留言） ----------

export function Ratings({ course, user }) {
  const { t } = useI18n();
  const [votes, setVotes] = useState(null);
  const [mine, setMine] = useState({ score: 0, tags: [] });
  const [saving, setSaving] = useState(false);
  const id = ratingId(course);
  useEffect(() => {
    const db = getScheduleFirebase()?.db;
    if (!db || !user) { setVotes([]); return undefined; }
    let alive = true;
    getDocs(query(collection(db, 'courseRatings', id, 'votes'), limit(300)))
      .then((snap) => {
        if (!alive) return;
        const list = snap.docs.map((item) => ({ uid: item.id, ...item.data() }));
        setVotes(list);
        const own = list.find((vote) => vote.uid === user.uid);
        if (own) setMine({ score: own.score, tags: own.tags || [] });
      })
      .catch(() => { if (alive) setVotes([]); });
    return () => { alive = false; };
  }, [id, user]);
  const save = async (next) => {
    const db = getScheduleFirebase()?.db;
    if (!db || !user || !next.score) return;
    setMine(next);
    setSaving(true);
    try {
      await setDoc(doc(db, 'courseRatings', id, 'votes', user.uid), { score: next.score, tags: next.tags.slice(0, 3), updatedAt: serverTimestamp() });
      setVotes((list) => [...(list || []).filter((vote) => vote.uid !== user.uid), { uid: user.uid, ...next }]);
    } catch { /* 下次再試 */ } finally { setSaving(false); }
  };
  if (!user) return <div style={{ marginTop: 16 }}><div className="label">{t('ratingTitle')}</div><p className="note">{t('ratingSignIn')}</p></div>;
  if (votes === null) return <div className="skeleton" style={{ height: 48, marginTop: 16 }} />;
  const summary = summarizeRatings(votes);
  return (
    <div style={{ marginTop: 16 }}>
      <div className="label">{t('ratingTitle')}</div>
      <p className="note" style={{ margin: '0 0 6px' }}>
        {summary.count ? t('ratingSummary', summary.average.toFixed(1), summary.count) : t('ratingNone')}
        {Object.entries(summary.tags).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([tag, n]) => <span key={tag} className="rating-tag">{t('ratingTags')[tag]} {n}</span>)}
      </p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <span className="stars" role="radiogroup" aria-label={t('ratingYours')}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" role="radio" aria-checked={mine.score === n} aria-label={t('ratingStar', n)} className={`star ${mine.score >= n ? 'on' : ''}`}
              disabled={saving} onClick={() => save({ ...mine, score: n })}>★</button>
          ))}
        </span>
        {RATING_TAGS.map((tag) => {
          const on = mine.tags.includes(tag);
          return (
            <button key={tag} type="button" className="chip" aria-pressed={on} disabled={saving || !mine.score || (!on && mine.tags.length >= 3)}
              onClick={() => save({ ...mine, tags: on ? mine.tags.filter((item) => item !== tag) : [...mine.tags, tag] })}>{t('ratingTags')[tag]}</button>
          );
        })}
      </div>
      <p className="note" style={{ margin: '4px 0 0' }}>{t('ratingNote')}</p>
    </div>
  );
}
