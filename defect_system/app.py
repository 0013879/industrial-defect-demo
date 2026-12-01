"""Local API and static app for the first version."""
import json
import threading
import time
import uuid
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .exports import make_csv, make_report, make_zip
from .images import CLASSES, MAX_BYTES, annotate, decode_image, normalize_boxes
from .inference import LocalDetector
from .storage import Store, now

PROJECT = Path(__file__).resolve().parents[1]


class TaskRequest(BaseModel):
    image_ids: list[str] = Field(min_length=1, max_length=30)
    threshold: float = Field(default=0.25, ge=0.01, le=0.99)
    name: str = Field(default='钢材表面检测', min_length=1, max_length=80)


class ReviewRequest(BaseModel):
    status: Literal['unreviewed', 'reviewed', 'needs_review']
    note: str = Field(default='', max_length=2000)
    expected_revision: int = Field(ge=0)


def create_app(data_dir=None, detector=None, *, public_demo=False):
    store = Store(data_dir or PROJECT / 'data')
    store.recover_interrupted()
    detector = detector if detector is not None else LocalDetector(PROJECT / 'model_config.json')
    lock = threading.Lock()
    app = FastAPI(title='工业表面缺陷检测与分析系统', version='1.0', docs_url=None, redoc_url=None)

    def get_record(table, identifier):
        record = store.get(table, identifier)
        if not record:
            raise HTTPException(404, '记录不存在。')
        return record

    def with_reviews(task):
        reviews = store.reviews(task['id'])
        for result in task['results']:
            result['review'] = reviews.get(result['image_id'], {'status': 'unreviewed', 'note': '', 'revision': 0, 'updated_at': None})
            if 'width' not in result:
                image = store.get('images', result['image_id'])
                if image:
                    result.update(width=image['width'], height=image['height'])
        task['review_count'] = sum(r['review']['status'] != 'unreviewed' for r in task['results'])
        return task

    def save_image(content, name, source='upload'):
        try:
            image = decode_image(content, name)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        identifier = uuid.uuid4().hex
        record = {'id': identifier, 'name': name.replace('\\', '/').split('/')[-1][:180],
                  'width': image.width, 'height': image.height, 'created_at': now(), 'source': source,
                  'url': f'/api/images/{identifier}/original'}
        image.save(store.root / 'images' / (identifier + '.png'))
        store.put('images', record)
        return record

    def run_task(records, threshold, name, mode, known_boxes=None):
        if not lock.acquire(blocking=False):
            raise HTTPException(409, '已有任务运行中，请等待完成。')
        try:
            task = {'id': uuid.uuid4().hex, 'name': name, 'mode': mode, 'status': 'running',
                    'created_at': now(), 'finished_at': None, 'threshold': threshold,
                    'model': 'NEU-DET 人工标注（非模型推理）' if known_boxes is not None else detector.status()['name'],
                    'results': [], 'image_count': len(records), 'box_count': 0}
            store.put('tasks', task)
            for record in records:
                start = time.perf_counter()
                result = {'image_id': record['id'], 'name': record['name'], 'boxes': [], 'status': 'completed',
                          'original_url': record['url'], 'annotated_url': None, 'error': None,
                          'width': record['width'], 'height': record['height']}
                try:
                    source = store.root / 'images' / (record['id'] + '.png')
                    if known_boxes is not None:
                        boxes = known_boxes[record['id']]
                    elif hasattr(detector, 'predict_detailed'):
                        prediction = detector.predict_detailed(source, threshold)
                        boxes = prediction['boxes']
                        result['diagnostics'] = prediction['diagnostics']
                    else:
                        boxes = detector.predict(source, threshold)
                    result['boxes'] = normalize_boxes(boxes, record['width'], record['height'])
                    filename = f'{task["id"]}_{record["id"]}.png'
                    annotate(source, store.root / 'annotated' / filename, result['boxes'])
                    result.update(annotated=filename, annotated_url=f'/api/tasks/{task["id"]}/images/{record["id"]}')
                except Exception as exc:
                    result.update(status='failed', boxes=[], error=f'处理失败：{exc}')
                result['elapsed_ms'] = round((time.perf_counter() - start) * 1000, 1)
                task['results'].append(result)
                task['box_count'] += len(result['boxes'])
                store.put('tasks', task)
            failures = sum(r['status'] == 'failed' for r in task['results'])
            task['status'] = 'failed' if failures == len(records) else 'partial' if failures else 'completed'
            task['finished_at'] = now()
            store.put('tasks', task)
            return with_reviews(task)
        finally:
            lock.release()

    @app.get('/assets/inspection-surface.jpg')
    def inspection_surface():
        return FileResponse(PROJECT / 'assets' / 'samples' / 'scratches_1.jpg', media_type='image/jpeg')

    @app.get('/api/health')
    def health():
        return {'name': app.title, 'version': 'V1.0', 'model': detector.status(), 'local_only': not public_demo, 'classes': CLASSES}

    @app.get('/api/images')
    def images():
        return store.list('images')

    @app.post('/api/images')
    async def upload(files: list[UploadFile] = File(...)):
        if not 1 <= len(files) <= 30:
            raise HTTPException(400, '一次请选择 1 至 30 张图片。')
        # Validate the full batch before persisting any of it.
        pending = []
        for file in files:
            content = await file.read(MAX_BYTES + 1)
            try:
                decode_image(content, file.filename or '')
            except ValueError as exc:
                raise HTTPException(400, f'{file.filename}：{exc}') from exc
            pending.append((content, file.filename))
        return {'images': [save_image(content, name) for content, name in pending]}

    @app.get('/api/images/{identifier}/original')
    def original(identifier: str):
        get_record('images', identifier)
        return FileResponse(store.root / 'images' / (identifier + '.png'))

    @app.get('/api/tasks')
    def tasks():
        return [with_reviews(task) for task in store.list('tasks')]

    @app.get('/api/tasks/{identifier}')
    def detail(identifier: str):
        return with_reviews(get_record('tasks', identifier))

    @app.put('/api/tasks/{identifier}/reviews/{image_id}')
    def save_review(identifier: str, image_id: str, request: ReviewRequest):
        task = get_record('tasks', identifier)
        if not any(result['image_id'] == image_id for result in task['results']):
            raise HTTPException(404, '图片不属于此任务。')
        try:
            return store.save_review(identifier, image_id, request.status, request.note, request.expected_revision)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.post('/api/tasks')
    def detect(request: TaskRequest):
        records = [get_record('images', identifier) for identifier in dict.fromkeys(request.image_ids)]
        if not detector.status()['ready']:
            raise HTTPException(503, detector.status()['reason'])
        return run_task(records, request.threshold, request.name, 'inference')

    @app.post('/api/demo')
    def demo():
        manifest = json.loads((PROJECT / 'assets' / 'samples' / 'manifest.json').read_text(encoding='utf-8'))
        records, known = [], {}
        for sample in manifest['samples']:
            record = save_image((PROJECT / 'assets' / 'samples' / sample['file']).read_bytes(), sample['file'], 'annotation_demo')
            records.append(record)
            known[record['id']] = sample['boxes']
        return run_task(records, 0.25, 'NEU-DET 六类标注样例', 'annotation_demo', known)

    @app.post('/api/sample-images')
    def sample_images():
        manifest = json.loads((PROJECT / 'assets' / 'samples' / 'manifest.json').read_text(encoding='utf-8'))
        return {'images': [save_image((PROJECT / 'assets' / 'samples' / sample['file']).read_bytes(), sample['file'], 'sample')
                           for sample in manifest['samples']]}

    @app.get('/api/overview')
    def overview():
        all_tasks = [with_reviews(task) for task in store.list('tasks')]
        real = [task for task in all_tasks if task['mode'] == 'inference']
        successful = [result for task in real for result in task['results'] if result['status'] == 'completed']
        counts = [dict(category, count=sum(box['class_id'] == category['id'] for result in successful for box in result['boxes'])) for category in CLASSES]
        return {'task_count': len(all_tasks), 'real_tasks': len(real), 'real_images': len(successful),
                'real_boxes': sum(len(r['boxes']) for r in successful),
                'demo_tasks': sum(task['mode'] == 'annotation_demo' for task in all_tasks),
                'uploaded_images': sum(i['source'] == 'upload' for i in store.list('images')),
                'classes': counts, 'recent_tasks': all_tasks[:5]}

    @app.get('/api/tasks/{identifier}/images/{image_id}')
    def annotated_image(identifier: str, image_id: str):
        task = get_record('tasks', identifier)
        result = next((r for r in task['results'] if r['image_id'] == image_id and r.get('annotated')), None)
        if result is None:
            raise HTTPException(404, '标注图片不存在。')
        return FileResponse(store.root / 'annotated' / result['annotated'])

    @app.get('/api/tasks/{identifier}/export.csv')
    def export_csv(identifier: str):
        task = with_reviews(get_record('tasks', identifier))
        return Response(make_csv(task, {r['image_id']: get_record('images', r['image_id']) for r in task['results']}),
                        media_type='text/csv', headers={'Content-Disposition': 'attachment; filename="detection-results.csv"'})

    @app.get('/api/tasks/{identifier}/report.html')
    def export_report(identifier: str):
        task = with_reviews(get_record('tasks', identifier))
        return HTMLResponse(make_report(task, {r['image_id']: get_record('images', r['image_id']) for r in task['results']}, store.root),
                            headers={'Content-Disposition': 'attachment; filename="task-report.html"'})

    @app.get('/api/tasks/{identifier}/images.zip')
    def export_zip(identifier: str):
        return Response(make_zip(get_record('tasks', identifier), store.root), media_type='application/zip',
                        headers={'Content-Disposition': 'attachment; filename="annotated-images.zip"'})

    app.mount('/static', StaticFiles(directory=PROJECT / 'static'), name='static')

    @app.get('/')
    def index():
        return FileResponse(PROJECT / 'static' / 'index.html')

    return app
