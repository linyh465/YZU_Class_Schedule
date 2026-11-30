// src/lib/publishedRegistration.js
// FEATURE-001：讀取管理員審核發布的選課時程與規則（Firestore registrationPublished/{學期}，任何人可讀），
// 驗證格式後覆蓋程式內建的資料；沒有發布版本、讀取失敗或格式不符時沿用內建資料。
import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { normalizeRegistration, TERM_RE } from '../../shared/registrationSchema.js';
import { onRegistrationChange, setPublishedRegistration } from '../../shared/registrationInfo.js';
import { getScheduleFirebase } from './firebaseSchedule.js';

const termKeyOf = (term) => (term ? `${term.academicYear}-${term.semester}` : '');

/**
 * 即時讀取某學期已發布的版本；回傳一個在資料改變時遞增的數字，讓使用 getRegistrationInfo 的畫面重新繪製。
 */
export function usePublishedRegistration(term) {
  const key = termKeyOf(term);
  const [revision, setRevision] = useState(0);
  useEffect(() => onRegistrationChange(() => setRevision((value) => value + 1)), []);
  useEffect(() => {
    if (!TERM_RE.test(key)) return undefined;
    const db = getScheduleFirebase()?.db;
    if (!db) return undefined;
    return onSnapshot(doc(db, 'registrationPublished', key), (snap) => {
      if (!snap.exists()) { setPublishedRegistration(key, null); return; }
      const data = snap.data();
      try {
        setPublishedRegistration(key, normalizeRegistration(data.data), { version: data.version, publishedAt: data.publishedAt?.toDate?.().toISOString?.() || null });
      } catch {
        // 格式不符（理論上伺服器發布前已驗證）：沿用內建資料，不讓畫面壞掉。
        setPublishedRegistration(key, null);
      }
    }, () => {});
  }, [key]);
  return revision;
}
