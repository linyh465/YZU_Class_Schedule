// src/new001/exportPages.jsx
// 匯出用的 A4 頁面元件（課表、課程清單、課綱）；截圖與分頁流程在 exportCapture.js（R41：元件與函式分開）。
// BUG-003：課程清單與課綱改成「區塊」：每張卡片列、每個表格列都是完整的單位，由 exportPaginate.js 排進每一頁，
// 不再把整頁長圖每 A4 高度切一刀。
import React from 'react';
import { WeekGrid } from './Timetable.jsx';
import { translator } from './i18n.js';
import { courseKey, courseName, courseTypeLabel, credits, deptLabel, formatTimes, roomLabel, roomsByCode, teacherName, termLabel } from './model.js';
import { termKey } from '../lib/termScheduleStore.js';
import { splitLongText } from './exportPaginate.js';

import { PAGE_HEIGHT, PAGE_WIDTH } from './exportLayout.js';

function Head({ ws, lang, title, right = null, cont = false }) {
  const t = translator(lang);
  const sep = lang === 'en' ? ' · ' : '・';
  return (
    <div className="export-head">
      <div style={{ minWidth: 0 }}>
        <div className="kicker gold">{termLabel(ws.term, lang)}{sep}{termKey(ws.term)}</div>
        <div className="export-title">{title}{cont ? <span className="export-cont"><span className="pill-text">{t('exportContinued')}</span></span> : null}</div>
      </div>
      {right}
    </div>
  );
}

function Foot({ lang, page = 0, total = 0 }) {
  const t = translator(lang);
  return (
    <div className="export-foot">
      <span>{t('exportDisclaimer')}</span>
      <span>{t('brandName')}{page ? ` · ${t('exportPageOf', page, total)}` : ''}</span>
    </div>
  );
}

/**
 * 一頁 A4。measuring 時不固定高度（量內容本身）；fixed 時高度剛好一頁。
 * children 放在 .export-flow 裡（區塊之間的間距由 CSS 的 gap 決定，分頁演算法用同一個值）。
 */
export function PageFrame({ ws, lang, title, right = null, cont = false, page = 0, total = 0, measuring = false, children }) {
  const style = measuring ? { width: PAGE_WIDTH } : { width: PAGE_WIDTH, height: PAGE_HEIGHT };
  return (
    <div className={`export-page${measuring ? ' measuring' : ''}`} style={style}>
      <Head ws={ws} lang={lang} title={title} right={right} cont={cont} />
      <div className="export-flow">{children}</div>
      <Foot lang={lang} page={page} total={total} />
    </div>
  );
}

/** 第 1 頁：週課表。rowHeights（每一節的列高）由 exportCapture 依內容與頁高算好；量測時用 rowHeight。 */
export function TimetablePage({ ws, lang, rowHeight = 58, rowHeights = null, measuring = false, page = 0, total = 0 }) {
  const t = translator(lang);
  // 量測時不設固定高度，才量得到內容本身的高度。
  return (
    <div className="export-page" style={measuring ? { width: PAGE_WIDTH } : { width: PAGE_WIDTH, minHeight: PAGE_HEIGHT }}>
      <Head ws={ws} lang={lang} title={ws.activeSheet.name} right={(
        <div className="export-stats">
          <span><b>{ws.courses.length}</b>{t('statCourses')}</span>
          <span><b>{ws.totalCredits}</b>{t('statCredits')}</span>
        </div>
      )} />
      <div className="export-grid">
        <WeekGrid courses={ws.courses} conflicts={ws.courseConflicts || ws.conflicts} onOpen={() => {}} rowHeight={rowHeight} rowHeights={rowHeights} autoFit={false} full />
      </div>
      <div className="legend">
        <span><i className="req" />{t('legendReq')}</span><span><i className="ele" />{t('legendEle')}</span><span><i className="ge" />{t('legendGe')}</span>
      </div>
      <Foot lang={lang} page={page} total={total} />
    </div>
  );
}

function roomsOf(course, lang) {
  const rooms = [...new Set(Object.values(roomsByCode(course)).filter((room) => room && room !== '地點未定'))];
  return rooms.length ? rooms.join(lang === 'en' ? ', ' : '、') : roomLabel('', lang);
}

