// 餘額查詢服務的單元測試：保持登入的時間、推播訂閱驗證、管理員設定與加密。不連網、不碰 Firestore。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  KEEPALIVE_AFTER_MIN, MAX_KEEPALIVES_PER_TICK, SCHOOL_IDLE_TIMEOUT_MIN, TICK_BUDGET_MS, TICK_EVERY_MIN,
  createAlertGate, isDue, isSessionUsable, isTelegramChatId, keepaliveCutoff, needsKeepalive,
  normalizeWatchList, planTick, seatOpened, sessionExpiry, isSkippableDeptError,
  MAX_RELOGIN_FAILURES, RELOGIN_MIN_GAP_MS, isFatalReloginError, keepAlivePlan, recordRelogin, reloginAllowed, reloginBackoffMs,
} from '../cloud/seatLogic.js';
import {
  MAX_PUSH_SUBSCRIPTIONS, createPusher, isAllowedPushEndpoint, mergeSubscriptions, removeSubscription, validateSubscription,
} from '../cloud/seatPush.js';
import { createPortalClient, PortalError } from '../cloud/seatPortal.js';
import { openJson, sealJson } from '../cloud/seatCrypto.js';
import { resolvePermissions } from '../shared/permissionRules.js';
import { buildSeatConfigDocument } from '../src/lib/permissions.js';
import { pushSupported, urlBase64ToUint8Array } from '../src/lib/webPush.js';

const NOW = new Date('2027-02-20T10:00:00+08:00');
const minutesAgo = (minutes) => new Date(NOW.getTime() - minutes * 60_000);

describe('保持學校登入（第 5 項）', () => {
  it('閒置門檻加上兩輪排程，仍比學校 20 分鐘閒置登出短（1.9.5）', () => {
    assert.equal(SCHOOL_IDLE_TIMEOUT_MIN, 20);
    assert.equal(KEEPALIVE_AFTER_MIN, 10);
    assert.ok(KEEPALIVE_AFTER_MIN + TICK_EVERY_MIN < SCHOOL_IDLE_TIMEOUT_MIN);
  });

  it('每輪工作時間在 Cloud Scheduler 的 110 秒期限內，保持登入數量有上限', () => {
    assert.ok(TICK_BUDGET_MS <= 100_000);
    assert.ok(MAX_KEEPALIVES_PER_TICK > 0 && MAX_KEEPALIVES_PER_TICK <= 60);
  });

  it('閒置滿 10 分鐘或從未成功的 session 需要保持登入', () => {
    assert.equal(needsKeepalive({ lastOkAt: minutesAgo(9) }, NOW), false);
    assert.equal(needsKeepalive({ lastOkAt: minutesAgo(10) }, NOW), true);
    assert.equal(needsKeepalive({ lastOkAt: { toDate: () => minutesAgo(16) } }, NOW), true);
    assert.equal(needsKeepalive({}, NOW), true);
    assert.equal(keepaliveCutoff(NOW).getTime(), minutesAgo(10).getTime());
  });

  it('portal.keepAlive 讀查詢頁；已登出時丟出 session-expired', async () => {
    const pages = [];
    const fetchImpl = async (url) => {
      pages.push(String(url));
      const body = pages.length === 1 ? '<a href="logout.aspx">登出</a>' : '<form>請登入</form>';
      return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
    };
    const portal = createPortalClient({ fetchImpl, throttle: async () => {} });
    await portal.keepAlive({ 'ASP.NET_SessionId': 'synthetic' });
    await assert.rejects(portal.keepAlive({}), (error) => error instanceof PortalError && error.code === 'portal/session-expired');
    assert.ok(pages.every((url) => url.startsWith('https://portalfun.yzu.edu.tw/cosSelect/index.aspx')));
  });

  it('keepAlive 遇到轉址（被導回登入頁）也視為失效', async () => {
    const fetchImpl = async () => new Response('', { status: 302, headers: { location: 'login.aspx' } });
    const portal = createPortalClient({ fetchImpl, throttle: async () => {} });
    await assert.rejects(portal.keepAlive({}), { code: 'portal/session-expired' });
  });
});

