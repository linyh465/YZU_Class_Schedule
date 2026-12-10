import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PERIOD_TIMES, blocksFor, courseCategory, courseKey, courseName, courseTypeLabel, credits, dayLabel, roomLabel, roomsByCode, teacherName } from './model.js';
import { useI18n } from './i18n.js';
import { fitRows, rowOffsets } from './gridRows.js';

const ROW = 58;
const HEADER = 48;
// 畫面上的列高最多自動撐到這麼高（課名很長時），再長就用 title 提示完整名稱。
const MAX_AUTO_ROW = 120;
// 每個區塊上下的外距（.block 的 margin 3px × 2）。
const BLOCK_GAP = 6;

/**
 * BUG-001：量出每個區塊的內容實際需要多高（課名、地點・教師、課號完整顯示）。
 * 內容高度用最後一個子元素的位置計算，不受區塊目前的高度影響（寬度改變後重算也正確）。
 * 回傳 [{ start, end, need }]，need 含上下外距，交給 gridRows.fitRows 算每一節的列高。
 */
export function blockNeeds(root) {
  const needs = [];
  for (const el of root?.querySelectorAll?.('.block[data-start]') || []) {
    const last = el.lastElementChild;
    if (!last) continue;
    const style = getComputedStyle(el);
    const content = last.offsetTop + last.offsetHeight + (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    needs.push({ start: Number(el.dataset.start), end: Number(el.dataset.end), need: Math.ceil(content + BLOCK_GAP) });
  }
  return needs;
}

function layout(courses, conflicts) {
  const clashKeys = new Set(conflicts.flatMap((item) => item.courses.map(courseKey)));
  // 自訂行程可能橫跨好幾天：只把真的衝堂的那幾段標成衝堂（課程維持原本的做法，整門課都標示）。
  const clashCodes = new Set(conflicts.flatMap((item) => item.courses.filter((course) => course.custom).map((course) => `${courseKey(course)}|${item.code}`)));
  const eventClash = (block) => Array.from({ length: block.end - block.start + 1 }, (_, index) => block.day * 100 + block.start + index)
    .some((code) => clashCodes.has(`${courseKey(block.course)}|${code}`));
  const blocks = blocksFor(courses).map((block) => ({ ...block, clash: block.course.custom ? eventClash(block) : clashKeys.has(courseKey(block.course)) }));
  const usesSaturday = blocks.some((block) => block.day === 6);
  const lastPeriod = Math.max(10, ...blocks.map((block) => block.end));
  // 同一天重疊的區塊分欄並排。
  for (let day = 1; day <= 6; day += 1) {
    const list = blocks.filter((block) => block.day === day).sort((a, b) => a.start - b.start || b.end - a.end);
    const groups = [];
    for (const block of list) {
      const group = groups.find((g) => g.some((other) => other.start <= block.end && block.start <= other.end));
      if (group) group.push(block); else groups.push([block]);
    }
    for (const group of groups) {
      const lanes = [];
      for (const block of group) {
        let lane = lanes.findIndex((end) => end < block.start);
        if (lane < 0) { lane = lanes.length; lanes.push(block.end); } else lanes[lane] = block.end;
        block.lane = lane;
      }
      group.forEach((block) => { block.lanes = lanes.length; });
    }
  }
  return { blocks, days: usesSaturday ? 6 : 5, lastPeriod };
}

function roomOf(block, lang) {
  return roomLabel(roomsByCode(block.course)[block.day * 100 + block.start], lang);
}

function BlockButton({ block, onOpen, style, full = false }) {
  const { t, lang } = useI18n();
  const { course } = block;
  const name = courseName(course, lang);
  const category = block.clash ? 'clash' : courseCategory(course);
  // 匯出（full）時每個區塊都列出教師與課號；畫面上單節課的區塊較矮，只列地點。
  const tall = full || block.end - block.start >= 1;
  const sep = lang === 'en' ? ' · ' : '・';
  // 自訂行程（打工、社團）：虛線框，只列名稱與備註；衝堂時同樣標成衝堂。
  if (course.custom) {
    const sub = course.note || t('eventTag');
    return (
      <button type="button" className={`block evt ${block.clash ? 'evt-clash' : ''} ${tall ? '' : 'short'}`} data-start={block.start} data-end={block.end} style={style} onClick={() => onOpen(course)}
        aria-label={`${t('eventAria', name, dayLabel(block.day, lang, 'long'), block.start, block.end, block.clash)}`} title={`${name}${sep}${sub}`}>
        <span className="name">{name}</span>
        <span className="sub">{block.clash ? `${t('clash')}${sep}` : ''}{sub}</span>
      </button>
    );
  }
  const room = roomOf(block, lang);
  // 地點放在教師前面：格子太小被截斷時，先被截掉的是教師而不是地點。
  return (
    <button type="button" className={`block ${category} ${tall ? '' : 'short'}`} data-start={block.start} data-end={block.end} style={style} onClick={() => onOpen(course)}
      aria-label={`${t('blockAria', name, dayLabel(block.day, lang, 'long'), block.start, block.end, block.clash)}${sep}${room}`} title={`${name}${sep}${room}`}>
      <span className="name">{name}</span>
      {block.clash ? <span className="flag">{t('clash')}{sep}{room}</span> : (
        <>
          <span className="sub"><span className="room">{room}</span>{tall && <>{sep}{teacherName(course, lang)}</>}</span>
          {tall && <span className="code">{courseKey(course).replace('_', '')} · {courseTypeLabel(course, lang)} · {credits(course)}</span>}
        </>
      )}
    </button>
  );
}

/**
 * 週課表。rowHeight：每節的最小列高；autoFit（畫面上預設開啟）時，課名較長的那幾節會自動加高（每節最多 MAX_AUTO_ROW）。
 * rowHeights：匯出用，每一節的列高由呼叫端算好傳進來；full：每個區塊都列出完整資訊。
 */
export function WeekGrid({ courses, conflicts, onOpen, compact = false, rowHeight = ROW, rowHeights = null, autoFit = true, full = false }) {
  const { t, lang } = useI18n();
  const { blocks, days, lastPeriod } = useMemo(() => layout(courses, conflicts), [courses, conflicts]);
  const gridRef = useRef(null);
  const [fit, setFit] = useState(null);
  useLayoutEffect(() => {
    if (!autoFit || rowHeights) return undefined;
    const grid = gridRef.current;
    const measure = () => {
      const next = fitRows(blockNeeds(grid), lastPeriod, rowHeight, MAX_AUTO_ROW);
      setFit((previous) => (previous && previous.join() === next.join() ? previous : next));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    // 寬度改變（視窗縮放、側欄開合）時重算；只看寬度，避免列高改變又觸發自己。
    let width = grid.clientWidth;
    const observer = new ResizeObserver(() => { if (grid.clientWidth !== width) { width = grid.clientWidth; measure(); } });
    observer.observe(grid);
    return () => observer.disconnect();
  }, [autoFit, rowHeights, rowHeight, blocks, lastPeriod, lang]);
  const rows = rowHeights?.length === lastPeriod ? rowHeights
    : autoFit && fit?.length === lastPeriod ? fit : Array.from({ length: lastPeriod }, () => rowHeight);
  const offsets = rowOffsets(rows);
  const periods = Array.from({ length: lastPeriod }, (_, index) => index + 1);
  const columns = `${compact ? 64 : 76}px repeat(${days}, minmax(${compact ? 90 : 110}px, 1fr))`;
  return (
    <div className="grid-wrap">
      <div ref={gridRef} className="grid" style={{ gridTemplateColumns: columns, gridTemplateRows: `${HEADER}px ${rows.map((value) => `${value}px`).join(' ')}` }} role="table" aria-label={t('weekGrid')}>
        <div className="corner" role="columnheader" style={{ gridColumn: 1, gridRow: 1 }} />
        {Array.from({ length: days }, (_, index) => (
          <div key={index} className="dayh" role="columnheader" style={{ gridColumn: index + 2, gridRow: 1 }}>{dayLabel(index + 1, lang)}</div>
        ))}
        {periods.map((period) => (
          <React.Fragment key={period}>
            <div className="period" role="rowheader" style={{ gridColumn: 1, gridRow: period + 1 }}>{String(period).padStart(2, '0')}<small>{PERIOD_TIMES[period][0]}</small></div>
            {Array.from({ length: days }, (_, index) => <div key={index} className="cell" style={{ gridColumn: index + 2, gridRow: period + 1 }} />)}
          </React.Fragment>
        ))}
        {Array.from({ length: days }, (_, dayIndex) => (
          <div key={`col-${dayIndex}`} style={{ gridColumn: dayIndex + 2, gridRow: `2 / ${periods.length + 2}`, position: 'relative' }}>
            {blocks.filter((block) => block.day === dayIndex + 1).map((block) => (
              <BlockButton key={`${courseKey(block.course)}-${block.day}-${block.start}`} block={block} onOpen={onOpen} full={full} style={{
                position: 'absolute',
                top: offsets[block.start - 1],
                height: offsets[Math.min(block.end, lastPeriod)] - offsets[block.start - 1] - BLOCK_GAP,
                left: `calc(${(100 / block.lanes) * block.lane}% )`,
                width: `calc(${100 / block.lanes}% - 6px)`,
              }} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function DayView({ courses, conflicts, day, setDay, onOpen }) {
  const { t, lang } = useI18n();
  const { blocks, days } = useMemo(() => layout(courses, conflicts), [courses, conflicts]);
  const today = blocks.filter((block) => block.day === day).sort((a, b) => a.start - b.start);
  const rows = [];
  today.forEach((block, index) => {
    const previous = today[index - 1];
    if (previous && block.start > previous.end + 1) {
      rows.push(<div key={`gap-${index}`} className="gap">{t('freePeriod', PERIOD_TIMES[previous.end][1], PERIOD_TIMES[block.start][0])}</div>);
    }
    if (block.course.custom) {
      rows.push(
        <div key={`${courseKey(block.course)}-${block.start}`} className="agenda-row">
          <div className="agenda-time">{PERIOD_TIMES[block.start][0]}<small>{PERIOD_TIMES[block.end][1]}</small></div>
          <button type="button" className={`block evt ${block.clash ? 'evt-clash' : ''}`} onClick={() => onOpen(block.course)}>
            <span className="name" style={{ fontSize: 17 }}>{courseName(block.course, lang)}</span>
            <span className="sub">{[t('periodsLabel', block.start, block.end), block.course.note || t('eventTag')].join(lang === 'en' ? ' · ' : '・')}{block.clash ? ` · ${t('clash')}` : ''}</span>
          </button>
        </div>,
      );
      return;
    }
    rows.push(
      <div key={`${courseKey(block.course)}-${block.start}`} className="agenda-row">
        <div className="agenda-time">{PERIOD_TIMES[block.start][0]}<small>{PERIOD_TIMES[block.end][1]}</small></div>
        <button type="button" className={`block ${block.clash ? 'clash' : courseCategory(block.course)}`} onClick={() => onOpen(block.course)}>
          <span className="name" style={{ fontSize: 17 }}>{courseName(block.course, lang)}</span>
          <span className="sub">{[t('periodsLabel', block.start, block.end), roomOf(block, lang), teacherName(block.course, lang)].join(lang === 'en' ? ' · ' : '・')}</span>
          <span className="code">{courseKey(block.course).replace('_', '')} · {courseTypeLabel(block.course, lang)} · {credits(block.course)}{block.clash ? ` · ${t('clash')}` : ''}</span>
        </button>
      </div>,
    );
  });
  return (
    <>
      <div className="daybar" style={{ '--days': days }} role="tablist" aria-label={t('chooseDay')}>
        {Array.from({ length: days }, (_, index) => {
          const list = blocks.filter((block) => block.day === index + 1);
          const clash = list.some((block) => block.clash);
          const count = new Set(list.map((block) => courseKey(block.course))).size;
          return (
            <button key={index} type="button" role="tab" className={`daybtn ${clash ? 'clash' : ''}`} aria-pressed={day === index + 1} aria-selected={day === index + 1} onClick={() => setDay(index + 1)}>
              <b>{dayLabel(index + 1, lang, 'short')}</b><small>{clash ? t('clash') : count}</small>
            </button>
          );
        })}
      </div>
      <div className="agenda">
        {rows.length ? rows : <p className="muted" style={{ textAlign: 'center', padding: '28px 0' }}>{t('noClassesOn', dayLabel(day, lang, 'long'))}</p>}
      </div>
    </>
  );
}
