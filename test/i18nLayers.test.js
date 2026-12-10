// 翻譯字典的回歸測試：後面的批次覆蓋前面同名的鍵時，型別（文字或函式）必須相同。
// 曾經發生：「exportProgress」原本是詳細 PDF 的標題「課程進度」，被第三批的進度函式覆蓋，PDF 顯示「產生中 undefined/undefined」。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { enExtra, zhExtra } from '../src/new001/i18nExtra.js';
import { enV3, zhV3 } from '../src/new001/i18nV3.js';
import { enV4, zhV4 } from '../src/new001/i18nV4.js';
import { enV5, zhV5 } from '../src/new001/i18nV5.js';
import { enV6, zhV6 } from '../src/new001/i18nV6.js';
import { enV7, zhV7 } from '../src/new001/i18nV7.js';
import { enV8, zhV8 } from '../src/new001/i18nV8.js';
import { enV9, zhV9 } from '../src/new001/i18nV9.js';
import { STRINGS } from '../src/new001/i18n.js';

const kind = (value) => (typeof value === 'function' ? 'function' : typeof value);

describe('翻譯字典', () => {
  for (const [lang, layers] of [['zh', [zhExtra, zhV3, zhV4, zhV5, zhV6, zhV7, zhV8, zhV9]], ['en', [enExtra, enV3, enV4, enV5, enV6, enV7, enV8, enV9]]]) {
    it(`${lang}：同名的鍵在各批次的型別一致`, () => {
      const seen = new Map();
      const problems = [];
      layers.forEach((layer, index) => {
        for (const [key, value] of Object.entries(layer)) {
          if (key === 'errors') continue;
          const previous = seen.get(key);
          if (previous && previous.kind !== kind(value)) problems.push(`${key}: 第 ${previous.index + 1} 批是 ${previous.kind}、第 ${index + 1} 批是 ${kind(value)}`);
          seen.set(key, { kind: kind(value), index });
        }
      });
      assert.deepEqual(problems, []);
    });
  }

  it('詳細 PDF 的課程進度標題是文字，匯出進度是函式', () => {
    assert.equal(STRINGS.zh.exportWeeklyPlan, '課程進度');
    assert.equal(typeof STRINGS.zh.exportProgress, 'function');
    assert.equal(STRINGS.zh.exportPageOf(2, 5), '第 2／5 頁');
    assert.equal(STRINGS.en.exportPageOf(2, 5), 'Page 2 of 5');
  });

  it('第七批的中英文鍵一致', () => {
    assert.deepEqual(Object.keys(zhV7).sort(), Object.keys(enV7).sort());
  });
});
