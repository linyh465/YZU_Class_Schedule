// scripts/whatsNew.js
// 「本版新功能」（1.9.0）：從 CHANGELOG.md 產生給使用者看的更新說明。
// 每個版本（## 1.9.0 — 日期 — 標題）底下可以有兩個小節，只有這兩個小節會出現在網站上：
//   ### 使用者看得到的變化      （中文，條列）
//   ### What you'll notice      （英文，條列；沒有時英文介面也顯示中文）
// 其他內容（技術細節、伺服器、部署）不會出現在網站上。vite.config.js 在建置時呼叫這裡，結果放進 VITE_WHATS_NEW。

const VERSION_HEADING = /^##\s+(\d+\.\d+\.\d+)\s*(?:—|-)\s*(\d{4}-\d{2}-\d{2})?\s*(?:—|-)?\s*(.*)$/;
const ZH_HEADING = /^###\s+使用者看得到的變化\s*$/;
const EN_HEADING = /^###\s+What you(?:'|’)ll notice\s*$/i;

/** 去掉 Markdown 的粗體、行內程式碼與連結語法，只留文字。 */
function plain(text) {
  return String(text)
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

/**
 * 解析 CHANGELOG 文字，回傳最新 limit 個「有使用者說明」的版本：
 * [{ version, date, title, zh: [文字], en: [文字] }]（新的在前）。
 */
export function parseWhatsNew(markdown, { limit = 5, maxItems = 8 } = {}) {
  const entries = [];
  let current = null;
  let section = null;
  for (const raw of String(markdown || '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    const heading = line.match(VERSION_HEADING);
    if (heading) {
      current = { version: heading[1], date: heading[2] || '', title: plain(heading[3] || ''), zh: [], en: [] };
      entries.push(current);
      section = null;
      continue;
    }
    if (!current) continue;
    if (ZH_HEADING.test(line)) { section = 'zh'; continue; }
    if (EN_HEADING.test(line)) { section = 'en'; continue; }
    if (/^#{1,3}\s/.test(line)) { section = null; continue; }
    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    if (section && bullet && current[section].length < maxItems) current[section].push(plain(bullet[1]).slice(0, 300));
  }
  return entries.filter((entry) => entry.zh.length || entry.en.length).slice(0, limit);
}
