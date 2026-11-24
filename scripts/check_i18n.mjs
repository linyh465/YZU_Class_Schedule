// scripts/check_i18n.mjs
// 列出 src/new001 用到、但字典裡沒有的翻譯鍵（node scripts/check_i18n.mjs）。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const { STRINGS, LANGS } = await import(pathToFileURL('src/new001/i18n.js').href);
const files = fs.readdirSync('src/new001').filter((file) => /\.(jsx|js)$/.test(file)).map((file) => `src/new001/${file}`);
const used = new Set();
for (const file of files) for (const match of fs.readFileSync(file, 'utf8').matchAll(/\bt\('([A-Za-z0-9_]+)'/g)) used.add(match[1]);
let missing = 0;
for (const lang of LANGS) {
  const keys = [...used].filter((key) => !(key in STRINGS[lang]) && !(key in STRINGS.en));
  if (keys.length) { missing += keys.length; console.log(`${lang}: ${keys.join(' ')}`); }
}
const zhOnly = [...used].filter((key) => !(key in STRINGS.zh));
if (zhOnly.length) { missing += zhOnly.length; console.log(`zh: ${zhOnly.join(' ')}`); }
process.exitCode = missing ? 1 : 0;
