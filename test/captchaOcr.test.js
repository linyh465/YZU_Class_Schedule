import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { CAPTCHA_HEIGHT, CAPTCHA_WIDTH, decodeImage, loadCaptchaModel, runCaptchaModel, toModelInput } from '../cloud/captchaOcr.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/captcha-model-check.json', import.meta.url), 'utf8'));
const model = loadCaptchaModel();

describe('驗證碼模型（純 JS）', () => {
  it('與 onnxruntime 的輸出一致（合成輸入）', () => {
    for (const { input, logits } of fixture.cases) {
      const { probabilities } = runCaptchaModel(model, Float32Array.from(input));
      probabilities.forEach((head, h) => {
        head.forEach((value, k) => assert.ok(Math.abs(value - logits[h][k]) < 2e-3, `head ${h} class ${k}: ${value} vs ${logits[h][k]}`));
        assert.equal(head.indexOf(Math.max(...head)), logits[h].indexOf(Math.max(...logits[h])));
      });
    }
  });

  it('輸出 4 個 0–9／A–Z 字元', () => {
    const { text } = runCaptchaModel(model, Float32Array.from(fixture.cases[0].input));
    assert.match(text, /^[0-9A-Z]{4}$/);
  });
});

describe('圖片解碼', () => {
  it('PNG 轉成 BGR 0–1 的 60×20 輸入', () => {
    const png = new PNG({ width: CAPTCHA_WIDTH, height: CAPTCHA_HEIGHT });
    for (let i = 0; i < png.data.length; i += 4) { png.data[i] = 255; png.data[i + 1] = 0; png.data[i + 2] = 0; png.data[i + 3] = 255; }
    const input = toModelInput(decodeImage(PNG.sync.write(png)));
    assert.equal(input.length, 3600);
    assert.deepEqual([input[0], input[1], input[2]], [0, 0, 1]);
  });

  it('BMP（24 位元、由下往上）', () => {
    const width = 2;
    const height = 1;
    const stride = 8;
    const buffer = Buffer.alloc(54 + stride);
    buffer.write('BM', 0, 'ascii');
    buffer.writeUInt32LE(54, 10);
    buffer.writeUInt32LE(40, 14);
    buffer.writeInt32LE(width, 18);
    buffer.writeInt32LE(height, 22);
    buffer.writeUInt16LE(24, 28);
    buffer.set([255, 0, 0, 0, 0, 255], 54); // 藍、紅（BGR）
    const image = decodeImage(buffer);
    assert.deepEqual([...image.data.slice(0, 8)], [0, 0, 255, 255, 255, 0, 0, 255]);
  });

  it('不支援的格式（例如 GIF）回報錯誤碼', () => {
    assert.throws(() => decodeImage(Buffer.from('GIF89a')), { code: 'captcha/format' });
  });
});