function CourseCard({ course, lang, t }) {
  return (
    <div className="export-card">
      <div className="export-card-head"><b>{courseName(course, lang)}</b><span className="export-tag"><span className="pill-text">{courseTypeLabel(course, lang)}</span></span></div>
      <dl>
        <dt>{t('teacher')}</dt><dd>{teacherName(course, lang)}</dd>
        <dt>{t('exportCredits')}</dt><dd>{credits(course)}</dd>
        <dt>{t('exportCode')}</dt><dd className="mono">{courseKey(course).replace('_', ' ')}</dd>
        <dt>{t('exportRoom')}</dt><dd>{roomsOf(course, lang)}</dd>
        <dt>{t('time')}</dt><dd>{formatTimes(course, lang)}</dd>
      </dl>
    </div>
  );
}

/**
 * 一份文件（課程清單或某門課的課綱）：頁首資訊與內容區塊。
 * 區塊：{ key, render() }（不可分割）或 { key, table: { label, columns, rows, empty } }（只在列之間分頁）。
 */
export function courseListDoc(ws, lang, qr = '') {
  const t = translator(lang);
  const codes = ws.courses.map((course) => {
    const deptNo = course.deptNo || course.dept_no || '';
    return `${deptNo ? `${deptNo},` : ''}${courseKey(course).replace('_', '')}`;
  });
  const blocks = [];
  // 兩張卡片一列（與原本的兩欄版面相同），每一列是一個不可分割的區塊。
  for (let index = 0; index < ws.courses.length; index += 2) {
    const pair = ws.courses.slice(index, index + 2);
    blocks.push({
      key: `cards-${index}`,
      render: () => (
        <div className="export-cards">
          {pair.map((course) => <CourseCard key={courseKey(course)} course={course} lang={lang} t={t} />)}
        </div>
      ),
    });
  }
  blocks.push({
    key: 'codes',
    render: () => (
      <div className="export-codes">
        <div className="label">{t('exportCodesTitle')}</div>
        <div className="export-codes-row">
          <pre className="mono">{codes.join('\n')}</pre>
          {qr && <figure className="export-qr"><img src={qr} alt="" /><figcaption>{t('exportQrCaption')}</figcaption></figure>}
        </div>
      </div>
    ),
  });
  return {
    title: t('exportListTitle', ws.courses.length),
    right: <div className="export-stats"><span><b>{ws.totalCredits}</b>{t('statCredits')}</span></div>,
    blocks,
  };
}

function gradingTable(key, title, rows, t) {
  return {
    key,
    table: {
      label: title,
      columns: [{ label: t('exportGradeItem') }, { label: t('exportMidterm'), style: { width: 150 } }, { label: t('exportFinal'), style: { width: 150 } }],
      rows: rows.map((row, index) => ({ key: `${key}-${index}`, cells: [{ text: row.item }, { text: row.midtermWeight || '-', className: 'mono' }, { text: row.finalWeight || '-', className: 'mono' }] })),
      empty: t('exportNoData'),
    },
  };
}

