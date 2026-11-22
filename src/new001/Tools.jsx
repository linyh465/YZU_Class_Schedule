import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, Clock, Copy, Download, FileText, Image as ImageIcon, QrCode, RefreshCw, ScrollText, Trash2, Upload } from 'lucide-react';
import QRCode from 'qrcode';
import { Dialog, DialogHead, download, useToast } from './ui.jsx';
import { buildIcs, shareUrl } from './model.js';
import { formatRegistrationDate, getRegistrationInfo, registrationEventStatus } from '../lib/registrationInfo.js';
import { termKey } from '../lib/termScheduleStore.js';

async function captureGrid(theme) {
  const node = document.getElementById('n1-grid');
  if (!node) throw new Error('找不到課表畫面。');
  const { default: html2canvas } = await import('html2canvas');
  return html2canvas(node, { backgroundColor: theme === 'night' ? '#121822' : '#FFFDF8', scale: 2, useCORS: false, logging: false });
}

export function useExports(ws, theme) {
  const toast = useToast();
  const name = `YZU_${termKey(ws.term)}_${ws.activeSheet.name}`;
  const guard = () => {
    if (!ws.courses.length) { toast('目前工作表沒有課程。', 'error'); return false; }
    if (ws.conflicts.length) toast('注意：課表仍有衝堂。');
    return true;
  };
  return {
    image: async () => {
      if (!guard()) return;
      try {
        const canvas = await captureGrid(theme);
        canvas.toBlob((blob) => { download(`${name}.png`, blob); toast('已存成圖片。'); }, 'image/png');
      } catch (error) { toast(error.message || '存成圖片失敗。', 'error'); }
    },
    pdf: async () => {
      if (!guard()) return;
      try {
        const [canvas, { jsPDF }] = await Promise.all([captureGrid(theme), import('jspdf')]);
        const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
        const width = pdf.internal.pageSize.getWidth() - 48;
        const height = Math.min(pdf.internal.pageSize.getHeight() - 48, (canvas.height / canvas.width) * width);
        pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 24, 24, (canvas.width / canvas.height) * height, height);
        pdf.setProperties({ title: name });
        // 與舊版相同：在 PDF 結尾附上課表資料，之後可用「匯入課表備份」從 PDF 還原。
        const data = JSON.stringify(ws.exportBackup());
        download(`${name}.pdf`, new Blob([pdf.output('blob'), '\n###YZU_SCHEDULE_DATA###\n', data, '\n###YZU_SCHEDULE_DATA_END###\n'], { type: 'application/pdf' }));
        toast('已匯出 PDF。');
      } catch (error) { toast(error.message || '匯出 PDF 失敗。', 'error'); }
    },
    ics: () => {
      if (!guard()) return;
      download(`${name}.ics`, buildIcs(ws.courses, ws.term), 'text/calendar;charset=utf-8');
      toast('已產生行事曆檔，可匯入手機或 Google 日曆。');
    },
    backup: () => {
      try {
        download(`${name}_備份.json`, JSON.stringify(ws.exportBackup(), null, 2), 'application/json');
        toast('已下載備份。');
      } catch (error) { toast(error.message, 'error'); }
    },
  };
}

export function ShareDialog({ ws, onClose }) {
  const toast = useToast();
  const url = shareUrl(ws.sheets, ws.term);
  const [qr, setQr] = useState('');
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 440, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(''));
  }, [url]);
  return (
    <Dialog label="分享課表" onClose={onClose}>
      <DialogHead kicker="SHARE · 分享" title="分享課表" sub="連結只包含課號，不含個人資料。對方打開後可選擇覆蓋或合併。" onClose={onClose} />
      {qr ? <img className="qr" src={qr} alt="分享連結的 QR Code" /> : <p className="note">連結太長，無法產生 QR Code。</p>}
      <label className="label" htmlFor="n1-share" style={{ marginTop: 16 }}>連結</label>
      <input id="n1-share" className="field mono" readOnly value={url} onFocus={(event) => event.target.select()} style={{ fontSize: 12 }} />
      <div className="actions">
        <button type="button" className="btn primary" onClick={async () => {
          try { await navigator.clipboard.writeText(url); toast('已複製連結。'); } catch { toast('無法複製，請手動選取連結。', 'error'); }
        }}>複製連結</button>
      </div>
    </Dialog>
  );
}

