import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Minus, Plus, Search as SearchIcon, Star, X } from 'lucide-react';
import {
  ALL_SLOTS, PERIOD_TIMES, categoryLabel, conflictsWith, courseKey, courseName, credits, dayLabel, deptLabel, gradesByKey, slotMap,
  filterCourses, formatTimes, slotSummary, teacherName,
} from './model.js';
import { seatState, seatText } from './seats.js';
import { Dialog, DialogHead } from './ui.jsx';
import { useI18n } from './i18n.js';
import { useFavorites } from './favorites.js';

const PAGE = 40;
const CATEGORIES = ['req', 'ele', 'ge'];
const DAYS = [1, 2, 3, 4, 5, 6];
const PERIODS = Array.from({ length: 13 }, (_, index) => index + 1);

/**
 * 時間篩選彈窗：週一第 1 節（101）到週六第 13 節（613）。
 * 點格子切換單一節次，按住拖曳可連續選取；點星期標題選整天，點節次標題選整列。
 */
function TimeFilterDialog({ slots, mode, onApply, onClose }) {
  const { t, lang } = useI18n();
  const [draft, setDraft] = useState(() => new Set(slots));
  const [draftMode, setDraftMode] = useState(mode);
  const paint = useRef(null);

  const setMany = (codes, on) => setDraft((previous) => {
    const next = new Set(previous);
    codes.forEach((code) => (on ? next.add(code) : next.delete(code)));
    return next;
  });
  const toggleGroup = (codes) => setMany(codes, !codes.every((code) => draft.has(code)));

  // 拖曳選取：按下時決定是「選取」還是「取消」，之後經過的格子都套用同一個動作（滑鼠與觸控都可用）。
  const cellAt = (event) => document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-slot]');
  const onPointerDown = (event) => {
    const cell = cellAt(event);
    if (!cell) return;
    event.preventDefault();
    const code = Number(cell.dataset.slot);
    paint.current = { on: !draft.has(code), last: code };
    setMany([code], paint.current.on);
  };
  const onPointerMove = (event) => {
    if (!paint.current) return;
    const cell = cellAt(event);
    if (!cell) return;
    const code = Number(cell.dataset.slot);
    if (code === paint.current.last) return;
    paint.current.last = code;
    setMany([code], paint.current.on);
  };
  useEffect(() => {
    const stop = () => { paint.current = null; };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => { window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); };
  }, []);

  const summary = slotSummary([...draft], lang);
  return (
    <Dialog label={t('timeFilterTitle')} onClose={onClose} wide>
      <DialogHead kicker={t('timeFilterKicker')} title={t('timeFilterTitle')} sub={t('timeFilterSub')} onClose={onClose} />
      <div className="slot-tools">
        <div className="seg" role="group" aria-label={t('timeFilterMode')}>
          <button type="button" aria-pressed={draftMode === 'within'} onClick={() => setDraftMode('within')}>{t('timeModeWithin')}</button>
          <button type="button" aria-pressed={draftMode === 'any'} onClick={() => setDraftMode('any')}>{t('timeModeAny')}</button>
        </div>
        <span className="spacer" />
        <button type="button" className="btn ghost sm" onClick={() => setDraft(new Set(ALL_SLOTS))}>{t('selectAll')}</button>
        <button type="button" className="btn ghost sm" onClick={() => setDraft(new Set())}>{t('clearAll')}</button>
      </div>
      <p className="note" style={{ margin: '6px 0 10px' }}>{draftMode === 'within' ? t('timeModeWithinNote') : t('timeModeAnyNote')}</p>
      <div className="slot-scroll">
        <div className="slot-grid" role="grid" aria-label={t('timeFilterTitle')} aria-multiselectable="true"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove}>
          <span className="slot-corner" />
          {DAYS.map((day) => {
            const codes = PERIODS.map((p) => day * 100 + p);
            const all = codes.every((code) => draft.has(code));
            return (
              <button key={day} type="button" className={`slot-head ${all ? 'on' : ''}`} aria-pressed={all}
                onPointerDown={(event) => event.stopPropagation()} onClick={() => toggleGroup(codes)}
                aria-label={t('selectWholeDay', dayLabel(day, lang, 'long'))}>
                {dayLabel(day, lang, 'week')}
              </button>
            );
          })}
          {PERIODS.map((period) => {
            const codes = DAYS.map((day) => day * 100 + period);
            const all = codes.every((code) => draft.has(code));
            return (
              <React.Fragment key={period}>
                <button type="button" className={`slot-row ${all ? 'on' : ''}`} aria-pressed={all}
                  onPointerDown={(event) => event.stopPropagation()} onClick={() => toggleGroup(codes)}
                  aria-label={t('selectWholePeriod', period)}>
                  <b>{String(period).padStart(2, '0')}</b><small>{PERIOD_TIMES[period][0]}</small>
                </button>
                {DAYS.map((day) => {
                  const code = day * 100 + period;
                  const on = draft.has(code);
                  return (
                    <button key={code} type="button" role="gridcell" data-slot={code} className={`slot ${on ? 'on' : ''}`} aria-selected={on}
                      aria-label={t('slotAria', dayLabel(day, lang, 'long'), period, code)}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setMany([code], !on); } }}>
                      {code}
                    </button>
                  );
                })}
              </React.Fragment>
            );
          })}
        </div>
      </div>
      <div className="actions">
        <span className="note" style={{ marginRight: 'auto', alignSelf: 'center' }}>{summary ? t('slotChosen', summary) : t('slotNone')}</span>
        <button type="button" className="btn" onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="btn primary" onClick={() => { onApply([...draft].sort((a, b) => a - b), draftMode); onClose(); }}>{t('apply')}</button>
      </div>
    </Dialog>
  );
}

