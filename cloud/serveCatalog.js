import { createServer } from 'node:http';
import { catalogBucket, catalogObjectName, readHead } from './catalogStore.js';
import { classifyCatalogRequest } from './catalogRoute.js';

const bucket = catalogBucket();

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
  const route = classifyCatalogRequest(request.method, request.url);
  if (route.kind === 'method_not_allowed') {
    response.setHeader('Allow', 'GET, HEAD');
    return send(request, response, 405, { error: 'method_not_allowed' });
  }
  if (route.kind === 'bad_request') return send(request, response, 400, { error: 'query_not_allowed' });
  if (route.kind === 'health') return send(request, response, 200, { status: 'ok' });

  try {
    if (route.kind === 'head') {
      const { head } = await readHead(bucket);
      return head
        ? send(request, response, 200, head, 'public, max-age=0, s-maxage=45')
        : send(request, response, 404, { error: 'catalog_not_published' });
    }

    let objectName;
    if (route.kind === 'version') {
      try { objectName = catalogObjectName(route.version, route.fileName); } catch { /* No matching catalog file */ }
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
