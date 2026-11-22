import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyCatalogRequest } from '../cloud/catalogRoute.js';

const V = '80f4af97-0000-4000-8000-000000000000';

test('allows only GET and HEAD', () => {
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    assert.equal(classifyCatalogRequest(m, '/catalog/v1/head.json').kind, 'method_not_allowed');
  }
  assert.equal(classifyCatalogRequest('HEAD', '/catalog/v1/head.json').kind, 'head');
});

test('rejects any query string, including an empty one', () => {
  for (const u of ['/catalog/v1/head.json?x=1', '/catalog/v1/head.json?', `/catalog/v1/versions/${V}/courses_115_2.json?v=2`, '/healthz?a']) {
    assert.equal(classifyCatalogRequest('GET', u).kind, 'bad_request', u);
  }
});

test('routes head, health and version files', () => {
  assert.equal(classifyCatalogRequest('GET', '/healthz').kind, 'health');
  assert.deepEqual(classifyCatalogRequest('GET', `/catalog/v1/versions/${V}/courses_115_2.json`), { kind: 'version', version: V, fileName: 'courses_115_2.json' });
});

test('everything else is not found', () => {
  for (const u of ['/', '/catalog/v1/head.json/', `/catalog/v1/versions/${V}/`, `/catalog/v1/versions/${V}/a/b.json`, '/catalog/v2/head.json']) {
    assert.equal(classifyCatalogRequest('GET', u).kind, 'not_found', u);
  }
});
