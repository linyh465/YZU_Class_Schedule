import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execPath } from 'node:process';

const configFile = process.argv[2];
const hostname = process.argv[3];
if (!configFile || !hostname || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(hostname)) {
  throw new Error('Usage: node scripts/buildCloud.js SDK_CONFIG_JSON HOSTNAME');
}
const input = JSON.parse(readFileSync(configFile, 'utf8'));
const config = input.result?.sdkConfig ?? input.sdkConfig ?? input;
const { apiKey, appId, projectId } = config;
if ([apiKey, appId, projectId].some((value) => typeof value !== 'string' || !value)) {
  throw new Error('Firebase web SDK config must include apiKey, appId and projectId');
}

function gitCommit() {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'local'; }
}

const buildNumber = process.env.DEPLOY_BUILD_NUMBER || String(Math.floor(Date.now() / 1000));
const buildVersion = process.env.DEPLOY_VERSION || `gcp-${buildNumber}`;
const env = {
  ...process.env,
  VITE_SITE_BASE: '/',
  VITE_CLOUD_CATALOG: 'true',
  VITE_LEGACY_REDIRECT: 'false',
  // 首頁介面：預設新版（new001）；DEPLOY_MAIN_UI=classic 時改回舊版。舊版一律留在 /classic。
  VITE_MAIN_UI: process.env.DEPLOY_MAIN_UI === 'classic' ? 'classic' : 'new001',
  VITE_FIREBASE_CONFIG: JSON.stringify({ apiKey, appId, projectId, authDomain: hostname }),
  VITE_APP_VERSION: buildVersion,
  DEPLOY_COMMIT: process.env.DEPLOY_COMMIT || gitCommit(),
  VITE_APP_BUILD_NUMBER: buildNumber,
  DEPLOY_VERSION: buildVersion,
  DEPLOY_BUILD_NUMBER: buildNumber,
};
const run = (...args) => execFileSync(execPath, args, { env, stdio: 'inherit' });
run('node_modules/vite/bin/vite.js', 'build');
run('scripts/generate_deployment_version.js');

for (const route of ['new', 'guide']) {
  const file = `dist/${route}.html`;
  const html = readFileSync(file, 'utf8').replaceAll(
    'https://linyh465.github.io/YZU_Class_Schedule/', `https://${hostname}/`,
  );
  writeFileSync(file, html);
}
for (const route of ['new', 'test', 'guide', 'admin', 'new001', 'classic']) {
  mkdirSync(`dist/${route}`, { recursive: true });
  copyFileSync(`dist/${route}.html`, `dist/${route}/index.html`);
}
