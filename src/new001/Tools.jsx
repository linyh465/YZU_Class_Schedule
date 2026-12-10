import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Bot, CalendarClock, CalendarDays, Clock, Copy, Download, Eraser, FileText, Image as ImageIcon, Minus, Pencil, Plus, QrCode, RefreshCw, ScrollText, Send, Sparkles, Trash2, Upload, X } from 'lucide-react';
import QRCode from 'qrcode';
import { Dialog, DialogHead, download, useToast } from './ui.jsx';
import { useFavorites } from './favorites.js';
import { sheetImpact } from './sheetComparison.js';
import { buildIcs, semesterStart, shareUrl } from './model.js';
import { createShortLink } from './shortLinks.js';
import { getRegistrationInfo as registrationFor } from '../lib/registrationInfo.js';
import { buildPdf, canvasBlob, captureSchedule, captureStory, saveFile } from './exportCapture.js';
import { buildLabel, releaseLabel } from '../lib/appVersion.js';
import { formatRegistrationDate, getRegistrationInfo, registrationEventStatus } from '../lib/registrationInfo.js';
import { termKey } from '../lib/termScheduleStore.js';
import { errorMessage, useI18n } from './i18n.js';
import { formatGregorianDate, registrationEnglish } from './registrationEn.js';

export function useExports(ws) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const sheetNo = Math.max(1, ws.sheets.findIndex((sheet) => sheet.id === ws.activeSheet.id) + 1);
  // R10：可選英文檔名（部分 Android 瀏覽器下載中文檔名會變亂碼）。
  const fileName = (ascii) => (ascii ? `YZU_${termKey(ws.term)}_sheet${sheetNo}` : `YZU_${termKey(ws.term)}_${ws.activeSheet.name}`).replace(/[\\/:*?"<>|]+/g, '_');
  const name = fileName(false);
  const guard = () => {
    if (!ws.courses.length) { toast(t('sheetEmpty'), 'error'); return false; }
    if ((ws.courseConflicts || ws.conflicts).length) toast(t('stillClash'));
    return true;
  };
  const busy = useRef(false);
  const run = async (task, failKey) => {
    if (busy.current || !guard()) return false;
    busy.current = true;
    toast(t('exportWorking'));
    try {
      await task();
      return true;
    } catch (error) {
      toast(error?.code === 'details' ? t('detailsFailed') : t(failKey), 'error');
      return false;
    } finally {
      busy.current = false;
    }
  };
  const report = (result, savedKey) => { if (result !== 'cancelled') toast(t(savedKey)); };
  return {
    guard,
    /** 存成圖片：A4 直式滿版；theme 為 'day'（淺色）或 'night'（深色）。 */
    image: ({ theme, ascii = false, story = false }) => run(async () => {
      const canvas = story ? await captureStory(ws, theme, lang) : await captureSchedule(ws, theme, lang);
      report(await saveFile(`${fileName(ascii)}${story ? '_story' : ''}.png`, await canvasBlob(canvas), download), 'imageSaved');
    }, 'imageFailed'),
    /** PDF：每頁 A4 直式滿版。mode 為 'suggested'（課表＋清單）或 'detailed'（再附課綱）。 */
    pdf: ({ theme, mode, ascii = false, onProgress = null }) => run(async () => {
      let details = null;
      if (mode === 'detailed') {
        toast(t('exportLoadingDetails'));
        try { details = await ws.loadDetails(); } catch { throw Object.assign(new Error('details'), { code: 'details' }); }
      }
      const blob = await buildPdf(ws, theme, lang, mode, details, { onProgress, title: name });
      const suffix = mode === 'detailed' ? (lang === 'en' || ascii ? '_detailed' : '_詳細') : '';
      report(await saveFile(`${fileName(ascii)}${suffix}.pdf`, blob, download), 'pdfSaved');
    }, 'pdfFailed'),
    ics: () => {
      if (!guard()) return;
      const info = registrationFor(ws.term);
      let startDate = semesterStart(info);
      if (!startDate) {
        const input = window.prompt(t('termStartPrompt'));
        if (input === null) return;
        startDate = semesterStart(info, input.trim());
        if (!startDate) { toast(t('termStartPrompt'), 'error'); return; }
      }
      download(`${name}.ics`, buildIcs(ws.courses, ws.term, startDate, lang, info?.holidays || []), 'text/calendar;charset=utf-8');
      toast(t('icsSaved'));
    },
    backup: () => {
      try {
        download(`${t('backupName', name)}.json`, JSON.stringify(ws.exportBackup(), null, 2), 'application/json');
        toast(t('backupSaved'));
      } catch (error) { toast(errorMessage(error, lang), 'error'); }
    },
  };
}

/** 存成圖片／匯出 PDF 的選項：淺色或深色；PDF 另可選建議或詳細。 */
export function ExportDialog({ ws, kind, theme, onClose }) {
  const { t } = useI18n();
  const exports = useExports(ws);
  const [colors, setColors] = useState(theme === 'night' ? 'night' : 'day');
  const [mode, setMode] = useState('suggested');
  const [busy, setBusy] = useState(false);
  const [ascii, setAscii] = useState(() => { try { return localStorage.getItem('yzu_new001_ascii_names') === '1'; } catch { return false; } });
  const [story, setStory] = useState(false);
  const [progress, setProgress] = useState(null);
  const pdf = kind === 'pdf';
  const go = async () => {
    setBusy(true);
    try { localStorage.setItem('yzu_new001_ascii_names', ascii ? '1' : '0'); } catch { /* 只影響本機 */ }
    const ok = await (pdf ? exports.pdf({ theme: colors, mode, ascii, onProgress: (done, total) => setProgress({ done, total }) }) : exports.image({ theme: colors, ascii, story }));
    setBusy(false);
    setProgress(null);
    if (ok) onClose();
  };
  return (
    <Dialog label={pdf ? t('exportPdfTitle') : t('exportImageTitle')} onClose={onClose}>
      <DialogHead kicker={t('exportKicker')} title={pdf ? t('exportPdfTitle') : t('exportImageTitle')} sub={pdf ? t('exportPdfNote') : t('exportImageNote')} onClose={onClose} />
      <div className="setting-row" style={{ padding: '10px 0' }}>
        <b>{t('exportTheme')}</b>
        <div className="seg" role="group" aria-label={t('exportTheme')}>
          <button type="button" aria-pressed={colors === 'day'} onClick={() => setColors('day')}>{t('exportLight')}</button>
          <button type="button" aria-pressed={colors === 'night'} onClick={() => setColors('night')}>{t('exportDark')}</button>
        </div>
      </div>
      {colors === 'night' && <p className="note" style={{ margin: '0 0 8px' }}>{t('exportDarkPrintHint')}</p>}
      {!pdf && (
        <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={story} onChange={(e) => setStory(e.target.checked)} />
          <span className="note" style={{ margin: 0 }}>{t('exportStory')}</span>
        </label>
      )}
      <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
        <input type="checkbox" checked={ascii} onChange={(e) => setAscii(e.target.checked)} />
        <span className="note" style={{ margin: 0 }}>{t('exportAsciiName')}</span>
      </label>
      {pdf && (
        <div className="choice-list" role="radiogroup" aria-label={t('exportMode')}>
          {['suggested', 'detailed'].map((value) => (
            <label key={value} className={`choice ${mode === value ? 'on' : ''}`}>
              <input type="radio" name="n1-pdf-mode" checked={mode === value} onChange={() => setMode(value)} />
              <span><b>{value === 'suggested' ? t('exportSuggested') : t('exportDetailed')}</b><small>{value === 'suggested' ? t('exportSuggestedNote') : t('exportDetailedNote')}</small></span>
            </label>
          ))}
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn primary" disabled={busy} onClick={go}>{pdf ? <FileText size={15} /> : <ImageIcon size={15} />}{busy ? (progress ? t('exportProgress', progress.done, progress.total) : t('working')) : t('exportGo')}</button>
      </div>
    </Dialog>
  );
}

/** 匯入課表：先選格式（PDF 或 JSON）與方式（新增或覆蓋），再選檔案。 */
export function ImportDialog({ ws, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [format, setFormat] = useState('pdf');
  const [mode, setMode] = useState('append');
  const fileRef = useRef(null);
  const accept = format === 'pdf' ? '.pdf,application/pdf' : '.json,application/json';
  const [pending, setPending] = useState(null);
  const onFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const ext = String(file.name).toLowerCase().split('.').pop();
    if (ext !== format) { toast(t('importWrongType', format.toUpperCase()), 'error'); return; }
    try {
      let text;
      if (format === 'pdf') {
        // R5：課表資料附在 PDF 檔尾，只讀最後 512 KB，避免大型詳細 PDF 在手機上記憶體不足。
        const tail = await file.slice(Math.max(0, file.size - 512 * 1024)).text();
        let start = tail.lastIndexOf('###YZU_SCHEDULE_DATA###');
        let end = tail.lastIndexOf('###YZU_SCHEDULE_DATA_END###');
        let source = tail;
        if ((start < 0 || end <= start) && file.size <= 8 * 1024 * 1024 && file.size > 512 * 1024) {
          source = await file.text();
          start = source.lastIndexOf('###YZU_SCHEDULE_DATA###');
          end = source.lastIndexOf('###YZU_SCHEDULE_DATA_END###');
        }
        if (start < 0 || end <= start) { toast(t('importPdfNoData'), 'error'); return; }
        text = source.slice(start + 23, end);
      } else {
        text = await file.text();
      }
      // R25：先預覽要匯入的工作表，確認後才寫入。
      setPending({ text, preview: ws.previewBackup(text) });
    } catch (error) {
      toast(error instanceof SyntaxError ? t('invalidBackup') : errorMessage(error, lang), 'error');
    }
  };
  const commit = () => {
    try {
      if (mode === 'replace') ws.snapshot(t('importUndoLabel'));
      toast(ws.importBackup(pending.text, mode));
      onClose();
    } catch (error) {
      toast(errorMessage(error, lang), 'error');
    }
  };
  return (
    <Dialog label={t('importTitle')} onClose={onClose}>
      <DialogHead kicker={t('importKicker')} title={t('importTitle')} sub={t('importSub')} onClose={onClose} />
      <div className="setting-row" style={{ padding: '10px 0' }}>
        <b>{t('importFormat')}</b>
        <div className="seg" role="group" aria-label={t('importFormat')}>
          <button type="button" aria-pressed={format === 'pdf'} onClick={() => setFormat('pdf')}>{t('importFormatPdf')}</button>
          <button type="button" aria-pressed={format === 'json'} onClick={() => setFormat('json')}>{t('importFormatJson')}</button>
        </div>
      </div>
      <p className="note" style={{ margin: '0 0 10px' }}>{format === 'pdf' ? t('importFormatPdfNote') : t('importFormatJsonNote')}</p>
      <div className="choice-list" role="radiogroup" aria-label={t('importMode')}>
        {['append', 'replace'].map((value) => (
          <label key={value} className={`choice ${mode === value ? 'on' : ''}`}>
            <input type="radio" name="n1-import-mode" checked={mode === value} onChange={() => setMode(value)} />
            <span><b>{value === 'append' ? t('importAppend') : t('importReplace')}</b><small>{value === 'append' ? t('importAppendNote') : t('importReplaceNote')}</small></span>
          </label>
        ))}
      </div>
      <input ref={fileRef} type="file" accept={accept} hidden onChange={onFile} />
      {pending && (
        <div className="import-preview">
          <div className="label">{t('importPreview')}</div>
          {pending.preview.map((group) => (
            <div key={group.term} className="note"><b className="mono">{group.term}</b>：{group.sheets.map((sheet) => t('importPreviewSheet', sheet.name, sheet.count)).join(lang === 'en' ? ', ' : '、')}</div>
          ))}
          {mode === 'replace' && <p className="warn" style={{ margin: '6px 0 0' }}>{t('importReplaceNote')}</p>}
        </div>
      )}
      <div className="actions">
        {pending ? (
          <>
            <button type="button" className="btn" onClick={() => setPending(null)}>{t('importChooseOther')}</button>
            <button type="button" className={`btn ${mode === 'replace' ? 'danger' : 'primary'}`} onClick={commit}><Upload size={15} />{mode === 'replace' ? t('importConfirmReplace') : t('importConfirmAppend')}</button>
          </>
        ) : (
          <button type="button" className="btn primary" onClick={() => fileRef.current?.click()}><Upload size={15} />{t('importChoose')}</button>
        )}
      </div>
    </Dialog>
  );
}

function formatWhen(value, lang) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

const CHANGE_ICON = { added: Plus, removed: Minus, updated: Pencil };

/** 資料更新紀錄：資料產製與抓取時間、統計，以及最近一次比對的新增／異動／停開明細。 */
export function DataUpdateDialog({ ws, onClose }) {
  const { t, lang } = useI18n();
  const [filter, setFilter] = useState('all');
  const meta = ws.catalog.meta;
  const changes = ws.catalog.changes;
  const stats = meta?.statistics || {};
  const source = meta?.source || {};
  const records = Array.isArray(changes?.changes) ? changes.changes : [];
  const [scope, setScope] = useState('all');
  const favorites = useFavorites(ws.term);
  const impact = React.useMemo(() => sheetImpact(ws.sheets, ws.catalog.courses), [ws.sheets, ws.catalog.courses]);
  const keyOf = (record) => record.course?.id || [record.course?.code, record.course?.classCode || 'A'].join('_');
  const scoped = records.filter((record) => scope === 'all' || (scope === 'sheets' ? impact.has(keyOf(record)) : favorites.has(keyOf(record))));
  const summary = scope === 'all' ? changes?.summary || {} : scoped.reduce((counts, record) => {
    counts[record.type] = (counts[record.type] || 0) + 1;
    return counts;
  }, {});
  const shown = filter === 'all' ? scoped : scoped.filter((record) => record.type === filter);
  const label = { added: t('dataAdded'), updated: t('dataUpdated'), removed: t('dataRemoved') };
  const cards = [
    [t('dataTerm'), termKey(ws.term)],
    [t('dataCourses'), stats.courseCount ?? ws.catalog.courses.length],
    [t('dataDepts'), stats.departmentCount ?? ws.catalog.departments.length],
    [t('dataSyllabi'), stats.syllabusCount ?? '—'],
    ...(stats.selectionMessageCount !== undefined ? [[t('dataMessages'), stats.selectionMessageCount]] : []),
  ];
  const rows = [
    [t('dataGenerated'), formatWhen(meta?.generatedAt, lang)],
    [t('dataListFetched'), formatWhen(source.courseListFetchedAt, lang)],
    [t('dataSyllabusFetched'), formatWhen(source.syllabusFetchedAt, lang)],
    ...(source.officialRequestCount ? [[t('dataRequests'), source.officialRequestCount]] : []),
    [t('dataUnscheduled'), stats.unscheduledCourseCount ?? '—'],
    ...(meta?.dataVersion ? [[t('dataVersion'), meta.dataVersion]] : []),
    [t('dataAppVersion'), releaseLabel() || buildLabel()],
    [t('dataBuild'), buildLabel()],
  ];
  const comparedAt = changes?.comparedTo?.generatedAt || (typeof changes?.comparedTo === 'string' ? changes.comparedTo : null);
  return (
    <Dialog label={t('dataTitle')} onClose={onClose} wide>
      <DialogHead kicker={t('dataKicker')} title={t('dataTitle')} sub={t('dataNote')} onClose={onClose} />
      {ws.catalog.status === 'loading' ? <p className="note">{t('dataLoading')}</p> : (
        <>
          <div className="data-cards">
            {cards.map(([name, value]) => <div key={name}><small>{name}</small><b>{value}</b></div>)}
          </div>
          <dl className="data-rows">
            {rows.map(([name, value]) => <React.Fragment key={name}><dt>{name}</dt><dd className="mono">{value}</dd></React.Fragment>)}
          </dl>
          {stats.syllabusContentIncompleteCount > 0 && <p className="note">{t('dataIncomplete', stats.syllabusContentIncompleteCount)}</p>}
          <div className="rule" />
          <div className="label" style={{ marginTop: 14 }}>{t('dataChanges')}</div>
          {!changes?.comparedTo ? <p className="note">{t('dataNoCompare')}</p> : (
            <>
              <label>{t('changeScope')} <select value={scope} onChange={(event) => setScope(event.target.value)}>
                <option value="all">{t('dataFilterAll')}</option><option value="sheets">{t('mySheets')}</option><option value="favorites">{t('myStars')}</option>
              </select></label>
              {comparedAt && <p className="note" style={{ marginTop: 0 }}>{t('dataComparedTo', formatWhen(comparedAt, lang))}</p>}
              <div className="seg" role="group" aria-label={t('dataChanges')} style={{ marginBottom: 12, flexWrap: 'wrap' }}>
                <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>{t('dataFilterAll')} {scoped.length}</button>
                {['added', 'updated', 'removed'].map((type) => (
                  <button key={type} type="button" aria-pressed={filter === type} onClick={() => setFilter(type)}>{label[type]} {summary[type] || 0}</button>
                ))}
              </div>
              {!shown.length ? <p className="note">{t('dataNoChanges')}</p> : (
                <ul className="change-list">
                  {shown.map((record, index) => {
                    const Icon = CHANGE_ICON[record.type] || Pencil;
                    const code = record.course?.code ? `${record.course.code} ${record.course.classCode || 'A'}` : String(record.course?.id || '').replace('_', ' ');
                    return (
                      <li key={`${record.course?.id || 'c'}-${index}`} className={`change ${record.type}`}>
                        <span className="change-icon" title={label[record.type]}><Icon size={13} /></span>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="change-head"><b>{record.course?.name || code}</b><span className="mono">{code}</span></div>
                          {(impact.get(keyOf(record)) || []).map(({ name, clash }, i) => <div key={i} className={clash ? 'warn' : 'note'}>{name}{clash ? ' · ' + t('statClashes') : ''}</div>)}
                          {record.course?.department && <div className="note" style={{ margin: 0 }}>{record.course.department}</div>}
                          {(record.details || []).map((detail, i) => (
                            <div key={`${detail.field}-${i}`} className="change-detail">
                              <div className="label" style={{ margin: 0 }}>{t('dataField', detail.field)}</div>
                              <div><span className="was">{t('dataBefore')}</span><s>{detail.before}</s></div>
                              <div><span className="now">{t('dataAfter')}</span>{detail.after}</div>
                            </div>
                          ))}
                          {!(record.details || []).length && record.type === 'updated' && record.fields?.length > 0 && (
                            <div className="note" style={{ margin: 0 }}>{t('dataField', record.fields.join(lang === 'en' ? ', ' : '、'))}</div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {changes.truncated && <p className="note">{t('dataTruncated', records.length, changes.totalChangeRecords)}</p>}
            </>
          )}
        </>
      )}
    </Dialog>
  );
}

export function ShareDialog({ ws, user = null, onClose }) {
  const toast = useToast();
  const { t } = useI18n();
  const longUrl = shareUrl(ws.sheets.filter((sheet) => sheet.source !== 'portal'), ws.term);
  const [shortUrl, setShortUrl] = useState('');
  const [making, setMaking] = useState(false);
  const url = shortUrl || longUrl;
  const [qr, setQr] = useState('');
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 440, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(''));
  }, [url]);
  const makeShort = async () => {
    setMaking(true);
    try { setShortUrl(await createShortLink(user, longUrl.slice(longUrl.indexOf('#')))); } catch (error) { toast(error.message, 'error'); } finally { setMaking(false); }
  };
  return (
    <Dialog label={t('shareTitle')} onClose={onClose}>
      <DialogHead kicker={t('shareKicker')} title={t('shareTitle')} sub={t('shareSub')} onClose={onClose} />
      {qr ? <img className="qr" src={qr} alt={t('shareQrAlt')} /> : <p className="note">{t('shareTooLong')}</p>}
      <label className="label" htmlFor="n1-share" style={{ marginTop: 16 }}>{t('shareLinkLabel')}</label>
      <input id="n1-share" className="field mono" readOnly value={url} onFocus={(event) => event.target.select()} style={{ fontSize: 12 }} />
      {!shortUrl && <p className="note">{user ? t('shortLinkHint') : t('shortLinkSignIn')}</p>}
      <div className="actions">
        {!shortUrl && <button type="button" className="btn" disabled={!user || making} onClick={makeShort}>{making ? t('working') : t('shortLinkMake')}</button>}
        <button type="button" className="btn primary" onClick={async () => {
          try { await navigator.clipboard.writeText(url); toast(t('linkCopied')); } catch { toast(t('copyFailed'), 'error'); }
        }}>{t('copyLink')}</button>
      </div>
    </Dialog>
  );
}

export function ScheduleDialog({ ws, onClose }) {
  const { t, lang } = useI18n();
  const info = getRegistrationInfo(ws.term);
  const english = lang === 'en' ? registrationEnglish(termKey(ws.term)) : null;
  const date = lang === 'en' ? formatGregorianDate : formatRegistrationDate;
  // 英文介面只顯示有翻譯的項目，避免中英混雜。
  const events = !info ? [] : info.events
    .map((event) => (lang === 'en' ? (english?.events[event.id] ? { ...event, title: english.events[event.id][0], audience: english.events[event.id][1] } : null) : event))
    .filter(Boolean);
  const rules = !info ? [] : lang === 'en' ? (english?.rules || []).map(([title, text]) => ({ title, text })) : info.rules;
  return (
    <Dialog label={t('registration')} onClose={onClose} wide>
      <DialogHead kicker={t('regKicker', termKey(ws.term))} title={t('registration')} onClose={onClose} />
      {!info || (lang === 'en' && !english) ? <p className="note">{t('regNone')}</p> : (
        <>
          <ol className="timeline" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {events.map((event) => {
              const status = registrationEventStatus(event);
              return (
                <li key={event.id} style={{ opacity: status === 'ended' ? 0.55 : 1 }}>
                  <div className="when">{date(event.startDate)}{event.startTime ? ` ${event.startTime}` : ''}{event.endDate ? ` – ${date(event.endDate)}${event.endTime ? ` ${event.endTime}` : ''}` : ''}</div>
                  <div className={status === 'active' ? 'active' : ''}>{event.title}{status === 'active' ? t('regActive') : ''}</div>
                  <div className="note">{event.audience}</div>
                </li>
              );
            })}
          </ol>
          <div className="rule" />
          {rules.map((rule) => (
            <div key={rule.title} style={{ marginBottom: 12 }}>
              <div className="label">{rule.title}</div>
              <p className="note" style={{ margin: 0 }}>{rule.text}</p>
            </div>
          ))}
          <p className="note">{t('regSource', date(info.checkedAt))} <a href={info.sources.timetable.url} target="_blank" rel="noreferrer noopener">{t('regSourceLink')}</a>{t('regSourceTail')}</p>
        </>
      )}
    </Dialog>
  );
}

/**
 * 所有工具的定義（手機清單與電腦版果凍選單共用）。
 * 回傳 { groups: [{ id, title, items: [{ id, icon, label, onClick, danger, end }] }], input }。
 */
export function useToolGroups({ ws, onShare, onShareSheet, onSchedule, onGuide, onRename, onExport, onDataLog, onCompare, onImport, exportAllowed = true, onGoogleCalendar = null, onFeedback = null, onStats = null, onShortcuts = null, onAssistant = null, assistantEnd = '', onManual = null, onPlanner = null, onEvents = null, eventsEnd = '', onWhatsNew = null }) {
  const toast = useToast();
  const { t } = useI18n();
  const exports = useExports(ws);
  const updated = ws.catalog.meta?.generatedAt ? new Date(ws.catalog.meta.generatedAt) : null;
  const sheetName = ws.activeSheet.name;
  const groups = [
    // 選課助手：有「餘額查詢」或「選課機器人」權限才會出現。
    ...(onAssistant ? [{
      id: 'assistant',
      title: t('groupAssistant'),
      items: [{ id: 'assistant', icon: Bot, label: t('assistantName'), end: assistantEnd, onClick: onAssistant }],
    }] : []),
    // 1.9.0：自動排課與自訂行程。
    ...(onPlanner || onEvents ? [{
      id: 'plan',
      title: t('groupPlan'),
      items: [
        ...(onPlanner ? [{ id: 'planner', icon: Sparkles, label: t('plannerTitle'), onClick: onPlanner }] : []),
        ...(onEvents ? [{ id: 'events', icon: CalendarClock, label: t('eventsTitle'), end: eventsEnd, onClick: onEvents }] : []),
      ],
    }] : []),
    {
      id: 'export',
      title: t('groupExport'),
      items: [
        ...(exportAllowed ? [
          { id: 'image', icon: ImageIcon, label: t('saveImage'), onClick: () => { if (exports.guard()) onExport('image'); } },
          { id: 'pdf', icon: FileText, label: t('exportPdf'), onClick: () => { if (exports.guard()) onExport('pdf'); } },
        ] : []),
        { id: 'ics', icon: CalendarDays, label: t('exportIcs'), onClick: exports.ics },
        ...(onGoogleCalendar ? [{ id: 'gcal', icon: CalendarDays, label: t('googleCalendar'), onClick: () => { if (exports.guard()) onGoogleCalendar(); } }] : []),
        { id: 'backup', icon: Download, label: t('downloadBackup'), onClick: exports.backup },
        { id: 'share', icon: QrCode, label: t('shareLink'), onClick: onShare },
        { id: 'shareSheet', icon: Send, label: t('shareSheetTool'), onClick: onShareSheet },
        { id: 'import', icon: Upload, label: t('importBackup'), onClick: onImport },
      ],
    },
    {
      id: 'sheet',
      title: t('groupSheet'),
      items: [
        ...(ws.sheets.length > 1 ? [{ id: 'compare', icon: ScrollText, label: t('compareSheets'), onClick: onCompare }] : []),
        ...(ws.readOnly ? [] : [{ id: 'rename', icon: Pencil, label: t('renameSheet'), onClick: onRename }]),
        { id: 'duplicate', icon: Copy, label: t('duplicateSheet'), onClick: () => {
          try { ws.duplicateSheet(); toast(t('sheetDuplicated')); } catch (error) { toast(error.message, 'error'); }
        } },
        { id: 'clear', icon: Eraser, label: t('clearSheet'), danger: true, onClick: () => {
          // Portal 課表是唯讀的：直接說明無法清空，不假裝成功。
          if (ws.readOnly) { toast(t('portalCannotClear'), 'error'); return; }
          if (window.confirm(t('clearSheetConfirm', sheetName)) && ws.clearSheet()) toast(t('sheetCleared'));
        } },
        ...(ws.sheets.length > 1 && !ws.readOnly ? [{ id: 'delete', icon: Trash2, label: t('deleteSheet'), danger: true, onClick: () => {
          if (window.confirm(t('deleteSheetConfirm', sheetName)) && ws.deleteSheet(ws.activeSheet.id)) toast(t('sheetDeleted'));
        } }] : []),
      ],
    },
    {
      id: 'info',
      title: t('groupInfo'),
      items: [
        { id: 'registration', icon: Clock, label: t('registration'), onClick: onSchedule },
        { id: 'data', icon: RefreshCw, label: t('dataUpdate'), end: updated ? `${updated.getMonth() + 1}/${updated.getDate()}` : '', onClick: onDataLog },
        { id: 'guide', icon: ScrollText, label: t('guidePrivacy'), onClick: onGuide },
        ...(onManual ? [{ id: 'manual', icon: BookOpen, label: t('manualItem'), onClick: onManual }] : []),
        ...(onFeedback ? [{ id: 'feedback', icon: Send, label: t('feedbackItem'), onClick: onFeedback }] : []),
        ...(onStats ? [{ id: 'stats', icon: RefreshCw, label: t('statsItem'), onClick: onStats }] : []),
        ...(onShortcuts ? [{ id: 'shortcuts', icon: Clock, label: t('shortcutsItem'), onClick: onShortcuts }] : []),
        ...(onWhatsNew ? [{ id: 'whatsNew', icon: Sparkles, label: t('whatsNewItem'), onClick: onWhatsNew }] : []),
      ],
    },
  ];
  return { groups, input: null };
}

/** 手機「工具」分頁：分組清單。 */
export function ToolList(props) {
  const { groups, input } = useToolGroups(props);
  return (
    <>
      {input}
      {groups.map((group) => (
        <div key={group.id} className="panel">
          <div className="kicker" style={{ padding: '10px 0 4px' }}>{group.title}</div>
          <div className="list">
            {group.items.map(({ id, icon: Icon, label, onClick, danger, end }) => (
              <button key={id} type="button" className={`tool ${danger ? 'danger' : ''}`} onClick={onClick}>
                <Icon size={17} /><span>{label}</span>{end && <span className="end">{end}</span>}
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * 電腦版與平板：左上角「工具」按鈕彈出的果凍選單，蓋住側欄的找課區，列出所有工具。
 * 點選工具、按 Esc 或點選單外面都會關閉。groups 由外層的 useToolGroups 產生（檔案選擇框也放在外層，
 * 選單關閉後「匯入課表備份」仍收得到選好的檔案）。
 */
export function ToolMenu({ groups, onClose, anchorRef }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const [closing, setClosing] = useState(false);
  const close = () => {
    if (closing) return;
    setClosing(true);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setTimeout(onClose, reduce ? 0 : 170);
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    ref.current?.querySelector('.jelly-item')?.focus();
    const onKey = (event) => { if (event.key === 'Escape') closeRef.current(); };
    const onDown = (event) => {
      if (ref.current?.contains(event.target) || anchorRef?.current?.contains(event.target)) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [anchorRef]);

  let index = 0;
  return (
    <div ref={ref} className={`jelly-menu ${closing ? 'closing' : ''}`} role="dialog" aria-label={t('tools')}>
      <div className="jelly-head">
        <span className="jelly-title">{t('tools')}</span>
        <button type="button" className="btn icon ghost" aria-label={t('close')} onClick={close}><X size={16} /></button>
      </div>
      {groups.map((group) => (
        <section key={group.id} className="jelly-group" aria-label={group.title}>
          <div className="kicker">{group.title}</div>
          <div className="jelly-grid">
            {group.items.map(({ id, icon: Icon, label, onClick, danger, end }) => {
              index += 1;
              return (
                <button key={id} type="button" className={`jelly-item ${danger ? 'danger' : ''}`} style={{ '--i': index }}
                  onClick={() => { close(); onClick?.(); }}>
                  <Icon size={18} aria-hidden="true" />
                  <span>{label}</span>
                  {end && <small>{end}</small>}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
