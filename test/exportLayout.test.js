// BUG-001～003 的回歸測試：課表列高與 PDF 分頁（純函式部分；實際畫面以 test/visual 的匯出工具檢查）。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { packBlocks, splitLongText } from '../src/new001/exportPaginate.js';
import { fitRows, rowOffsets, spreadRows } from '../src/new001/gridRows.js';

const sum = (list) => list.reduce((a, b) => a + b, 0);

/** 依分頁結果算出每頁實際用掉的高度。 */
function usedHeights(pages, blocks, gap) {
  return pages.map((segments) => segments.reduce((total, segment, index) => {
    const block = blocks[segment.block];
    const height = block.kind === 'table' ? block.header + sum(block.rows.slice(segment.from, segment.to)) : block.height;
    return total + height + (index ? gap : 0);
  }, 0));
}

describe('PDF 分頁（BUG-003）', () => {
  it('不可分割的區塊整塊移到下一頁，不會跨頁', () => {
    const blocks = Array.from({ length: 9 }, () => ({ kind: 'atomic', height: 210 }));
    const pages = packBlocks(blocks, 1000, 12);
    assert.deepEqual(pages.map((page) => page.length), [4, 4, 1]);
    for (const used of usedHeights(pages, blocks, 12)) assert.ok(used <= 1000);
    // 每個區塊恰好出現一次、順序不變
    assert.deepEqual(pages.flat().map((segment) => segment.block), blocks.map((_, index) => index));
  });

  it('表格只在列之間分頁，續頁重複表頭並標示續', () => {
    const blocks = [{ kind: 'atomic', height: 100 }, { kind: 'table', header: 60, rows: Array.from({ length: 30 }, () => 40) }];
    const pages = packBlocks(blocks, 800, 10);
    const segments = pages.flat().filter((segment) => segment.block === 1);
    assert.ok(segments.length >= 2);
    assert.equal(segments[0].from, 0);
    assert.equal(segments[0].cont, false);
    for (let index = 1; index < segments.length; index += 1) {
      assert.equal(segments[index].from, segments[index - 1].to, '列不重複也不遺漏');
      assert.equal(segments[index].cont, true);
    }
    assert.equal(segments.at(-1).to, 30);
    for (const used of usedHeights(pages, blocks, 10)) assert.ok(used <= 800);
  });

  it('頁面剩餘空間連一列都放不下時換頁，不產生空白頁', () => {
    const blocks = [{ kind: 'atomic', height: 770 }, { kind: 'table', header: 40, rows: [50, 50] }];
    const pages = packBlocks(blocks, 800, 10);
    assert.equal(pages.length, 2);
    assert.ok(pages.every((page) => page.length > 0));
    assert.deepEqual(pages[1][0], { block: 1, from: 0, to: 2, cont: false });
  });

  it('剛好貼齊頁面邊界的內容不換頁', () => {
    const blocks = [{ kind: 'atomic', height: 395 }, { kind: 'atomic', height: 395 }];
    assert.equal(packBlocks(blocks, 800, 10).length, 1);
    assert.equal(packBlocks(blocks, 799, 10).length, 2);
  });

  it('單一區塊比一整頁還高：獨佔一頁並標記 oversize（呼叫端縮放，不裁切），不會無限換頁', () => {
    const pages = packBlocks([{ kind: 'atomic', height: 100 }, { kind: 'atomic', height: 2000 }, { kind: 'atomic', height: 100 }], 800, 10);
    assert.equal(pages.length, 3);
    assert.equal(pages[1][0].oversize, true);
    const table = packBlocks([{ kind: 'table', header: 40, rows: [50, 1200, 50] }], 800, 10);
    assert.equal(table.length, 3);
    assert.equal(table[1][0].oversize, true);
  });

  it('空表格（顯示「沒有資料」）仍是一個區塊', () => {
    const pages = packBlocks([{ kind: 'table', header: 80, rows: [] }], 800, 10);
    assert.deepEqual(pages, [[{ block: 0, from: 0, to: 0, cont: false }]]);
  });

  it('長文字依行與字數切段', () => {
    const text = Array.from({ length: 30 }, (_, index) => `第 ${index + 1} 行`).join('\n');
    const chunks = splitLongText(text, 14);
    assert.equal(chunks.length, 3);
    assert.equal(chunks.join('\n'), text);
    assert.equal(splitLongText('字'.repeat(1000), 14, 420).length, 1);
    assert.equal(splitLongText('字'.repeat(1000), 1, 420).length, 3);
    assert.deepEqual(splitLongText('短'), ['短']);
  });

  it('可用高度必須大於 0', () => {
    assert.throws(() => packBlocks([], 0, 0));
  });
});

describe('課表列高（BUG-001）', () => {
  it('只加高需要的那幾節，其他節維持最小高度', () => {
    const rows = fitRows([{ start: 3, end: 4, need: 260 }, { start: 6, end: 6, need: 90 }], 10, 58);
    assert.equal(rows[2] + rows[3] >= 260, true);
    assert.equal(rows[5], 90);
    assert.equal(rows[0], 58);
    assert.equal(rows[9], 58);
  });

  it('重疊的區塊都放得下', () => {
    const needs = [{ start: 2, end: 3, need: 200 }, { start: 3, end: 3, need: 150 }, { start: 1, end: 4, need: 500 }];
    const rows = fitRows(needs, 10, 40);
    for (const { start, end, need } of needs) assert.ok(sum(rows.slice(start - 1, end)) >= need);
  });

  it('畫面上有每節上限；匯出沒有上限', () => {
    assert.equal(fitRows([{ start: 1, end: 1, need: 400 }], 3, 58, 120)[0], 120);
    assert.equal(fitRows([{ start: 1, end: 1, need: 400 }], 3, 58)[0], 400);
  });

  it('剩下的空間平均分給每一節，總高度剛好填滿', () => {
    const rows = spreadRows([58, 120, 58], 600);
    assert.equal(sum(rows), 600);
    assert.ok(rows[1] > rows[0]);
    assert.deepEqual(spreadRows([300, 300], 500), [300, 300]);
  });

  it('上緣位置為累加列高', () => {
    assert.deepEqual(rowOffsets([10, 20, 30]), [0, 10, 30, 60]);
  });

  it('超出節數的區塊不會讓列高變成 NaN', () => {
    const rows = fitRows([{ start: 12, end: 14, need: 300 }, { start: 0, end: 1, need: 100 }], 13, 50);
    assert.ok(rows.every(Number.isFinite));
    assert.ok(rows[11] + rows[12] >= 300);
  });
});
