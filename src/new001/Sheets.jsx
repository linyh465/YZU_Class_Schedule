import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, Pencil, Send, Trash2, UserPlus, X } from 'lucide-react';
import QRCode from 'qrcode';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { onlyInSheet, sheetMetrics } from './sheetComparison.js';
import { courseName, courseKey, shareUrl } from './model.js';
import { termKey } from '../lib/termScheduleStore.js';
import { errorMessage, useI18n } from './i18n.js';

/**
 * 工作表標題旁的「⋯」選單：重新命名、複製、刪除、分享給他人。
 * 以果凍動畫從按鈕彈出；Esc、點外面或選完項目都會關閉。
 */
export function SheetMenu({ anchor, canDelete, readOnly = false, onRename, onDuplicate, onDelete, onShare, onClose }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    const rect = anchor?.getBoundingClientRect();
    if (!rect) return;
    const width = 240;
    setPosition({ top: rect.bottom + 8, left: Math.min(Math.max(12, rect.left), window.innerWidth - width - 12) });
  }, [anchor]);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    const onDown = (event) => { if (!ref.current?.contains(event.target) && !anchor?.contains(event.target)) onClose(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [anchor, onClose]);
  const pick = (fn) => () => { onClose(); fn(); };
  const items = [
    // Portal 課表（唯讀）不能重新命名或刪除。
    ...(readOnly ? [] : [{ id: 'rename', icon: Pencil, label: t('renameSheet'), onClick: onRename }]),
    { id: 'duplicate', icon: Copy, label: t('duplicateSheet'), onClick: onDuplicate },
    ...(canDelete && !readOnly ? [{ id: 'delete', icon: Trash2, label: t('deleteSheet'), onClick: onDelete, danger: true }] : []),
    { id: 'share', icon: UserPlus, label: t('shareToOthers'), onClick: onShare },
  ];
  return (
    <div ref={ref} className="menu sheet-menu" role="menu" aria-label={t('sheetActions')} style={position}>
      {items.map(({ id, icon: Icon, label, onClick, danger }, index) => (
        <button key={id} type="button" role="menuitem" className={`menu-item ${danger ? 'danger' : ''}`} style={{ '--i': index }} onClick={pick(onClick)}>
          <Icon size={16} aria-hidden="true" />{label}
        </button>
      ))}
    </div>
  );
}

