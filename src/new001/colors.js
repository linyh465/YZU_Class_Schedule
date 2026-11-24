// src/new001/colors.js
// F10：課表配色。使用者為必修、選修、通識各選一個顏色，存在這台裝置；畫面與匯出的圖片／PDF 都套用。
import { useCallback, useMemo, useState } from 'react';

const KEY = 'yzu_new001_course_colors_v1';
export const COLOR_CATS = ['req', 'ele', 'ge'];
export const COLOR_PRESETS = ['#1C2B44', '#5E4517', '#1F5546', '#7A2E5B', '#2F5D8A', '#8C6A2C', '#A33A2B', '#3D6B2F', '#5B4B8A', '#2D7A7A'];
const HEX = /^#[0-9a-fA-F]{6}$/;

export function readCourseColors() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return Object.fromEntries(COLOR_CATS.filter((cat) => HEX.test(raw?.[cat] || '')).map((cat) => [cat, raw[cat]]));
  } catch { return {}; }
}

/** 顏色 → CSS 變數（背景淡、字色深、框線中間），淺色與深色主題都能用。 */
export function courseColorVars(colors) {
  const vars = {};
  for (const cat of COLOR_CATS) {
    const hex = colors?.[cat];
    if (!HEX.test(hex || '')) continue;
    vars[`--${cat}Bg`] = `color-mix(in srgb, ${hex} 16%, var(--surface))`;
    vars[`--${cat}Ink`] = `color-mix(in srgb, ${hex} 78%, var(--ink))`;
    vars[`--${cat}Line`] = `color-mix(in srgb, ${hex} 42%, var(--surface))`;
  }
  return vars;
}

export function useCourseColors() {
  const [colors, setColors] = useState(readCourseColors);
  const save = useCallback((next) => {
    setColors(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* 只影響本機 */ }
  }, []);
  const setColor = useCallback((cat, hex) => save({ ...readCourseColors(), [cat]: hex }), [save]);
  const reset = useCallback(() => save({}), [save]);
  const style = useMemo(() => courseColorVars(colors), [colors]);
  return { colors, setColor, reset, style };
}
