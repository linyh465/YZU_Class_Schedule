// src/new001/exportPages.jsx
// 匯出用的 A4 頁面元件（課表、課程清單、課綱）；截圖流程在 exportCapture.jsx（R41：元件與函式分開）。
import React from 'react';
import { WeekGrid } from './Timetable.jsx';
import { translator } from './i18n.js';
import { courseKey, courseName, courseTypeLabel, credits, deptLabel, formatTimes, roomLabel, roomsByCode, teacherName, termLabel } from './model.js';
import { termKey } from '../lib/termScheduleStore.js';

import { PAGE_STYLE, PAGE_WIDTH } from './exportLayout.js';


function Head({ ws, lang, title, right = null }) {
  const sep = lang === 'en' ? ' · ' : '・';
  return (
    <div className="export-head">
      <div style={{ minWidth: 0 }}>
        <div className="kicker gold">{termLabel(ws.term, lang)}{sep}{termKey(ws.term)}</div>
        <div className="export-title">{title}</div>
      </div>
      {right}
    </div>
  );
}

function Foot({ lang, page }) {
  const t = translator(lang);
  return (
    <div className="export-foot">
      <span>{t('exportDisclaimer')}</span>
      <span>{t('brandName')}{page ? ` · ${page}` : ''}</span>
    </div>
  );
}

/** 第 1 頁：週課表，列高撐滿整頁。 */
export function TimetablePage({ ws, lang, rowHeight, measuring = false }) {
  const t = translator(lang);
  // 量測時不設最小高度，才量得到內容本身的高度。
  return (
    <div className="export-page" style={measuring ? { width: PAGE_WIDTH } : PAGE_STYLE}>
      <Head ws={ws} lang={lang} title={ws.activeSheet.name} right={(
        <div className="export-stats">
          <span><b>{ws.courses.length}</b>{t('statCourses')}</span>
          <span><b>{ws.totalCredits}</b>{t('statCredits')}</span>
        </div>
      )} />
      <div className="export-grid">
        <WeekGrid courses={ws.courses} conflicts={ws.conflicts} onOpen={() => {}} rowHeight={rowHeight} />
      </div>
      <div className="legend">
        <span><i className="req" />{t('legendReq')}</span><span><i className="ele" />{t('legendEle')}</span><span><i className="ge" />{t('legendGe')}</span>
      </div>
      <Foot lang={lang} />
    </div>
  );
}

function roomsOf(course, lang) {
  const rooms = [...new Set(Object.values(roomsByCode(course)).filter((room) => room && room !== '地點未定'))];
  return rooms.length ? rooms.join(lang === 'en' ? ', ' : '、') : roomLabel('', lang);
}

/** 第 2 頁：已選課程清單與純文字代碼（方便到選課系統輸入與核對）。 */
export function CourseListPage({ ws, lang, qr = '' }) {
  const t = translator(lang);
  const codes = ws.courses.map((course) => {
    const deptNo = course.deptNo || course.dept_no || '';
    return `${deptNo ? `${deptNo},` : ''}${courseKey(course).replace('_', '')}`;
  });
  return (
    <div className="export-page" style={PAGE_STYLE}>
      <Head ws={ws} lang={lang} title={t('exportListTitle', ws.courses.length)} right={<div className="export-stats"><span><b>{ws.totalCredits}</b>{t('statCredits')}</span></div>} />
      <div className="export-cards">
        {ws.courses.map((course) => (
          <div key={courseKey(course)} className="export-card">
            <div className="export-card-head"><b>{courseName(course, lang)}</b><span className="export-tag">{courseTypeLabel(course, lang)}</span></div>
            <dl>
              <dt>{t('teacher')}</dt><dd>{teacherName(course, lang)}</dd>
              <dt>{t('exportCredits')}</dt><dd>{credits(course)}</dd>
              <dt>{t('exportCode')}</dt><dd className="mono">{courseKey(course).replace('_', ' ')}</dd>
              <dt>{t('exportRoom')}</dt><dd>{roomsOf(course, lang)}</dd>
              <dt>{t('time')}</dt><dd>{formatTimes(course, lang)}</dd>
            </dl>
          </div>
        ))}
      </div>
      <div className="export-codes">
        <div className="label">{t('exportCodesTitle')}</div>
        <div className="export-codes-row">
          <pre className="mono">{codes.join('\n')}</pre>
          {qr && <figure className="export-qr"><img src={qr} alt="" /><figcaption>{t('exportQrCaption')}</figcaption></figure>}
        </div>
      </div>
      <Foot lang={lang} />
    </div>
  );
}