describe('清除時間（管理員可改）', () => {
  it('管理員設定優先，否則用部署設定', () => {
    const fallback = '2027-03-02T12:00:00+08:00';
    assert.equal(sessionExpiry(NOW, fallback).toISOString(), new Date(fallback).toISOString());
    const custom = new Date('2027-03-10T12:00:00+08:00');
    assert.equal(sessionExpiry(NOW, fallback, { toDate: () => custom }).getTime(), custom.getTime());
    assert.equal(sessionExpiry(NOW, fallback, null).toISOString(), new Date(fallback).toISOString());
    assert.throws(() => sessionExpiry(NOW, 'not-a-date'));
  });

  it('session 在清除時間之後不可用', () => {
    assert.equal(isSessionUsable({ status: 'ok', expiresAt: new Date('2027-03-02T12:00:00+08:00') }, NOW), true);
    assert.equal(isSessionUsable({ status: 'ok', expiresAt: minutesAgo(1) }, NOW), false);
    assert.equal(isSessionUsable({ status: 'expired', expiresAt: new Date('2099-01-01') }, NOW), false);
    assert.equal(isSessionUsable({ status: 'ok', expiresAt: 'bad' }, NOW), false);
  });

  it('buildSeatConfigDocument 驗證 chat ID 並轉換時間', () => {
    const doc = buildSeatConfigDocument({ adminTelegramChatId: ' 5804499 ', sessionPurgeAt: new Date('2027-03-02T04:00:00Z') }, 'Admin@Example.com');
    assert.equal(doc.adminTelegramChatId, '5804499');
    assert.equal(doc.sessionPurgeAt.toDate().toISOString(), '2027-03-02T04:00:00.000Z');
    assert.equal(doc.updatedBy, 'admin@example.com');
    assert.equal(buildSeatConfigDocument({ adminTelegramChatId: '', sessionPurgeAt: null }, 'a@b.c').sessionPurgeAt, null);
    assert.equal(buildSeatConfigDocument({ adminTelegramChatId: '-1001234' }, 'a@b.c').adminTelegramChatId, '-1001234');
    assert.throws(() => buildSeatConfigDocument({ adminTelegramChatId: 'abc' }, 'a@b.c'));
    assert.throws(() => buildSeatConfigDocument({ adminTelegramChatId: '0123' }, 'a@b.c'));
  });
});

describe('Telegram 與管理員通知（第 3 項）', () => {
  it('chat ID 格式', () => {
    assert.ok(isTelegramChatId('5804499801'));
    assert.ok(isTelegramChatId('-1001234567890'));
    for (const bad of ['', '0', '01', 'abc', '12 34', 5804499801, null]) assert.equal(isTelegramChatId(bad), false, String(bad));
  });

  it('同一種管理員通知一小時內只送一次', () => {
    let time = 0;
    const gate = createAlertGate(60 * 60_000, () => time);
    assert.equal(gate('fetch:portal/http-error'), true);
    assert.equal(gate('fetch:portal/http-error'), false);
    assert.equal(gate('tick:internal'), true);
    time += 60 * 60_000;
    assert.equal(gate('fetch:portal/http-error'), true);
  });
});

