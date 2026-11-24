import React, { useMemo } from 'react';
import { PERIOD_TIMES, blocksFor, courseCategory, courseKey, courseName, courseTypeLabel, credits, dayLabel, roomLabel, roomsByCode, teacherName } from './model.js';
import { useI18n } from './i18n.js';

const ROW = 58;
const HEADER = 48;

function layout(courses, conflicts) {
  const clashKeys = new Set(conflicts.flatMap((item) => item.courses.map(courseKey)));
  const blocks = blocksFor(courses).map((block) => ({ ...block, clash: clashKeys.has(courseKey(block.course)) }));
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

function BlockButton({ block, onOpen, style }) {
  const { t, lang } = useI18n();
  const { course } = block;
  const name = courseName(course, lang);
  const category = block.clash ? 'clash' : courseCategory(course);
  const tall = block.end - block.start >= 1;
  const room = roomOf(block, lang);
  const sep = lang === 'en' ? ' · ' : '・';
  // 地點放在教師前面：格子太小被截斷時，先被截掉的是教師而不是地點。
  return (
    <button type="button" className={`block ${category} ${tall ? '' : 'short'}`} style={style} onClick={() => onOpen(course)}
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

export function WeekGrid({ courses, conflicts, onOpen, compact = false, rowHeight = ROW }) {
  const { t, lang } = useI18n();
  const { blocks, days, lastPeriod } = useMemo(() => layout(courses, conflicts), [courses, conflicts]);
  const periods = Array.from({ length: lastPeriod }, (_, index) => index + 1);
  const columns = `${compact ? 64 : 76}px repeat(${days}, minmax(${compact ? 90 : 110}px, 1fr))`;
  return (
    <div className="grid-wrap">
      <div className="grid" style={{ gridTemplateColumns: columns, gridTemplateRows: `${HEADER}px repeat(${periods.length}, ${rowHeight}px)` }} role="table" aria-label={t('weekGrid')}>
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
              <BlockButton key={`${courseKey(block.course)}-${block.day}-${block.start}`} block={block} onOpen={onOpen} style={{
                position: 'absolute',
                top: (block.start - 1) * rowHeight,
                height: (block.end - block.start + 1) * rowHeight - 6,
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
