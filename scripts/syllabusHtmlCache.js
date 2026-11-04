import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

function cacheFile(directory, url) {
  return path.join(directory, `${createHash('sha256').update(String(url)).digest('hex')}.json`);
}

// The full URL includes the term and class, so another semester's syllabus
// cannot be reused when bootstrapping a newly published catalog.
export function readSyllabusHtml(directory, url) {
  if (!directory) return '';
  const file = cacheFile(directory, url);
  if (!fs.existsSync(file)) return '';
  const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (cached.url !== String(url) || typeof cached.html !== 'string' || !cached.html) {
    throw new Error(`課綱 HTML 快取內容不符：${file}`);
  }
  return cached.html;
}

export function writeSyllabusHtml(directory, url, html) {
  if (!directory) return;
  fs.mkdirSync(directory, { recursive: true });
  const file = cacheFile(directory, url);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ url: String(url), fetchedAt: new Date().toISOString(), html }), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
}
