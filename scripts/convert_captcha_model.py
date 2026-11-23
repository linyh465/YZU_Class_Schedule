"""把 yzuCourseBot 的驗證碼 CNN 權重轉成 cloud/captchaOcr.js 讀得懂的 float32 二進位檔，並產生比對用的測試資料。

用法（需要 numpy；有 onnxruntime 時會一併產生比對資料）：
    python -P scripts/convert_captcha_model.py <yzuCourseBot 目錄>

輸出：
    cloud/model/yzu-captcha.f32           依 LAYERS 順序串接的 little-endian float32
    test/fixtures/captcha-model-check.json 兩組合成輸入（不是真的驗證碼）與 onnxruntime 的輸出，供單元測試比對
"""
import json
import pathlib
import sys

import numpy as np

# 順序與形狀必須與 cloud/captchaOcr.js 的 LAYERS 一致。
LAYERS = [
    ('model_1_1/conv2d_1_1/convolution/ReadVariableOp:0', (32, 3, 3, 3)),
    ('model_1_1/conv2d_1_1/Squeeze:0', (32,)),
    ('model_1_1/conv2d_2_1/convolution/ReadVariableOp:0', (32, 32, 3, 3)),
    ('model_1_1/conv2d_2_1/Squeeze:0', (32,)),
    ('model_1_1/batch_normalization_1_1/batchnorm/mul:0', (1, 32, 1, 1)),
    ('const_fold_opt__89', (1, 32, 1, 1)),
    ('model_1_1/conv2d_3_1/convolution/ReadVariableOp:0', (64, 32, 3, 3)),
    ('model_1_1/conv2d_3_1/Squeeze:0', (64,)),
    ('model_1_1/conv2d_4_1/convolution/ReadVariableOp:0', (64, 64, 3, 3)),
    ('model_1_1/conv2d_4_1/Squeeze:0', (64,)),
    ('model_1_1/batch_normalization_2_1/batchnorm/mul:0', (1, 64, 1, 1)),
    ('const_fold_opt__87', (1, 64, 1, 1)),
    ('model_1_1/conv2d_5_1/convolution/ReadVariableOp:0', (128, 64, 3, 3)),
    ('model_1_1/conv2d_5_1/Squeeze:0', (128,)),
    ('model_1_1/conv2d_6_1/convolution/ReadVariableOp:0', (128, 128, 3, 3)),
    ('model_1_1/conv2d_6_1/Squeeze:0', (128,)),
    ('model_1_1/batch_normalization_3_1/batchnorm/mul:0', (1, 128, 1, 1)),
    ('const_fold_opt__86', (1, 128, 1, 1)),
] + [
    item
    for digit in ('digit1', 'digit2', 'digit3', 'digit4')
    for item in (
        (f'model_1_1/{digit}_1/Cast/ReadVariableOp:0', (1408, 36)),
        (f'model_1_1/{digit}_1/BiasAdd/ReadVariableOp:0', (36,)),
    )
]


def main():
    source = pathlib.Path(sys.argv[1])
    root = pathlib.Path(__file__).resolve().parent.parent
    weights = np.load(source / 'mobile_app' / 'model_weights.npz')
    parts = []
    for name, shape in LAYERS:
        array = weights[name].astype('<f4')
        if array.shape != shape:
            raise SystemExit(f'{name}: expected {shape}, got {array.shape}')
        parts.append(array.ravel())
    blob = np.concatenate(parts)
    out = root / 'cloud' / 'model' / 'yzu-captcha.f32'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(blob.tobytes())
    print(f'wrote {out} ({blob.size} floats)')

    try:
        import onnxruntime as ort
    except ImportError:
        print('onnxruntime not installed; skip fixture')
        return
    session = ort.InferenceSession(str(source / 'model.onnx'))
    rng = np.random.default_rng(20261123)
    # 合成輸入：亂數與漸層，只用來確認 JS 的運算與 ONNX 一致。
    inputs = [
        rng.random((20, 60, 3), dtype=np.float32),
        np.tile(np.linspace(0, 1, 60, dtype=np.float32)[None, :, None], (20, 1, 3)),
    ]
    cases = []
    for image in inputs:
        outputs = session.run(None, {session.get_inputs()[0].name: image[None]})
        cases.append({
            'input': [round(float(v), 6) for v in image.ravel()],
            'logits': [[round(float(v), 5) for v in head[0]] for head in outputs],
        })
    fixture = root / 'test' / 'fixtures' / 'captcha-model-check.json'
    fixture.parent.mkdir(parents=True, exist_ok=True)
    fixture.write_text(json.dumps({'shape': [20, 60, 3], 'cases': cases}), encoding='utf-8')
    print(f'wrote {fixture}')


if __name__ == '__main__':
    main()
