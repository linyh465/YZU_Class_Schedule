import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve('.');

function pngDimensions(file) {
  const data = fs.readFileSync(file);
  assert.equal(data.subarray(1, 4).toString('ascii'), 'PNG');
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

test('PWA manifest includes standard install icons and opens the main app', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/manifest.webmanifest'), 'utf-8'));
  assert.equal(manifest.start_url, './');

  const icons = new Map(manifest.icons.map((icon) => [icon.sizes, icon]));
  for (const size of ['192x192', '512x512']) {
    const icon = icons.get(size);
    assert.equal(icon?.type, 'image/png');
    const dimensions = pngDimensions(path.join(root, 'public', icon.src.replace(/^\.\//, '')));
    assert.deepEqual(dimensions, { width: Number.parseInt(size, 10), height: Number.parseInt(size, 10) });
  }
});

test('only the canonical home page can install the PWA', () => {
  const home = fs.readFileSync(path.join(root, 'index.html'), 'utf-8');
  const legacy = fs.readFileSync(path.join(root, 'new.html'), 'utf-8');
  const legacyEntry = fs.readFileSync(path.join(root, 'src/new-main.jsx'), 'utf-8');

  assert.match(home, /rel="manifest" href="%BASE_URL%manifest\.webmanifest"/);
  assert.match(home, /rel="apple-touch-icon" href="%BASE_URL%icons\/pwa-192\.png"/);
  assert.doesNotMatch(legacy, /rel="manifest"/);
  assert.match(legacyEntry, /window\.location\.replace/);
});

test('service worker precaches every configured course catalog', () => {
  const serviceWorker = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf-8');
  assert.match(serviceWorker, /data\/available_terms\.json/);
  assert.match(serviceWorker, /version\.json/);
  assert.match(serviceWorker, /__DEPLOY_VERSION__/);
  assert.match(serviceWorker, /url\.pathname\.endsWith\('\/version\.json'\)/);
  assert.match(serviceWorker, /termCatalog\?\.terms/);
  assert.match(serviceWorker, /data\/courses_\$\{suffix\}\.json/);
  assert.doesNotMatch(serviceWorker, /appUrl\('new\/'\)/);
  assert.match(serviceWorker, /caches\.match\(appUrl\(\)\)/);
});