export function ScheduleDialog({ ws, onClose }) {
  const info = getRegistrationInfo(ws.term);
  return (
    <Dialog label="選課時程與規則" onClose={onClose} wide>
      <DialogHead kicker={`REGISTRATION · ${termKey(ws.term)}`} title="選課時程與規則" onClose={onClose} />
      {!info ? <p className="note">這個學期還沒有整理好的官方時程。</p> : (
        <>
          <ol className="timeline" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {info.events.map((event) => {
              const status = registrationEventStatus(event);
              return (
                <li key={event.id} style={{ opacity: status === 'ended' ? 0.55 : 1 }}>
                  <div className="when">{formatRegistrationDate(event.startDate)}{event.startTime ? ` ${event.startTime}` : ''}{event.endDate ? ` – ${formatRegistrationDate(event.endDate)}${event.endTime ? ` ${event.endTime}` : ''}` : ''}</div>
                  <div className={status === 'active' ? 'active' : ''}>{event.title}{status === 'active' ? '（進行中）' : ''}</div>
                  <div className="note">{event.audience}</div>
                </li>
              );
            })}
          </ol>
          <div className="rule" />
          {info.rules.map((rule) => (
            <div key={rule.title} style={{ marginBottom: 12 }}>
              <div className="label">{rule.title}</div>
              <p className="note" style={{ margin: 0 }}>{rule.text}</p>
            </div>
          ))}
          <p className="note">資料於 {info.checkedAt} 整理自 <a href={info.sources.timetable.url} target="_blank" rel="noreferrer noopener">官方選課時間表</a>，以學校公告為準。</p>
        </>
      )}
    </Dialog>
  );
}

export function ToolList({ ws, theme, onShare, onSchedule, onGuide, phone = false }) {
  const toast = useToast();
  const exports = useExports(ws, theme);
  const fileRef = useRef(null);
  const updated = ws.catalog.meta?.generatedAt ? new Date(ws.catalog.meta.generatedAt) : null;
  const item = (icon, label, onClick, extra = {}) => (
    <button type="button" className={`tool ${extra.danger ? 'danger' : ''}`} onClick={onClick}>
      {icon}<span>{label}</span>{extra.end && <span className="end">{extra.end}</span>}
    </button>
  );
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
        toast(error instanceof SyntaxError ? '這不是有效的課表備份。' : error.message, 'error');
      }
    };
    reader.readAsText(file);
  };
  const exportsGroup = (
    <>
      {item(<ImageIcon size={17} />, '存成圖片', exports.image)}
      {item(<FileText size={17} />, 'PDF（可再匯入）', exports.pdf)}
      {item(<CalendarDays size={17} />, '加入手機行事曆（.ics）', exports.ics)}
      {item(<Download size={17} />, '下載課表備份（.json）', exports.backup)}
      {item(<QrCode size={17} />, '分享連結・QR Code', onShare)}
      {item(<Upload size={17} />, '匯入課表備份', () => fileRef.current?.click())}
    </>
  );
  const infoGroup = (
    <>
      {!phone && item(<Copy size={17} />, '複製目前工作表', () => { ws.duplicateSheet(); toast('已複製工作表。'); })}
      {item(<Clock size={17} />, '選課時程與規則', onSchedule)}
      {item(<RefreshCw size={17} />, '資料更新', () => toast(updated ? `課程資料 ${updated.toLocaleString('zh-TW')} 更新。` : '課程資料更新時間未知。'), { end: updated ? `${updated.getMonth() + 1}/${updated.getDate()}` : '' })}
      {item(<ScrollText size={17} />, '使用說明・隱私權政策', onGuide)}
    </>
  );
  const input = <input ref={fileRef} type="file" accept=".json,.pdf,application/json,application/pdf" hidden onChange={onFile} />;
  if (phone) {
    return (
      <>
        {input}
        <div className="panel"><div className="kicker" style={{ padding: '10px 0 4px' }}>Export · 匯出與分享</div><div className="list">{exportsGroup}</div></div>
        <div className="panel"><div className="kicker" style={{ padding: '10px 0 4px' }}>Info · 資訊</div><div className="list">{infoGroup}</div></div>
        <div className="panel"><div className="list">{item(<Trash2 size={17} />, '清空目前工作表', () => {
          if (window.confirm(`確定清空「${ws.activeSheet.name}」？`)) { ws.clearSheet(); toast('已清空。'); }
        }, { danger: true })}{ws.sheets.length > 1 && item(<Trash2 size={17} />, '刪除目前工作表', () => {
          if (window.confirm(`刪除工作表「${ws.activeSheet.name}」？`)) { ws.deleteSheet(ws.activeSheet.id); toast('已刪除工作表。'); }
        }, { danger: true })}</div></div>
      </>
    );
  }
  const removeSheet = ws.sheets.length > 1 && item(<Trash2 size={17} />, '刪除目前工作表', () => {
    if (window.confirm(`刪除工作表「${ws.activeSheet.name}」？`)) { ws.deleteSheet(ws.activeSheet.id); toast('已刪除工作表。'); }
  }, { danger: true });
  return <>{input}{exportsGroup}{infoGroup}{removeSheet}</>;
}
