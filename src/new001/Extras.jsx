// src/new001/Extras.jsx
// 「我的」裡的延伸工具：
//   F5 學分試算（使用者自訂畢業門檻，依各學期的 Portal 課表＋目前工作表計算）
//   F7 和朋友比對空堂（貼上對方的分享連結或短網址）
//   F18 學期回顧（每學期修了哪些課、總學分）
//   F3  選課清單確認截止前 24 小時的橫幅
import React, { useMemo, useState } from 'react';
import { GraduationCap, Users } from 'lucide-react';
import { Dialog, DialogHead } from './ui.jsx';
import { PERIOD_TIMES, categoryLabel, courseCategory, courseKey, courseName, credits, dayLabel, parseShareHash, slotMap } from './model.js';
import { commonFree, sumCredits, termSheets } from './insights.js';

export { deadlineSoon } from './insights.js';
import { shareHashFrom } from './shortLinks.js';
import { termKey } from '../lib/termScheduleStore.js';
import { useI18n } from './i18n.js';

const GOAL_KEY = 'yzu_new001_credit_goal';
const DEFAULT_GOAL = { total: 128, req: 0, ele: 0, ge: 28 };
const CATS = ['req', 'ele', 'ge'];

function Progress({ label, value, goal }) {
  const ratio = goal ? Math.min(1, value / goal) : 0;
  return (
    <div className="credit-row">
      <span>{label}</span>
      <span className="admin-bar-track"><i className={ratio >= 1 ? 'ok' : ''} style={{ width: `${goal ? ratio * 100 : 0}%` }} /></span>
      <span className="mono">{value}{goal ? ` / ${goal}` : ''}</span>
    </div>
  );
}

export function CreditsDialog({ ws, onClose }) {
  const { t, lang } = useI18n();
  const [goal, setGoal] = useState(() => { try { return { ...DEFAULT_GOAL, ...JSON.parse(localStorage.getItem(GOAL_KEY) || '{}') }; } catch { return DEFAULT_GOAL; } });
  const save = (next) => { setGoal(next); try { localStorage.setItem(GOAL_KEY, JSON.stringify(next)); } catch { /* 只影響本機 */ } };
  const rows = useMemo(() => termSheets(ws.state), [ws.state]);
  const done = sumCredits(rows.filter((row) => row.actual).flatMap((row) => row.sheet.courses));
  const planned = sumCredits(rows.filter((row) => !row.actual).flatMap((row) => row.sheet.courses));
  const all = { total: done.total + planned.total, req: done.req + planned.req, ele: done.ele + planned.ele, ge: done.ge + planned.ge };
  return (
    <Dialog label={t('creditsItem')} onClose={onClose} wide>
      <DialogHead kicker={t('creditsKicker')} title={t('creditsItem')} sub={t('creditsSub')} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><GraduationCap size={22} /></span>} />
      <div className="grid4">
        {['total', ...CATS].map((key) => (
          <label key={key}><span className="label">{key === 'total' ? t('creditsTotal') : categoryLabel(key, lang)}</span>
            <input className="field" type="number" min="0" max="300" value={goal[key]} onChange={(e) => save({ ...goal, [key]: Math.max(0, Math.min(300, Number(e.target.value) || 0)) })} />
          </label>
        ))}
      </div>
      <div className="credit-bars">
        <Progress label={t('creditsTotal')} value={all.total} goal={goal.total} />
        {CATS.map((key) => <Progress key={key} label={categoryLabel(key, lang)} value={all[key]} goal={goal[key]} />)}
      </div>
      <p className="note">{t('creditsSplit', done.total, planned.total)}</p>
      <table className="credit-table">
        <thead><tr><th>{t('semester')}</th><th>{t('creditsSource')}</th><th>{categoryLabel('req', lang)}</th><th>{categoryLabel('ele', lang)}</th><th>{categoryLabel('ge', lang)}</th><th>{t('creditsTotal')}</th></tr></thead>
        <tbody>
          {rows.map((row) => {
            const sum = sumCredits(row.sheet.courses);
            return <tr key={row.term}><td className="mono">{row.term}</td><td>{row.actual ? t('creditsActual') : row.sheet.name}</td><td>{sum.req}</td><td>{sum.ele}</td><td>{sum.ge}</td><td><b>{sum.total}</b></td></tr>;
          })}
          {!rows.length && <tr><td colSpan={6} className="note">{t('creditsEmpty')}</td></tr>}
        </tbody>
      </table>
      <p className="note">{t('creditsNote')}</p>
    </Dialog>
  );
}

