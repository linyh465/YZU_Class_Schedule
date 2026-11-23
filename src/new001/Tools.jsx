import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, Clock, Copy, Download, Eraser, FileText, Image as ImageIcon, Pencil, QrCode, RefreshCw, ScrollText, Trash2, Upload, X } from 'lucide-react';
import QRCode from 'qrcode';
import { Dialog, DialogHead, download, useToast } from './ui.jsx';
import { buildIcs, shareUrl } from './model.js';
import { canvasBlob, captureSchedule, saveFile } from './exportCapture.jsx';
import { formatRegistrationDate, getRegistrationInfo, registrationEventStatus } from '../lib/registrationInfo.js';
import { termKey } from '../lib/termScheduleStore.js';
import { errorMessage, useI18n } from './i18n.js';
import { formatGregorianDate, registrationEnglish } from './registrationEn.js';

export function useExports(ws, theme) {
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
    if (busy.current || !guard()) return;
    busy.current = true;
    toast(t('exportWorking'));
    try { await task(); } catch { toast(t(failKey), 'error'); } finally { busy.current = false; }
  };
  const report = (result, savedKey) => { if (result !== 'cancelled') toast(t(savedKey)); };
  return {
    image: () => run(async () => {
      const canvas = await captureSchedule(ws, theme, lang);
      report(await saveFile(`${name}.png`, await canvasBlob(canvas), download), 'imageSaved');
    }, 'imageFailed'),
    pdf: () => run(async () => {
      const [canvas, { jsPDF }] = await Promise.all([captureSchedule(ws, theme, lang), import('jspdf')]);
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth() - 48;
      const pageH = pdf.internal.pageSize.getHeight() - 48;
      const ratio = Math.min(pageW / canvas.width, pageH / canvas.height);
      const w = canvas.width * ratio;
      const h = canvas.height * ratio;
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 24 + (pageW - w) / 2, 24, w, h);
      pdf.setProperties({ title: name });
      // 與舊版相同：在 PDF 結尾附上課表資料，之後可用「匯入課表備份」從 PDF 還原。
      const data = JSON.stringify(ws.exportBackup());
      const blob = new Blob([pdf.output('blob'), '\n###YZU_SCHEDULE_DATA###\n', data, '\n###YZU_SCHEDULE_DATA_END###\n'], { type: 'application/pdf' });
      report(await saveFile(`${name}.pdf`, blob, download), 'pdfSaved');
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
export function useToolGroups({ ws, theme, onShare, onSchedule, onGuide, onRename }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const exports = useExports(ws, theme);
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
        { id: 'image', icon: ImageIcon, label: t('saveImage'), onClick: exports.image },
        { id: 'pdf', icon: FileText, label: t('exportPdf'), onClick: exports.pdf },
        { id: 'ics', icon: CalendarDays, label: t('exportIcs'), onClick: exports.ics },
        { id: 'backup', icon: Download, label: t('downloadBackup'), onClick: exports.backup },
        { id: 'share', icon: QrCode, label: t('shareLink'), onClick: onShare },
        { id: 'import', icon: Upload, label: t('importBackup'), onClick: () => fileRef.current?.click() },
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
        { id: 'data', icon: RefreshCw, label: t('dataUpdate'), end: updated ? `${updated.getMonth() + 1}/${updated.getDate()}` : '',
          onClick: () => toast(updated ? t('dataUpdatedAt', updated.toLocaleString(lang === 'en' ? 'en-US' : 'zh-TW')) : t('dataUpdateUnknown')) },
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
