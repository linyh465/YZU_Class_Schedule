const viteEnvironment = import.meta.env || {};

function parseBuildNumber(value) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export const currentAppVersion = String(viteEnvironment.VITE_APP_VERSION || '開發版');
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
