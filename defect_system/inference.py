"""Trusted local ONNX inference for the verified six-class YOLO11 model."""
import ast
import hashlib
import json
import threading
from pathlib import Path

import numpy as np

EXPECTED_CLASSES = ['crazing', 'inclusion', 'patches', 'pitted_surface', 'rolled-in_scale', 'scratches']


def letterbox(rgb, size=320):
    """RGB uint8 -> normalized BCHW, preserving aspect ratio and center padding."""
    import cv2
    height, width = rgb.shape[:2]
    scale = min(size / height, size / width)
    resized = (round(width * scale), round(height * scale))
    left = round((size - resized[0]) / 2 - .1)
    top = round((size - resized[1]) / 2 - .1)
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    canvas[top:top + resized[1], left:left + resized[0]] = cv2.resize(rgb, resized, interpolation=cv2.INTER_LINEAR)
    tensor = np.ascontiguousarray(canvas.transpose(2, 0, 1)[None], dtype=np.float32) / 255.
    return tensor, scale, (left, top)


def decode_predictions(raw, threshold, scale, padding, width, height, iou_threshold=.7):
    """YOLO11 [1,4+6,N], best class per candidate, class-aware greedy NMS."""
    raw = np.asarray(raw)
    if raw.ndim != 3 or raw.shape[0] != 1 or raw.shape[1] != 10 or not np.isfinite(raw).all():
        raise ValueError('模型输出格式或数值无效。')
    candidates = raw[0].T
    labels = candidates[:, 4:].argmax(axis=1)
    scores = candidates[np.arange(len(candidates)), labels + 4]
    mask = scores > threshold
    candidates, labels, scores = candidates[mask], labels[mask], scores[mask]
    if not len(candidates):
        return []
    coords = np.column_stack((candidates[:, :2] - candidates[:, 2:4] / 2,
                              candidates[:, :2] + candidates[:, 2:4] / 2))
    order = np.argsort(-scores, kind='stable')[:30000]
    kept = []
    while len(order) and len(kept) < 300:
        first = order[0]
        kept.append(first)
        rest = order[1:]
        if not len(rest):
            break
        overlap_wh = np.maximum(0, np.minimum(coords[first, 2:], coords[rest, 2:]) - np.maximum(coords[first, :2], coords[rest, :2]))
        intersection = overlap_wh.prod(axis=1)
        first_area = np.maximum(0, coords[first, 2:] - coords[first, :2]).prod()
        areas = np.maximum(0, coords[rest, 2:] - coords[rest, :2]).prod(axis=1)
        overlaps = intersection / np.maximum(first_area + areas - intersection, 1e-7)
        order = rest[(labels[rest] != labels[first]) | (overlaps <= iou_threshold)]
    coords[:, [0, 2]] = np.clip((coords[:, [0, 2]] - padding[0]) / scale, 0, width)
    coords[:, [1, 3]] = np.clip((coords[:, [1, 3]] - padding[1]) / scale, 0, height)
    return [{'class_id': int(labels[i]), 'confidence': float(scores[i]), 'xyxy': coords[i].tolist()}
            for i in kept if coords[i, 2] > coords[i, 0] and coords[i, 3] > coords[i, 1]]


class LocalDetector:
    def __init__(self, config_path):
        self.config_path = Path(config_path)
        self.session = None
        self._fingerprint = None
        self._error = None
        self._lock = threading.RLock()

    def config(self):
        if not self.config_path.exists():
            return {}
        return json.loads(self.config_path.read_text(encoding='utf-8-sig'))

    def _ensure_model(self, config):
        path = Path(config.get('weights', ''))
        if not path.is_absolute():
            path = self.config_path.parent / path
        if not path.is_file():
            raise RuntimeError('模型文件不存在。')
        fingerprint = (json.dumps(config, sort_keys=True), path.stat().st_mtime_ns, path.stat().st_size)
        with self._lock:
            if self._fingerprint == fingerprint:
                if self._error:
                    raise RuntimeError(self._error)
                return
            self.session = None
            self._fingerprint = fingerprint
            try:
                if config.get('sha256') and hashlib.sha256(path.read_bytes()).hexdigest() != config['sha256']:
                    raise ValueError('模型文件校验不通过。')
                import onnxruntime as ort
                options = ort.SessionOptions()
                options.intra_op_num_threads = 4
                options.inter_op_num_threads = 1
                session = ort.InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])
                inputs = session.get_inputs()
                if len(inputs) != 1 or inputs[0].shape != [1, 3, 320, 320] or inputs[0].type != 'tensor(float)':
                    raise ValueError('模型输入与320像素六类检测配置不匹配。')
                names = ast.literal_eval(session.get_modelmeta().custom_metadata_map.get('names', '{}'))
                ordered = [names.get(i, names.get(str(i))) for i in range(6)]
                if ordered != EXPECTED_CLASSES or len(names) != 6:
                    raise ValueError('模型类别与NEU-DET六类不匹配。')
                probe = session.run(None, {inputs[0].name: np.zeros((1, 3, 320, 320), dtype=np.float32)})[0]
                decode_predictions(probe, .99, 1, (0, 0), 320, 320)
                self.session = session
                self._error = None
            except Exception as exc:
                self._error = str(exc)
                raise

    def status(self):
        name = '钢材表面缺陷检测模型'
        try:
            config = self.config()
            name = config.get('name', name)
            if not config.get('enabled'):
                return {'ready': False, 'name': name, 'reason': '模型未启用。'}
            self._ensure_model(config)
            return {'ready': True, 'name': name, 'reason': '模型已就绪 · 本机 CPU 推理',
                    'engine': 'ONNX Runtime CPU', 'input_size': 320, 'verified': True}
        except Exception as exc:
            return {'ready': False, 'name': name, 'reason': f'模型加载失败：{exc}'}

    def predict(self, path, threshold):
        return self.predict_detailed(path, threshold)['boxes']

    def predict_detailed(self, path, threshold):
        from PIL import Image
        status = self.status()
        if not status['ready']:
            raise RuntimeError(status['reason'])
        with Image.open(path) as image:
            rgb = np.asarray(image.convert('RGB'))
        tensor, scale, padding = letterbox(rgb)
        with self._lock:
            raw = self.session.run(None, {self.session.get_inputs()[0].name: tensor})[0]
        scores = raw[0, 4:]
        best = np.unravel_index(np.argmax(scores), scores.shape)
        return {'boxes': decode_predictions(raw, threshold, scale, padding, rgb.shape[1], rgb.shape[0]),
                'diagnostics': {'highest_candidate_confidence': float(scores[best]),
                                'highest_candidate_class': EXPECTED_CLASSES[best[0]]}}
