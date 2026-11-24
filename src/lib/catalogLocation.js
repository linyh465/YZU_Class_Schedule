let cloudDirectoryPromise;

export function getCatalogDirectory(fallback = 'data') {
  if (fallback !== 'data' || import.meta.env?.VITE_CLOUD_CATALOG !== 'true') {
    return Promise.resolve(fallback);
  }

  cloudDirectoryPromise ??= fetch('/catalog/v1/head.json', {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(4500),
  }).then(async (response) => {
    if (!response.ok) return fallback;
    const head = await response.json();
    return head?.schemaVersion === 1 && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(head.version)
      ? `catalog/v1/versions/${head.version}`
      : fallback;
  }).catch(() => fallback);

  return cloudDirectoryPromise;
}
