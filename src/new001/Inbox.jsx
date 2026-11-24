// src/new001/Inbox.jsx
// 右上角鈴鐺的通知中心（站內通知＋網站公告）與「我的 → 通知記錄」（刪除的通知，可還原或永久刪除）。
import React, { useState } from 'react';
import { Archive, Check, CheckCheck, ExternalLink, History, Megaphone, RotateCcw, Trash2 } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { announcementId, linkifyAnnouncement } from '../lib/siteConfig.js';
import { errorMessage, useI18n } from './i18n.js';

function when(date, lang) {
  if (!date) return '';
  const locale = lang === 'en' ? 'en-US' : 'zh-TW';
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return lang === 'en' ? 'just now' : '剛剛';
  if (diff < 3_600_000) return lang === 'en' ? `${Math.floor(diff / 60_000)} min ago` : `${Math.floor(diff / 60_000)} 分鐘前`;
  if (diff < 86_400_000) return lang === 'en' ? `${Math.floor(diff / 3_600_000)} h ago` : `${Math.floor(diff / 3_600_000)} 小時前`;
  return date.toLocaleString(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** 通知的連結：本站路徑在同一頁開，學校網址開新分頁。 */
function InboxLink({ url, onOpen }) {
  const { t } = useI18n();
  if (!url) return null;
  const external = /^https:/.test(url);
  return (
    <a className="btn ghost sm" href={url} onClick={onOpen} {...(external ? { target: '_blank', rel: 'noreferrer noopener' } : {})}>
      <ExternalLink size={13} />{t('inboxOpen')}
    </a>
  );
}

function InboxRow({ item, inbox, onError }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const run = (task) => task().catch((error) => onError(error));
  return (
    <li className={`inbox-row ${item.read ? '' : 'unread'} ${item.level}`}>
      <button type="button" className="inbox-main" aria-expanded={open}
        onClick={() => { setOpen(!open); if (!item.read) run(() => inbox.markRead(item.id)); }}>
        <span className="inbox-dot" aria-hidden="true" />
        <span className="inbox-text">
          <span className="inbox-title">{item.title}</span>
          <span className={`inbox-body ${open ? 'open' : ''}`}>{item.body}</span>
          <span className="inbox-when">{when(item.createdAt, lang)}{item.read ? '' : ` · ${t('inboxUnread')}`}</span>
        </span>
      </button>
      <div className="inbox-actions">
        <InboxLink url={item.url} onOpen={() => { if (!item.read) run(() => inbox.markRead(item.id)); }} />
        {item.read
          ? <button type="button" className="btn ghost sm icon" aria-label={t('inboxMarkUnread')} title={t('inboxMarkUnread')} onClick={() => run(() => inbox.markUnread(item.id))}><Archive size={14} /></button>
          : <button type="button" className="btn ghost sm icon" aria-label={t('inboxMarkRead')} title={t('inboxMarkRead')} onClick={() => run(() => inbox.markRead(item.id))}><Check size={14} /></button>}
        <button type="button" className="btn ghost sm icon danger" aria-label={t('inboxDelete')} title={t('inboxDelete')} onClick={() => run(() => inbox.remove(item.id))}><Trash2 size={14} /></button>
      </div>
    </li>
  );
}

/** 鈴鐺：通知（未讀在前）與公告兩個分頁。 */
export function NoticeCenter({ inbox, notices, hiddenNotices, saveHiddenNotices, signedIn, onSignIn, onHistory, onSettings, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const [tab, setTab] = useState(inbox.enabled || !notices.length ? 'inbox' : 'notices');
  const onError = (error) => toast(errorMessage(error, lang), 'error');
  const tucked = notices.filter((item) => hiddenNotices.includes(announcementId(item))).length;
  const list = [...inbox.active].sort((a, b) => Number(a.read) - Number(b.read) || (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
  return (
    <Dialog label={t('inboxTitle')} onClose={onClose}>
      <DialogHead kicker={t('inboxKicker')} title={t('inboxTitle')} sub={inbox.enabled ? t('inboxSub', inbox.unread) : t('inboxSignedOut')} onClose={onClose} />
      <div className="seg inbox-tabs" role="tablist" aria-label={t('inboxTitle')}>
        <button type="button" role="tab" aria-selected={tab === 'inbox'} aria-pressed={tab === 'inbox'} onClick={() => setTab('inbox')}>
          {t('inboxTabInbox')}{inbox.unread ? <span className="bell-badge static">{inbox.unread}</span> : null}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'notices'} aria-pressed={tab === 'notices'} onClick={() => setTab('notices')}>
          <Megaphone size={13} aria-hidden="true" />{t('inboxTabNotices')}{notices.length ? ` ${notices.length}` : ''}
        </button>
      </div>

      {tab === 'inbox' && (
        !signedIn ? (
          <div className="inbox-empty">
            <p className="note">{t('inboxNeedSignIn')}</p>
            {onSignIn && <button type="button" className="btn primary" onClick={onSignIn}>{t('signInGoogle')}</button>}
          </div>
        ) : (
          <>
            <div className="inbox-toolbar">
              <button type="button" className="btn sm" disabled={!inbox.unread} onClick={() => inbox.markAllRead().then(() => toast(t('inboxAllRead'))).catch(onError)}><CheckCheck size={14} />{t('inboxMarkAll')}</button>
              <button type="button" className="btn sm" disabled={!inbox.active.some((item) => item.read)} onClick={() => inbox.removeAllRead().then(() => toast(t('inboxReadCleared'))).catch(onError)}><Trash2 size={14} />{t('inboxClearRead')}</button>
              <span className="spacer" />
              <button type="button" className="btn ghost sm" onClick={onHistory}><History size={14} />{t('inboxHistory')}</button>
              {onSettings && <button type="button" className="btn ghost sm" onClick={onSettings}>{t('notifyItem')}</button>}
            </div>
            {!inbox.ready ? <div className="skeleton" style={{ height: 90 }} /> : !list.length ? (
              <div className="inbox-empty"><p className="note">{t('inboxEmpty')}</p></div>
            ) : (
              <ul className="inbox-list">
                {list.map((item) => <InboxRow key={item.id} item={item} inbox={inbox} onError={onError} />)}
              </ul>
            )}
          </>
        )
      )}

      {tab === 'notices' && (
        !notices.length ? <div className="inbox-empty"><p className="note">{t('inboxNoNotices')}</p></div> : (
          <>
            <p className="note" style={{ marginTop: 0 }}>{t('noticeSub')}</p>
            <div className="list">
              {notices.map((item) => {
                const id = announcementId(item);
                const hidden = hiddenNotices.includes(id);
                return (
                  <div key={id} className={`banner announce ${item.level === 'warn' ? '' : 'info'}`} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <span style={{ whiteSpace: 'pre-line', flex: 1 }}>
                      {linkifyAnnouncement(item.text).map((part, index) => (part.href
                        ? <a key={index} href={part.href} target="_blank" rel="noreferrer noopener">{part.text}</a>
                        : <React.Fragment key={index}>{part.text}</React.Fragment>))}
                    </span>
                    {hidden
                      ? <button type="button" className="btn sm" onClick={() => saveHiddenNotices(hiddenNotices.filter((value) => value !== id))}>{t('noticePin')}</button>
                      : <span className="note">{t('noticeShown')}</span>}
                  </div>
                );
              })}
            </div>
            {tucked > 0 && (
              <div className="actions">
                <button type="button" className="btn" onClick={() => saveHiddenNotices(hiddenNotices.filter((value) => !notices.some((item) => announcementId(item) === value)))}>{t('noticePinAll')}</button>
              </div>
            )}
          </>
        )
      )}
    </Dialog>
  );
}

/** 「我的 → 通知記錄」：刪除的通知保留在這裡（120 天後自動清除），可以還原或永久刪除。 */
export function InboxHistoryDialog({ inbox, onClose }) {
  const toast = useToast();
  const { t, lang } = useI18n();
  const onError = (error) => toast(errorMessage(error, lang), 'error');
  return (
    <Dialog label={t('inboxHistory')} onClose={onClose}>
      <DialogHead kicker={t('inboxKicker')} title={t('inboxHistory')} sub={t('inboxHistorySub', inbox.history.length)} onClose={onClose} />
      {!inbox.ready ? <div className="skeleton" style={{ height: 90 }} /> : !inbox.history.length ? (
        <div className="inbox-empty"><p className="note">{t('inboxHistoryEmpty')}</p></div>
      ) : (
        <>
          <ul className="inbox-list history">
            {inbox.history.map((item) => (
              <li key={item.id} className={`inbox-row read ${item.level}`}>
                <div className="inbox-main static">
                  <span className="inbox-text">
                    <span className="inbox-title">{item.title}</span>
                    <span className="inbox-body open">{item.body}</span>
                    <span className="inbox-when">{t('inboxDeletedAt', when(item.createdAt, lang), when(item.deletedAt, lang))}</span>
                  </span>
                </div>
                <div className="inbox-actions">
                  <button type="button" className="btn ghost sm" onClick={() => inbox.restore(item.id).then(() => toast(t('inboxRestored'))).catch(onError)}><RotateCcw size={13} />{t('inboxRestore')}</button>
                  <button type="button" className="btn ghost sm icon danger" aria-label={t('inboxPurge')} title={t('inboxPurge')}
                    onClick={() => inbox.purge(item.id).catch(onError)}><Trash2 size={14} /></button>
                </div>
              </li>
            ))}
          </ul>
          <div className="actions">
            <button type="button" className="btn danger" onClick={() => {
              if (window.confirm(t('inboxPurgeAllConfirm', inbox.history.length))) inbox.purgeHistory().then(() => toast(t('inboxPurged'))).catch(onError);
            }}><Trash2 size={14} />{t('inboxPurgeAll')}</button>
          </div>
        </>
      )}
    </Dialog>
  );
}
