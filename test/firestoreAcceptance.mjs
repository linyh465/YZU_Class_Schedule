#!/usr/bin/env node
// fireStoreAcceptance.mjs
// firestore.rules 驗收測試：只在 Firebase Firestore Emulator（project demo-yzu-class）執行。
// 所有 fixture 皆為合成資料。用法：node fireStoreAcceptance.mjs [rules 路徑，預設 ./firestore.rules]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc,
  collection,
  collectionGroup,
  query,
  where,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  runTransaction,
  serverTimestamp,
  Timestamp,
  setLogLevel,
} from 'firebase/firestore';

// ---------- 安全閘：非 Emulator / 非 demo 專案一律中止 ----------
const PROJECT_ID = 'demo-yzu-class';


function abort(message) {
  console.error(`[fireStoreAcceptance] 中止：${message}`);
  process.exit(1);
}

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? '';
if (!emulatorHost) abort('未設定 FIRESTORE_EMULATOR_HOST，只允許在 Firestore Emulator 上執行。');

const envProject = process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT ?? '';
if (envProject !== PROJECT_ID) {
  abort(`projectId 必須是 ${PROJECT_ID}（目前：${envProject || '未設定'}）。`);
}

const hostMatch = /^([^:]+):(\d+)$/.exec(emulatorHost);
if (!hostMatch) abort('FIRESTORE_EMULATOR_HOST 格式應為 host:port。');
const [, HOST, PORT_TEXT] = hostMatch;
if (HOST !== '127.0.0.1' && HOST !== 'localhost') abort('Emulator host 必須是本機位址。');
const PORT = Number(PORT_TEXT);

const RULES_PATH = resolve(process.argv[2] ?? 'firestore.rules');

// ---------- 合成 fixture ----------
const A = 'synthetic-user-a';
const B = 'synthetic-user-b';
const MAX_PAYLOAD = 250_000;

const currentPath = (uid) => `scheduleUsers/${uid}/workspaces/current`;

const PAYLOAD_V1 = JSON.stringify({
  schemaVersion: 1,
  workspaces: {

    '2099-1': { courses: [{ id: 'SYN-101', title: 'Synthetic Course 101', slots: [{ day: 1, period: 2 }] }] },
  },
});
const PAYLOAD_V2 = JSON.stringify({
  schemaVersion: 1,
  workspaces: {
    '2099-1': {
      courses: [
        { id: 'SYN-101', title: 'Synthetic Course 101', slots: [{ day: 1, period: 2 }] },
        { id: 'SYN-202', title: 'Synthetic Course 202', slots: [{ day: 3, period: 5 }] },
      ],
    },
  },
});
const FIXED_CLIENT_TIME = Timestamp.fromMillis(Date.UTC(2099, 0, 1));

const validDoc = (revision, payload = PAYLOAD_V1) => ({
  revision,
  payload,
  updatedAt: serverTimestamp(),
});

const googleToken = (uid) => ({
  firebase: { sign_in_provider: 'google.com', identities: { 'google.com': [`${uid}-google-sub`] } },
});

// ---------- 測試環境 ----------
let env;

const anonDb = () => env.unauthenticatedContext().firestore();
const googleDb = (uid) => env.authenticatedContext(uid, googleToken(uid)).firestore();
const providerDb = (uid, provider) =>

  env.authenticatedContext(uid, { firebase: { sign_in_provider: provider } }).firestore();
const defaultTokenDb = (uid) => env.authenticatedContext(uid).firestore();

async function seed(uid, revision = 1, payload = PAYLOAD_V1) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), currentPath(uid)), {
      revision,
      payload,
      updatedAt: FIXED_CLIENT_TIME,
    });
  });
}

before(async () => {
  setLogLevel('error'); // 隱藏預期中的 PERMISSION_DENIED 警告
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(RULES_PATH, 'utf8'), host: HOST, port: PORT },
  });
});

