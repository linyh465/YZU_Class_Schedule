// src/new001/Plan.jsx
// 1.9.0 排課工具：
//   #22 自訂行程（打工、社團）：畫在課表上、一起檢查衝堂；存在這個學期，每張工作表都看得到。
//   #16–18、#28 自動排課：選想修的課（可鎖定某一班）與偏好，產生不衝堂的方案、評分排名，存成新工作表。
import React, { useMemo, useState } from 'react';
import { CalendarClock, Lock, LockOpen, Sparkles, Trash2, X } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { PERIOD_TIMES, courseKey, courseName, dayLabel, deptLabel, eventSlots, formatTimes, matchesQuery, searchTokens, teacherName } from './model.js';
import { DEFAULT_PREFS, PLANNER_LIMITS, buildGroups, planSchedules } from './planner.js';
import { WeekGrid } from './Timetable.jsx';
import { MAX_EVENTS } from '../lib/termScheduleStore.js';
import { useI18n } from './i18n.js';

const DAYS = [1, 2, 3, 4, 5, 6];
const PERIODS = Array.from({ length: 13 }, (_, index) => index + 1);
const PREFS_KEY = 'yzu_new001_planner_prefs_v1';

function readPrefs() {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { ...DEFAULT_PREFS }; }
}

/** 由時段代碼還原表單：有用到的星期、最早與最晚的節次。 */
function formFromSlots(slots = []) {
  if (!slots.length) return { days: [], start: 9, end: 10 };
  const days = [...new Set(slots.map((code) => Math.floor(code / 100)))];
  const periods = slots.map((code) => code % 100);
  return { days, start: Math.min(...periods), end: Math.max(...periods) };
}

// ---------- 自訂行程 ----------

