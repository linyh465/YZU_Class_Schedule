import { createServer } from 'node:http';
import { catalogBucket, catalogObjectName, readHead } from './catalogStore.js';

const bucket = catalogBucket();
const versionPath = /^\/catalog\/v1\/versions\/([^/]+)\/([^/]+)$/;

function send(request, response, status, body, cache = 'no-store') {
  const content = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': content.length,
    'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(request.method === 'HEAD' ? undefined : content);
}

createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    return send(request, response, 405, { error: 'method_not_allowed' });
  }
  const pathname = request.url.split('?')[0];
  if (pathname === '/healthz') return send(request, response, 200, { status: 'ok' });

  try {
    if (pathname === '/catalog/v1/head.json') {
      const { head } = await readHead(bucket);
      return head
        ? send(request, response, 200, head, 'public, max-age=0, s-maxage=45')
        : send(request, response, 404, { error: 'catalog_not_published' });
    }

    const version = pathname.match(versionPath);
    let objectName;
    if (version) {
      try { objectName = catalogObjectName(version[1], version[2]); } catch { /* No matching catalog file */ }
    }
    if (!objectName) return send(request, response, 404, { error: 'not_found' });

    const [file] = await bucket.file(objectName).download();
    return send(request, response, 200, file, 'public, max-age=31536000, immutable');
  } catch (error) {
    if (Number(error.code) === 404) return send(request, response, 404, { error: 'not_found' });
    console.error(JSON.stringify({ severity: 'ERROR', message: 'Catalog read failed', code: error.code ?? null }));
    return send(request, response, 503, { error: 'catalog_unavailable' });
  }
}).listen(Number(process.env.PORT || 8080), '0.0.0.0');
