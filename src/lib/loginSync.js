// src/lib/loginSync.js
// 登入時「這台裝置的課表（未登入時排的）」與「雲端課表」怎麼處理。純函式＋本機記錄，方便測試。
//   - 只有本機有資料（雲端空白或第一次登入）：直接用本機覆蓋雲端。
//   - 只有雲端有資料：用雲端。
//   - 兩邊都空白：同步空白。
//   - 兩邊都有：讓使用者選「本機合併成新工作表」「雲端覆蓋」「本機覆蓋」。
// 處理過的本機資料記下指紋；之後本機沒有再改動就不再詢問（只用雲端）。
import { hasSavedSchedules, mergeWorkspaceBackup } from './workspaceBackup.js';
import { isPortalSheet } from '../../shared/portalSchedule.js';

const HANDLED_KEY = 'yzu_new001_guest_handled_v1';

/** 課表內容的指紋（只看工作表名稱與課程，不看時間戳）。 */
export function workspaceFingerprint(state) {
  const parts = Object.entries(state?.workspaces || {}).sort(([a], [b]) => a.localeCompare(b))
    .map(([term, workspace]) => `${term}:${(workspace.sheets || []).map((sheet) => `${sheet.name}=${(sheet.courses || []).map((course) => course.id || '').sort().join(',')}`).join(';')}`);
  const text = parts.join('|');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) | 0;
  return `${text.length}-${(hash >>> 0).toString(36)}`;
}

/** 工作表與課程數（對話框顯示用）。 */
export function workspaceSummary(state) {
  let sheets = 0;
  let courses = 0;
  for (const workspace of Object.values(state?.workspaces || {})) {
    for (const sheet of workspace.sheets || []) {
      if (isPortalSheet(sheet)) continue;
      if ((sheet.courses || []).length || sheet.name !== '主要課表') sheets += 1;
      courses += (sheet.courses || []).length;
    }
  }
  return { sheets, courses };
}

/**
 * 該怎麼做：'none'（兩邊都空白）、'cloud'（用雲端）、'upload'（本機覆蓋雲端，不用詢問）、'ask'（讓使用者選）。
 * handledFingerprint：之前處理過的本機資料指紋；本機沒變就不再詢問。
 */
export function loginSyncPlan(cloudState, localState, handledFingerprint = '') {
  const cloudHas = Boolean(cloudState) && hasSavedSchedules(cloudState);
  const localHas = Boolean(localState) && hasSavedSchedules(localState);
  if (!cloudHas && !localHas) return 'none';
  if (!localHas) return 'cloud';
  if (handledFingerprint && handledFingerprint === workspaceFingerprint(localState)) return 'cloud';
  if (!cloudHas) return 'upload';
  return 'ask';
}

/** 本機合併成新的工作表：本機的 Portal 課表不併入（雲端已經有該學期的 Portal 課表時）。 */
export function mergeLocalIntoCloud(cloudState, localState) {
  const workspaces = {};
  for (const [term, workspace] of Object.entries(localState?.workspaces || {})) {
    // 讀回的課表經過驗證後不保留 source 欄位，用固定的 Portal 工作表 id 判斷（isPortalSheet）。
    const cloudHasPortal = (cloudState?.workspaces?.[term]?.sheets || []).some(isPortalSheet);
    workspaces[term] = { ...workspace, sheets: (workspace.sheets || []).filter((sheet) => !(cloudHasPortal && isPortalSheet(sheet))) };
  }
  return mergeWorkspaceBackup(cloudState, { ...localState, workspaces });
}

export function readHandled(uid, storage = globalThis.localStorage) {
  try { return JSON.parse(storage.getItem(HANDLED_KEY) || '{}')?.[uid] || ''; } catch { return ''; }
}

export function writeHandled(uid, localState, storage = globalThis.localStorage) {
  try {
    const all = JSON.parse(storage.getItem(HANDLED_KEY) || '{}') || {};
    storage.setItem(HANDLED_KEY, JSON.stringify({ ...all, [uid]: workspaceFingerprint(localState) }));
  } catch { /* 只影響本機 */ }
}
