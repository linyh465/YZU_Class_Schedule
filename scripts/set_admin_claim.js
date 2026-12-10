// scripts/set_admin_claim.js
// S5：設定或移除最高管理員的 Firebase custom claim（admin: true）。firestore.rules 與 yzu-seats 都以這個 claim 判斷管理員。
// 用已授權的 gcloud 帳號執行（Application Default Credentials），email 不會寫進程式或 git：
//   gcloud auth application-default login
//   node scripts/set_admin_claim.js --project PROJECT_ID you@example.com            設定
//   node scripts/set_admin_claim.js --project PROJECT_ID --remove you@example.com   移除
//   node scripts/set_admin_claim.js --project PROJECT_ID --list                     列出目前的管理員
// 設定後管理員重新整理 /admin 即可（頁面會強制更新 token），其他頁面最晚一小時內生效。
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const projectIndex = args.indexOf('--project');
const projectId = projectIndex >= 0 ? args[projectIndex + 1] : '';
const email = args.filter((arg, index) => !arg.startsWith('--') && index !== projectIndex + 1)[0] || '';

if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || (!flag('--list') && !/^[^@\s]+@[^@\s]+$/.test(email))) {
  console.error('用法：node scripts/set_admin_claim.js --project PROJECT_ID [--remove] EMAIL\n      node scripts/set_admin_claim.js --project PROJECT_ID --list');
  process.exit(2);
}

initializeApp({ credential: applicationDefault(), projectId });
const auth = getAuth();

if (flag('--list')) {
  let pageToken;
  let found = 0;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) {
      if (user.customClaims?.admin === true) { found += 1; console.log(`${user.email || '(no email)'}  uid=${user.uid}`); }
    }
    pageToken = page.pageToken;
  } while (pageToken);
  if (!found) console.log('目前沒有任何帳號有 admin claim。');
  process.exit(0);
}

const user = await auth.getUserByEmail(email.trim().toLowerCase());
if (!user.emailVerified) {
  console.error('這個帳號的 email 尚未驗證；firestore.rules 要求管理員 email 已驗證。請先以 Google 登入一次。');
  process.exit(1);
}
const claims = { ...(user.customClaims || {}) };
if (flag('--remove')) delete claims.admin;
else claims.admin = true;
await auth.setCustomUserClaims(user.uid, claims);
console.log(`${flag('--remove') ? '已移除' : '已設定'} ${user.email} 的 admin claim（uid=${user.uid}）。`);
