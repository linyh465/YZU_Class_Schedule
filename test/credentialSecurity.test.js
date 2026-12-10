// S1：選課機器人帳密的加密金鑰環（KMS 信封加密、金鑰輪替）與保存期限（到期須經管理員核准才刪除）。
// 不連網、不碰 Firestore；KMS 以假的 decrypt 函式代替。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LEGACY_KEY_ID, keyIdOf, kmsDecrypt, loadKeyring, needsRotation, openJson, sealJson } from '../cloud/seatCrypto.js';
import {
  approveRetention, recordRetentionRun, retentionDecision, retentionForUser, retentionStatus, retentionSummary, revokeRetention,
} from '../cloud/credentialRetention.js';

const LEGACY = Buffer.alloc(32, 1).toString('base64');
const K1 = Buffer.alloc(32, 2);
const K2 = Buffer.alloc(32, 3);
// 假的 KMS：密文就是 "wrapped:" + 金鑰的 base64。
const fakeDecrypt = async (name, ciphertext) => {
  assert.equal(name, 'projects/demo-yzu-class/locations/asia-east1/keyRings/yzu-seats/cryptoKeys/seat-dek');
  return Buffer.from(ciphertext.replace(/^wrapped:/, ''), 'base64');
};
const wrapped = (current, keys) => JSON.stringify({ current, keys: Object.fromEntries(Object.entries(keys).map(([id, k]) => [id, `wrapped:${k.toString('base64')}`])) });
const KMS_ENV = { SEAT_KMS_KEY: 'projects/demo-yzu-class/locations/asia-east1/keyRings/yzu-seats/cryptoKeys/seat-dek' };

describe('S1 金鑰環', () => {
  it('只有舊金鑰時沿用舊格式（沒有前綴），與舊資料相容', async () => {
    const ring = await loadKeyring({ SEAT_COOKIE_KEY: LEGACY });
    assert.equal(ring.current, LEGACY_KEY_ID);
    const sealed = sealJson({ a: 1 }, ring, 'uid-a');
    assert.equal(keyIdOf(sealed), LEGACY_KEY_ID);
    assert.deepEqual(openJson(sealed, Buffer.from(LEGACY, 'base64'), 'uid-a'), { a: 1 });
  });

  it('KMS 包起來的金鑰：新密文帶代號，舊密文仍可解開，並標記需要重新加密', async () => {
    const old = await loadKeyring({ SEAT_COOKIE_KEY: LEGACY });
    const legacySealed = sealJson({ password: 'synthetic' }, old, 'bot-credentials:uid-a');
    const ring = await loadKeyring({ ...KMS_ENV, SEAT_COOKIE_KEY: LEGACY, SEAT_WRAPPED_KEYS: wrapped('k1', { k1: K1 }) }, { decrypt: fakeDecrypt });
    assert.equal(ring.current, 'k1');
    const sealed = sealJson({ password: 'synthetic' }, ring, 'bot-credentials:uid-a');
    assert.match(sealed, /^k1:/);
    assert.deepEqual(openJson(sealed, ring, 'bot-credentials:uid-a'), { password: 'synthetic' });
    assert.deepEqual(openJson(legacySealed, ring, 'bot-credentials:uid-a'), { password: 'synthetic' });
    assert.equal(needsRotation(legacySealed, ring), true);
    assert.equal(needsRotation(sealed, ring), false);
  });

  it('輪替到 k2 後 k1 的密文仍可解開；拿掉金鑰就解不開', async () => {
    const ring1 = await loadKeyring({ ...KMS_ENV, SEAT_WRAPPED_KEYS: wrapped('k1', { k1: K1 }) }, { decrypt: fakeDecrypt });
    const sealed = sealJson({ x: 1 }, ring1, 'uid-a');
    const ring2 = await loadKeyring({ ...KMS_ENV, SEAT_WRAPPED_KEYS: wrapped('k2', { k1: K1, k2: K2 }) }, { decrypt: fakeDecrypt });
    assert.deepEqual(openJson(sealed, ring2, 'uid-a'), { x: 1 });
    assert.equal(needsRotation(sealed, ring2), true);
    const ring3 = await loadKeyring({ ...KMS_ENV, SEAT_WRAPPED_KEYS: wrapped('k2', { k2: K2 }) }, { decrypt: fakeDecrypt });
    assert.throws(() => openJson(sealed, ring3, 'uid-a'), /k1/);
  });

  it('密文綁定使用者，不能搬到別人的文件', async () => {
    const ring = await loadKeyring({ ...KMS_ENV, SEAT_WRAPPED_KEYS: wrapped('k1', { k1: K1 }) }, { decrypt: fakeDecrypt });
    const sealed = sealJson({ x: 1 }, ring, 'bot-credentials:uid-a');
    assert.throws(() => openJson(sealed, ring, 'bot-credentials:uid-b'));
  });

  it('設定錯誤時啟動失敗，而不是悄悄用錯的金鑰', async () => {
    await assert.rejects(loadKeyring({}), /Current encryption key/);
    await assert.rejects(loadKeyring({ ...KMS_ENV, SEAT_WRAPPED_KEYS: wrapped('k9', { k1: K1 }) }, { decrypt: fakeDecrypt }), /k9/);
    await assert.rejects(loadKeyring({ ...KMS_ENV, SEAT_WRAPPED_KEYS: '{' }, { decrypt: fakeDecrypt }), /JSON/);
    await assert.rejects(loadKeyring({ ...KMS_ENV, SEAT_WRAPPED_KEYS: wrapped('k1', { k1: Buffer.alloc(16) }) }, { decrypt: fakeDecrypt }), /32 bytes/);
    await assert.rejects(kmsDecrypt('not-a-key', 'x', {}), /not a valid Cloud KMS key name/);
  });

  it('KMS 解密呼叫正確的 REST 端點', async () => {
    const calls = [];
    const client = { request: async (options) => { calls.push(options); return { data: { plaintext: K1.toString('base64') } }; } };
    const result = await kmsDecrypt(KMS_ENV.SEAT_KMS_KEY, 'Y2lwaGVy', client);
    assert.deepEqual(result, K1);
    assert.equal(calls[0].url, `https://cloudkms.googleapis.com/v1/${KMS_ENV.SEAT_KMS_KEY}:decrypt`);
    assert.deepEqual(calls[0].data, { ciphertext: 'Y2lwaGVy' });
  });
});

