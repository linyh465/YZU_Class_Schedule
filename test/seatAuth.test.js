// 回歸測試：yzu-seats 的身分驗證。
// 1.7.0 曾在每個請求都加上 verifyIdToken(token, true)，服務帳戶沒有 Firebase Auth 權限，最高管理員的每個請求都回 401。
// S4 之後：撤銷檢查只用在敏感操作，而且只有「確定已撤銷／停用」才拒絕；權限不足時放行並通知管理員。
// S5 之後：管理員身分看 custom claim（admin: true），不再比對寫死的 email。
// seatService.js 載入時會連線 Firebase，無法在單元測試中執行，所以檢查原始碼。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../cloud/seatService.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const body = (name) => {
  const start = source.indexOf(`async function ${name}(`);
  assert.ok(start >= 0, `${name} not found`);
  return source.slice(start, source.indexOf('\n}\n', start));
};

describe('yzu-seats 身分驗證', () => {
  it('撤銷檢查（checkRevoked）只出現在 assertNotRevoked', () => {
    const matches = [...source.matchAll(/auth\.verifyIdToken\([^)]*,\s*true\s*\)/g)];
    assert.equal(matches.length, 1);
    assert.ok(body('assertNotRevoked').includes(matches[0][0]));
  });

  it('assertNotRevoked 只拒絕確定已撤銷或停用的帳號，其他錯誤（例如權限不足）照常放行', () => {
    const fn = body('assertNotRevoked');
    assert.match(fn, /auth\/id-token-revoked/);
    assert.match(fn, /auth\/user-disabled/);
    const throws = [...fn.matchAll(/throw new HttpError/g)];
    assert.equal(throws.length, 1, '只有一個 throw，位於已撤銷／停用的分支內');
    assert.match(fn, /alertAdmin\(/);
  });

  it('一般請求只驗證簽章；sensitive 才做撤銷檢查', () => {
    const fn = body('authenticate');
    assert.match(fn, /auth\.verifyIdToken\(match\[1\]\)/);
    assert.match(fn, /if \(sensitive\) await assertNotRevoked/);
    assert.doesNotMatch(fn, /getUser|SUPER_ADMIN_EMAIL/);
  });

  it('管理員身分來自 custom claim，請求的管理員檢查不比對 email', () => {
    assert.match(body('authenticate'), /admin: token\.admin === true/);
    assert.doesNotMatch(source, /user\.email\s*[!=]==\s*SUPER_ADMIN_EMAIL/);
  });

  it('帳密、退選與所有管理員 API 都走敏感驗證', () => {
    for (const route of ['PUT /api/seats/bot/credentials', 'DELETE /api/seats/bot/credentials', 'POST /api/seats/bot/drop',
      'GET /api/seats/admin/credentials', 'POST /api/seats/admin/credentials', 'POST /api/seats/admin/emergency', 'GET /api/seats/admin/overview']) {
      const line = source.split('\n').find((text) => text.includes(`'${route}'`));
      assert.ok(line, route);
      assert.match(line, /authenticate\(request, SENSITIVE\)/, route);
    }
  });

  it('自動清除（purgeAll）不再刪除選課機器人的帳密，要經管理員核准', () => {
    assert.doesNotMatch(body('purgeAll'), /sealedCredentials/);
    assert.match(body('credentialRetentionTick'), /retentionDecision/);
  });

  it('保存帳密需要使用者同意', () => {
    assert.match(body('putBotCredentials'), /body\.consent !== true/);
  });
});
