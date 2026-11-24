// src/components/AdminReviews.jsx
// 管理員「評論審核」：列出所有課程評價（courseRatings/{課號}/votes/{uid}），可以搜尋、只看有文字評論的，並刪除不當的評價。
// 使用者在課程詳細裡看不到評價者是誰；這裡顯示登入過的 email 方便管理員判斷。
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collectionGroup, deleteDoc, getDocs, limit, query } from 'firebase/firestore';
import { MessageSquare, RefreshCw, Search, Trash2 } from 'lucide-react';
import { formatTime } from './AdminPolling.jsx';

const TAG_LABEL = { interesting: '有趣', practical: '實用', gradingFair: '給分公道', loadLight: '作業少', loadHeavy: '作業多', attendance: '常點名' };
const MAX_REVIEWS = 1000;

export function ReviewsPanel({ db, users = [] }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [needle, setNeedle] = useState('');
  const [textOnly, setTextOnly] = useState(true);
  const [busy, setBusy] = useState('');
  const emailByUid = useMemo(() => new Map(users.map((user) => [user.uid || user.id, user.email])), [users]);

  const load = useCallback(async () => {
    setError('');
    try {
      const snap = await getDocs(query(collectionGroup(db, 'votes'), limit(MAX_REVIEWS)));
      setItems(snap.docs.map((doc) => {
        const data = doc.data();
        return {
          ref: doc.ref,
          id: `${doc.ref.parent.parent?.id}/${doc.id}`,
          courseId: doc.ref.parent.parent?.id || '',
          uid: doc.id,
          score: Number(data.score) || 0,
          tags: Array.isArray(data.tags) ? data.tags : [],
          custom: Array.isArray(data.custom) ? data.custom : [],
          comment: String(data.comment || ''),
          updatedAt: data.updatedAt?.toDate?.() || null,
        };
      }).sort((a, b) => (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0)));
    } catch (e) {
      setError(e?.code === 'permission-denied' ? '讀取失敗：請先部署新的 firestore.rules（評論審核需要 collection group 讀取權限）。' : `讀取失敗：${e?.message || '未知錯誤'}`);
      setItems([]);
    }
  }, [db]);
  useEffect(() => { load(); }, [load]);

  const shown = (items || []).filter((item) => (!textOnly || item.comment || item.custom.length)
    && (!needle.trim() || `${item.courseId} ${item.comment} ${item.custom.join(' ')} ${emailByUid.get(item.uid) || ''}`.toLowerCase().includes(needle.trim().toLowerCase())));
  const remove = async (item) => {
    if (!window.confirm(`刪除 ${item.courseId.replace('_', ' ')} 的這則評價？刪除後無法復原。`)) return;
    setBusy(item.id);
    try { await deleteDoc(item.ref); setItems((list) => list.filter((entry) => entry.id !== item.id)); } catch (e) { setError(`刪除失敗：${e?.message || '未知錯誤'}`); } finally { setBusy(''); }
  };

  return (
    <div className="admin-catalog">
      <section className="admin-card">
        <div className="admin-card-head">
          <span className="avatar" aria-hidden="true"><MessageSquare size={17} /></span>
          <div className="admin-who">
            <div className="admin-name">評論審核・{items ? `${items.length} 則評價` : '讀取中'}</div>
            <div className="note">使用者在課程詳細看不到評價者；這裡依時間列出全部評價（最多 {MAX_REVIEWS} 則），可以刪除不當的評論。課程詳細裡管理員也能直接刪除。</div>
          </div>
        </div>
        <div className="admin-row-actions">
          <div className="search admin-filter">
            <Search size={15} aria-hidden="true" />
            <input className="field" aria-label="搜尋課號、評論或 email" placeholder="搜尋課號、評論或 email" value={needle} onChange={(event) => setNeedle(event.target.value)} />
          </div>
          <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={textOnly} onChange={(event) => setTextOnly(event.target.checked)} />
            <span className="note" style={{ margin: 0 }}>只看有文字評論或自訂標籤的</span>
          </label>
          <button type="button" className="btn" onClick={load}><RefreshCw size={14} />重新整理</button>
        </div>
        {error && <div className="alert" role="alert">{error}</div>}
      </section>
      {!items ? <p className="muted" role="status">讀取中…</p> : !shown.length ? <p className="note">沒有符合的評價。</p> : (
        <ul className="admin-list">
          {shown.map((item) => (
            <li key={item.id} className="admin-card">
              <div className="admin-card-head">
                <div className="admin-who">
                  <div className="admin-name"><span className="mono">{item.courseId.replace('_', ' ')}</span>　{'★'.repeat(item.score)}{'☆'.repeat(Math.max(0, 5 - item.score))}</div>
                  <div className="note">{emailByUid.get(item.uid) || `uid ${item.uid.slice(0, 8)}…`}・{formatTime(item.updatedAt)}</div>
                </div>
                <button type="button" className="btn danger" disabled={busy === item.id} onClick={() => remove(item)}><Trash2 size={14} />刪除</button>
              </div>
              {(item.tags.length > 0 || item.custom.length > 0) && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {item.tags.map((tag) => <span key={tag} className="chip">{TAG_LABEL[tag] || tag}</span>)}
                  {item.custom.map((tag) => <span key={tag} className="chip" style={{ borderStyle: 'dashed' }}>{tag}</span>)}
                </div>
              )}
              {item.comment && <p style={{ margin: 0, whiteSpace: 'pre-line', lineHeight: 1.7 }}>{item.comment}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