export function FriendsDialog({ ws, onClose }) {
  const { t, lang } = useI18n();
  const [link, setLink] = useState('');
  const [friend, setFriend] = useState(null);
  const [error, setError] = useState('');
  const load = async (event) => {
    event.preventDefault();
    setError('');
    const shared = parseShareHash(await shareHashFrom(link));
    if (!shared?.sheets?.length) { setError(t('friendsBad')); return; }
    if (shared.term && termKey(shared.term) !== termKey(ws.term)) { setError(t('friendsWrongTerm', termKey(shared.term))); return; }
    const sheet = shared.sheets[0];
    const courses = sheet.keys.map((key) => ws.catalogByKey.get(key)).filter(Boolean);
    setFriend({ name: sheet.name, courses });
  };
  const free = friend ? commonFree(ws.courses, friend.courses, [1, 2, 3, 4, 5, 6]) : [];
  const mineBusy = slotMap(ws.courses);
  const theirBusy = friend ? slotMap(friend.courses) : new Map();
  return (
    <Dialog label={t('friendsItem')} onClose={onClose} wide>
      <DialogHead kicker={t('friendsKicker')} title={t('friendsItem')} sub={t('friendsSub')} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><Users size={22} /></span>} />
      <form className="share-form" onSubmit={load}>
        <input className="field" placeholder={t('friendsPlaceholder')} value={link} onChange={(e) => setLink(e.target.value)} />
        <button type="submit" className="btn primary" disabled={!link.trim()}>{t('friendsCompare')}</button>
      </form>
      {error && <div className="alert" role="alert" style={{ marginTop: 10 }}>{error}</div>}
      {friend && (
        <>
          <p className="note">{t('friendsCompared', ws.activeSheet.name, friend.name, friend.courses.length)}</p>
          <div className="slot-scroll">
            <div className="free-grid" role="grid" aria-label={t('friendsGrid')}>
              <span />
              {[1, 2, 3, 4, 5, 6].map((day) => <b key={day} className="free-head">{dayLabel(day, lang, 'week')}</b>)}
              {Array.from({ length: 13 }, (_, i) => i + 1).map((period) => (
                <React.Fragment key={period}>
                  <span className="free-period"><b>{String(period).padStart(2, '0')}</b><small>{PERIOD_TIMES[period][0]}</small></span>
                  {[1, 2, 3, 4, 5, 6].map((day) => {
                    const code = day * 100 + period;
                    const me = mineBusy.has(code);
                    const them = theirBusy.has(code);
                    const state = me && them ? 'both' : me ? 'me' : them ? 'them' : 'free';
                    return <span key={code} className={`free-cell ${state}`} title={state === 'free' ? t('friendsFree') : state === 'both' ? t('friendsBoth') : state === 'me' ? t('friendsMe') : t('friendsThem')} />;
                  })}
                </React.Fragment>
              ))}
            </div>
          </div>
          <div className="legend"><span><i className="free" />{t('friendsFree')}</span><span><i className="me" />{t('friendsMe')}</span><span><i className="them" />{t('friendsThem')}</span><span><i className="both" />{t('friendsBoth')}</span></div>
          <ul className="free-list">
            {free.filter((row) => row.periods.length).map((row) => <li key={row.day}><b>{dayLabel(row.day, lang, 'long')}</b>：{t('friendsPeriods', row.periods)}</li>)}
          </ul>
        </>
      )}
    </Dialog>
  );
}

export function ReviewDialog({ ws, onClose }) {
  const { t, lang } = useI18n();
  const rows = useMemo(() => termSheets(ws.state), [ws.state]);
  const total = sumCredits(rows.flatMap((row) => row.sheet.courses));
  return (
    <Dialog label={t('reviewItem')} onClose={onClose} wide>
      <DialogHead kicker={t('reviewKicker')} title={t('reviewItem')} sub={t('reviewSub', rows.length, total.total)} onClose={onClose} />
      {!rows.length && <p className="note">{t('creditsEmpty')}</p>}
      {rows.map((row) => {
        const sum = sumCredits(row.sheet.courses);
        return (
          <section key={row.term} className="review-term">
            <div className="review-head"><b className="mono">{row.term}</b><span className="note">{row.actual ? t('creditsActual') : row.sheet.name}・{t('reviewCount', row.sheet.courses.length, sum.total)}</span></div>
            <ul>
              {row.sheet.courses.map((course) => (
                <li key={courseKey(course)}><span className={`cat-dot ${courseCategory(course)}`} />{courseName(course, lang)}<small className="mono"> {courseKey(course).replace('_', ' ')}・{credits(course)}</small></li>
              ))}
            </ul>
          </section>
        );
      })}
    </Dialog>
  );
}
