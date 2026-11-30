// src/new001/exportCalibrate.js
// 匯出圓角標籤（修別、課綱、續上頁）文字的垂直校正（純函式，方便測試）。
// html2canvas 依字型的 ascent 畫字，和瀏覽器的排版有落差：同樣置中的文字，截圖後會偏低 1–2px（不同裝置與字型差異不同）。
// 匯出前先截一個黑框黑字的樣本標籤，量出文字墨跡上下留白的差距，再把標籤文字往反方向移動同樣的距離。

/**
 * 量測截圖中「框內文字」偏離垂直中心的距離（CSS px；正值表示文字偏低）。
 * rgba：ImageData.data；width、height：畫布像素；scale：截圖倍率；量不到時回傳 0。
 */
export function measurePillOffset(rgba, width, height, scale = 1, { threshold = 128, border = 3 } = {}) {
  if (!rgba || width < 4 || height < 4) return 0;
  const dark = (x, y) => {
    const i = (y * width + x) * 4;
    return (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3 < threshold;
  };
  const cx = Math.floor(width / 2);
  let top = 0;
  while (top < height && !dark(cx, top)) top += 1;
  let bottom = height - 1;
  while (bottom > top && !dark(cx, bottom)) bottom -= 1;
  if (bottom - top < 6) return 0;
  // 跳過上下框線（border × 倍率），只看中間 30%–70% 的範圍（短標籤的兩端是圓角框線，會被誤認成文字）。
  const skip = Math.max(1, Math.round(border * scale));
  const left = Math.floor(width * 0.3);
  const right = Math.ceil(width * 0.7);
  const rows = [];
  for (let y = top + skip; y <= bottom - skip; y += 1) {
    for (let x = left; x < right; x += 1) {
      if (dark(x, y)) { rows.push(y); break; }
    }
  }
  if (!rows.length) return 0;
  const gapTop = rows[0] - top;
  const gapBottom = bottom - rows[rows.length - 1];
  return (gapTop - gapBottom) / 2 / scale;
}

/** 校正量：限制在 ±6px，四捨五入到 0.25px。 */
export function pillShift(offset) {
  if (!Number.isFinite(offset)) return 0;
  const value = Math.max(-6, Math.min(6, -offset));
  return Math.round(value * 4) / 4;
}
