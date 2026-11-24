// src/new001/exportLayout.js
// 匯出頁面的尺寸與背景色（元件與截圖流程共用）。

/** A4 直式的頁面寬度（CSS px）；高度 = 寬 × √2。 */
export const PAGE_WIDTH = 1120;
export const PAGE_HEIGHT = Math.round(PAGE_WIDTH * Math.SQRT2);
export const BACKGROUND = { day: '#FFFDF8', night: '#121822' };
export const PAGE_STYLE = { width: PAGE_WIDTH, minHeight: PAGE_HEIGHT };
