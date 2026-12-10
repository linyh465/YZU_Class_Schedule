// test/readIsAdmin.test.js
// S5：前端以 ID token 的 admin claim 判斷管理員（曾因漏 import isSuperAdmin 而一律回傳 false）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readIsAdmin } from '../src/lib/permissions.js';

const user = (claims, calls = []) => ({ getIdTokenResult: async (force) => { calls.push(force); return { claims }; } });

describe('readIsAdmin', () => {
  it('admin claim 且 email 已驗證才是管理員', async () => {
    assert.equal(await readIsAdmin(user({ admin: true, email_verified: true })), true);
    assert.equal(await readIsAdmin(user({ admin: true, email_verified: false })), false);
    assert.equal(await readIsAdmin(user({ email_verified: true })), false);
    assert.equal(await readIsAdmin(null), false);
  });

  it('force 會傳給 getIdTokenResult；取得 token 失敗時不是管理員', async () => {
    const calls = [];
    await readIsAdmin(user({ admin: true, email_verified: true }, calls), true);
    assert.deepEqual(calls, [true]);
    assert.equal(await readIsAdmin({ getIdTokenResult: async () => { throw new Error('network'); } }), false);
  });
});