describe('網頁推播（第 2 項）', () => {
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/synthetic-id',
    keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
  };

  it('只接受各瀏覽器官方推播服務的 https 網址', () => {
    for (const ok of [
      'https://fcm.googleapis.com/fcm/send/x',
      'https://updates.push.services.mozilla.com/wpush/v2/x',
      'https://web.push.apple.com/x',
      'https://wns2-par02p.notify.windows.com/w/?token=x',
    ]) assert.ok(isAllowedPushEndpoint(ok), ok);
    for (const bad of [
      'http://fcm.googleapis.com/fcm/send/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://evil.example/fcm.googleapis.com',
      'https://fcm.googleapis.com:8443/x',
      'https://user:pass@fcm.googleapis.com/x',
      'https://169.254.169.254/computeMetadata/v1/',
      'https://localhost/x',
      `https://fcm.googleapis.com/${'x'.repeat(1100)}`,
      '',
      null,
    ]) assert.equal(isAllowedPushEndpoint(bad), false, String(bad).slice(0, 60));
  });

  it('validateSubscription 只保留 endpoint 與金鑰，拒絕格式錯誤', () => {
    assert.deepEqual(validateSubscription({ ...subscription, expirationTime: null, extra: 'x' }), subscription);
    assert.throws(() => validateSubscription({ ...subscription, endpoint: 'https://evil.example/x' }), { code: 'seats/bad-subscription' });
    assert.throws(() => validateSubscription({ ...subscription, keys: { p256dh: 'short', auth: 'a'.repeat(22) } }), { code: 'seats/bad-subscription' });
    assert.throws(() => validateSubscription({ ...subscription, keys: { p256dh: 'B'.repeat(87), auth: 'bad auth!' } }), { code: 'seats/bad-subscription' });
    assert.throws(() => validateSubscription(null), { code: 'seats/bad-subscription' });
  });

  it('訂閱合併：同 endpoint 去重、新的在前、超過上限丟最舊', () => {
    const now = new Date('2027-02-20T00:00:00Z');
    let list = [];
    for (let index = 0; index < MAX_PUSH_SUBSCRIPTIONS + 2; index += 1) {
      list = mergeSubscriptions(list, { ...subscription, endpoint: `${subscription.endpoint}-${index}` }, now);
    }
    assert.equal(list.length, MAX_PUSH_SUBSCRIPTIONS);
    assert.equal(list[0].endpoint, `${subscription.endpoint}-${MAX_PUSH_SUBSCRIPTIONS + 1}`);
    const again = mergeSubscriptions(list, { ...subscription, endpoint: list[2].endpoint }, now);
    assert.equal(again.length, MAX_PUSH_SUBSCRIPTIONS);
    assert.equal(again[0].endpoint, list[2].endpoint);
    assert.equal(removeSubscription(again, again[0].endpoint).length, MAX_PUSH_SUBSCRIPTIONS - 1);
    assert.deepEqual(removeSubscription(undefined, 'x'), []);
  });

  it('送出推播：成功、已失效（404/410）、其他錯誤、未設定金鑰', async () => {
    const calls = [];
    const make = (outcome) => createPusher({
      publicKey: 'pub', privateKey: 'priv',
      sendImpl: async (sub, payload, options) => {
        calls.push({ sub, payload: JSON.parse(payload), options });
        if (outcome) throw Object.assign(new Error('push failed'), { statusCode: outcome });
      },
    });
    assert.equal(await make(null).send(subscription, { title: 't', body: 'b' }), 'ok');
    assert.equal(calls[0].payload.title, 't');
    assert.equal(calls[0].options.vapidDetails.privateKey, 'priv');
    assert.equal(calls[0].options.TTL, 3600);
    assert.equal(await make(410).send(subscription, { title: 't' }), 'gone');
    assert.equal(await make(404).send(subscription, { title: 't' }), 'gone');
    assert.equal(await make(500).send(subscription, { title: 't' }), 'error');
    assert.equal(await make(null).send({ ...subscription, endpoint: 'https://evil.example/x' }, { title: 't' }), 'gone');
    const disabled = createPusher({ publicKey: '', privateKey: '' });
    assert.equal(disabled.enabled, false);
    assert.equal(await disabled.send(subscription, { title: 't' }), 'error');
  });

  it('瀏覽器端：VAPID 公鑰轉換與支援判斷', () => {
    assert.deepEqual([...urlBase64ToUint8Array('AQID_-8')], [1, 2, 3, 255, 239]);
    assert.equal(pushSupported({}), false);
    assert.equal(pushSupported({ navigator: { serviceWorker: {} }, PushManager: function PushManager() {}, Notification: {} }), true);
  });

  it('service worker 處理推播，點擊只開本站或選課系統', () => {
    const worker = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
    assert.match(worker, /addEventListener\('push'/);
    assert.match(worker, /addEventListener\('notificationclick'/);
    assert.match(worker, /PUSH_OPEN_ORIGINS = \['https:\/\/isdna1\.yzu\.edu\.tw'\]/);
  });
});

describe('既有輪詢邏輯', () => {
  const permissions = resolvePermissions({ seatQuery: true, seatWatch: { enabled: true, minIntervalMin: 10, maxWatches: 2 } }, null, NOW);

  it('追蹤清單：權限、上限與間隔', () => {
    const list = normalizeWatchList(permissions, [{ key: 'CS101_A', deptNo: '901', name: '程式設計', intervalMin: 10 }]);
    assert.deepEqual(list, [{ key: 'CS101_A', deptNo: '901', name: '程式設計', intervalMin: 10 }]);
    assert.throws(() => normalizeWatchList(permissions, [{ key: 'CS101_A', deptNo: '901', intervalMin: 5 }]), { code: 'seats/bad-interval' });
    assert.throws(() => normalizeWatchList(permissions, new Array(3).fill(0).map((_, i) => ({ key: `CS10${i}_A`, deptNo: '901', intervalMin: 10 }))), { code: 'seats/too-many' });
    assert.throws(() => normalizeWatchList(resolvePermissions({}, null, NOW), []), { code: 'seats/forbidden' });
  });

  it('到期判斷、名額轉換與系所分組', () => {
    assert.equal(isDue({ intervalMin: 10, lastCheckedAt: minutesAgo(9.6) }, NOW), true);
    assert.equal(isDue({ intervalMin: 10, lastCheckedAt: minutesAgo(9) }, NOW), false);
    assert.equal(seatOpened({ enrolled: 70, limit: 70 }, { enrolled: 69, limit: 70 }), true);
    assert.equal(seatOpened({ enrolled: 60, limit: 70 }, { enrolled: 61, limit: 70 }), false);
    const plan = planTick([
      { uid: 'a', term: '115-2', courses: [{ key: 'X1_A', deptNo: '901', intervalMin: 10 }] },
      { uid: 'b', term: '115-2', courses: [{ key: 'X2_A', deptNo: '901', intervalMin: 10 }] },
    ], NOW);
    assert.equal(plan.length, 1);
    assert.deepEqual([...plan[0].uids], ['a', 'b']);
  });

  it('學校 cookie 加密綁定使用者', () => {
    const key = Buffer.alloc(32, 7);
    const sealed = sealJson({ 'ASP.NET_SessionId': 'synthetic' }, key, 'uid-a');
    assert.deepEqual(openJson(sealed, key, 'uid-a'), { 'ASP.NET_SessionId': 'synthetic' });
    assert.throws(() => openJson(sealed, key, 'uid-b'));
  });
});

describe('自動重新連線（1.9.5）', () => {
  const nowMs = NOW.getTime();

  it('沒有紀錄時可以立刻重新連線', () => {
    assert.deepEqual(reloginAllowed(null, nowMs), { ok: true });
    assert.deepEqual(reloginAllowed({}, nowMs), { ok: true });
  });

  it('成功後 5 分鐘內不再自動登入，避免迴圈', () => {
    const state = recordRelogin(null, { ok: true }, nowMs);
    assert.equal(state.failures, 0);
    assert.equal(state.pending, false);
    assert.equal(state.notifiedAt, null);
    assert.equal(reloginAllowed(state, nowMs + RELOGIN_MIN_GAP_MS - 1).reason, 'recent');
    assert.equal(reloginAllowed(state, nowMs + RELOGIN_MIN_GAP_MS).ok, true);
  });

  it('60 分鐘的追蹤間隔中途逾時：不受舊版 30 分鐘冷卻影響，馬上重新連線', () => {
    const state = recordRelogin(null, { ok: true }, nowMs - 20 * 60_000);
    assert.equal(reloginAllowed(state, nowMs).ok, true);
  });

  it('失敗時退避 5、10、20、40、60 分鐘', () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => reloginBackoffMs(n) / 60_000), [5, 10, 20, 40, 60, 60]);
    const first = recordRelogin(null, { ok: false, code: 'portal/login-captcha' }, nowMs);
    assert.equal(first.failures, 1);
    assert.equal(first.pending, true);
    assert.equal(first.gaveUp, false);
    assert.equal(reloginAllowed(first, nowMs + 4 * 60_000).reason, 'backoff');
    assert.equal(reloginAllowed(first, nowMs + 5 * 60_000).ok, true);
  });

  it(`連續失敗 ${MAX_RELOGIN_FAILURES} 次就停止，改通知使用者`, () => {
    let state = null;
    for (let i = 0; i < MAX_RELOGIN_FAILURES; i += 1) state = recordRelogin(state, { ok: false, code: 'portal/http-error' }, nowMs);
    assert.equal(state.gaveUp, true);
    assert.equal(state.pending, false);
    assert.equal(reloginAllowed(state, nowMs + 24 * 3_600_000).reason, 'gave-up');
  });

  it('帳號密碼錯誤立刻停止，避免學校帳號被鎖', () => {
    assert.equal(isFatalReloginError('portal/login-credentials'), true);
    assert.equal(isFatalReloginError('portal/login-captcha'), false);
    const state = recordRelogin(null, { ok: false, code: 'portal/login-credentials' }, nowMs);
    assert.equal(state.gaveUp, true);
    assert.equal(reloginAllowed(state, nowMs + 3_600_000).ok, false);
  });

  it('成功一次就清除失敗次數與停止狀態；使用者登出後不自動登入回去', () => {
    const failed = recordRelogin(null, { ok: false, code: 'portal/login-credentials' }, nowMs);
    const ok = recordRelogin(failed, { ok: true }, nowMs);
    assert.equal(ok.failures, 0);
    assert.equal(ok.gaveUp, false);
    assert.equal(ok.loggedOut, false);
    assert.equal(reloginAllowed({ loggedOut: true }, nowMs).reason, 'logged-out');
  });

  it('Firestore Timestamp 形式的時間也能判斷', () => {
    const state = { failures: 2, nextAt: { toDate: () => new Date(nowMs + 60_000) } };
    assert.equal(reloginAllowed(state, nowMs).reason, 'backoff');
    assert.equal(reloginAllowed(state, nowMs + 60_000).ok, true);
  });
});

