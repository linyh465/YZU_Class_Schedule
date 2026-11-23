import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, ClipboardPaste, Clock, Copy, Download, Eraser, FileText, Image as ImageIcon, Minus, Pencil, Plus, QrCode, RefreshCw, ScrollText, Send, Trash2, Upload, X } from 'lucide-react';
import QRCode from 'qrcode';
import { Dialog, DialogHead, download, useToast } from './ui.jsx';
import { buildIcs, shareUrl } from './model.js';
import { canvasBlob, capturePdfPages, captureSchedule, saveFile } from './exportCapture.jsx';
import { currentAppVersion } from '../lib/appVersion.js';
import { formatRegistrationDate, getRegistrationInfo, registrationEventStatus } from '../lib/registrationInfo.js';
import { termKey } from '../lib/termScheduleStore.js';
import { errorMessage, useI18n } from './i18n.js';
import { formatGregorianDate, registrationEnglish } from './registrationEn.js';

export function useExports(ws) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const name = `YZU_${termKey(ws.term)}_${ws.activeSheet.name}`.replace(/[\\/:*?"<>|]+/g, '_');
  const guard = () => {
    if (!ws.courses.length) { toast(t('sheetEmpty'), 'error'); return false; }
    if (ws.conflicts.length) toast(t('stillClash'));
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
    image: ({ theme }) => run(async () => {
      const canvas = await captureSchedule(ws, theme, lang);
      report(await saveFile(`${name}.png`, await canvasBlob(canvas), download), 'imageSaved');
    }, 'imageFailed'),
    /** PDF：每頁 A4 直式滿版。mode 為 'suggested'（課表＋清單）或 'detailed'（再附課綱）。 */
    pdf: ({ theme, mode }) => run(async () => {
      let details = null;
      if (mode === 'detailed') {
        toast(t('exportLoadingDetails'));
        try { details = await ws.loadDetails(); } catch { throw Object.assign(new Error('details'), { code: 'details' }); }
      }
      const [pages, { jsPDF }] = await Promise.all([capturePdfPages(ws, theme, lang, mode, details), import('jspdf')]);
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      pages.forEach((page, index) => {
        if (index > 0) pdf.addPage('a4', 'portrait');
        // 滿版：圖片蓋滿整頁，不留邊。
        pdf.addImage(page.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST');
      });
      pdf.setProperties({ title: name });
      // 與舊版相同：在 PDF 結尾附上課表資料，之後可用「匯入課表備份」從 PDF 還原。
      const data = JSON.stringify(ws.exportBackup());
      const blob = new Blob([pdf.output('blob'), '\n###YZU_SCHEDULE_DATA###\n', data, '\n###YZU_SCHEDULE_DATA_END###\n'], { type: 'application/pdf' });
      const suffix = mode === 'detailed' ? (lang === 'en' ? '_detailed' : '_詳細') : '';
      report(await saveFile(`${name}${suffix}.pdf`, blob, download), 'pdfSaved');
    }, 'pdfFailed'),
    ics: () => {
      if (!guard()) return;
      download(`${name}.ics`, buildIcs(ws.courses, ws.term, new Date(), lang), 'text/calendar;charset=utf-8');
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
  const pdf = kind === 'pdf';
  const go = async () => {
    setBusy(true);
    const ok = await (pdf ? exports.pdf({ theme: colors, mode }) : exports.image({ theme: colors }));
    setBusy(false);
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
        <button type="button" className="btn primary" disabled={busy} onClick={go}>{pdf ? <FileText size={15} /> : <ImageIcon size={15} />}{busy ? t('working') : t('exportGo')}</button>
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
  const summary = changes?.summary || {};
  const shown = filter === 'all' ? records : records.filter((record) => record.type === filter);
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
    [t('dataAppVersion'), currentAppVersion],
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
              {comparedAt && <p className="note" style={{ marginTop: 0 }}>{t('dataComparedTo', formatWhen(comparedAt, lang))}</p>}
              <div className="seg" role="group" aria-label={t('dataChanges')} style={{ marginBottom: 12, flexWrap: 'wrap' }}>
                <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>{t('dataFilterAll')} {records.length}</button>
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

export function ShareDialog({ ws, onClose }) {
  const toast = useToast();
  const { t } = useI18n();
  const url = shareUrl(ws.sheets, ws.term);
  const [qr, setQr] = useState('');
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 440, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(''));
  }, [url]);
  return (
    <Dialog label={t('shareTitle')} onClose={onClose}>
      <DialogHead kicker={t('shareKicker')} title={t('shareTitle')} sub={t('shareSub')} onClose={onClose} />
      {qr ? <img className="qr" src={qr} alt={t('shareQrAlt')} /> : <p className="note">{t('shareTooLong')}</p>}
      <label className="label" htmlFor="n1-share" style={{ marginTop: 16 }}>{t('shareLinkLabel')}</label>
      <input id="n1-share" className="field mono" readOnly value={url} onFocus={(event) => event.target.select()} style={{ fontSize: 12 }} />
      <div className="actions">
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
export function useToolGroups({ ws, onShare, onShareSheet, onSchedule, onGuide, onRename, onExport, onDataLog, onPortal }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const exports = useExports(ws);
  const fileRef = useRef(null);
  const updated = ws.catalog.meta?.generatedAt ? new Date(ws.catalog.meta.generatedAt) : null;
  const onFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        let text = String(reader.result || '');
        const start = text.lastIndexOf('###YZU_SCHEDULE_DATA###');
        const end = text.lastIndexOf('###YZU_SCHEDULE_DATA_END###');
        if (start >= 0 && end > start) text = text.slice(start + 23, end);
        toast(ws.importBackup(text));
      } catch (error) {
        toast(error instanceof SyntaxError ? t('invalidBackup') : errorMessage(error, lang), 'error');
      }
    };
    reader.readAsText(file);
  };
  const sheetName = ws.activeSheet.name;
  const groups = [
    {
      id: 'export',
      title: t('groupExport'),
      items: [
        { id: 'image', icon: ImageIcon, label: t('saveImage'), onClick: () => { if (exports.guard()) onExport('image'); } },
        { id: 'pdf', icon: FileText, label: t('exportPdf'), onClick: () => { if (exports.guard()) onExport('pdf'); } },
        { id: 'ics', icon: CalendarDays, label: t('exportIcs'), onClick: exports.ics },
        { id: 'backup', icon: Download, label: t('downloadBackup'), onClick: exports.backup },
        { id: 'share', icon: QrCode, label: t('shareLink'), onClick: onShare },
        { id: 'shareSheet', icon: Send, label: t('shareSheetTool'), onClick: onShareSheet },
        { id: 'import', icon: Upload, label: t('importBackup'), onClick: () => fileRef.current?.click() },
        { id: 'portal', icon: ClipboardPaste, label: t('portalImport'), onClick: onPortal },
      ],
    },
    {
      id: 'sheet',
      title: t('groupSheet'),
      items: [
        { id: 'rename', icon: Pencil, label: t('renameSheet'), onClick: onRename },
        { id: 'duplicate', icon: Copy, label: t('duplicateSheet'), onClick: () => { ws.duplicateSheet(); toast(t('sheetDuplicated')); } },
        { id: 'clear', icon: Eraser, label: t('clearSheet'), danger: true, onClick: () => {
          if (window.confirm(t('clearSheetConfirm', sheetName))) { ws.clearSheet(); toast(t('sheetCleared')); }
        } },
        ...(ws.sheets.length > 1 ? [{ id: 'delete', icon: Trash2, label: t('deleteSheet'), danger: true, onClick: () => {
          if (window.confirm(t('deleteSheetConfirm', sheetName))) { ws.deleteSheet(ws.activeSheet.id); toast(t('sheetDeleted')); }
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
      ],
    },
  ];
  const input = <input ref={fileRef} type="file" accept=".json,.pdf,application/json,application/pdf" hidden onChange={onFile} />;
  return { groups, input };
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
