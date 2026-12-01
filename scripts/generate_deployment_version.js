import fs from 'node:fs';
import path from 'node:path';

function readBuildNumber(value) {
  const parsed = Number.parseInt(String(value || '0'), 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function safeVersionToken(value) {
  return String(value || 'local').replace(/[^A-Za-z0-9._-]/g, '-');
}

const outputPath = path.resolve(process.argv[2] || 'dist/version.json');
const serviceWorkerPath = path.resolve(process.argv[3] || path.join(path.dirname(outputPath), 'sw.js'));
const buildNumber = readBuildNumber(process.env.DEPLOY_BUILD_NUMBER);
const version = String(process.env.DEPLOY_VERSION || (buildNumber > 0 ? `v${buildNumber}` : '開發版'));
const release = String(process.env.DEPLOY_RELEASE || process.env.VITE_APP_RELEASE
  || JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
const payload = {
  schemaVersion: 1,
  version,
  release,
  buildNumber,
  commit: String(process.env.DEPLOY_COMMIT || 'local').slice(0, 12),
  publishedAt: process.env.DEPLOY_PUBLISHED_AT || new Date().toISOString(),
};

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

if (!fs.existsSync(serviceWorkerPath)) {
  throw new Error(`找不到 Service Worker：${serviceWorkerPath}`);
}

const serviceWorker = fs.readFileSync(serviceWorkerPath, 'utf8');
if (!serviceWorker.includes('__DEPLOY_VERSION__')) {
  throw new Error('Service Worker 缺少 __DEPLOY_VERSION__ 版本佔位符。');
}

fs.writeFileSync(
  serviceWorkerPath,
  serviceWorker.replaceAll('__DEPLOY_VERSION__', safeVersionToken(version)),
  'utf8',
);

console.log(`已建立部署版本 ${version}（build ${buildNumber}）。`);