export function EventsDialog({ ws, editId = null, onClose }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const editing = ws.events.find((item) => item.id === editId) || null;
  const blank = { id: '', name: '', note: '', ...formFromSlots() };
  const [form, setForm] = useState(() => (editing ? { id: editing.id, name: editing.name, note: editing.note, ...formFromSlots(editing.slots) } : blank));
  const full = !form.id && ws.events.length >= MAX_EVENTS;
  const toggleDay = (day) => setForm((previous) => ({ ...previous, days: previous.days.includes(day) ? previous.days.filter((item) => item !== day) : [...previous.days, day] }));
  const submit = (event) => {
    event.preventDefault();
    const slots = eventSlots(form.days, form.start, form.end);
    if (!form.name.trim()) { toast(t('eventNeedName'), 'error'); return; }
    if (!slots.length) { toast(t('eventNeedDay'), 'error'); return; }
    if (!ws.saveEvent({ id: form.id || undefined, name: form.name, note: form.note, slots })) { toast(t('eventLimit', MAX_EVENTS), 'error'); return; }
    toast(form.id ? t('eventUpdated', form.name.trim()) : t('eventAdded', form.name.trim()));
    setForm(blank);
  };
  const remove = (item) => {
    if (!window.confirm(t('eventDeleteConfirm', item.name))) return;
    ws.removeEvent(item.id);
    if (form.id === item.id) setForm(blank);
    toast(t('eventDeleted', item.name));
  };
  const clashCount = (item) => ws.conflicts.filter(({ courses }) => courses.some((course) => course.eventId === item.id)).length;
  return (
    <Dialog label={t('eventsTitle')} onClose={onClose} wide>
      <DialogHead kicker={t('eventsKicker')} title={t('eventsTitle')} sub={t('eventsSub')} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><CalendarClock size={22} /></span>} />
      {ws.events.length > 0 && (
        <ul className="event-list">
          {ws.events.map((item) => (
            <li key={item.id} className={form.id === item.id ? 'on' : ''}>
              <button type="button" className="event-main" onClick={() => setForm({ id: item.id, name: item.name, note: item.note, ...formFromSlots(item.slots) })}>
                <b>{item.name}</b>
                <small>{formatTimes({ times: item.slots }, lang)}{item.note ? `・${item.note}` : ''}</small>
                {clashCount(item) > 0 && <small className="warn">{t('eventClashes', clashCount(item))}</small>}
              </button>
              <button type="button" className="btn ghost sm" aria-label={t('eventDelete', item.name)} title={t('eventDelete', item.name)} onClick={() => remove(item)}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <form className="event-form" onSubmit={submit}>
        <div className="label">{form.id ? t('eventEditTitle') : t('eventNewTitle')}</div>
        <div className="event-fields">
          <label><span className="label">{t('eventName')}</span>
            <input className="field" maxLength={30} required placeholder={t('eventNamePlaceholder')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label><span className="label">{t('eventNote')}</span>
            <input className="field" maxLength={60} placeholder={t('eventNotePlaceholder')} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </label>
        </div>
        <fieldset className="event-days">
          <legend className="label">{t('eventDays')}</legend>
          {DAYS.map((day) => (
            <button key={day} type="button" className="chip" aria-pressed={form.days.includes(day)} onClick={() => toggleDay(day)}>{dayLabel(day, lang, 'week')}</button>
          ))}
        </fieldset>
        <div className="event-fields">
          <label><span className="label">{t('eventFrom')}</span>
            <select className="field" value={form.start} onChange={(e) => setForm({ ...form, start: Number(e.target.value) })}>
              {PERIODS.map((period) => <option key={period} value={period}>{t('eventPeriodOption', period, PERIOD_TIMES[period][0])}</option>)}
            </select>
          </label>
          <label><span className="label">{t('eventTo')}</span>
            <select className="field" value={form.end} onChange={(e) => setForm({ ...form, end: Number(e.target.value) })}>
              {PERIODS.map((period) => <option key={period} value={period}>{t('eventPeriodOption', period, PERIOD_TIMES[period][1])}</option>)}
            </select>
          </label>
        </div>
        <p className="note">{t('eventsPrivacy')}</p>
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          {form.id && <button type="button" className="btn ghost" onClick={() => setForm(blank)}>{t('eventCancelEdit')}</button>}
          <button type="submit" className="btn primary" disabled={full}>{form.id ? t('eventSave') : t('eventAdd')}</button>
        </div>
        {full && <p className="note warn">{t('eventLimit', MAX_EVENTS)}</p>}
      </form>
    </Dialog>
  );
}

// ---------- 自動排課 ----------

const PREF_KEYS = ['early', 'days', 'gaps', 'lunch', 'evening'];

export function PlannerDialog({ ws, onClose }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  // 想修的課：預設是目前工作表上的課（每個課號一門），也可以用搜尋加入。
  const [picked, setPicked] = useState(() => ws.courses.filter((course) => !course.custom));
  const [locked, setLocked] = useState({});
  const [sameDept, setSameDept] = useState(true);
  const [prefs, setPrefs] = useState(readPrefs);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [shown, setShown] = useState(0);
  const groups = useMemo(() => buildGroups(picked, ws.catalog.courses, { sameDept, locked }), [picked, ws.catalog.courses, sameDept, locked]);
  const matches = useMemo(() => {
    const tokens = searchTokens(query);
    if (!tokens.length) return [];
    const have = new Set(groups.map((group) => group.id));
    const seen = new Set();
    return ws.catalog.courses.filter((course) => matchesQuery(course, tokens) && !have.has(String(course.cos_id)))
      .filter((course) => { if (seen.has(course.cos_id)) return false; seen.add(course.cos_id); return true; })
      .slice(0, 8);
  }, [query, groups, ws.catalog.courses]);
  const savePrefs = (next) => {
    setPrefs(next);
    setResult(null);
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* 偏好只存在本機 */ }
  };
  const add = (course) => {
    if (groups.length >= PLANNER_LIMITS.groups) { toast(t('plannerTooMany', PLANNER_LIMITS.groups), 'error'); return; }
    setPicked([...picked, course]);
    setQuery('');
    setResult(null);
  };
  const removeGroup = (id) => { setPicked(picked.filter((course) => String(course.cos_id || course.baseId) !== id)); setResult(null); };
  const toggleLock = (group) => {
    const source = picked.find((course) => String(course.cos_id || course.baseId) === group.id);
    const next = { ...locked };
    if (next[group.id]) delete next[group.id]; else next[group.id] = courseKey(source);
    setLocked(next);
    setResult(null);
  };
  const busy = useMemo(() => ws.events.flatMap((event) => event.slots), [ws.events]);
  const run = () => {
    if (!groups.length) { toast(t('plannerNeedCourses'), 'error'); return; }
    setResult(planSchedules(groups, { busy, prefs }));
    setShown(0);
  };
  const saveAs = (plan, index) => {
    try {
      ws.addSheet(t('plannerSheetName', index + 1), plan.courses);
      toast(t('plannerSaved', index + 1));
      onClose();
    } catch (error) { toast(error.message, 'error'); }
  };
  const plan = result?.plans[shown];
  return (
    <Dialog label={t('plannerTitle')} onClose={onClose} wide>
      <DialogHead kicker={t('plannerKicker')} title={t('plannerTitle')} sub={t('plannerSub')} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><Sparkles size={22} /></span>} />

      <section className="planner-section">
        <div className="label">{t('plannerCourses', groups.length, PLANNER_LIMITS.groups)}</div>
        {!groups.length && <p className="note">{t('plannerEmpty')}</p>}
        <ul className="planner-groups">
          {groups.map((group) => (
            <li key={group.id}>
              <span className="mono">{group.id}</span>
              <span className="planner-name">{courseName(group.options[0] || {}, lang) || group.name}</span>
              <small className="muted">{group.locked ? t('plannerLockedTo', group.options[0]?.cos_class || '') : t('plannerSections', group.options.length)}</small>
              <button type="button" className="btn ghost sm" aria-pressed={group.locked} title={group.locked ? t('plannerUnlock') : t('plannerLock')} aria-label={group.locked ? t('plannerUnlock') : t('plannerLock')} onClick={() => toggleLock(group)}>
                {group.locked ? <Lock size={14} /> : <LockOpen size={14} />}
              </button>
              <button type="button" className="btn ghost sm" aria-label={t('plannerRemove')} title={t('plannerRemove')} onClick={() => removeGroup(group.id)}><X size={14} /></button>
            </li>
          ))}
        </ul>
        <input className="field" type="search" placeholder={t('plannerSearch')} aria-label={t('plannerSearch')} value={query} onChange={(e) => setQuery(e.target.value)} />
        {matches.length > 0 && (
          <div className="list planner-matches">
            {matches.map((course) => (
              <button key={courseKey(course)} type="button" className="alt-row" onClick={() => add(course)}>
                <span className="mono">{course.cos_id}</span>
                <span className="alt-meta">{courseName(course, lang)}・{deptLabel(course.dept_no, course.dept_name_s, lang)}</span>
                <span className="alt-state ok">{t('plannerAdd')}</span>
              </button>
            ))}
          </div>
        )}
        <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={sameDept} onChange={(e) => { setSameDept(e.target.checked); setResult(null); }} />
          <span className="note" style={{ margin: 0 }}>{t('plannerSameDept')}</span>
        </label>
      </section>

      <section className="planner-section">
        <div className="label">{t('plannerPrefs')}</div>
        <div className="planner-prefs">
          {PREF_KEYS.map((key) => (
            <label key={key}>
              <span>{t(`plannerPref_${key}`)}</span>
              <select className="field" value={prefs[key]} onChange={(e) => savePrefs({ ...prefs, [key]: Number(e.target.value) })}>
                {[0, 1, 2, 3].map((value) => <option key={value} value={value}>{t('plannerWeights')[value]}</option>)}
              </select>
            </label>
          ))}
        </div>
        <fieldset className="event-days">
          <legend className="label">{t('plannerDaysOff')}</legend>
          {DAYS.map((day) => (
            <button key={day} type="button" className="chip" aria-pressed={prefs.daysOff.includes(day)}
              onClick={() => savePrefs({ ...prefs, daysOff: prefs.daysOff.includes(day) ? prefs.daysOff.filter((item) => item !== day) : [...prefs.daysOff, day] })}>
              {dayLabel(day, lang, 'week')}
            </button>
          ))}
        </fieldset>
        {ws.events.length > 0 && <p className="note">{t('plannerUsesEvents', ws.events.map((event) => event.name))}</p>}
        <button type="button" className="btn primary" onClick={run} disabled={!groups.length}><Sparkles size={14} />{t('plannerRun')}</button>
      </section>

      {result && (
        <section className="planner-section" aria-live="polite">
          {!result.plans.length ? <div className="alert" role="alert">{t('plannerNone')}</div> : (
            <>
              <div className="seg planner-tabs" role="tablist" aria-label={t('plannerResults')}>
                {result.plans.map((item, index) => (
                  <button key={index} type="button" role="tab" aria-selected={shown === index} aria-pressed={shown === index} onClick={() => setShown(index)}>
                    {t('plannerPlanTab', index + 1)}{item.missing.length ? ' ⚠' : ''}
                  </button>
                ))}
              </div>
              {!result.complete && <p className="note">{t('plannerPartialSearch')}</p>}
              {plan && (
                <div className="planner-plan">
                  <div className="planner-metrics">
                    <span><b>{plan.metrics.days}</b>{t('plannerMetricDays')}</span>
                    <span><b>{plan.metrics.early}</b>{t('plannerMetricEarly')}</span>
                    <span><b>{plan.metrics.gaps}</b>{t('plannerMetricGaps')}</span>
                    <span><b>{plan.metrics.lunch}</b>{t('plannerMetricLunch')}</span>
                    <span><b>{plan.metrics.evening}</b>{t('plannerMetricEvening')}</span>
                  </div>
                  {plan.missing.length > 0 && <div className="banner" role="status">{t('plannerMissing', plan.missing)}</div>}
                  <ul className="planner-picks">
                    {plan.courses.map((course) => (
                      <li key={courseKey(course)}><span className="mono">{course.cos_id} {course.cos_class}</span> {courseName(course, lang)}<small className="muted">・{teacherName(course, lang)}・{formatTimes(course, lang)}</small></li>
                    ))}
                  </ul>
                  <WeekGrid courses={[...plan.courses, ...ws.eventCourses]} conflicts={[]} onOpen={() => {}} compact autoFit={false} />
                  <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
                    <button type="button" className="btn primary" onClick={() => saveAs(plan, shown)}>{t('plannerSave')}</button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </Dialog>
  );
}
