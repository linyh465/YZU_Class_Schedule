// src/manual/ManualDialog.jsx
// 使用者端「工具 → 使用說明書」：只顯示管理員開放的筆記（延後載入，不影響首頁大小）。
import React, { useMemo } from 'react';
import { Dialog, DialogHead } from '../new001/ui.jsx';
import { useI18n } from '../new001/i18n.js';
import { MANUAL_NOTES } from './manualContent.js';
import ManualViewer from './ManualViewer.jsx';

export default function ManualDialog({ published, onClose }) {
  const { t } = useI18n();
  const notes = useMemo(() => MANUAL_NOTES.filter((note) => published.includes(note.id)), [published]);
  return (
    <Dialog label={t('manualItem')} onClose={onClose} wide>
      <DialogHead kicker={t('manualKicker')} title={t('manualItem')} sub={t('manualSub', notes.length)} onClose={onClose} />
      {notes.length ? <ManualViewer notes={notes} startId={notes.some((note) => note.id === 'home') ? 'home' : notes[0].id} /> : <p className="note">{t('manualEmpty')}</p>}
    </Dialog>
  );
}
