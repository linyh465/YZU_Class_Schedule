// cloud/credentialRetention.js
// S1：選課機器人帳密的保存期限。到了預定刪除時間（第三階段結束，管理員可在 /admin 調整）後，
// 必須經過最高管理員核准才會刪除；沒有核准就保留並提醒管理員。純函式，方便測試。
//
// 狀態存在 seatControl 的 credentialPurge 欄位：
//   approval: { purgeAt: ISO, by, at }            管理員核准的是「哪一個刪除時間」；時間改了，核准自動失效
//   lastRun:  { purgeAt: ISO|null, executedAt, before, deleted, remaining, by, trigger }
//   remindedFor: ISO                              到期但未核准時，已經提醒過管理員的刪除時間
//   history:  最近幾次的執行結果（新的在前）

export const RETENTION_HISTORY_LIMIT = 10;

const isoOf = (ms) => new Date(ms).toISOString();

/** pending（等待核准）／approved（已核准，到時間自動刪除）／done（這個刪除時間已經執行完畢）。 */
export function retentionStatus(state, purgeAtMs) {
  const iso = isoOf(purgeAtMs);
  if (state?.lastRun?.purgeAt === iso && !(state.lastRun.remaining > 0)) return 'done';
  if (state?.approval?.purgeAt === iso) return 'approved';
  return 'pending';
}

/**
 * 排程每一輪要做什麼：
 * wait（還沒到時間）、purge（已核准且到時間）、remind（到時間但未核准，提醒一次）、hold（已提醒，繼續保留）、none（已完成）。
 */
export function retentionDecision(state, purgeAtMs, nowMs) {
  const status = retentionStatus(state, purgeAtMs);
  if (status === 'done') return { action: 'none', status };
  if (nowMs < purgeAtMs) return { action: 'wait', status };
  if (status === 'approved') return { action: 'purge', status };
  return { action: state?.remindedFor === isoOf(purgeAtMs) ? 'hold' : 'remind', status };
}

/** 管理員核准：只能核准目前畫面上看到的刪除時間，避免時間被改過卻沿用舊的核准。 */
export function approveRetention(state, purgeAtMs, requestedIso, by, now) {
  const iso = isoOf(purgeAtMs);
  if (requestedIso !== iso) {
    const error = new Error('刪除時間已變更，請重新整理後再核准。');
    error.code = 'retention/stale';
    throw error;
  }
  return { ...state, approval: { purgeAt: iso, by, at: now.toISOString() } };
}

export function revokeRetention(state) {
  const { approval: _approval, ...rest } = state || {};
  return rest;
}

/** 記錄一次刪除的結果。manual（管理員按「立即刪除」）且還沒到預定時間時，不算完成這一期的排程刪除。 */
export function recordRetentionRun(state, run, purgeAtMs, nowMs) {
  const scheduled = run.trigger === 'scheduled' || nowMs >= purgeAtMs;
  const entry = {
    purgeAt: scheduled ? isoOf(purgeAtMs) : null,
    executedAt: new Date(nowMs).toISOString(),
    before: run.before,
    deleted: run.deleted,
    remaining: run.remaining,
    by: run.by || null,
    trigger: run.trigger,
  };
  return { ...state, lastRun: entry, history: [entry, ...(state?.history || [])].slice(0, RETENTION_HISTORY_LIMIT) };
}

/** 給管理員看的摘要。 */
export function retentionSummary(state, purgeAtMs, nowMs, counts) {
  const status = retentionStatus(state, purgeAtMs);
  const due = nowMs >= purgeAtMs;
  return {
    purgeAt: isoOf(purgeAtMs),
    status,
    due,
    approval: state?.approval?.purgeAt === isoOf(purgeAtMs) ? state.approval : null,
    stored: counts.stored,
    byKey: counts.byKey,
    currentKey: counts.currentKey,
    needsRotation: counts.needsRotation,
    oldestSavedAt: counts.oldestSavedAt,
    newestSavedAt: counts.newestSavedAt,
    // 這一期的刪除會刪掉當下所有保存的帳密（過了刪除時間就不再接受新的帳密），所以刪除後預計剩 0 份。
    willDelete: status === 'done' ? 0 : counts.stored,
    remainingAfter: status === 'done' ? counts.stored : 0,
    acceptingNew: !due,
    lastRun: state?.lastRun || null,
    history: state?.history || [],
  };
}

/** 使用者看得到的保存期限。 */
export function retentionForUser(state, purgeAtMs) {
  const status = retentionStatus(state, purgeAtMs);
  return { purgeAt: isoOf(purgeAtMs), approved: status === 'approved', done: status === 'done' };
}
