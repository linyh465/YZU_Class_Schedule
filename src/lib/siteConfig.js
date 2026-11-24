// src/lib/siteConfig.js
// 讀寫全站設定 siteConfig/public（公告、維護模式、功能開關）。任何人可讀，只有最高管理員可寫（見 firestore.rules）。
import { useEffect, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { DEFAULT_SITE_CONFIG, MAX_ANNOUNCEMENT, MAX_MAINTENANCE_MESSAGE, SITE_FLAGS, normalizeSiteConfig } from '../../shared/siteConfig.js';
import { getScheduleFirebase } from './firebaseSchedule.js';

export * from '../../shared/siteConfig.js';

const ref = (db) => doc(db, 'siteConfig', 'public');
const toTimestamp = (ms) => (ms ? Timestamp.fromMillis(ms) : null);

/** 即時讀取全站設定；離線、未設定 Firebase 或讀取失敗時回傳預設值（全部開放、沒有公告）。 */
export function useSiteConfig(dbOverride = null) {
  const [config, setConfig] = useState(() => normalizeSiteConfig(DEFAULT_SITE_CONFIG));
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const db = dbOverride || getScheduleFirebase()?.db;
    if (!db) { setLoaded(true); return undefined; }
    return onSnapshot(ref(db), (snap) => {
      setConfig(normalizeSiteConfig(snap.exists() ? snap.data() : null));
      setLoaded(true);
    }, () => setLoaded(true));
  }, [dbOverride]);
  return { config, loaded };
}

/** 將管理員表單整理成 rules 接受的文件。 */
export function buildSiteConfigDocument(config, adminEmail) {
  const clean = normalizeSiteConfig(config);
  for (const item of config?.announcements || []) {
    if (String(item?.text || '').length > MAX_ANNOUNCEMENT) throw new Error(`公告最多 ${MAX_ANNOUNCEMENT} 字。`);
  }
  if (clean.announcements.some((item) => item.active && !item.text)) throw new Error('開啟的公告不能沒有內容。');
  if (clean.announcements.some((item) => item.start && item.end && item.start >= item.end)) throw new Error('公告的開始時間必須早於結束時間。');
  if (String(config?.maintenance?.message || '').length > MAX_MAINTENANCE_MESSAGE) throw new Error(`維護訊息最多 ${MAX_MAINTENANCE_MESSAGE} 字。`);
  return {
    announcements: clean.announcements.map((item) => ({ ...item, start: toTimestamp(item.start), end: toTimestamp(item.end) })),
    maintenance: { ...clean.maintenance, until: toTimestamp(clean.maintenance.until) },
    flags: Object.fromEntries(SITE_FLAGS.map(({ key }) => [key, clean.flags[key]])),
    updatedBy: String(adminEmail || '').trim().toLowerCase(),
  };
}

export async function saveSiteConfig(db, config, adminEmail) {
  await setDoc(ref(db), { ...buildSiteConfigDocument(config, adminEmail), updatedAt: serverTimestamp() });
}
