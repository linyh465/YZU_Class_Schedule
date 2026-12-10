#!/usr/bin/env node
// seatConfigRules.mjs
// firestore.rules 驗收測試（seatConfig/main）：只在 Firebase Firestore Emulator（project demo-yzu-class）執行。
// 用法：node seatConfigRules.mjs [rules 路徑，預設 ./firestore.rules]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, before, after, beforeEach } from 'node:test';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, serverTimestamp, Timestamp, setLogLevel } from 'firebase/firestore';

const PROJECT_ID = 'demo-yzu-class';
// S5：管理員看 admin custom claim；email 只是合成資料。
const ADMIN_EMAIL = 'admin@example.test';

function abort(message) {
  console.error(`[seatConfigRules] 中止：${message}`);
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

const token = (email, verified = true, admin = false) => ({
  email,
  email_verified: verified,
  ...(admin ? { admin: true } : {}),
  firebase: { sign_in_provider: 'google.com' },
});
const adminDb = () => env.authenticatedContext('synthetic-admin', token(ADMIN_EMAIL, true, true)).firestore();
const userDb = () => env.authenticatedContext('synthetic-user', token('someone@example.com')).firestore();
const unverifiedAdminDb = () => env.authenticatedContext('synthetic-admin-2', token(ADMIN_EMAIL, false, true)).firestore();
// 舊做法的管理員 email 但沒有 claim：不是管理員。
const emailOnlyDb = () => env.authenticatedContext('synthetic-admin-3', token(ADMIN_EMAIL, true, false)).firestore();

const config = (extra = {}) => ({
  adminTelegramChatId: '123456789',
  sessionPurgeAt: Timestamp.fromDate(new Date('2099-03-02T04:00:00Z')),
  updatedAt: serverTimestamp(),
  updatedBy: ADMIN_EMAIL,
  ...extra,
});

before(async () => {
  setLogLevel('error');
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(RULES_PATH, 'utf8'), host: hostMatch[1], port: Number(hostMatch[2]) },
  });
});

after(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

describe('seatConfig/main', () => {
  it('最高管理員可以寫入與讀取', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'seatConfig/main'), config()));
    await assertSucceeds(getDoc(doc(adminDb(), 'seatConfig/main')));
  });

  it('chat ID 可以留空、清除時間可以是 null，群組 chat ID 可以是負數', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'seatConfig/main'), config({ adminTelegramChatId: '', sessionPurgeAt: null })));
    await assertSucceeds(setDoc(doc(adminDb(), 'seatConfig/main'), config({ adminTelegramChatId: '-1001234567890' })));
  });

  it('一般使用者不能讀寫', async () => {
    await assertFails(setDoc(doc(userDb(), 'seatConfig/main'), config({ updatedBy: 'someone@example.com' })));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'seatConfig/main'), { adminTelegramChatId: '1', updatedBy: ADMIN_EMAIL });
    });
    await assertFails(getDoc(doc(userDb(), 'seatConfig/main')));
  });

  it('email 未驗證的管理員帳號不能寫入', async () => {
    await assertFails(setDoc(doc(unverifiedAdminDb(), 'seatConfig/main'), config()));
  });

  it('S5：沒有 admin claim 的帳號（即使 email 相同）不是管理員', async () => {
    await assertFails(setDoc(doc(emailOnlyDb(), 'seatConfig/main'), config()));
    await assertFails(getDoc(doc(emailOnlyDb(), 'seatConfig/main')));
  });

  it('拒絕格式錯誤的 chat ID、多餘欄位、其他文件 ID 與刪除', async () => {
    await assertFails(setDoc(doc(adminDb(), 'seatConfig/main'), config({ adminTelegramChatId: 'abc' })));
    await assertFails(setDoc(doc(adminDb(), 'seatConfig/main'), config({ adminTelegramChatId: 123 })));
    await assertFails(setDoc(doc(adminDb(), 'seatConfig/main'), config({ botToken: 'x' })));
    await assertFails(setDoc(doc(adminDb(), 'seatConfig/main'), config({ sessionPurgeAt: '2099-03-02' })));
    await assertFails(setDoc(doc(adminDb(), 'seatConfig/other'), config()));
    await assertFails(setDoc(doc(adminDb(), 'seatConfig/main'), config({ updatedBy: 'someone@example.com' })));
    await assertSucceeds(setDoc(doc(adminDb(), 'seatConfig/main'), config()));
    await assertFails(deleteDoc(doc(adminDb(), 'seatConfig/main')));
  });
});
