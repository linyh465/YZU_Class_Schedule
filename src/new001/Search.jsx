import React, { useDeferredValue, useMemo, useState } from 'react';
import { Minus, Plus, Search as SearchIcon } from 'lucide-react';
import { categoryLabel, conflictsWith, courseKey, courseName, credits, dayLabel, deptLabel, filterCourses, formatTimes, teacherName } from './model.js';
import { seatState, seatText } from './seats.js';
import { useI18n } from './i18n.js';

const PAGE = 40;
const DAYS = ['1', '2', '3', '4', '5', '6'];
const CATEGORIES = ['req', 'ele', 'ge'];

export default function SearchPanel({ ws, filters, setFilters, seats, onOpen, onToggle, autoFocus = false }) {
  const { t, lang } = useI18n();
  const [limit, setLimit] = useState(PAGE);
  const query = useDeferredValue(filters.query);
  const results = useMemo(() => filterCourses(ws.catalog.courses, {
    query,
    dept: filters.dept,
    category: filters.category,
    day: filters.day,
    noConflictWith: filters.noConflict ? ws.courses : null,
  }), [ws.catalog.courses, ws.courses, query, filters.dept, filters.category, filters.day, filters.noConflict]);
  const active = Boolean(query.trim()) || filters.dept !== 'ALL' || filters.category !== 'ALL' || filters.day !== 'ALL' || filters.noConflict;
  const update = (patch) => { setFilters((previous) => ({ ...previous, ...patch })); setLimit(PAGE); };

  return (
    <>
      <div className="search">
        <label htmlFor="n1-q" className="sr">{t('search')}</label>
        <SearchIcon size={15} aria-hidden="true" />
        <input id="n1-q" className="field" type="search" autoFocus={autoFocus} placeholder={t('searchPlaceholder')} value={filters.query}
          onChange={(event) => update({ query: event.target.value })} />
      </div>
      <div className="filters">
        <label className="sr" htmlFor="n1-dept">{t('dept')}</label>
        <select id="n1-dept" value={filters.dept} onChange={(event) => update({ dept: event.target.value })}>
          <option value="ALL">{t('deptAll')}</option>
          {ws.catalog.departments.map((dept) => <option key={dept.no} value={dept.no}>{deptLabel(dept.no, dept.name, lang)}</option>)}
        </select>
        <label className="sr" htmlFor="n1-cat">{t('category')}</label>
        <select id="n1-cat" value={filters.category} onChange={(event) => update({ category: event.target.value })}>
          <option value="ALL">{t('categoryAll')}</option>
          {CATEGORIES.map((value) => <option key={value} value={value}>{categoryLabel(value, lang)}</option>)}
        </select>
        <label className="sr" htmlFor="n1-day">{t('dayFilter')}</label>
        <select id="n1-day" value={filters.day} onChange={(event) => update({ day: event.target.value })}>
          <option value="ALL">{t('dayAll')}</option>
          {DAYS.map((value) => <option key={value} value={value}>{dayLabel(value, lang, 'long')}</option>)}
        </select>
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
          {active ? (
            <div className="results">
              {results.slice(0, limit).map((course) => {
                const added = ws.hasCourse(course);
                const clashes = added ? [] : conflictsWith(course, ws.courses);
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
          ) : <p className="note">{t('searchHint')}</p>}
        </>
      )}
    </>
  );
}
