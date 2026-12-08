#!/usr/bin/env node
// siteRulesAcceptance.mjs
// firestore.rules 驗收測試：siteConfig、feedback、courseRatings、shortLinks、seatHistory、seatConfig.alertPolicy。
// 只在 Firebase Firestore Emulator（project demo-yzu-class）執行。用法：node siteRulesAcceptance.mjs [rules 路徑]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, before, after, beforeEach } from 'node:test';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { collection, addDoc, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc, serverTimestamp, Timestamp, setLogLevel, writeBatch } from 'firebase/firestore';

const PROJECT_ID = 'demo-yzu-class';
// S5：管理員看 admin custom claim；email 只是合成資料。
const ADMIN_EMAIL = 'admin@example.test';

function abort(message) {
  console.error(`[siteRulesAcceptance] 中止：${message}`);
  process.exit(1);
}

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? '';
if (!emulatorHost) abort('未設定 FIRESTORE_EMULATOR_HOST，只允許在 Firestore Emulator 上執行。');
const envProject = process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT ?? '';
if (envProject !== PROJECT_ID) abort(`projectId 必須是 ${PROJECT_ID}（目前：${envProject || '未設定'}）。`);
const hostMatch = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(emulatorHost);
if (!hostMatch) abort('Emulator host 必須是本機位址。');

const RULES_PATH = resolve(process.argv[2] ?? 'firestore.rules');
let env;
const token = (email, admin = false) => ({ email, email_verified: true, ...(admin ? { admin: true } : {}), firebase: { sign_in_provider: 'google.com' } });
const adminDb = () => env.authenticatedContext('synthetic-admin', token(ADMIN_EMAIL, true)).firestore();
const userDb = (uid = 'synthetic-user', email = 'someone@example.com') => env.authenticatedContext(uid, token(email)).firestore();
const guestDb = () => env.unauthenticatedContext().firestore();

before(async () => {
  setLogLevel('error');
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(RULES_PATH, 'utf8'), host: hostMatch[1], port: Number(hostMatch[2]) },
  });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const site = (extra = {}) => ({
  announcements: [{ id: 'a1', active: true, level: 'info', text: '選課開始', start: null, end: null }],
  maintenance: { enabled: false, message: '', until: null },
  flags: { seatWatch: true, courseBot: true, shareInvite: true, export: true, notify: true },
  updatedAt: serverTimestamp(),
  updatedBy: ADMIN_EMAIL,
  ...extra,
});

describe('siteConfig/public', () => {
  it('任何人可讀，只有最高管理員可寫', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'siteConfig/public'), site()));
    await assertSucceeds(getDoc(doc(guestDb(), 'siteConfig/public')));
    await assertFails(setDoc(doc(userDb(), 'siteConfig/public'), site({ updatedBy: 'someone@example.com' })));
  });
  it('不接受未知欄位或其他文件', async () => {
    await assertFails(setDoc(doc(adminDb(), 'siteConfig/public'), site({ extra: 1 })));
    await assertFails(setDoc(doc(adminDb(), 'siteConfig/other'), site()));
  });
});

describe('feedback', () => {
  const item = (uid, email, extra = {}) => ({ kind: 'bug', text: '找不到按鈕', page: '/', lang: 'zh', uid, email, status: 'new', createdAt: serverTimestamp(), ...extra });
  it('登入的使用者可以送出自己的回饋，不能讀', async () => {
    const db = userDb();
    await assertSucceeds(addDoc(collection(db, 'feedback'), item('synthetic-user', 'someone@example.com')));
    await assertFails(getDocs(collection(db, 'feedback')));
    await assertFails(addDoc(collection(db, 'feedback'), item('someone-else', 'someone@example.com')));
    await assertFails(addDoc(collection(guestDb(), 'feedback'), item('x', 'x@example.com')));
  });
  it('管理員可讀、改狀態、刪除', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'feedback/f1'), item('u', 'u@example.com', { createdAt: Timestamp.now() })); });
    await assertSucceeds(getDocs(collection(adminDb(), 'feedback')));
    await assertSucceeds(updateDoc(doc(adminDb(), 'feedback/f1'), { status: 'done' }));
    await assertFails(updateDoc(doc(adminDb(), 'feedback/f1'), { text: '改內容' }));
    await assertSucceeds(deleteDoc(doc(adminDb(), 'feedback/f1')));
  });
});

