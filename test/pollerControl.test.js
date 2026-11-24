import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIT_TTL_DAYS, auditRecord, extendUntil, isExpired, isIntervalDue, nextRunAt, normalizePollerAction,
} from '../cloud/pollerControl.js';
import { isBotDue } from '../cloud/botLogic.js';

const now = new Date('2026-11-23T10:00:00Z');
const UID = 'synthetic-user-001';

describe('管理員輪詢操作驗證', () => {
  it('暫停與繼續', () => {
    assert.deepEqual(normalizePollerAction({ target: 'sync', action: 'pause' }, now), { target: 'sync', uid: '', action: 'pause' });
    assert.equal(normalizePollerAction({ target: 'watch', uid: UID, action: 'resume' }, now).uid, UID);
  });

  it('使用者與機器人必須指定對象', () => {
    assert.throws(() => normalizePollerAction({ target: 'watch', action: 'pause' }, now), { code: 'admin/bad-request' });
    assert.throws(() => normalizePollerAction({ target: 'x', action: 'pause' }, now), { code: 'admin/bad-request' });
  });

  it('機器人與追蹤最短 1 分鐘；全校同步的其他系所至少 5 分鐘；熱門系所 1–5 分鐘', () => {
    assert.equal(normalizePollerAction({ target: 'bot', uid: UID, action: 'interval', intervalMin: 15 }, now).intervalMin, 15);
    assert.equal(normalizePollerAction({ target: 'bot', uid: UID, action: 'interval', intervalMin: 1 }, now).intervalMin, 1);
    assert.throws(() => normalizePollerAction({ target: 'bot', uid: UID, action: 'interval', intervalMin: 12 }, now), { code: 'admin/bad-interval' });
    assert.throws(() => normalizePollerAction({ target: 'sync', action: 'interval', intervalMin: 3 }, now), { code: 'admin/bad-interval' });
    assert.equal(normalizePollerAction({ target: 'sync', action: 'priority', priorityMin: 1 }, now).priorityMin, 1);
    assert.throws(() => normalizePollerAction({ target: 'sync', action: 'priority', priorityMin: 10 }, now), { code: 'admin/bad-interval' });
    assert.throws(() => normalizePollerAction({ target: 'bot', uid: UID, action: 'priority', priorityMin: 1 }, now), { code: 'admin/bad-interval' });
  });

  it('延長只接受 1 小時、1 天、7 天', () => {
    assert.equal(normalizePollerAction({ target: 'sync', action: 'extend', extendMin: 1440 }, now).extendMin, 1440);
    assert.throws(() => normalizePollerAction({ target: 'sync', action: 'extend', extendMin: 30 }, now), { code: 'admin/bad-request' });
  });

  it('設定結束時間：必須在未來且 180 天內；空值代表不限', () => {
    assert.equal(normalizePollerAction({ target: 'sync', action: 'until', until: null }, now).until, null);
    assert.equal(normalizePollerAction({ target: 'sync', action: 'until', until: '2026-11-24T10:00:00Z' }, now).until.toISOString(), '2026-11-24T10:00:00.000Z');
    assert.throws(() => normalizePollerAction({ target: 'sync', action: 'until', until: '2026-11-22T10:00:00Z' }, now), { code: 'admin/bad-until' });
    assert.throws(() => normalizePollerAction({ target: 'sync', action: 'until', until: '2027-12-01T00:00:00Z' }, now), { code: 'admin/bad-until' });
    assert.throws(() => normalizePollerAction({ target: 'sync', action: 'until', until: 'not a date' }, now), { code: 'admin/bad-request' });
  });
});

describe('結束時間與下次執行', () => {
  it('延長從較晚的時間往後加；不限時間維持不限', () => {
    assert.equal(extendUntil(new Date('2026-11-23T12:00:00Z'), 60, now).toISOString(), '2026-11-23T13:00:00.000Z');
    assert.equal(extendUntil(new Date('2026-11-23T08:00:00Z'), 60, now).toISOString(), '2026-11-23T11:00:00.000Z');
    assert.equal(extendUntil(null, 60, now), null);
  });

  it('isExpired：沒有設定代表不限', () => {
    assert.equal(isExpired(null, now), false);
    assert.equal(isExpired(new Date('2026-11-23T09:59:59Z'), now), true);
    assert.equal(isExpired('2026-11-23T10:00:01Z', now), false);
  });

  it('間隔判斷預留 30 秒誤差；下次執行不早於現在', () => {
    assert.equal(isIntervalDue(null, 10, now), true);
    assert.equal(isIntervalDue(now.getTime() - 9.5 * 60_000, 10, now), true);
    assert.equal(isIntervalDue(now.getTime() - 9 * 60_000, 10, now), false);
    assert.equal(nextRunAt(now.getTime() - 2 * 60_000, 5, now), now.getTime() + 3 * 60_000);
    assert.equal(nextRunAt(now.getTime() - 20 * 60_000, 5, now), now.getTime());
  });

  it('機器人到了結束時間就不再執行', () => {
    const bot = { active: true, credentialsSet: true, intervalMin: 5 };
    assert.equal(isBotDue({ ...bot, until: now.getTime() - 1000 }, now), false);
    assert.equal(isBotDue({ ...bot, until: now.getTime() + 60_000 }, now), true);
  });
});

describe('系統紀錄格式', () => {
  it('只保留允許的欄位，永久保存（R16）', () => {
    const record = auditRecord({ kind: 'catalog-sync', system: 'portalfun', uid: 'u1', depts: ['304', 901], password: 'never', jar: { a: 1 } }, now);
    assert.equal(record.system, 'portalfun');
    assert.deepEqual(record.depts, ['304', '901']);
    assert.equal('password' in record, false);
    assert.equal('jar' in record, false);
    assert.equal('expireAt' in record, false);
    assert.equal(AUDIT_TTL_DAYS, null);
  });

  it('未知的系統歸到本站', () => {
    assert.equal(auditRecord({ kind: 'x', system: 'evil' }, now).system, 'yzu');
    assert.equal(auditRecord({ kind: 'x', ok: false }, now).ok, false);
  });
});
