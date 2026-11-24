// src/manual/manualConfig.js
// 使用說明書的開放設定 siteConfig/manual：{ enabled, notes: [筆記代碼] }。任何人可讀，只有最高管理員可寫（firestore.rules）。
import { useEffect, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';

export const MAX_MANUAL_NOTES = 300;
const ref = (db) => doc(db, 'siteConfig', 'manual');

export function normalizeManualConfig(data) {
  const notes = Array.isArray(data?.notes) ? data.notes.filter((id) => typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id)) : [];
  return { enabled: data?.enabled === true, notes: [...new Set(notes)].slice(0, MAX_MANUAL_NOTES) };
}

/** 即時讀取開放設定；讀不到時視為未開放。 */
export function useManualConfig(db) {
  const [state, setState] = useState({ config: normalizeManualConfig(null), loaded: false });
  useEffect(() => {
    if (!db) { setState({ config: normalizeManualConfig(null), loaded: true }); return undefined; }
    return onSnapshot(ref(db), (snap) => setState({ config: normalizeManualConfig(snap.exists() ? snap.data() : null), loaded: true }),
      () => setState({ config: normalizeManualConfig(null), loaded: true }));
  }, [db]);
  return state;
}

export async function saveManualConfig(db, config, adminEmail) {
  const clean = normalizeManualConfig(config);
  await setDoc(ref(db), { enabled: clean.enabled, notes: clean.notes, updatedAt: serverTimestamp(), updatedBy: String(adminEmail || '').trim().toLowerCase() });
}
