import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readSyllabusHtml, writeSyllabusHtml } from '../scripts/syllabusHtmlCache.js';

test('shares a downloaded syllabus only for the exact term, course, and class URL', (t) => {
  const parent = path.resolve('.crawler-backups');
  fs.mkdirSync(parent, { recursive: true });
  const directory = fs.mkdtempSync(path.join(parent, 'test-syllabus-'));
  t.after(() => {
    fs.readdirSync(directory).forEach((file) => fs.unlinkSync(path.join(directory, file)));
    fs.rmdirSync(directory);
  });
  const url = 'https://portalfun.yzu.edu.tw/cosSelect/Cos_Plan.aspx?y=115&s=2&id=CS101&c=A';
  assert.equal(readSyllabusHtml(directory, url), '');
  writeSyllabusHtml(directory, url, '<div id="Cos_info">115-2 course</div>');
  assert.match(readSyllabusHtml(directory, new URL(url)), /115-2 course/);
  assert.equal(readSyllabusHtml(directory, url.replace('s=2', 's=1')), '');
  assert.equal(readSyllabusHtml(directory, url.replace('c=A', 'c=B')), '');
  const file = path.join(directory, fs.readdirSync(directory)[0]);
  fs.writeFileSync(file, JSON.stringify({ url: url.replace('s=2', 's=1'), html: 'wrong semester' }));
  assert.throws(() => readSyllabusHtml(directory, url), /快取內容不符/);
});
