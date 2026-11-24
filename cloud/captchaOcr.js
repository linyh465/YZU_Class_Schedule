// cloud/captchaOcr.js
// 選課系統（isdna1）驗證碼辨識：與 yzuCourseBot 相同的 CNN（4 碼、0–9 與 A–Z），以純 JavaScript 推論，不需要 onnxruntime。
// 權重由 scripts/convert_captcha_model.py 從 yzuCourseBot 的 model_weights.npz 轉出，存在 cloud/model/yzu-captcha.f32。
// 只供管理員授權的選課機器人登入管理員自己的帳號使用。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

export const CAPTCHA_WIDTH = 60;
export const CAPTCHA_HEIGHT = 20;
const CLASSES = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FLAT = 128 * 1 * 11;

// 與 convert_captcha_model.py 的 LAYERS 順序相同。
const LAYERS = [
  ['conv1', [32, 3, 3, 3]], ['conv1b', [32]], ['conv2', [32, 32, 3, 3]], ['conv2b', [32]], ['bn1m', [32]], ['bn1a', [32]],
  ['conv3', [64, 32, 3, 3]], ['conv3b', [64]], ['conv4', [64, 64, 3, 3]], ['conv4b', [64]], ['bn2m', [64]], ['bn2a', [64]],
  ['conv5', [128, 64, 3, 3]], ['conv5b', [128]], ['conv6', [128, 128, 3, 3]], ['conv6b', [128]], ['bn3m', [128]], ['bn3a', [128]],
  ['d1', [FLAT, 36]], ['d1b', [36]], ['d2', [FLAT, 36]], ['d2b', [36]], ['d3', [FLAT, 36]], ['d3b', [36]], ['d4', [FLAT, 36]], ['d4b', [36]],
];

export class CaptchaError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const DEFAULT_MODEL = fileURLToPath(new URL('./model/yzu-captcha.f32', import.meta.url));

/** 讀入權重；檔案長度與 LAYERS 不符時直接失敗，避免默默辨識錯誤。 */
export function loadCaptchaModel(path = DEFAULT_MODEL) {
  const bytes = readFileSync(path);
  const all = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  const model = {};
  let offset = 0;
  for (const [name, shape] of LAYERS) {
    const size = shape.reduce((a, b) => a * b, 1);
    model[name] = all.subarray(offset, offset + size);
    offset += size;
  }
  if (offset !== all.length) throw new Error(`captcha model size mismatch: ${all.length} floats, expected ${offset}`);
  return model;
}

// ---------- 運算（輸入一律為 CHW 的 Float32Array） ----------

function conv2d(input, channels, height, width, weights, bias, outChannels, pad) {
  const outH = height + 2 * pad - 2;
  const outW = width + 2 * pad - 2;
  const out = new Float32Array(outChannels * outH * outW);
  for (let oc = 0; oc < outChannels; oc += 1) {
    const plane = oc * outH * outW;
    for (let y = 0; y < outH; y += 1) {
      for (let x = 0; x < outW; x += 1) {
        let sum = bias[oc];
        for (let ic = 0; ic < channels; ic += 1) {
          const wBase = ((oc * channels + ic) * 3) * 3;
          const iBase = ic * height * width;
          for (let ky = 0; ky < 3; ky += 1) {
            const iy = y + ky - pad;
            if (iy < 0 || iy >= height) continue;
            for (let kx = 0; kx < 3; kx += 1) {
              const ix = x + kx - pad;
              if (ix < 0 || ix >= width) continue;
              sum += input[iBase + iy * width + ix] * weights[wBase + ky * 3 + kx];
            }
          }
        }
        out[plane + y * outW + x] = sum;
      }
    }
  }
  return { data: out, channels: outChannels, height: outH, width: outW };
}

function relu(t) {
  for (let i = 0; i < t.data.length; i += 1) if (t.data[i] < 0) t.data[i] = 0;
  return t;
}