export default function SearchPanel({ ws, filters, setFilters, seats, onOpen, onToggle, myGrade = '' }) {
  const { t, lang } = useI18n();
  const [limit, setLimit] = useState(PAGE);
  const [timeOpen, setTimeOpen] = useState(false);
  const query = useDeferredValue(filters.query);
  const slots = useMemo(() => filters.slots || [], [filters.slots]);
  const favorites = useFavorites(ws.term);
  const gradeMap = useMemo(() => gradesByKey(ws.catalog.courses), [ws.catalog.courses]);
  const results = useMemo(() => filterCourses(ws.catalog.courses, {
    grades: gradeMap,
    favorites: filters.favorites ? favorites.set : null,
    query,
    dept: filters.dept,
    grade: filters.grade || 'ALL',
    category: filters.category,
    slots,
    slotMode: filters.slotMode,
    noConflictWith: filters.noConflict ? (ws.busyCourses || ws.courses) : null,
  }), [ws.catalog.courses, ws.courses, ws.busyCourses, query, filters.dept, filters.grade, filters.category, slots, filters.slotMode, filters.noConflict, filters.favorites, favorites.set, gradeMap]);
  const grade = filters.grade || 'ALL';
  const grades = useMemo(() => [...new Set(ws.catalog.courses.map((course) => String(course.degree ?? '')).filter((value) => /^\d$/.test(value)))].sort(), [ws.catalog.courses]);
  const active = Boolean(query.trim()) || filters.dept !== 'ALL' || grade !== 'ALL' || filters.favorites || filters.category !== 'ALL' || slots.length > 0 || filters.noConflict;
  const update = (patch) => { setFilters((previous) => ({ ...previous, ...patch })); setLimit(PAGE); };
  const summary = slotSummary(slots, lang);

  return (
    <>
      <div className="search">
        <label htmlFor="n1-q" className="sr">{t('search')}</label>
        <SearchIcon size={15} aria-hidden="true" />
        <input id="n1-q" className="field" type="search" placeholder={t('searchPlaceholder')} value={filters.query}
          onChange={(event) => update({ query: event.target.value })} />
      </div>
      <div className="filters">
        <label className="sr" htmlFor="n1-dept">{t('dept')}</label>
        <select id="n1-dept" value={filters.dept} onChange={(event) => update({ dept: event.target.value })}>
          <option value="ALL">{t('deptAll')}</option>
          {ws.catalog.departments.map((dept) => <option key={dept.no} value={dept.no}>{deptLabel(dept.no, dept.name, lang)}</option>)}
        </select>
        <label className="sr" htmlFor="n1-grade">{t('year')}</label>
        <select id="n1-grade" value={grade} onChange={(event) => update({ grade: event.target.value })}>
          <option value="ALL">{t('gradeAll')}</option>
          {grades.map((value) => <option key={value} value={value}>{t('grades')[value] || value}</option>)}
        </select>
        <label className="sr" htmlFor="n1-cat">{t('category')}</label>
        <select id="n1-cat" value={filters.category} onChange={(event) => update({ category: event.target.value })}>
          <option value="ALL">{t('categoryAll')}</option>
          {CATEGORIES.map((value) => <option key={value} value={value}>{categoryLabel(value, lang)}</option>)}
        </select>
        <span className={`chip time-chip ${slots.length ? 'active' : ''}`}>
          <button type="button" className="chip-main" aria-haspopup="dialog" onClick={() => setTimeOpen(true)} title={t('timeFilterTitle')}>
            <Clock size={13} aria-hidden="true" />{summary ? `${t('timeFilter')}・${summary}` : t('timeFilter')}
          </button>
          {slots.length > 0 && (
            <button type="button" className="chip-x" aria-label={t('timeFilterClear')} onClick={() => update({ slots: [] })}><X size={12} /></button>
          )}
        </span>
        {/^[1-4]$/.test(String(myGrade)) && grade !== String(myGrade) && (
          <button type="button" className="chip" onClick={() => update({ grade: String(myGrade) })}>{t('myGrade')}</button>
        )}
        <button type="button" className="chip" title={t('freeSlotsHint')} onClick={() => {
          const busy = new Set(slotMap(ws.busyCourses || ws.courses).keys());
          update({ slots: ALL_SLOTS.filter((code) => !busy.has(code)), slotMode: 'within' });
        }}>{t('freeSlots')}</button>
        <button type="button" className="chip" aria-pressed={Boolean(filters.favorites)} onClick={() => update({ favorites: !filters.favorites })}><Star size={12} aria-hidden="true" />{t('favoritesOnly')}{favorites.set.size ? ` ${favorites.set.size}` : ''}</button>
        <button type="button" className="chip" aria-pressed={filters.noConflict} onClick={() => update({ noConflict: !filters.noConflict })}>{t('noConflict')}</button>
        {/* 加選設定（不是篩選）：放在找課，手機版也能切換。 */}
        <button type="button" className="chip" aria-pressed={ws.allowConflict} title={t('allowConflictHint')}
          onClick={() => ws.setAllowConflict(!ws.allowConflict)}>{t('allowConflict')}</button>
      </div>

      {ws.catalog.status === 'loading' && <p className="muted" role="status">{t('loadingCourses')}</p>}
      {ws.catalog.status === 'error' && <p className="warn" role="alert">{t('coursesFailed')}</p>}
      {ws.catalog.status === 'ready' && (
        <>
          <div className="kicker">{active ? t('resultCount', results.length) : t('courseCount', ws.catalog.courses.length)}</div>
          {/* 沒有任何篩選時也列出全部課程（分頁顯示）。 */}
          {(
            <div className="results">
              {results.slice(0, limit).map((course) => {
                const added = ws.hasCourse(course);
                const clashes = added ? [] : conflictsWith(course, ws.busyCourses || ws.courses);
                const seat = seats?.[courseKey(course)];
                const name = courseName(course, lang);
                return (
                  <div key={`${courseKey(course)}-${course.dept_no}-${course.degree}`} className={`result ${added ? 'in' : ''}`}>
                    <button type="button" className="result-body" style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => onOpen(course)}>
                      <div className="result-name">{name}</div>
                      <div className="result-meta">
                        <span className="code">{courseKey(course).replace('_', '')}</span>
                        <span>{teacherName(course, lang)}</span>
                        <span>{formatTimes(course, lang)}</span>
                        <span>{t('creditsN', credits(course))}</span>
                        {seat && <span className={`seat ${seatState(seat)}`} title={t('seatTitle')}>{seatText(seat)}</span>}
                      </div>
                      {added && <div className="result-note ok">{t('inSchedule')}</div>}
                      {!added && clashes.length > 0 && <div className="result-note warn">{t('clashWith', courseName(clashes[0], lang))}</div>}
                    </button>
                    <button type="button" className={`fav ${favorites.has(courseKey(course)) ? 'on' : ''}`} aria-pressed={favorites.has(courseKey(course))}
                      aria-label={t('favoriteToggle', name)} onClick={() => favorites.toggle(courseKey(course))}><Star size={14} /></button>
                    <button type="button" className={`add ${added ? 'remove' : ''}`} aria-label={added ? t('removeCourse', name) : t('addCourse', name)}
                      onClick={() => onToggle(course)}>
                      {added ? <Minus size={15} /> : <Plus size={15} />}
                    </button>
                  </div>
                );
              })}
              {results.length > limit && <button type="button" className="btn ghost" onClick={() => setLimit((n) => n + PAGE)}>{t('showMore', results.length - limit)}</button>}
              {!results.length && <p className="muted">{t('noResults')}</p>}
            </div>
          )}
        </>
      )}
      {timeOpen && (
        <TimeFilterDialog slots={slots} mode={filters.slotMode || 'within'} onClose={() => setTimeOpen(false)}
          onApply={(next, mode) => update({ slots: next, slotMode: mode })} />
      )}
    </>
  );
}