/** 分享單張工作表：寄給指定 email（對方按接受），或複製連結／QR Code。 */
export function ShareSheetDialog({ ws, sheet, user, invites, onSignIn, onClose, emailAllowed = true }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const url = shareUrl([sheet], ws.term);
  const [qr, setQr] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 440, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(''));
  }, [url]);
  const term = termKey(ws.term);
  const sent = invites.outgoing.filter((item) => item.term === term && item.sheetName === sheet.name);

  const send = async (event) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const target = await invites.send({ toEmail: email, term, sheet, fromName: user?.displayName });
      setEmail('');
      toast(t('inviteSent', target));
    } catch (e) {
      setError(errorMessage(e, lang));
    } finally { setBusy(false); }
  };

  return (
    <Dialog label={t('shareSheetTitle', sheet.name)} onClose={onClose}>
      <DialogHead kicker={t('shareKicker')} title={t('shareSheetTitle', sheet.name)} sub={t('shareSheetSub', sheet.courses?.length || 0)} onClose={onClose} />

      {emailAllowed && (<>
      <section className="share-block">
        <div className="label"><UserPlus size={15} aria-hidden="true" /> {t('shareByEmail')}</div>
        {invites.enabled ? (
          <>
            <form className="share-form" onSubmit={send}>
              <label className="sr" htmlFor="n1-invite">{t('inviteEmail')}</label>
              <input id="n1-invite" className="field" type="email" inputMode="email" autoComplete="email" required
                placeholder={t('inviteEmailHint')} value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} />
              <button type="submit" className="btn primary" disabled={busy || !email.trim() || !sheet.courses?.length}><Send size={15} />{busy ? t('working') : t('inviteSend')}</button>
            </form>
            {error && <div className="alert" role="alert" style={{ marginTop: 10 }}>{error}</div>}
            <p className="note" style={{ margin: '8px 0 0' }}>{t('inviteNote')}</p>
            {sent.length > 0 && (
              <div className="list" style={{ marginTop: 8 }}>
                {sent.map((item) => (
                  <div key={item.id} className="row">
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.toEmail}<span className="note">{t('invitePending')}</span></span>
                    <button type="button" className="btn ghost sm" onClick={async () => {
                      try { await invites.remove(item.id); toast(t('inviteRevoked')); } catch (e) { toast(errorMessage(e, lang), 'error'); }
                    }}><X size={13} />{t('inviteRevoke')}</button>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="banner info" style={{ marginTop: 4 }}>
            {t('inviteNeedsSignIn')}
            {onSignIn && <button type="button" className="btn" style={{ marginLeft: 'auto' }} onClick={onSignIn}>{t('signIn')}</button>}
          </div>
        )}
      </section>

      <div className="rule" />
      </>)}

      <section className="share-block">
        <div className="label"><Link2 size={15} aria-hidden="true" /> {t('shareByLink')}</div>
        <p className="note" style={{ marginTop: 0 }}>{t('shareSub')}</p>
        {qr ? <img className="qr" src={qr} alt={t('shareQrAlt')} /> : <p className="note">{t('shareTooLong')}</p>}
        <div className="share-form" style={{ marginTop: 12 }}>
          <input aria-label={t('shareLinkLabel')} className="field mono" readOnly value={url} onFocus={(event) => event.target.select()} style={{ fontSize: 12 }} />
          <button type="button" className="btn" onClick={async () => {
            try { await navigator.clipboard.writeText(url); toast(t('linkCopied')); } catch { toast(t('copyFailed'), 'error'); }
          }}><Copy size={15} />{t('copyLink')}</button>
        </div>
      </section>
    </Dialog>
  );
}

/** 課表上方：別人分享給你的工作表，按「接受」加入課表、「拒絕」刪除邀請。 */
export function InviteBanners({ invites, ws }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [busy, setBusy] = useState(null);
  if (!invites.incoming.length) return null;
  const act = async (item, accept) => {
    setBusy(item.id);
    try {
      if (accept) {
        if (!item.valid || !ws.addSharedSheet(item.term, { name: item.sheetName, courses: item.courses })) throw new Error(t('inviteBroken'));
        toast(t('inviteAccepted', item.sheetName, item.term));
      }
      await invites.remove(item.id);
      if (!accept) toast(t('inviteDeclined'));
    } catch (e) {
      toast(errorMessage(e, lang), 'error');
    } finally { setBusy(null); }
  };
  return (
    <div className="invites" role="region" aria-label={t('inviteInbox')}>
      {invites.incoming.map((item) => (
        <div key={item.id} className="banner info invite">
          <UserPlus size={16} aria-hidden="true" style={{ color: 'var(--accent)', flex: '0 0 auto' }} />
          <span className="invite-text">{t('inviteFrom', item.fromName, item.fromEmail, item.sheetName, item.term, item.courses.length)}</span>
          <span className="invite-actions">
            <button type="button" className="btn primary sm" disabled={busy === item.id} onClick={() => act(item, true)}><Check size={14} />{t('inviteAccept')}</button>
            <button type="button" className="btn ghost sm" disabled={busy === item.id} onClick={() => act(item, false)}>{t('inviteDecline')}</button>
          </span>
        </div>
      ))}
    </div>
  );
}

export function CompareSheetsDialog({ sheets, activeId, onClose }) {
  const { lang, t } = useI18n();
  const [leftId, setLeft] = useState(activeId);
  const [rightId, setRight] = useState(() => sheets.find((item) => item.id !== activeId)?.id);
  const left = sheets.find((sheet) => sheet.id === leftId) || sheets[0];
  const right = sheets.find((sheet) => sheet.id === rightId && sheet !== left) || sheets.find((sheet) => sheet !== left);
  return <Dialog label={t('compareSheets')} onClose={onClose} wide>
    <DialogHead title={t('compareSheets')} onClose={onClose} />
    <div className="comparison-grid">{left && right && [left, right].map((sheet, index) => {
      const other = index ? left : right;
      const metrics = sheetMetrics(sheet.courses);
      const unique = onlyInSheet(sheet.courses, other.courses);
      return <section key={index} className="share-block">
        <label>{t('comparePlan', index ? 'B' : 'A')} <select value={sheet.id} onChange={(event) => (index ? setRight : setLeft)(event.target.value)}>
          {sheets.map((option) => <option key={option.id} value={option.id} disabled={option === other}>{option.name}</option>)}
        </select></label>
        <p>{t('compareMetrics', metrics.credits, metrics.days, metrics.longestGap)}</p>
        <b>{t('onlyInPlan')}</b>
        {unique.length ? <ul>{unique.map((course) => <li key={courseKey(course)}>{courseName(course, lang)} · {courseKey(course)}</li>)}</ul> : <p>—</p>}
      </section>;
    })}</div>
  </Dialog>;
}
