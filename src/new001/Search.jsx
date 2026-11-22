import React, { useDeferredValue, useMemo, useState } from 'react';
import { Minus, Plus, Search as SearchIcon } from 'lucide-react';
import { CATEGORY_LABEL, conflictsWith, courseKey, courseName, credits, filterCourses, formatTimes, teacherName } from './model.js';
import { seatState, seatText } from './seats.js';

const PAGE = 40;
const DAYS = [['1', '週一'], ['2', '週二'], ['3', '週三'], ['4', '週四'], ['5', '週五'], ['6', '週六']];

export default function SearchPanel({ ws, filters, setFilters, seats, onOpen, onToggle, autoFocus = false }) {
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
        <label htmlFor="n1-q" className="sr">找課</label>
        <SearchIcon size={15} aria-hidden="true" />
        <input id="n1-q" className="field" type="search" autoFocus={autoFocus} placeholder="課名、課號或教師" value={filters.query}
          onChange={(event) => update({ query: event.target.value })} />
      </div>
      <div className="filters">
        <label className="sr" htmlFor="n1-dept">系所</label>
        <select id="n1-dept" value={filters.dept} onChange={(event) => update({ dept: event.target.value })}>
          <option value="ALL">系所　全部</option>
          {ws.catalog.departments.map((dept) => <option key={dept.no} value={dept.no}>{dept.name}</option>)}
        </select>
        <label className="sr" htmlFor="n1-cat">類別</label>
        <select id="n1-cat" value={filters.category} onChange={(event) => update({ category: event.target.value })}>
          <option value="ALL">類別　全部</option>
          {Object.entries(CATEGORY_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <label className="sr" htmlFor="n1-day">時段</label>
        <select id="n1-day" value={filters.day} onChange={(event) => update({ day: event.target.value })}>
          <option value="ALL">時段　全部</option>
          {DAYS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="button" className="chip" aria-pressed={filters.noConflict} onClick={() => update({ noConflict: !filters.noConflict })}>不衝堂</button>
      </div>

      {ws.catalog.status === 'loading' && <p className="muted" role="status">載入課程資料中…</p>}
      {ws.catalog.status === 'error' && <p className="warn" role="alert">課程資料載入失敗，請重新整理。</p>}
      {ws.catalog.status === 'ready' && (
        <>
          <div className="kicker">{active ? `${results.length} results` : `${ws.catalog.courses.length} courses`}</div>
          {active ? (
            <div className="results">
              {results.slice(0, limit).map((course) => {
                const added = ws.hasCourse(course);
                const clashes = added ? [] : conflictsWith(course, ws.courses);
                const seat = seats?.[courseKey(course)];
                return (
                  <div key={`${courseKey(course)}-${course.dept_no}-${course.degree}`} className={`result ${added ? 'in' : ''}`}>
                    <button type="button" className="result-body" style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => onOpen(course)}>
                      <div className="result-name">{courseName(course)}</div>
                      <div className="result-meta">
                        <span className="code">{courseKey(course).replace('_', '')}</span>
                        <span>{teacherName(course)}</span>
                        <span>{formatTimes(course)}</span>
                        <span>{credits(course)} 學分</span>
                        {seat && <span className={`seat ${seatState(seat)}`} title="選課人數/人數上限">{seatText(seat)}</span>}
                      </div>
                      {added && <div className="result-note ok">已在課表</div>}
                      {!added && clashes.length > 0 && <div className="result-note warn">與 {courseName(clashes[0])} 衝堂</div>}
                    </button>
                    <button type="button" className={`add ${added ? 'remove' : ''}`} aria-label={added ? `移出 ${courseName(course)}` : `加入 ${courseName(course)}`}
                      onClick={() => onToggle(course)}>
                      {added ? <Minus size={15} /> : <Plus size={15} />}
                    </button>
                  </div>
                );
              })}
              {results.length > limit && <button type="button" className="btn ghost" onClick={() => setLimit((n) => n + PAGE)}>顯示更多（還有 {results.length - limit} 門）</button>}
              {!results.length && <p className="muted">沒有符合的課程。</p>}
            </div>
          ) : <p className="note">輸入課名、課號或教師，或用上方條件篩選。</p>}
        </>
      )}
    </>
  );
}