describe('S1 帳密保存期限', () => {
  const PURGE = Date.parse('2027-03-02T04:00:00Z');
  const ISO = new Date(PURGE).toISOString();
  const BEFORE = PURGE - 60_000;
  const AFTER = PURGE + 60_000;

  it('還沒到時間：等待', () => {
    assert.deepEqual(retentionDecision({}, PURGE, BEFORE), { action: 'wait', status: 'pending' });
  });

  it('到時間但沒有核准：不刪除，只提醒管理員一次', () => {
    assert.equal(retentionDecision({}, PURGE, AFTER).action, 'remind');
    assert.equal(retentionDecision({ remindedFor: ISO }, PURGE, AFTER).action, 'hold');
  });

  it('核准後到時間才刪除；核准的是特定時間，時間改了核准就失效', () => {
    const approved = approveRetention({}, PURGE, ISO, 'admin@example.test', new Date(BEFORE));
    assert.equal(retentionStatus(approved, PURGE), 'approved');
    assert.equal(retentionDecision(approved, PURGE, BEFORE).action, 'wait');
    assert.equal(retentionDecision(approved, PURGE, AFTER).action, 'purge');
    const moved = PURGE + 86_400_000;
    assert.equal(retentionStatus(approved, moved), 'pending');
    assert.equal(retentionDecision(approved, moved, moved + 1).action, 'remind');
  });

  it('核准時送來的時間和目前不同（畫面過期）：拒絕', () => {
    assert.throws(() => approveRetention({}, PURGE, '2027-01-01T00:00:00.000Z', 'admin@example.test', new Date()), (error) => error.code === 'retention/stale');
  });

  it('撤回核准', () => {
    const approved = approveRetention({}, PURGE, ISO, 'admin@example.test', new Date());
    assert.equal(retentionStatus(revokeRetention(approved), PURGE), 'pending');
  });

  it('排程刪除完畢後這一期算完成；沒刪完（剩下份數）下一輪繼續', () => {
    const approved = approveRetention({}, PURGE, ISO, 'admin@example.test', new Date());
    const partial = recordRetentionRun(approved, { before: 300, deleted: 200, remaining: 100, trigger: 'scheduled' }, PURGE, AFTER);
    assert.equal(retentionDecision(partial, PURGE, AFTER).action, 'purge');
    const done = recordRetentionRun(partial, { before: 100, deleted: 100, remaining: 0, trigger: 'scheduled' }, PURGE, AFTER + 60_000);
    assert.equal(retentionDecision(done, PURGE, AFTER + 120_000).action, 'none');
    assert.equal(done.history.length, 2);
    assert.equal(done.history[0].remaining, 0);
  });

  it('預定時間前按「立即刪除」：記錄結果，但不算完成這一期（之後新存的仍會在預定時間處理）', () => {
    const manual = recordRetentionRun({}, { before: 5, deleted: 5, remaining: 0, trigger: 'manual', by: 'admin@example.test' }, PURGE, BEFORE);
    assert.equal(manual.lastRun.purgeAt, null);
    assert.equal(retentionStatus(manual, PURGE), 'pending');
  });

  it('管理員摘要：目前份數、預定刪除時間、刪除後預計剩下的份數', () => {
    const counts = { stored: 12, byKey: { legacy: 2, k1: 10 }, currentKey: 'k1', needsRotation: 2, oldestSavedAt: null, newestSavedAt: null };
    const pending = retentionSummary({}, PURGE, BEFORE, counts);
    assert.equal(pending.purgeAt, ISO);
    assert.equal(pending.status, 'pending');
    assert.equal(pending.stored, 12);
    assert.equal(pending.willDelete, 12);
    assert.equal(pending.remainingAfter, 0);
    assert.equal(pending.acceptingNew, true);
    assert.equal(retentionSummary({}, PURGE, AFTER, counts).acceptingNew, false);
    const done = recordRetentionRun({}, { before: 12, deleted: 12, remaining: 0, trigger: 'scheduled' }, PURGE, AFTER);
    const after = retentionSummary(done, PURGE, AFTER, { ...counts, stored: 0, byKey: {} });
    assert.equal(after.status, 'done');
    assert.deepEqual([after.lastRun.before, after.lastRun.deleted, after.lastRun.remaining], [12, 12, 0]);
  });

  it('使用者看到的保存期限', () => {
    assert.deepEqual(retentionForUser({}, PURGE), { purgeAt: ISO, approved: false, done: false });
    const approved = approveRetention({}, PURGE, ISO, 'admin@example.test', new Date());
    assert.equal(retentionForUser(approved, PURGE).approved, true);
  });
});
