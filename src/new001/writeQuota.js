// src/new001/writeQuota.js
// S2：建立分享邀請與短網址的頻率限制（每個帳號每小時 WRITE_QUOTA 次）。
// 規則（firestore.rules 的 quotaChargedFor）要求：建立文件的同一個 transaction 裡更新 writeQuotas/{uid}，
// lastAt = 伺服器時間、lastId = 「種類:文件代號」。這裡負責算出下一個配額狀態並一起寫入。
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';

export const WRITE_QUOTA = 30;
export const QUOTA_WINDOW_MS = 60 * 60_000;

export class QuotaError extends Error {
  constructor(code, retryAt = null) {
    super(code);
    this.code = code;
    this.retryAt = retryAt;
  }
}

const millis = (value) => (value?.toMillis ? value.toMillis() : value instanceof Date ? value.getTime() : Number(value) || 0);

/**
 * 依目前的配額文件與時間算出下一步：fresh（開新的一小時）或在同一小時內加一。
 * flip：伺服器與裝置時間有落差、第一次被規則拒絕時，改用另一種判斷重試一次。
 */
export function nextQuota(current, nowMs, { flip = false } = {}) {
  if (!current) return { fresh: true, count: 1 };
  const start = millis(current.windowStart);
  let expired = nowMs - start >= QUOTA_WINDOW_MS;
  if (flip) expired = !expired;
  if (expired) return { fresh: true, count: 1 };
  const count = (Number(current.count) || 0) + 1;
  if (count > WRITE_QUOTA) throw new QuotaError('quota/exceeded', new Date(start + QUOTA_WINDOW_MS));
  return { fresh: false, count };
}

/** 在同一個 transaction 中建立 ref 並扣一次配額。kind：invite 或 short。 */
export async function createWithQuota(db, uid, ref, data, kind) {
  const quotaRef = doc(db, 'writeQuotas', uid);
  const attempt = (flip) => runTransaction(db, async (tx) => {
    const snap = await tx.get(quotaRef);
    const current = snap.exists() ? snap.data() : null;
    const plan = nextQuota(current, Date.now(), { flip });
    tx.set(quotaRef, {
      windowStart: plan.fresh ? serverTimestamp() : current.windowStart,
      count: plan.count,
      lastAt: serverTimestamp(),
      lastId: `${kind}:${ref.id}`,
    });
    tx.set(ref, data);
  });
  try {
    await attempt(false);
  } catch (error) {
    // 裝置時間與伺服器差太多、剛好跨過一小時：換另一種判斷再試一次。
    if (error?.code !== 'permission-denied') throw error;
    try { await attempt(true); } catch (retryError) {
      if (retryError instanceof QuotaError) throw retryError;
      throw error;
    }
  }
}
