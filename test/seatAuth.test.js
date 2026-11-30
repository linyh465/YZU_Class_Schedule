// 回歸測試：yzu-seats 的身分驗證不可使用需要 Firebase Auth API 權限的撤銷檢查。
// 1.7.0 曾加上 verifyIdToken(token, true)，服務帳戶只有 Firestore 權限，最高管理員的每個請求都回 401（seats/unauthenticated）。
// seatService.js 載入時會連線 Firebase，無法在單元測試中執行，所以檢查原始碼。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../cloud/seatService.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('yzu-seats 身分驗證', () => {
  it('不使用 checkRevoked（需要額外的 IAM 權限）', () => {
    assert.doesNotMatch(source, /auth\.verifyIdToken\([^)]*,\s*true\s*\)/);
  });

  it('authenticate 對所有人用同一套驗證，不另外呼叫 Firebase Auth 的使用者查詢', () => {
    const body = source.slice(source.indexOf('async function authenticate('), source.indexOf('\n}\n', source.indexOf('async function authenticate(')));
    assert.match(body, /auth\.verifyIdToken\(match\[1\]\)/);
    assert.doesNotMatch(body, /getUser|SUPER_ADMIN_EMAIL/);
  });
});
