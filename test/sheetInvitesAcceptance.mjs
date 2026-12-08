#!/usr/bin/env node
// sheetInvitesAcceptance.mjs
// firestore.rules 的「分享工作表給他人」（sheetInvites）驗收測試：只在 Firestore Emulator（project demo-yzu-class）執行。
// 所有帳號與 email 都是合成資料。用法：node sheetInvitesAcceptance.mjs [rules 路徑，預設 ./firestore.rules]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, before, after, beforeEach } from 'node:test';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  setLogLevel,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-yzu-class';

function abort(message) {
  console.error(`[sheetInvitesAcceptance] 中止：${message}`);
  process.exit(1);
}

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? '';
if (!emulatorHost) abort('未設定 FIRESTORE_EMULATOR_HOST，只允許在 Firestore Emulator 上執行。');
const envProject = process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT ?? '';
if (envProject !== PROJECT_ID) abort(`projectId 必須是 ${PROJECT_ID}（目前：${envProject || '未設定'}）。`);
const hostMatch = /^([^:]+):(\d+)$/.exec(emulatorHost);
if (!hostMatch) abort('FIRESTORE_EMULATOR_HOST 格式應為 host:port。');
const [, HOST, PORT_TEXT] = hostMatch;
if (HOST !== '127.0.0.1' && HOST !== 'localhost') abort('Emulator host 必須是本機位址。');
const PORT = Number(PORT_TEXT);
const RULES_PATH = resolve(process.argv[2] ?? 'firestore.rules');

// ---------- 合成帳號 ----------
const A = { uid: 'synthetic-sender', email: 'sender@example.test' };
const B = { uid: 'synthetic-receiver', email: 'receiver@example.test' };
const C = { uid: 'synthetic-outsider', email: 'outsider@example.test' };
const PAYLOAD = JSON.stringify({ courses: [{ id: 'SYN101_A', baseId: 'SYN101', classCode: 'A', name: 'Synthetic Course', times: [101, 102] }] });

let env;
const tokenFor = (who, { verified = true, provider = 'google.com' } = {}) => ({
  email: who.email,
  email_verified: verified,
  firebase: { sign_in_provider: provider, identities: { 'google.com': [`${who.uid}-sub`] } },
});
const dbFor = (who, options) => env.authenticatedContext(who.uid, tokenFor(who, options)).firestore();
const anonDb = () => env.unauthenticatedContext().firestore();

const invite = (overrides = {}) => ({
  fromUid: A.uid,
  fromEmail: A.email,
  fromName: 'Sender',
  toEmail: B.email,
  term: '115-2',
  sheetName: 'Plan A',
  payload: PAYLOAD,
  createdAt: serverTimestamp(),
  ...overrides,
});

// S2：建立分享時要在同一個 transaction 更新 writeQuotas/{uid}（與 src/new001/writeQuota.js 相同的寫法）。
async function addInvite(db, data, uid = data?.fromUid) {
  const ref = doc(collection(db, 'sheetInvites'));
  const quotaRef = doc(db, 'writeQuotas', String(uid || 'nobody'));
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(quotaRef);
    const current = snap.exists() ? snap.data() : null;
    tx.set(quotaRef, {
      windowStart: current ? current.windowStart : serverTimestamp(),
      count: current ? current.count + 1 : 1,
      lastAt: serverTimestamp(),
      lastId: `invite:${ref.id}`,
    });
    tx.set(ref, data);
  });
}

async function seedQuota(uid, data) {
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'writeQuotas', uid), data); });
}

async function seedInvite(id = 'inv-1', overrides = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'sheetInvites', id), { ...invite(), createdAt: Timestamp.fromMillis(Date.UTC(2099, 0, 1)), ...overrides });
  });
}

before(async () => {
  setLogLevel('error');
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(RULES_PATH, 'utf8'), host: HOST, port: PORT },
  });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

describe('建立分享', () => {
  it('寄件人可以分享給別人', async () => {
    await assertSucceeds(addInvite(dbFor(A), invite()));
  });
  it('未登入不能分享', async () => {
    await assertFails(addInvite(anonDb(), invite()));
  });
  it('非 Google 登入不能分享', async () => {
    await assertFails(addInvite(dbFor(A, { provider: 'password' }), invite()));
  });
  it('email 未驗證不能分享', async () => {
    await assertFails(addInvite(dbFor(A, { verified: false }), invite()));
  });
  it('不能冒用別人的 uid 或 email', async () => {
    await assertFails(addInvite(dbFor(C), invite()));
    await assertFails(addInvite(dbFor(C), invite({ fromUid: C.uid })));
  });
  it('不能分享給自己', async () => {
    await assertFails(addInvite(dbFor(A), invite({ toEmail: A.email })));
  });
  it('收件 email 必須是小寫且格式正確', async () => {
    await assertFails(addInvite(dbFor(A), invite({ toEmail: 'Receiver@Example.test' })));
    await assertFails(addInvite(dbFor(A), invite({ toEmail: 'not-an-email' })));
  });
  it('學期、名稱、內容與時間必須符合格式', async () => {
    const db = dbFor(A);
    await assertFails(addInvite(db, invite({ term: '2099' })));
    // 學年度是三碼（例如 115-2），四碼的年份不接受。
    await assertFails(addInvite(db, invite({ term: '2099-1' })));
    await assertFails(addInvite(db, invite({ sheetName: '' })));
    await assertFails(addInvite(db, invite({ sheetName: 'x'.repeat(41) })));
    await assertFails(addInvite(db, invite({ payload: 'x'.repeat(60_001) })));
    await assertFails(addInvite(db, invite({ createdAt: Timestamp.fromMillis(Date.UTC(2099, 0, 1)) })));
    await assertFails(addInvite(db, { ...invite(), extra: true }));
  });
  it('管理員關掉課表功能的帳號不能分享', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'grants', A.email), { schedule: false, updatedAt: Timestamp.now(), updatedBy: 'admin@example.test' });
    });
    await assertFails(addInvite(dbFor(A), invite()));
  });
});

