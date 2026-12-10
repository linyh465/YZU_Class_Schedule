// scripts/setup_appcheck.mjs
// S3 App Check 第一次設定（1.9.0：改成「監測模式」）。在已登入 gcloud 與 firebase CLI 的電腦上執行一次：
//   node scripts/setup_appcheck.mjs [--project inventory-app-486605] [--host yzu-class.piyou.me] [--sdk ../sdk.json]
// 會做四件事（重複執行不會重複建立）：
//   1. 啟用 reCAPTCHA Enterprise 與 Firebase App Check API。
//   2. 建立（或沿用名稱為 yzu-class-appcheck 的）reCAPTCHA Enterprise 網站金鑰，只允許本站網域。
//   3. 把金鑰登記到 Firebase App Check（網站的 Web App）。
//   4. 把公開的 site key 寫進 .env.production.local（之後每次建置都會帶上；這個檔案不進 git）。
// 網站金鑰是公開的（瀏覽器本來就看得到），不是密鑰。
// 這個腳本不會改 Firestore 的強制設定，也不會把 yzu-seats 改成 enforce：
// 部署 yzu-seats 時 APPCHECK_MODE 預設是 monitor（只記錄沒有 App Check 的請求，不擋）。
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, list) => (value.startsWith('--') ? [...pairs, [value.slice(2), list[index + 1]]] : pairs), []));
const project = args.project || process.env.PROJECT_ID || 'inventory-app-486605';
const host = args.host || process.env.SITE_HOST || 'yzu-class.piyou.me';
const sdkFile = resolve(args.sdk || process.env.SDK_CONFIG || '../sdk.json');
const KEY_NAME = 'yzu-class-appcheck';
if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) throw new Error('project 或 host 格式不對。');

// shell: true 是為了在 Windows 找到 gcloud.cmd／firebase.cmd；指令裡的值都先用上面的正規表示式檢查過。
const run = (command) => execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], shell: true }).trim();
const gcloud = (rest) => run(`gcloud --project=${project} --quiet ${rest}`);

console.log('1/4 啟用 API…');
gcloud('services enable recaptchaenterprise.googleapis.com firebaseappcheck.googleapis.com');

console.log('2/4 reCAPTCHA Enterprise 網站金鑰…');
const keys = JSON.parse(gcloud('recaptcha keys list --format=json') || '[]');
let key = keys.find((item) => item.displayName === KEY_NAME);
if (!key) {
  const domains = [host, `${project}.web.app`, `${project}.firebaseapp.com`].join(',');
  key = JSON.parse(gcloud(`recaptcha keys create --display-name=${KEY_NAME} --web --domains=${domains} --integration-type=score --format=json`));
}
const siteKey = String(key.name || '').split('/').pop();
if (!/^[A-Za-z0-9_-]{20,80}$/.test(siteKey)) throw new Error(`取不到網站金鑰：${key.name}`);
console.log(`   site key：${siteKey}`);

console.log('3/4 登記到 Firebase App Check…');
let appId = '';
if (existsSync(sdkFile)) {
  const sdk = JSON.parse(readFileSync(sdkFile, 'utf8'));
  appId = (sdk.result?.sdkConfig ?? sdk.sdkConfig ?? sdk).appId || '';
}
if (!appId) {
  const apps = JSON.parse(run(`firebase apps:list WEB --project ${project} --json`)).result || [];
  appId = (apps.find((app) => app.displayName === 'yzu-class') || apps[0] || {}).appId || '';
}
if (!/^1:\d+:web:[0-9a-f]+$/.test(appId)) throw new Error('找不到網站的 Firebase Web App（appId）。');
const token = run('gcloud auth print-access-token');
const response = await fetch(`https://firebaseappcheck.googleapis.com/v1/projects/${project}/apps/${appId}/recaptchaEnterpriseConfig?updateMask=siteKey,tokenTtl`, {
  method: 'PATCH',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-goog-user-project': project },
  body: JSON.stringify({ siteKey, tokenTtl: '3600s' }),
});
if (!response.ok) throw new Error(`App Check 登記失敗：HTTP ${response.status} ${await response.text()}`);

console.log('4/4 寫入 .env.production.local…');
const envFile = resolve('.env.production.local');
const lines = existsSync(envFile) ? readFileSync(envFile, 'utf8').split(/\r?\n/).filter((line) => line && !line.startsWith('VITE_APPCHECK_SITE_KEY=')) : [];
writeFileSync(envFile, `${[...lines, `VITE_APPCHECK_SITE_KEY=${siteKey}`].join('\n')}\n`);

console.log('\n完成。接下來：');
console.log('  1. 重新部署網站（scripts/deploy_web.ps1 或 deploy_web.sh），網站會開始附上 App Check token。');
console.log('  2. 重新部署 yzu-seats（APPCHECK_MODE 預設 monitor），只記錄、不擋。');
console.log('  3. 觀察幾天 Cloud Logging 的「App Check token missing or invalid」與 Firebase 主控台 App Check 的指標，');
console.log('     幾乎都有 token 後，再以 APPCHECK_MODE=enforce 部署，並在 Firebase 主控台對 Firestore 開啟強制驗證。');
