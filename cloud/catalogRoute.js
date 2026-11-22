// Pure request classification for the public read-only catalog service.
const versionPath = /^\/catalog\/v1\/versions\/([^/]+)\/([^/]+)$/;

/**
 * @returns {{kind:'method_not_allowed'}|{kind:'bad_request'}|{kind:'health'}|{kind:'head'}|
 *           {kind:'version', version:string, fileName:string}|{kind:'not_found'}}
 */
export function classifyCatalogRequest(method, rawUrl) {
  if (method !== 'GET' && method !== 'HEAD') return { kind: 'method_not_allowed' };
  const url = String(rawUrl ?? '');
  const queryAt = url.indexOf('?');
  // Query strings are never used by the app; rejecting them stops CDN cache-busting.
  if (queryAt !== -1) return { kind: 'bad_request' };
  const pathname = url;
  if (pathname === '/healthz') return { kind: 'health' };
  if (pathname === '/catalog/v1/head.json') return { kind: 'head' };
  const match = pathname.match(versionPath);
  if (match) return { kind: 'version', version: match[1], fileName: match[2] };
  return { kind: 'not_found' };
}
