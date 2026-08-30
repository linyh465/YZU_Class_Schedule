import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isNewerDeployment, normalizeDeploymentVersion } from '../src/lib/appVersion.js';

test('normalizes deployment manifests and compares build numbers', () => {
  const deployment = normalizeDeploymentVersion({
    version: 'v42',
    buildNumber: '42',
    commit: 'abcdef1234567890',
    publishedAt: '2026-08-30T08:00:00.000Z',
  });

  assert.deepEqual(deployment, {
    version: 'v42',
    buildNumber: 42,
    commit: 'abcdef1234567890',
    publishedAt: '2026-08-30T08:00:00.000Z',
  });
  assert.equal(isNewerDeployment(41, deployment), true);
  assert.equal(isNewerDeployment(42, deployment), false);
  assert.equal(normalizeDeploymentVersion({ buildNumber: 0 }), null);
});

test('deployment generator writes a manifest and stamps the worker cache version', () => {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'yzu-deployment-version-'));
  const manifestPath = path.join(tempDirectory, 'version.json');
  const serviceWorkerPath = path.join(tempDirectory, 'sw.js');
  fs.writeFileSync(serviceWorkerPath, "const CACHE_VERSION = 'yzu-__DEPLOY_VERSION__';\n", 'utf8');

  try {
    execFileSync(process.execPath, ['scripts/generate_deployment_version.js', manifestPath, serviceWorkerPath], {
      cwd: path.resolve('.'),
      env: {
        ...process.env,
        DEPLOY_VERSION: 'v42',
        DEPLOY_BUILD_NUMBER: '42',
        DEPLOY_COMMIT: 'abcdef1234567890',
        DEPLOY_PUBLISHED_AT: '2026-08-30T08:00:00.000Z',
      },
      encoding: 'utf8',
    });

    assert.deepEqual(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), {
      schemaVersion: 1,
      version: 'v42',
      buildNumber: 42,
      commit: 'abcdef123456',
      publishedAt: '2026-08-30T08:00:00.000Z',
    });
    assert.match(fs.readFileSync(serviceWorkerPath, 'utf8'), /yzu-v42/);
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});
