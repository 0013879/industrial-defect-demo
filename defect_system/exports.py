"""Export only stored results, with spreadsheet and HTML escaping."""
import base64
import csv
import html
import io
import zipfile

from PIL import Image

MODE_LABELS = {'annotation_demo': '标注样例演示', 'inference': '真实模型检测'}
REVIEW_LABELS = {'unreviewed': '未复核', 'reviewed': '已查看', 'needs_review': '需进一步复核'}


def safe_cell(value):
    text = str(value)
    return "'" + text if text.lstrip().startswith(('=', '+', '-', '@')) or text.startswith(('\t', '\r', '\n')) else text


def make_csv(task, images):
    stream = io.StringIO(newline='')
    writer = csv.writer(stream)
    writer.writerow(['任务名称', '来源', '图片', '状态', '缺陷类别', '置信度', 'x1', 'y1', 'x2', 'y2', '说明', '复核状态', '复核备注'])
    for result in task['results']:
        prefix = [task['name'], MODE_LABELS[task['mode']], images[result['image_id']]['name'], result['status']]
        review = result.get('review', {})
        suffix = [REVIEW_LABELS.get(review.get('status'), '未复核'), review.get('note', '')]
        for box in result['boxes']:
            writer.writerow([safe_cell(v) for v in prefix + [box['label'], '' if box['confidence'] is None else box['confidence'], *box['xyxy'], ''] + suffix])
        if not result['boxes']:
            writer.writerow([safe_cell(v) for v in prefix + ['', '', '', '', '', '', result.get('error') or '当前阈值下未检出缺陷，不等同于合格判定'] + suffix])
    return stream.getvalue().encode('utf-8-sig')


def report_image(path, caption):
    try:
        with Image.open(path) as image:
            image.thumbnail((1200, 1200), Image.Resampling.LANCZOS)
            buffer = io.BytesIO()
            image.convert('RGB').save(buffer, format='JPEG', quality=90)
    except OSError:
        return f'<figure><figcaption>{caption}</figcaption><p>图片不可用</p></figure>'
    encoded = base64.b64encode(buffer.getvalue()).decode('ascii')
    return f'<figure><figcaption>{caption}</figcaption><img alt="{caption}" src="data:image/jpeg;base64,{encoded}"></figure>'


def make_report(task, images, root):
    esc = html.escape
    sections = []
    for index, result in enumerate(task['results'], 1):
        image_id = result['image_id']
        name = esc(images[image_id]['name'])
        comparison = report_image(root / 'images' / f'{image_id}.png', '原始图片')
        annotated = result.get('annotated')
        caption = '人工标注图' if task['mode'] == 'annotation_demo' else '检测结果图'
        comparison += report_image(root / 'annotated' / annotated, caption) if annotated else f'<figure><figcaption>{caption}</figcaption><p>暂无结果图</p></figure>'
        rows = []
        for box in result['boxes']:
            confidence = '人工标注' if box['confidence'] is None else f"{box['confidence']:.1%}"
            coords = ', '.join(str(round(value, 1)) for value in box['xyxy'])
            rows.append(f"<tr><td>{esc(box['label'])}</td><td>{confidence}</td><td>{coords}</td></tr>")
        if rows:
            details = '<table><thead><tr><th>类别</th><th>置信度</th><th>位置（像素）</th></tr></thead><tbody>' + ''.join(rows) + '</tbody></table>'
        else:
            empty = '暂无人工标注框。' if task['mode'] == 'annotation_demo' else '当前阈值下未检出缺陷。'
            details = f"<p>{esc(result.get('error') or empty)}</p>"
        review = result.get('review', {})
        status = REVIEW_LABELS.get(review.get('status'), '未复核')
        note = esc(review.get('note') or '无备注')
        updated = esc(review.get('updated_at') or '')
        sections.append(f"""
        <article><h2>{index:02d} · {name}</h2>
        <div class="comparison">{comparison}</div>
        <div class="details">{details}</div>
        <aside><strong>人工复核 · {status}</strong> <small>{updated}</small><p class="note">{note}</p></aside></article>""")
    completed = sum(result['status'] == 'completed' for result in task['results'])
    statuses = {'completed':'已完成', 'partial':'部分失败', 'failed':'失败', 'interrupted':'已中断', 'running':'处理中'}
    threshold = '不适用' if task['mode'] == 'annotation_demo' else esc(str(task['threshold']))
    return f'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>检测任务报告</title>
<style>
*{{box-sizing:border-box}}body{{font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif;color:#25324a;background:#f3f6fa;margin:0;padding:24px}}main{{max-width:940px;margin:auto}}header,article{{background:white;border:1px solid #dce3ed;border-radius:12px;padding:22px;margin-bottom:18px;overflow-wrap:anywhere}}header{{border-top:5px solid #3166e6}}h1,h2{{line-height:1.3;margin:0 0 12px}}h1{{font-size:26px}}h2{{font-size:18px}}dl{{display:grid;grid-template-columns:max-content 1fr;gap:5px 16px}}dt,small,figcaption{{color:#52647e}}dd{{margin:0}}.comparison{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;break-inside:avoid}}figure{{margin:0;background:#f3f6fa;padding:10px}}img{{display:block;width:100%;height:240px;object-fit:contain}}table{{width:100%;border-collapse:collapse;margin:12px 0}}td,th{{text-align:left;padding:7px;border-bottom:1px solid #dce3ed}}thead{{display:table-header-group}}tr,aside{{break-inside:avoid}}aside{{border-left:3px solid #3166e6;padding:8px 12px;margin-top:14px}}.note{{white-space:pre-wrap;margin:5px 0}}footer{{color:#52647e;font-size:13px}}
@media(max-width:520px){{body{{padding:10px}}header,article{{padding:12px}}img{{height:150px}}}}
@page{{size:A4;margin:14mm}}@media print{{body{{padding:0;background:white;font-size:11pt}}header,article{{border-radius:0}}img{{height:48mm}}h2{{break-after:avoid}}}}
</style></head><body><main>
<header><small>工业表面缺陷检测与分析系统 V1.0</small><h1>检测任务报告</h1><h2>{esc(task['name'])}</h2>
<dl><dt>任务编号</dt><dd>{esc(task['id'])}</dd><dt>时间</dt><dd>{esc(task['created_at'])}</dd>
<dt>来源</dt><dd>{esc(MODE_LABELS[task['mode']])}</dd><dt>状态</dt><dd>{statuses.get(task['status'], '未知')}</dd>
<dt>模型</dt><dd>{esc(task['model'])}</dd><dt>置信度阈值</dt><dd>{threshold}</dd>
<dt>处理结果</dt><dd>已处理 {completed} / {task['image_count']} 张，{task['box_count']} 个框</dd></dl></header>
{''.join(sections) or '<p>暂无可展示的图片结果。</p>'}
<footer>检测结果供人工复核参考。请结合原图及质检标准判定产品是否合格。</footer>
</main></body></html>'''


def make_zip(task, root):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for index, result in enumerate(task['results'], 1):
            if result.get('annotated'):
                path = root / 'annotated' / result['annotated']
                archive.write(path, f'{index:03d}_{result["image_id"]}.png')
        archive.writestr('SOURCE.txt', MODE_LABELS[task['mode']] + '\n标注样例不代表模型预测；未检出不等于合格。')
    return buffer.getvalue()
