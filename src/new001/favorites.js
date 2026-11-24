// src/new001/favorites.js
// F6：課程收藏（星號）。依學期存在這台裝置；同一頁的所有元件即時同步。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { termKey } from '../lib/termScheduleStore.js';

const KEY = 'yzu_new001_favorites_v1';
const EVENT = 'yzu-favorites';

function readAll() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
}

export function useFavorites(term) {
  const id = termKey(term);
  const [all, setAll] = useState(readAll);
  useEffect(() => {
    const refresh = () => setAll(readAll());
    window.addEventListener(EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => { window.removeEventListener(EVENT, refresh); window.removeEventListener('storage', refresh); };
  }, []);
  const set = useMemo(() => new Set(all[id] || []), [all, id]);
  const toggle = useCallback((key) => {
    const current = readAll();
    const list = new Set(current[id] || []);
    if (list.has(key)) list.delete(key); else list.add(key);
    current[id] = [...list].slice(0, 300);
    try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* 只影響本機 */ }
    window.dispatchEvent(new Event(EVENT));
    return list.has(key);
  }, [id]);
  return { set, toggle, has: (key) => set.has(key) };
}