describe('S2：建立次數限制（writeQuotas）', () => {
  it('沒有在同一個 transaction 扣配額就不能建立', async () => {
    await assertFails(addDoc(collection(dbFor(A), 'sheetInvites'), invite()));
  });
  it('一次 batch 只能建立一份（配額只記一份文件的代號）', async () => {
    const db = dbFor(A);
    const first = doc(collection(db, 'sheetInvites'));
    const second = doc(collection(db, 'sheetInvites'));
    const batch = writeBatch(db);
    batch.set(doc(db, 'writeQuotas', A.uid), { windowStart: serverTimestamp(), count: 1, lastAt: serverTimestamp(), lastId: `invite:${first.id}` });
    batch.set(first, invite());
    batch.set(second, invite({ sheetName: 'Plan B' }));
    await assertFails(batch.commit());
  });
  it('同一小時最多 30 次', async () => {
    await seedQuota(A.uid, { windowStart: Timestamp.fromMillis(Date.now() - 10 * 60_000), count: 29, lastAt: Timestamp.now(), lastId: 'invite:seed00000' });
    await assertSucceeds(addInvite(dbFor(A), invite()));
    await assertFails(addInvite(dbFor(A), invite({ sheetName: 'Plan B' })));
  });
  it('超過一小時重新計算', async () => {
    await seedQuota(A.uid, { windowStart: Timestamp.fromMillis(Date.now() - 2 * 3_600_000), count: 30, lastAt: Timestamp.now(), lastId: 'invite:seed00000' });
    const db = dbFor(A);
    const ref = doc(collection(db, 'sheetInvites'));
    await assertSucceeds(runTransaction(db, async (tx) => {
      await tx.get(doc(db, 'writeQuotas', A.uid));
      tx.set(doc(db, 'writeQuotas', A.uid), { windowStart: serverTimestamp(), count: 1, lastAt: serverTimestamp(), lastId: `invite:${ref.id}` });
      tx.set(ref, invite());
    }));
  });
  it('不能刪除、重設或讀別人的配額', async () => {
    await seedQuota(A.uid, { windowStart: Timestamp.fromMillis(Date.now() - 10 * 60_000), count: 30, lastAt: Timestamp.now(), lastId: 'invite:seed00000' });
    await assertFails(deleteDoc(doc(dbFor(A), 'writeQuotas', A.uid)));
    await assertFails(setDoc(doc(dbFor(A), 'writeQuotas', A.uid), { windowStart: Timestamp.fromMillis(Date.now() - 10 * 60_000), count: 1, lastAt: serverTimestamp(), lastId: 'invite:abcdefgh' }));
    await assertFails(getDoc(doc(dbFor(C), 'writeQuotas', A.uid)));
    await assertSucceeds(getDoc(doc(dbFor(A), 'writeQuotas', A.uid)));
  });
});

describe('讀取分享', () => {
  it('收件人可以讀取與查詢自己的分享', async () => {
    await seedInvite();
    await assertSucceeds(getDoc(doc(dbFor(B), 'sheetInvites', 'inv-1')));
    await assertSucceeds(getDocs(query(collection(dbFor(B), 'sheetInvites'), where('toEmail', '==', B.email))));
  });
  it('寄件人可以查詢自己送出的分享', async () => {
    await seedInvite();
    await assertSucceeds(getDocs(query(collection(dbFor(A), 'sheetInvites'), where('fromUid', '==', A.uid))));
  });
  it('其他人讀不到，也不能列出全部', async () => {
    await seedInvite();
    await assertFails(getDoc(doc(dbFor(C), 'sheetInvites', 'inv-1')));
    await assertFails(getDocs(collection(dbFor(C), 'sheetInvites')));
    await assertFails(getDocs(query(collection(dbFor(C), 'sheetInvites'), where('toEmail', '==', B.email))));
  });
  it('email 未驗證的收件人讀不到', async () => {
    await seedInvite();
    await assertFails(getDoc(doc(dbFor(B, { verified: false }), 'sheetInvites', 'inv-1')));
  });
});

describe('接受、拒絕與收回', () => {
  it('任何人都不能修改分享內容', async () => {
    await seedInvite();
    await assertFails(updateDoc(doc(dbFor(A), 'sheetInvites', 'inv-1'), { sheetName: 'Changed' }));
    await assertFails(updateDoc(doc(dbFor(B), 'sheetInvites', 'inv-1'), { sheetName: 'Changed' }));
  });
  it('收件人可以刪除（接受或拒絕）', async () => {
    await seedInvite();
    await assertSucceeds(deleteDoc(doc(dbFor(B), 'sheetInvites', 'inv-1')));
  });
  it('寄件人可以收回', async () => {
    await seedInvite();
    await assertSucceeds(deleteDoc(doc(dbFor(A), 'sheetInvites', 'inv-1')));
  });
  it('其他人不能刪除', async () => {
    await seedInvite();
    await assertFails(deleteDoc(doc(dbFor(C), 'sheetInvites', 'inv-1')));
    await assertFails(deleteDoc(doc(anonDb(), 'sheetInvites', 'inv-1')));
  });
});
