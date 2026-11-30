// 匯出圓角標籤文字校正（BUG-002 後續）：以合成的像素驗證量測與校正量。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { measurePillOffset, pillShift } from '../src/new001/exportCalibrate.js';

/** 畫一個 width×height 的白底：上下 2px 黑色框線、圓角兩端，文字墨跡在 inkTop–inkBottom 列。 */
function pill(width, height, inkTop, inkBottom) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const paint = (x, y) => { const i = (y * width + x) * 4; data[i] = data[i + 1] = data[i + 2] = 0; };
  for (let x = 0; x < width; x += 1) { paint(x, 0); paint(x, 1); paint(x, height - 1); paint(x, height - 2); }
  // 兩端的圓角框線（短標籤時會落在左右 20% 的範圍內）
  for (let y = 0; y < height; y += 1) { paint(Math.floor(width * 0.22), y); paint(Math.ceil(width * 0.78), y); }
  for (let y = inkTop; y <= inkBottom; y += 1) for (let x = Math.floor(width * 0.4); x < Math.floor(width * 0.6); x += 1) paint(x, y);
  return data;
}

describe('匯出標籤文字校正', () => {
  it('文字偏低時量出正值，校正量為反方向', () => {
    // 2 倍截圖：上方留白 13、下方留白 7 → 偏低 1.5 CSS px
    const offset = measurePillOffset(pill(128, 48, 13, 40), 128, 48, 2);
    assert.equal(offset, 1.5);
    assert.equal(pillShift(offset), -1.5);
  });

  it('置中時為 0；偏高時為負值', () => {
    assert.equal(measurePillOffset(pill(128, 48, 10, 37), 128, 48, 2), 0);
    assert.equal(measurePillOffset(pill(128, 48, 8, 35), 128, 48, 2), -1);
  });

  it('兩端的圓角框線不會被當成文字', () => {
    assert.equal(measurePillOffset(pill(128, 48, 13, 40), 128, 48, 2), 1.5);
  });

  it('量不到時不校正，校正量有上限並取到 0.25px', () => {
    assert.equal(measurePillOffset(new Uint8ClampedArray(16 * 4).fill(255), 4, 4, 1), 0);
    assert.equal(measurePillOffset(null, 0, 0, 1), 0);
    assert.equal(pillShift(20), -6);
    assert.equal(pillShift(1.13), -1.25);
    assert.equal(pillShift(Number.NaN), 0);
  });
});
