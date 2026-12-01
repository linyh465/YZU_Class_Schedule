const viteEnvironment = import.meta.env || {};

function parseBuildNumber(value) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export const currentAppVersion = String(viteEnvironment.VITE_APP_VERSION || '開發版');
/** 發行版本（package.json 的 version，例如 1.7.0）與建置時的 git commit。 */
export const appRelease = String(viteEnvironment.VITE_APP_RELEASE || '');
export const appCommit = String(viteEnvironment.VITE_APP_COMMIT || '').slice(0, 7);

/** 給使用者看的版本：v1.7.0；沒有版本號時（例如測試環境）回傳空字串。 */
export function releaseLabel(release = appRelease) {
  const value = String(release || '').trim().replace(/^v/i, '');
  return /^\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?$/.test(value) ? `v${value}` : '';
}

/** 給除錯用的建置資訊：gcp-1796082686 · 44284cf。 */
export function buildLabel(build = currentAppVersion, commit = appCommit) {
  return [build, commit].filter(Boolean).join(' · ');
}
export const currentAppBuildNumber = parseBuildNumber(viteEnvironment.VITE_APP_BUILD_NUMBER);

export function appVersionUrl() {
  const base = String(viteEnvironment.BASE_URL || '/YZU_Class_Schedule/').replace(/\/?$/, '/');
  return `${base}version.json`;
}

export function normalizeDeploymentVersion(value) {
  if (!value || typeof value !== 'object') return null;
  const buildNumber = parseBuildNumber(value.buildNumber);
  const version = String(value.version || (buildNumber > 0 ? `v${buildNumber}` : '')).trim();
  if (!version) return null;

  return {
    version,
    buildNumber,
    commit: String(value.commit || '').trim(),
    publishedAt: value.publishedAt || null,
  };
}

export function isNewerDeployment(currentBuildNumber, latestDeployment) {
  return Boolean(latestDeployment && latestDeployment.buildNumber > parseBuildNumber(currentBuildNumber));
}