function GradingTable({ title, rows, t }) {
  return (
    <section>
      <div className="label">{title}</div>
      <table className="export-table">
        <thead><tr><th>{t('exportGradeItem')}</th><th>{t('exportMidterm')}</th><th>{t('exportFinal')}</th></tr></thead>
        <tbody>
          {rows.length ? rows.map((row, index) => (
            <tr key={index}><td>{row.item}</td><td className="mono">{row.midtermWeight || '-'}</td><td className="mono">{row.finalWeight || '-'}</td></tr>
          )) : <tr><td colSpan={3} className="muted">{t('exportNoData')}</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

/** 第 3 頁起（詳細版）：每門課一頁課綱，內容太長時自動分到下一頁。 */
export function SyllabusPage({ ws, lang, course, details }) {
  const t = translator(lang);
  const deptNo = course.deptNo || course.dept_no || '';
  const schedule = (details?.schedule || []).filter((item) => String(item.content || '').trim());
  const sep = lang === 'en' ? ' · ' : '・';
  return (
    <div className="export-page" style={PAGE_STYLE}>
      <Head ws={ws} lang={lang} title={courseName(course, lang)} right={<span className="export-tag">{t('exportSyllabus')}</span>} />
      <p className="muted" style={{ margin: 0 }}>
        {[courseKey(course).replace('_', ' '), deptNo ? deptLabel(deptNo, details?.deptClass || course.dept_name_s || '', lang) : details?.deptClass, teacherName(course, lang), `${credits(course)} ${t('statCredits')}`, formatTimes(course, lang)].filter(Boolean).join(sep)}
      </p>
      {!details ? <p className="muted">{t('exportNoSyllabus')}</p> : (
        <div className="export-columns">
          <section>
            <div className="label">{t('exportProgress')}</div>
            <table className="export-table">
              <thead><tr><th style={{ width: 64 }}>{t('exportWeek')}</th><th>{t('exportTopic')}</th></tr></thead>
              <tbody>
                {schedule.length ? schedule.map((item, index) => (
                  <tr key={index}><td className="mono">{item.week}</td><td style={{ whiteSpace: 'pre-wrap' }}>{item.content}</td></tr>
                )) : <tr><td colSpan={2} className="muted">{t('exportNoProgress')}</td></tr>}
              </tbody>
            </table>
          </section>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {(details.contacts || []).length > 0 && (
              <section>
                <div className="label">{t('exportContacts')}</div>
                {details.contacts.slice(0, 4).map((contact, index) => (
                  <p key={index} className="muted" style={{ margin: '0 0 6px', lineHeight: 1.6 }}>
                    <b style={{ color: 'var(--ink)' }}>{contact.name}</b>{contact.hours ? `　${contact.hours}` : ''}
                    {[contact.office, contact.phone, contact.email].filter(Boolean).length > 0 && <><br />{[contact.office, contact.phone, contact.email].filter(Boolean).join('　')}</>}
                  </p>
                ))}
              </section>
            )}
            {(details.books || []).length > 0 && (
              <section>
                <div className="label">{t('exportBooks')}</div>
                <ol style={{ margin: 0, paddingLeft: 20 }}>{details.books.slice(0, 6).map((book, index) => <li key={index}>{book.title}</li>)}</ol>
              </section>
            )}
            {(details.info?.objective?.zh || details.info?.objective?.en) && (
              <section>
                <div className="label">{t('exportObjective')}</div>
                <p className="muted" style={{ margin: 0, whiteSpace: 'pre-line', lineHeight: 1.6 }}>{lang === 'en' ? details.info.objective.en || details.info.objective.zh : details.info.objective.zh || details.info.objective.en}</p>
              </section>
            )}
            <GradingTable title={t('exportFixedGrading')} rows={details.fixedGrading || []} t={t} />
            {(details.customGrading || []).length > 0 && <GradingTable title={t('exportCustomGrading')} rows={details.customGrading} t={t} />}
            {details.url && <p className="muted" style={{ margin: 0, wordBreak: 'break-all' }}>{t('exportSyllabusSource')}{details.url}</p>}
          </div>
        </div>
      )}
      <Foot lang={lang} />
    </div>
  );
}

