// src/new001/gridRows.js
// BUG-001：週課表每一節的列高（純函式，方便測試）。
// 舊版所有列一樣高、課名超過兩行就被截掉；現在先量出每個區塊的內容需要多高，
// 只加高真的需要的那幾節，其餘的列維持原本高度，匯出時再把剩下的空間平均分給每一節。

/**
 * @param {Array<{start:number, end:number, need:number}>} needs 每個區塊（第 start～end 節）至少需要的總高度
 * @param {number} periods 節數
 * @param {number} base 每節的最小高度
 * @param {number} [cap] 每節的最大高度（畫面上用；匯出不設上限）
 * @returns {number[]} 每一節的列高（索引 0 為第 1 節）
 */
export function fitRows(needs, periods, base, cap = Infinity) {
  const rows = Array.from({ length: Math.max(0, periods) }, () => base);
  // 先處理跨節少的區塊（單節課直接決定該節高度），再處理跨多節的。
  const list = [...needs].filter((item) => item.start >= 1 && item.end >= item.start && item.start <= periods)
    .sort((a, b) => (a.end - a.start) - (b.end - b.start) || a.start - b.start);
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    for (const { start, end, need } of list) {
      const last = Math.min(end, periods);
      const span = last - start + 1;
      let sum = 0;
      for (let period = start; period <= last; period += 1) sum += rows[period - 1];
      const deficit = Math.ceil(need) - sum;
      if (deficit <= 0) continue;
      const each = Math.ceil(deficit / span);
      for (let period = start; period <= last; period += 1) rows[period - 1] = Math.min(cap, rows[period - 1] + each);
      changed = true;
    }
    if (!changed) break;
  }
  return rows;
}

/** 列高總和小於 total 時，把多出來的空間平均分給每一節（整數像素，餘數給最後幾節）。 */
export function spreadRows(rows, total) {
  const sum = rows.reduce((acc, value) => acc + value, 0);
  if (!rows.length || sum >= total) return [...rows];
  const extra = Math.floor(total - sum);
  const each = Math.floor(extra / rows.length);
  const remainder = extra - each * rows.length;
  return rows.map((value, index) => value + each + (index >= rows.length - remainder ? 1 : 0));
}

/** 每一節的上緣位置（累加列高）。 */
export function rowOffsets(rows) {
  const offsets = [0];
  for (const value of rows) offsets.push(offsets[offsets.length - 1] + value);
  return offsets;
}
