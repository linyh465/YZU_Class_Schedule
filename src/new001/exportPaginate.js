// src/new001/exportPaginate.js
// BUG-003：PDF 分頁演算法（純函式，方便測試）。
// 舊版把整頁內容截成一張長圖再每 A4 高度切一刀，文字、卡片與表格列常被切成兩半。
// 現在先量出每個內容區塊（卡片列、表格列…）的高度，再把「完整的區塊」排進每一頁：
//  - 一般區塊（atomic）不可分割，放不下就整塊移到下一頁；
//  - 表格（table）只在列與列之間分頁，下一頁重複表頭並標示「續」；
//  - 單一區塊比一整頁還高時，獨佔一頁（由呼叫端縮放到 A4），不會無限換頁或產生空白頁。

/**
 * @param {Array<{kind:'atomic', height:number} | {kind:'table', header:number, rows:number[]}>} blocks 已量好的高度
 * @param {number} available 每頁可放內容的高度
 * @param {number} gap 區塊之間的間距
 * @returns {Array<Array<{block:number, from?:number, to?:number, cont?:boolean, oversize?:boolean}>>} 每頁的片段
 */
export function packBlocks(blocks, available, gap = 0) {
  if (!(available > 0)) throw new Error('available must be positive');
  const pages = [[]];
  let used = 0;
  const current = () => pages[pages.length - 1];
  const newPage = () => { pages.push([]); used = 0; };
  const offset = () => (current().length ? gap : 0);
  const place = (segment, height) => {
    used += offset() + height;
    current().push(segment);
  };
  blocks.forEach((block, index) => {
    if (block.kind === 'table') {
      const rows = block.rows || [];
      const header = Math.max(0, block.header || 0);
      if (!rows.length) {
        if (current().length && used + gap + header > available) newPage();
        place({ block: index, from: 0, to: 0, cont: false, ...(header > available ? { oversize: true } : {}) }, header);
        return;
      }
      let from = 0;
      while (from < rows.length) {
        const start = used + offset() + header;
        let to = from;
        let height = 0;
        while (to < rows.length && start + height + rows[to] <= available) {
          height += rows[to];
          to += 1;
        }
        if (to === from) {
          // 這一頁連一列都放不下：已經有內容就換頁再試；空白頁仍放不下（單列超過一頁）就單獨成頁。
          if (current().length) { newPage(); continue; }
          height = rows[from];
          to = from + 1;
          place({ block: index, from, to, cont: from > 0, oversize: true }, header + height);
          from = to;
          if (from < rows.length) newPage();
          continue;
        }
        place({ block: index, from, to, cont: from > 0 }, header + height);
        from = to;
        if (from < rows.length) newPage();
      }
      return;
    }
    const height = Math.max(0, block.height || 0);
    if (current().length && used + gap + height > available) newPage();
    place({ block: index, ...(height > available ? { oversize: true } : {}) }, height);
  });
  return pages.filter((page) => page.length);
}

/** 長段文字（課程進度的每週內容等）先依行切開，單一表格列不會高過一整頁。 */
export function splitLongText(text, maxLines = 14, maxChars = 420) {
  // 沒有換行的超長段落也依字數切開（每段約 maxChars 字）。
  const lines = String(text ?? '').split(/\r?\n/).flatMap((line) => {
    if (line.length <= maxChars) return [line];
    const parts = [];
    for (let index = 0; index < line.length; index += maxChars) parts.push(line.slice(index, index + maxChars));
    return parts;
  });
  if (lines.length <= maxLines) return [lines.join('\n')];
  const chunks = [];
  for (let index = 0; index < lines.length; index += maxLines) chunks.push(lines.slice(index, index + maxLines).join('\n'));
  return chunks;
}
