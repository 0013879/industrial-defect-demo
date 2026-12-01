"""Validate uploaded images and render annotation boxes."""
import io
import math
import warnings
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps, UnidentifiedImageError

CLASSES = [
    {'id': 0, 'key': 'crazing', 'name': '裂纹'},
    {'id': 1, 'key': 'inclusion', 'name': '夹杂'},
    {'id': 2, 'key': 'patches', 'name': '斑块'},
    {'id': 3, 'key': 'pitted_surface', 'name': '麻点'},
    {'id': 4, 'key': 'rolled-in_scale', 'name': '氧化铁皮'},
    {'id': 5, 'key': 'scratches', 'name': '划痕'},
]
MAX_BYTES = 12 * 1024 * 1024
MAX_PIXELS = 16_000_000
COLORS = ['#2563eb', '#dc6528', '#7c3aed', '#0c8678', '#c13e68', '#147eac']


def decode_image(content, filename):
    if Path(filename).suffix.lower() not in ('.jpg', '.jpeg', '.png', '.bmp', '.webp'):
        raise ValueError('仅支持 JPG、PNG、BMP、WebP 图片。')
    if not content or len(content) > MAX_BYTES:
        raise ValueError('图片不能为空，且每张不得超过 12 MB。')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as source:
                if source.width * source.height > MAX_PIXELS:
                    raise ValueError('图片不得超过 1600 万像素。')
                source.load()
                return ImageOps.exif_transpose(source).convert('RGB')
    except (UnidentifiedImageError, OSError, Image.DecompressionBombWarning, Image.DecompressionBombError) as exc:
        raise ValueError('图片损坏或无法解码，请换一张图片。') from exc


def normalize_boxes(boxes, width, height):
    clean = []
    for box in boxes:
        category = int(box['class_id'])
        if not 0 <= category < len(CLASSES):
            raise ValueError('模型输出了未知类别。')
        points = [float(v) for v in box['xyxy']]
        confidence = box.get('confidence')
        if len(points) != 4 or not all(math.isfinite(v) for v in points):
            raise ValueError('模型输出了无效坐标。')
        if confidence is not None and (not math.isfinite(float(confidence)) or not 0 <= float(confidence) <= 1):
            raise ValueError('模型输出了无效置信度。')
        x1, y1, x2, y2 = points
        points = [max(0, min(width, x1)), max(0, min(height, y1)),
                  max(0, min(width, x2)), max(0, min(height, y2))]
        if points[2] <= points[0] or points[3] <= points[1]:
            raise ValueError('模型输出了无效矩形。')
        clean.append({'class_id': category, 'label': CLASSES[category]['name'],
                      'key': CLASSES[category]['key'], 'confidence': confidence, 'xyxy': points})
    return clean


def annotate(source, target, boxes):
    with Image.open(source) as original:
        image = original.convert('RGB')
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=max(11, min(20, image.width // 18)))
    for box in boxes:
        color = COLORS[box['class_id']]
        x1, y1, x2, y2 = box['xyxy']
        label = box['key']
        if box['confidence'] is not None:
            label += f" {box['confidence']:.2f}"
        draw.rectangle((x1, y1, x2, y2), outline=color, width=max(2, image.width // 220))
        text_y = max(0, y1 - 17)
        bounds = draw.textbbox((x1, text_y), label, font=font)
        draw.rectangle(bounds, fill=color)
        draw.text((x1, text_y), label, fill='white', font=font)
    image.save(target, format='PNG')