after(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

// ---------- 驗收 ----------
describe('未登入', () => {
  it('不能讀取', async () => {

    await seed(A);
    await assertFails(getDoc(doc(anonDb(), currentPath(A))));
  });

  it('不能建立', async () => {
    await assertFails(setDoc(doc(anonDb(), currentPath(A)), validDoc(1)));
  });

  it('不能更新或刪除', async () => {
    await seed(A);
    const ref = doc(anonDb(), currentPath(A));
    await assertFails(setDoc(ref, validDoc(2)));
    await assertFails(deleteDoc(ref));
  });
});

describe('擁有者 A（google.com）', () => {
  it('可讀取尚不存在的 current（訂閱空 doc 所需）', async () => {
    const snap = await assertSucceeds(getDoc(doc(googleDb(A), currentPath(A))));
    assert.equal(snap.exists(), false);
  });

  it('以 revision 1 + 伺服器時間戳建立，並可讀回', async () => {
    const ref = doc(googleDb(A), currentPath(A));
    await assertSucceeds(setDoc(ref, validDoc(1)));
    const snap = await assertSucceeds(getDoc(ref));
    assert.equal(snap.get('revision'), 1);
    assert.equal(snap.get('payload'), PAYLOAD_V1);
    assert.ok(snap.get('updatedAt') instanceof Timestamp);
  });

  it('依序遞增 revision 更新', async () => {

    const ref = doc(googleDb(A), currentPath(A));
    await assertSucceeds(setDoc(ref, validDoc(1)));
    await assertSucceeds(setDoc(ref, validDoc(2, PAYLOAD_V2)));
    await assertSucceeds(setDoc(ref, validDoc(3)));
  });

  it('與 saveSchedule 相同的 transaction 模式可寫入', async () => {
    await seed(A, 7);
    const db = googleDb(A);
    const ref = doc(db, currentPath(A));
    const next = await assertSucceeds(
      runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        const current = snap.exists() ? snap.get('revision') : 0;
        tx.set(ref, validDoc(current + 1, PAYLOAD_V2));
        return current + 1;
      }),
    );
    assert.equal(next, 8);
  });

  it('部分更新只要三個欄位齊全且時間戳為伺服器時間即可', async () => {
    await seed(A, 1);
    await assertSucceeds(
      updateDoc(doc(googleDb(A), currentPath(A)), {
        revision: 2,
        payload: PAYLOAD_V2,
        updatedAt: serverTimestamp(),
      }),
    );
  });


  it('payload 剛好等於上限可寫入', async () => {
    const payload = `"${'a'.repeat(MAX_PAYLOAD - 2)}"`;
    assert.equal(payload.length, MAX_PAYLOAD);
    await assertSucceeds(setDoc(doc(googleDb(A), currentPath(A)), validDoc(1, payload)));
  });

  it('可刪除自己的 current', async () => {
    await seed(A);
    await assertSucceeds(deleteDoc(doc(googleDb(A), currentPath(A))));
  });
});

describe('他人 B（google.com）', () => {
  it('不能讀取 A', async () => {
    await seed(A);
    await assertFails(getDoc(doc(googleDb(B), currentPath(A))));
  });

  it('不能覆蓋 A（即使 revision 正確）', async () => {
    await seed(A, 1);
    await assertFails(setDoc(doc(googleDb(B), currentPath(A)), validDoc(2, PAYLOAD_V2)));
  });

  it('不能在 A 的路徑建立', async () => {
    await assertFails(setDoc(doc(googleDb(B), currentPath(A)), validDoc(1)));
  });

  it('不能刪除 A', async () => {
    await seed(A);
    await assertFails(deleteDoc(doc(googleDb(B), currentPath(A))));
  });


  it('對照組：B 可寫自己的 current', async () => {
    await assertSucceeds(setDoc(doc(googleDb(B), currentPath(B)), validDoc(1)));
  });
});

describe('非 Google 登入（同一 uid A）', () => {
  const variants = [
    ['password', (uid) => providerDb(uid, 'password')],
    ['anonymous', (uid) => providerDb(uid, 'anonymous')],
    ['phone', (uid) => providerDb(uid, 'phone')],
    ['github.com', (uid) => providerDb(uid, 'github.com')],
    ['預設測試 token', (uid) => defaultTokenDb(uid)],
  ];

  for (const [label, makeDb] of variants) {
    it(`${label}：不能建立、更新、刪除或讀取`, async () => {
      const ref = doc(makeDb(A), currentPath(A));
      await assertFails(setDoc(ref, validDoc(1)));
      await seed(A, 1);
      await assertFails(setDoc(ref, validDoc(2)));
      await assertFails(deleteDoc(ref));
      await assertFails(getDoc(ref));
    });
  }
});

