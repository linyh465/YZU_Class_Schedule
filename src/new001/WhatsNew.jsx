// src/new001/WhatsNew.jsx
// 「本版新功能」（1.9.0）：更新後第一次打開時顯示一次，工具 → 本版新功能可以再看。
import React from 'react';
import { Sparkles } from 'lucide-react';
import { Dialog, DialogHead } from './ui.jsx';
import { useI18n } from './i18n.js';

export function WhatsNewDialog({ entries, onClose }) {
  const { t, lang } = useI18n();
  return (
    <Dialog label={t('whatsNewTitle')} onClose={onClose} wide>
      <DialogHead kicker={t('whatsNewKicker')} title={t('whatsNewTitle')} sub={t('whatsNewSub')} onClose={onClose}
        lead={<span className="avatar" style={{ width: 48, height: 48 }} aria-hidden="true"><Sparkles size={22} /></span>} />
      {!entries.length ? <p className="note">{t('whatsNewEmpty')}</p> : entries.map((entry) => {
        const items = lang === 'zh' || !entry.en.length ? entry.zh : entry.en;
        return (
          <section key={entry.version} className="whats-new">
            <h3><span className="mono">v{entry.version}</span>{entry.date ? <small className="muted"> · {entry.date}</small> : null}</h3>
            <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        );
      })}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn primary" onClick={onClose}>{t('whatsNewOk')}</button>
      </div>
    </Dialog>
  );
}
