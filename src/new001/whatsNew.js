// src/new001/whatsNew.js
// 「本版新功能」（1.9.0）：建置時從 CHANGELOG.md 整理的更新說明（VITE_WHATS_NEW），
// 以及「這台裝置看過哪一版」的判斷。純邏輯，方便測試。

import { useCallback, useEffect, useMemo, useState } from 'react';
import { appRelease } from '../lib/appVersion.js';

export const WHATS_NEW_SEEN_KEY = 'yzu_new001_whats_new_seen';

/** 建置時放進來的更新說明：[{ version, date, title, zh: [], en: [] }]，新的在前。 */
export function bundledWhatsNew(env = import.meta.env) {
  try {
    const list = JSON.parse(String(env?.VITE_WHATS_NEW || '[]'));
    return Array.isArray(list) ? list.filter((item) => item && /^\d+\.\d+\.\d+$/.test(item.version)) : [];
  } catch {
    return [];
  }
}

/** 比較版本號：a 比 b 新回傳正數。 */
export function compareVersions(a, b) {
  const pa = String(a || '0.0.0').split('.').map((part) => Number.parseInt(part, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < 3; index += 1) if (pa[index] !== pb[index]) return pa[index] - pb[index];
  return 0;
}

/**
 * 要顯示的更新說明：看過的版本（seen）之後、到目前版本（release）為止的版本。
 * seen 沒有（第一次有這個功能）時只顯示目前這一版。release 沒有說明時不顯示。
 */
export function unseenEntries(entries, release, seen) {
  if (!release || !entries.some((entry) => entry.version === release)) return [];
  return entries.filter((entry) => compareVersions(entry.version, release) <= 0
    && (seen ? compareVersions(entry.version, seen) > 0 : entry.version === release));
}

/** active：歡迎頁已經看過（第一次來的人不跳出，直接記成看過）。回傳 { open, entries, show, close, available }。 */
export function useWhatsNew(active) {
  const all = useMemo(() => bundledWhatsNew(), []);
  const release = String(appRelease || '').replace(/^v/i, '');
  const [state, setState] = useState({ open: false, entries: [] });
  useEffect(() => {
    if (!release) return;
    let seen = null;
    try { seen = localStorage.getItem(WHATS_NEW_SEEN_KEY); } catch { return; }
    if (!active) {
      // 第一次來的人：不跳出更新說明，直接記成看過。
      if (!seen) { try { localStorage.setItem(WHATS_NEW_SEEN_KEY, release); } catch { /* 只影響提醒 */ } }
      return;
    }
    if (seen === release) return;
    const entries = unseenEntries(all, release, seen);
    if (entries.length) setState({ open: true, entries });
    else { try { localStorage.setItem(WHATS_NEW_SEEN_KEY, release); } catch { /* 只影響提醒 */ } }
  }, [active, all, release]);
  const close = useCallback(() => {
    setState((previous) => ({ ...previous, open: false }));
    try { if (release) localStorage.setItem(WHATS_NEW_SEEN_KEY, release); } catch { /* 只影響提醒 */ }
  }, [release]);
  const show = useCallback(() => setState({ open: true, entries: all }), [all]);
  return { ...state, show, close, available: all.length > 0 };
}