describe('其他路徑與 list', () => {
  it('父文件 scheduleUsers/{uid} 不可讀寫', async () => {
    const ref = doc(googleDb(A), `scheduleUsers/${A}`);
    await assertFails(getDoc(ref));
    await assertFails(setDoc(ref, { note: 'synthetic' }));
  });


  it('workspaces 下非 current 的文件不可讀寫', async () => {
    const ref = doc(googleDb(A), `scheduleUsers/${A}/workspaces/other`);
    await assertFails(getDoc(ref));
    await assertFails(setDoc(ref, validDoc(1)));
  });

  it('其他子集合與頂層集合不可寫', async () => {
    const db = googleDb(A);
    await assertFails(setDoc(doc(db, `scheduleUsers/${A}/other/current`), validDoc(1)));
    await assertFails(setDoc(doc(db, 'synthetic/doc'), { value: 1 }));
    await assertFails(getDoc(doc(db, 'synthetic/doc')));
  });

  it('擁有者也不能 list 自己的 workspaces', async () => {
    await seed(A);
    const db = googleDb(A);
    await assertFails(getDocs(collection(db, `scheduleUsers/${A}/workspaces`)));
    await assertFails(
      getDocs(query(collection(db, `scheduleUsers/${A}/workspaces`), where('revision', '==', 1))),
    );
  });

  it('collectionGroup 查詢與 scheduleUsers list 被拒絕', async () => {
    await seed(A);
    const db = googleDb(A);
    await assertFails(getDocs(collectionGroup(db, 'workspaces')));
    await assertFails(getDocs(collection(db, 'scheduleUsers')));
  });
});

describe('結構與 revision（擁有者 A）', () => {

  const ref = () => doc(googleDb(A), currentPath(A));

  it('建立時 revision 必須為整數 1', async () => {
    for (const revision of [0, 2, -1, 1.5, '1', null]) {
      await assertFails(setDoc(ref(), { ...validDoc(1), revision }));
    }
  });

  it('更新時 revision 必須剛好 +1', async () => {
    await seed(A, 5);
    for (const revision of [5, 7, 4, 0, 6.5, '6']) {
      await assertFails(setDoc(ref(), validDoc(revision)));
    }
    await assertSucceeds(setDoc(ref(), validDoc(6)));
  });

  it('額外欄位被拒絕（建立與更新）', async () => {
    await assertFails(setDoc(ref(), { ...validDoc(1), extra: 'synthetic' }));
    await seed(A, 1);
    await assertFails(setDoc(ref(), { ...validDoc(2), extra: 'synthetic' }));
    await assertFails(updateDoc(ref(), { ...validDoc(2), extra: 'synthetic' }));
  });

  it('缺少欄位被拒絕', async () => {
    await assertFails(setDoc(ref(), { revision: 1, payload: PAYLOAD_V1 }));
    await assertFails(setDoc(ref(), { revision: 1, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref(), { payload: PAYLOAD_V1, updatedAt: serverTimestamp() }));
  });

  it('updatedAt 必須是伺服器時間戳', async () => {
    await assertFails(setDoc(ref(), { ...validDoc(1), updatedAt: FIXED_CLIENT_TIME }));
    await assertFails(setDoc(ref(), { ...validDoc(1), updatedAt: '2099-01-01T00:00:00Z' }));

    await seed(A, 1);
    await assertFails(setDoc(ref(), { ...validDoc(2), updatedAt: FIXED_CLIENT_TIME }));
  });

  it('部分更新未帶新的伺服器時間戳被拒絕', async () => {
    await seed(A, 1);
    await assertFails(updateDoc(ref(), { revision: 2, payload: PAYLOAD_V2 }));
  });

  it('payload 必須是 1..250000 字元的字串', async () => {
    for (const payload of ['', 123, null, { schemaVersion: 1 }, ['x']]) {
      await assertFails(setDoc(ref(), validDoc(1, payload)));
    }
    const tooLarge = `"${'a'.repeat(MAX_PAYLOAD - 1)}"`;
    assert.equal(tooLarge.length, MAX_PAYLOAD + 1);
    await assertFails(setDoc(ref(), validDoc(1, tooLarge)));
  });
});