/** 第 3 頁起（詳細版）：每門課的課綱，從新的一頁開始，內容太長時依區塊分到下一頁。 */
export function syllabusDoc(ws, lang, course, details) {
  const t = translator(lang);
  const deptNo = course.deptNo || course.dept_no || '';
  const sep = lang === 'en' ? ' · ' : '・';
  const meta = [courseKey(course).replace('_', ' '), deptNo ? deptLabel(deptNo, details?.deptClass || course.dept_name_s || '', lang) : details?.deptClass, teacherName(course, lang), `${credits(course)} ${t('statCredits')}`, formatTimes(course, lang)].filter(Boolean).join(sep);
  const blocks = [{ key: 'meta', render: () => <p className="muted export-meta">{meta}</p> }];
  if (!details) {
    blocks.push({ key: 'none', render: () => <p className="muted">{t('exportNoSyllabus')}</p> });
  } else {
    const schedule = (details.schedule || []).filter((item) => String(item.content || '').trim());
    blocks.push({
      key: 'progress',
      table: {
        label: t('exportWeeklyPlan'),
        columns: [{ label: t('exportWeek'), style: { width: 80 } }, { label: t('exportTopic') }],
        // 單週內容很長時切成數列（第二列起週次留空），單一列不會高過一整頁。
        rows: schedule.flatMap((item, index) => splitLongText(item.content).map((chunk, part) => ({
          key: `w-${index}-${part}`,
          cells: [{ text: part ? '' : item.week, className: 'mono' }, { text: chunk, style: { whiteSpace: 'pre-wrap' } }],
        }))),
        empty: t('exportNoProgress'),
      },
    });
    const contacts = (details.contacts || []).slice(0, 4);
    const books = (details.books || []).slice(0, 6);
    if (contacts.length || books.length) {
      blocks.push({
        key: 'people',
        render: () => (
          <div className="export-pair">
            {contacts.length > 0 && (
              <section>
                <div className="label">{t('exportContacts')}</div>
                {contacts.map((contact, index) => (
                  <p key={index} className="muted" style={{ margin: '0 0 6px', lineHeight: 1.6 }}>
                    <b style={{ color: 'var(--ink)' }}>{contact.name}</b>{contact.hours ? `　${contact.hours}` : ''}
                    {[contact.office, contact.phone, contact.email].filter(Boolean).length > 0 && <><br />{[contact.office, contact.phone, contact.email].filter(Boolean).join('　')}</>}
                  </p>
                ))}
              </section>
            )}
            {books.length > 0 && (
              <section>
                <div className="label">{t('exportBooks')}</div>
                <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>{books.map((book, index) => <li key={index}>{book.title}</li>)}</ol>
              </section>
            )}
          </div>
        ),
      });
    }
    const objective = lang === 'en' ? details.info?.objective?.en || details.info?.objective?.zh : details.info?.objective?.zh || details.info?.objective?.en;
    if (objective) {
      // 教學目標依段落分成數個區塊，只在段落之間換頁。
      splitLongText(objective, 10).forEach((chunk, index) => blocks.push({
        key: `objective-${index}`,
        render: () => (
          <section>
            {index === 0 && <div className="label">{t('exportObjective')}</div>}
            <p className="muted" style={{ margin: 0, whiteSpace: 'pre-line', lineHeight: 1.6 }}>{chunk}</p>
          </section>
        ),
      }));
    }
    blocks.push(gradingTable('fixed', t('exportFixedGrading'), details.fixedGrading || [], t));
    if ((details.customGrading || []).length) blocks.push(gradingTable('custom', t('exportCustomGrading'), details.customGrading, t));
    if (details.url) blocks.push({ key: 'url', render: () => <p className="muted" style={{ margin: 0, wordBreak: 'break-all' }}>{t('exportSyllabusSource')}{details.url}</p> });
  }
  return { title: courseName(course, lang), right: <span className="export-tag"><span className="pill-text">{t('exportSyllabus')}</span></span>, blocks };
}

/** 表格的一段（from–to 列）；續頁重複表頭並在標題加上「續」。 */
function TableSegment({ table, from = 0, to = table.rows.length, cont = false, lang }) {
  const t = translator(lang);
  const rows = table.rows.slice(from, to);
  return (
    <section>
      <div className="label">{table.label}{cont ? <span className="export-cont"><span className="pill-text">{t('exportContinued')}</span></span> : null}</div>
      <table className="export-table">
        <thead><tr>{table.columns.map((column, index) => <th key={index} style={column.style}>{column.label}</th>)}</tr></thead>
        <tbody>
          {table.rows.length ? rows.map((row) => (
            <tr key={row.key} data-row="">{row.cells.map((cell, index) => <td key={index} className={cell.className} style={cell.style}>{cell.text}</td>)}</tr>
          )) : <tr><td colSpan={table.columns.length} className="muted">{table.empty}</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

/** 依分頁結果畫出一頁的內容；segments 省略時畫出全部區塊（量測用）。 */
export function FlowBlocks({ doc, segments = null, lang }) {
  const list = segments || doc.blocks.map((_, index) => ({ block: index }));
  return list.map((segment) => {
    const block = doc.blocks[segment.block];
    return (
      <div key={`${block.key}-${segment.from ?? 0}`} className="export-block" data-block={segment.block}>
        {block.table ? <TableSegment table={block.table} from={segment.from} to={segment.to} cont={segment.cont} lang={lang} /> : block.render()}
      </div>
    );
  });
}