describe('需要時才保持登入（1.9.5）', () => {
  const idle = (min) => min * 60_000;

  it('正在追蹤課時保持登入（不論有沒有儲存帳密）', () => {
    assert.equal(keepAlivePlan({ watchingCourses: 1, hasStoredCredentials: true, idleMs: idle(12) }), 'keep');
    assert.equal(keepAlivePlan({ watchingCourses: 3, idleMs: idle(12) }), 'keep');
  });

  it('沒有追蹤課就不保持登入，也不連學校', () => {
    assert.equal(keepAlivePlan({ hasStoredCredentials: true, idleMs: idle(12) }), 'skip');
    assert.equal(keepAlivePlan({ idleMs: idle(12) }), 'skip');
  });

  it('逾時後：有儲存帳密只丟掉 cookie（需要時再自動登入），沒有就標記已登出', () => {
    assert.equal(keepAlivePlan({ hasStoredCredentials: true, idleMs: idle(20) }), 'drop');
    assert.equal(keepAlivePlan({ idleMs: idle(25) }), 'expire');
  });

  it('管理員（全校同步）沒有儲存帳密時保持登入；有儲存帳密就需要時再登入', () => {
    assert.equal(keepAlivePlan({ isAdmin: true, idleMs: idle(12) }), 'keep');
    assert.equal(keepAlivePlan({ isAdmin: true, hasStoredCredentials: true, idleMs: idle(25) }), 'drop');
  });
});

describe('全校同步跳過查不到人數表格的系所', () => {
  it('沒有人數欄位或年級選單時跳過該系所；登入失效與其他錯誤仍然中斷', () => {
    assert.equal(isSkippableDeptError('portal/no-seat-column'), true);
    assert.equal(isSkippableDeptError('portal/no-degree'), true);
    assert.equal(isSkippableDeptError('portal/session-expired'), false);
    assert.equal(isSkippableDeptError('portal/http-error'), false);
    assert.equal(isSkippableDeptError(undefined), false);
  });
});