function affine(t, mul, add) {
  const size = t.height * t.width;
  for (let c = 0; c < t.channels; c += 1) {
    for (let i = 0; i < size; i += 1) t.data[c * size + i] = t.data[c * size + i] * mul[c] + add[c];
  }
  return t;
}

function maxPool(t) {
  const outH = Math.floor((t.height - 2) / 2) + 1;
  const outW = Math.floor((t.width - 2) / 2) + 1;
  const out = new Float32Array(t.channels * outH * outW);
  for (let c = 0; c < t.channels; c += 1) {
    for (let y = 0; y < outH; y += 1) {
      for (let x = 0; x < outW; x += 1) {
        const base = c * t.height * t.width;
        const a = t.data[base + (2 * y) * t.width + 2 * x];
        const b = t.data[base + (2 * y) * t.width + 2 * x + 1];
        const d = t.data[base + (2 * y + 1) * t.width + 2 * x];
        const e = t.data[base + (2 * y + 1) * t.width + 2 * x + 1];
        out[c * outH * outW + y * outW + x] = Math.max(a, b, d, e);
      }
    }
  }
  return { data: out, channels: t.channels, height: outH, width: outW };
}

function softmax(values) {
  const max = Math.max(...values);
  const exps = values.map((v) => Math.exp(v - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((v) => v / sum);
}

/**
 * 推論。input：HWC（20×60×3）的 Float32Array，BGR、0–1。
 * 回傳 { text, probabilities: number[4][36] }。
 */
export function runCaptchaModel(model, input) {
  if (input.length !== CAPTCHA_HEIGHT * CAPTCHA_WIDTH * 3) throw new CaptchaError('captcha/bad-input');
  // HWC → CHW
  const chw = new Float32Array(input.length);
  for (let y = 0; y < CAPTCHA_HEIGHT; y += 1) {
    for (let x = 0; x < CAPTCHA_WIDTH; x += 1) {
      for (let c = 0; c < 3; c += 1) chw[c * CAPTCHA_HEIGHT * CAPTCHA_WIDTH + y * CAPTCHA_WIDTH + x] = input[(y * CAPTCHA_WIDTH + x) * 3 + c];
    }
  }
  let t = { data: chw, channels: 3, height: CAPTCHA_HEIGHT, width: CAPTCHA_WIDTH };
  t = relu(conv2d(t.data, t.channels, t.height, t.width, model.conv1, model.conv1b, 32, 1));
  t = relu(conv2d(t.data, t.channels, t.height, t.width, model.conv2, model.conv2b, 32, 0));
  t = maxPool(affine(t, model.bn1m, model.bn1a));
  t = relu(conv2d(t.data, t.channels, t.height, t.width, model.conv3, model.conv3b, 64, 1));
  t = relu(conv2d(t.data, t.channels, t.height, t.width, model.conv4, model.conv4b, 64, 0));
  t = maxPool(affine(t, model.bn2m, model.bn2a));
  t = relu(conv2d(t.data, t.channels, t.height, t.width, model.conv5, model.conv5b, 128, 1));
  t = relu(conv2d(t.data, t.channels, t.height, t.width, model.conv6, model.conv6b, 128, 0));
  t = affine(t, model.bn3m, model.bn3a);
  // CHW → HWC 再攤平（與 Keras 的 Flatten 順序一致）。
  const flat = new Float32Array(FLAT);
  for (let y = 0; y < t.height; y += 1) {
    for (let x = 0; x < t.width; x += 1) {
      for (let c = 0; c < t.channels; c += 1) flat[(y * t.width + x) * t.channels + c] = t.data[c * t.height * t.width + y * t.width + x];
    }
  }
  const probabilities = [['d1', 'd1b'], ['d2', 'd2b'], ['d3', 'd3b'], ['d4', 'd4b']].map(([w, b]) => {
    const logits = Array.from(model[b]);
    for (let i = 0; i < FLAT; i += 1) {
      const v = flat[i];
      if (v === 0) continue;
      const row = i * 36;
      for (let k = 0; k < 36; k += 1) logits[k] += v * model[w][row + k];
    }
    return softmax(logits);
  });
  const text = probabilities.map((p) => CLASSES[p.indexOf(Math.max(...p))]).join('');
  return { text, probabilities };
}

// ---------- 圖片解碼（JPEG／PNG／BMP） ----------

function decodeBmp(buffer) {
  if (buffer.length < 54 || buffer.toString('ascii', 0, 2) !== 'BM') throw new CaptchaError('captcha/format');
  const offset = buffer.readUInt32LE(10);
  const width = buffer.readInt32LE(18);
  const rawHeight = buffer.readInt32LE(22);
  const bits = buffer.readUInt16LE(28);
  const compression = buffer.readUInt32LE(30);
  if ((bits !== 24 && bits !== 32) || compression !== 0 || width <= 0 || width > 1000 || Math.abs(rawHeight) > 1000) {
    throw new CaptchaError('captcha/format');
  }
  const height = Math.abs(rawHeight);
  const bottomUp = rawHeight > 0;
  const stride = Math.ceil((width * bits) / 32) * 4;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const row = offset + (bottomUp ? height - 1 - y : y) * stride;
    for (let x = 0; x < width; x += 1) {
      const p = row + x * (bits / 8);
      const o = (y * width + x) * 4;
      data[o] = buffer[p + 2];
      data[o + 1] = buffer[p + 1];
      data[o + 2] = buffer[p];
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/** 解出 RGBA 像素。只支援 yzuCourseBot（OpenCV）也讀得到的 JPEG、PNG、BMP。 */
/**
 * 選課系統的驗證碼回應是「圖片＋整頁 HTML」接在一起（ASP.NET 把頁面也輸出了）。
 * OpenCV 會忽略尾巴，pngjs 則會丟出 unrecognised content at end of stream；這裡先把圖片後面的資料切掉。
 */
export function trimImage(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const end = bytes.indexOf(Buffer.from('IEND', 'ascii'));
    return end > 0 ? bytes.subarray(0, Math.min(bytes.length, end + 8)) : bytes;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const end = bytes.lastIndexOf(Buffer.from([0xff, 0xd9]));
    return end > 0 ? bytes.subarray(0, end + 2) : bytes;
  }
  return bytes;
}

export function decodeImage(buffer) {
  const bytes = trimImage(Buffer.from(buffer));
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const image = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 1, maxMemoryUsageInMB: 32 });
    return { width: image.width, height: image.height, data: image.data };
  }
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const image = PNG.sync.read(bytes);
    return { width: image.width, height: image.height, data: image.data };
  }
  if (bytes.toString('ascii', 0, 2) === 'BM') return decodeBmp(bytes);
  throw new CaptchaError('captcha/format');
}

/** RGBA → 模型輸入（HWC、BGR、0–1）。尺寸不是 60×20 時以最近鄰縮放。 */
export function toModelInput(image) {
  const out = new Float32Array(CAPTCHA_HEIGHT * CAPTCHA_WIDTH * 3);
  for (let y = 0; y < CAPTCHA_HEIGHT; y += 1) {
    const sy = Math.min(image.height - 1, Math.floor((y * image.height) / CAPTCHA_HEIGHT));
    for (let x = 0; x < CAPTCHA_WIDTH; x += 1) {
      const sx = Math.min(image.width - 1, Math.floor((x * image.width) / CAPTCHA_WIDTH));
      const p = (sy * image.width + sx) * 4;
      const o = (y * CAPTCHA_WIDTH + x) * 3;
      out[o] = image.data[p + 2] / 255;
      out[o + 1] = image.data[p + 1] / 255;
      out[o + 2] = image.data[p] / 255;
    }
  }
  return out;
}

/** 讀入驗證碼圖片並辨識；回傳 4 碼字串。 */
export function createCaptchaReader(model = loadCaptchaModel()) {
  return (buffer) => runCaptchaModel(model, toModelInput(decodeImage(buffer))).text;
}
