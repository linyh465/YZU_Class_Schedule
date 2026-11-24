// src/new001/inbox.js
// 站內通知（右上角鈴鐺）：讀 inbox/{uid}/items（伺服器寫入），本人可以標為已讀、刪除（移到「我的 → 通知記錄」）、
// 從記錄還原或永久刪除。只在登入時即時監聽最新 150 則。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, deleteDoc, doc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';

const MAX_ITEMS = 150;

const toDate = (value) => (value?.toDate ? value.toDate() : value ? new Date(value) : null);

/** Firestore 文件轉成畫面用的通知。 */
export function toInboxItem(id, data) {
  return {
    id,
    kind: String(data?.kind || 'info'),
    title: String(data?.title || ''),
    body: String(data?.body || ''),
    url: String(data?.url || ''),
    level: ['ok', 'warn'].includes(data?.level) ? data.level : 'info',
    read: data?.read === true,
    deleted: data?.deleted === true,
    createdAt: toDate(data?.createdAt),
    deletedAt: toDate(data?.deletedAt),
  };
}

/** 分成鈴鐺裡的通知與「通知記錄」（已刪除），並算出未讀數。 */
export function splitInbox(items) {
  const active = items.filter((item) => !item.deleted);
  const history = items.filter((item) => item.deleted)
    .sort((a, b) => (b.deletedAt?.getTime() || 0) - (a.deletedAt?.getTime() || 0));
  return { active, history, unread: active.filter((item) => !item.read).length };
}

export function useInbox({ user, db, onArrive = null }) {
  const [items, setItems] = useState([]);
  const [ready, setReady] = useState(false);
  const seen = useRef(null);
  const arrive = useRef(onArrive);
  arrive.current = onArrive;

  useEffect(() => {
    seen.current = null;
    if (!user || !db) { setItems([]); setReady(false); return undefined; }
    const source = query(collection(db, 'inbox', user.uid, 'items'), orderBy('createdAt', 'desc'), limit(MAX_ITEMS));
    return onSnapshot(source, (snap) => {
      const list = snap.docs.map((item) => toInboxItem(item.id, item.data()));
      // 頁面開著時收到新的通知：交給呼叫端（顯示提示）；第一次載入的不算。
      if (seen.current) {
        const fresh = list.filter((item) => !seen.current.has(item.id) && !item.read && !item.deleted);
        if (fresh.length) arrive.current?.(fresh);
      }
      seen.current = new Set(list.map((item) => item.id));
      setItems(list);
      setReady(true);
    }, () => setReady(true));
  }, [user, db]);

  const ref = useCallback((id) => doc(db, 'inbox', user.uid, 'items', id), [db, user]);
  const markRead = useCallback((id) => updateDoc(ref(id), { read: true }), [ref]);
  const markUnread = useCallback((id) => updateDoc(ref(id), { read: false }), [ref]);
  const remove = useCallback((id) => updateDoc(ref(id), { read: true, deleted: true, deletedAt: serverTimestamp() }), [ref]);
  const restore = useCallback((id) => updateDoc(ref(id), { deleted: false, deletedAt: null }), [ref]);
  const purge = useCallback((id) => deleteDoc(ref(id)), [ref]);

  const { active, history, unread } = useMemo(() => splitInbox(items), [items]);

  /** 一次寫入多筆（Firestore 批次最多 500 筆）。 */
  const batchAll = useCallback(async (list, apply) => {
    for (let index = 0; index < list.length; index += 400) {
      const batch = writeBatch(db);
      for (const item of list.slice(index, index + 400)) apply(batch, ref(item.id));
      await batch.commit();
    }
  }, [db, ref]);
  const markAllRead = useCallback(() => batchAll(active.filter((item) => !item.read), (batch, target) => batch.update(target, { read: true })), [active, batchAll]);
  const removeAllRead = useCallback(() => batchAll(active.filter((item) => item.read), (batch, target) => batch.update(target, { deleted: true, deletedAt: serverTimestamp() })), [active, batchAll]);
  const purgeHistory = useCallback(() => batchAll(history, (batch, target) => batch.delete(target)), [history, batchAll]);

  return { enabled: Boolean(user && db), ready, active, history, unread, markRead, markUnread, remove, restore, purge, markAllRead, removeAllRead, purgeHistory };
}