describe('courseRatings', () => {
  const vote = (extra = {}) => ({ score: 4, tags: ['practical'], custom: ['好過'], comment: '推薦', updatedAt: serverTimestamp(), ...extra });
  it('每人只能寫自己的評價，內容有限制', async () => {
    const db = userDb();
    await assertSucceeds(setDoc(doc(db, 'courseRatings/CS354_A/votes/synthetic-user'), vote()));
    await assertFails(setDoc(doc(db, 'courseRatings/CS354_A/votes/other'), vote()));
    await assertFails(setDoc(doc(db, 'courseRatings/CS354_A/votes/synthetic-user'), vote({ score: 6 })));
    await assertFails(setDoc(doc(db, 'courseRatings/CS354_A/votes/synthetic-user'), vote({ comment: 'x'.repeat(301) })));
    await assertFails(setDoc(doc(db, 'courseRatings/CS354_A/votes/synthetic-user'), vote({ custom: ['a', 'b', 'c', 'd'] })));
    await assertFails(setDoc(doc(db, 'courseRatings/CS354_A/votes/synthetic-user'), vote({ custom: ['超過十二個字的自訂標籤名稱'] })));
    await assertFails(setDoc(doc(db, 'courseRatings/CS354_A/votes/synthetic-user'), vote({ tags: ['bogus'] })));
  });
  it('登入的人可以讀；管理員可以刪除別人的評論', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'courseRatings/CS354_A/votes/u1'), vote({ updatedAt: Timestamp.now() })); });
    await assertSucceeds(getDocs(collection(userDb(), 'courseRatings/CS354_A/votes')));
    await assertFails(getDocs(collection(guestDb(), 'courseRatings/CS354_A/votes')));
    await assertFails(deleteDoc(doc(userDb(), 'courseRatings/CS354_A/votes/u1')));
    await assertSucceeds(deleteDoc(doc(adminDb(), 'courseRatings/CS354_A/votes/u1')));
  });
});

describe('shortLinks 與 seatHistory', () => {
  it('登入才能建立短網址，任何人可讀，不能修改', async () => {
    const link = { hash: 't=115-2&s=A~CS354_A', createdBy: 'synthetic-user', createdAt: serverTimestamp(), expireAt: Timestamp.fromMillis(Date.now() + 7 * 86_400_000) };
    // S2：建立時要在同一個 batch 扣 writeQuotas/{uid} 的配額。
    const charged = (db, code, data) => {
      const batch = writeBatch(db);
      batch.set(doc(db, 'writeQuotas', 'synthetic-user'), { windowStart: serverTimestamp(), count: 1, lastAt: serverTimestamp(), lastId: `short:${code}` });
      batch.set(doc(db, 'shortLinks', code), data);
      return batch.commit();
    };
    await assertFails(setDoc(doc(userDb(), 'shortLinks/Abcd2345'), link));
    await assertSucceeds(charged(userDb(), 'Abcd2345', link));
    await assertSucceeds(getDoc(doc(guestDb(), 'shortLinks/Abcd2345')));
    await assertFails(setDoc(doc(guestDb(), 'shortLinks/Zzzz2345'), { ...link, createdBy: 'x' }));
    await assertFails(updateDoc(doc(userDb(), 'shortLinks/Abcd2345'), { hash: 'x' }));
    await env.clearFirestore();
    await assertFails(charged(userDb(), 'Long12345', link));
  });
  it('人數歷史只有伺服器寫入', async () => {
    await assertFails(setDoc(doc(adminDb(), 'seatHistory/115-2_304'), { courses: {} }));
  });
});

describe('seatConfig.alertPolicy', () => {
  const config = (policy) => ({ adminTelegramChatId: '', sessionPurgeAt: null, alertPolicy: policy, updatedAt: serverTimestamp(), updatedBy: ADMIN_EMAIL });
  it('合法的分級規則可以儲存，不合法的拒絕', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'seatConfig/main'), config({ mode: 'schedule', levels: ['error', 'warn', 'info'], quietStart: '23:00', quietEnd: '07:00', quietLevels: ['error'] })));
    await assertFails(setDoc(doc(adminDb(), 'seatConfig/main'), config({ mode: 'loud', levels: [], quietStart: '23:00', quietEnd: '07:00', quietLevels: [] })));
    await assertFails(setDoc(doc(adminDb(), 'seatConfig/main'), config({ mode: 'always', levels: [], quietStart: '25:00', quietEnd: '07:00', quietLevels: [] })));
  });
});

describe('FEATURE-001 選課公告與時程版本', () => {
  it('發布的時程任何人可讀單一學期，前端不能寫入或列出', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'registrationPublished/115-2'), { term: '115-2', version: 1, data: { term: '115-2', events: [] } }); });
    await assertSucceeds(getDoc(doc(guestDb(), 'registrationPublished/115-2')));
    await assertFails(getDocs(collection(guestDb(), 'registrationPublished')));
    await assertFails(setDoc(doc(adminDb(), 'registrationPublished/115-2'), { term: '115-2', version: 9 }));
    await assertFails(setDoc(doc(userDb(), 'registrationPublished/115-2'), { term: '115-2', version: 9 }));
  });
  it('公告來源、快照、版本與日誌只能由伺服器存取（連最高管理員的前端也不行）', async () => {
    for (const path of ['announceSources/a', 'announceItems/a', 'announceSnapshots/a', 'announceRuns/a', 'registrationVersions/115-2_0001', 'registrationTerms/115-2']) {
      await assertFails(getDoc(doc(adminDb(), path)));
      await assertFails(setDoc(doc(adminDb(), path), { x: 1 }));
      await assertFails(getDoc(doc(guestDb(), path)));
    }
  });
});
