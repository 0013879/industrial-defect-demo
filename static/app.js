'use strict';

const state = { health: null, overview: null, tasks: [], selected: [], task: null, resultIndex: 0, busy: false };
const titles = { overview: '系统概览', detection: '缺陷检测', analysis: '统计分析', history: '历史记录', guide: '使用说明' };
const statusNames = { completed: '已完成', failed: '失败', partial: '部分失败', running: '处理中', interrupted: '已中断' };
const $ = (selector) => document.querySelector(selector);
const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const sourceName = (mode) => mode === 'annotation_demo' ? '标注样例演示' : '真实模型检测';
const fmtDate = (value) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Singapore', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

async function api(path, options = {}) {
  let response = await fetch(path, options);
  const retryAfter = Number(response.headers.get('Retry-After'));
  if (response.status === 429 && (!options.method || options.method === 'GET') && retryAfter > 0 && retryAfter <= 3) {
    await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
    response = await fetch(path, options);
  }
  if (!response.ok) {
    let message = '请求失败，请稍后重试。';
    try { const data = await response.json(); message = typeof data.detail === 'string' ? data.detail : '请求参数不正确，请检查输入。'; } catch { /* Keep readable fallback. */ }
    if (response.status === 429) {
      const seconds = Number(response.headers.get('Retry-After'));
      if (seconds > 0) message += ` 建议约 ${seconds} 秒后重试。`;
    }
    throw new Error(message);
  }
  return response.json();
}

function notify(message, error = false) {
  const node = $('#notice');
  node.textContent = message;
  node.hidden = false;
  node.classList.toggle('error', error);
}

async function perform(action, message, {scan = false} = {}) {
  if (state.busy) return;
  state.busy = true;
  document.body.classList.toggle('inference-running', scan);
  document.querySelectorAll('#overview-demo,#detect-demo,#empty-demo,#start-detection,#upload-button,#clear-selection,#load-sample-images').forEach(button => button.disabled = true);
  notify(message);
  try { await action(); } catch (error) { notify(error.message, true); }
  finally {
    state.busy = false;
    document.body.classList.remove('inference-running');
    document.querySelectorAll('#overview-demo,#detect-demo,#empty-demo,#upload-button,#clear-selection,#load-sample-images').forEach(button => button.disabled = false);
    updateDetectButton();
  }
}

function navigate(page) {
  const workshop = !page || page === 'workshop' || page === 'stations';
  const entry = $('#workshop');
  entry.hidden = !workshop;
  document.body.classList.toggle('in-workshop', workshop);
  entry.dispatchEvent(new CustomEvent('workshop-route', {detail: {active: workshop, stations: page === 'stations' || page === 'workshop'}}));
  if (workshop) {
    window.scrollTo({top: 0, behavior: 'instant'});
    return;
  }
  if (!Object.hasOwn(titles, page)) page = 'overview';
  document.querySelectorAll('.page').forEach(node => node.hidden = node.id !== `page-${page}`);
  document.querySelectorAll('.nav-item').forEach(node => {
    const active = node.dataset.page === page;
    node.classList.toggle('active', active);
    if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
  });
  $('#breadcrumb-current').textContent = titles[page];
  if (location.hash !== `#${page}`) history.replaceState(null, '', `#${page}`);
  window.scrollTo({top: 0, behavior: 'instant'});
  if (page === 'analysis') renderAnalysis();
  if (page === 'history') renderHistory();
}

function metric(label, value, note, glyph) {
  return `<article class="metric"><span class="metric-label">${escapeHTML(label)}</span><span class="metric-icon">${icon(glyph)}</span><div class="metric-value">${escapeHTML(value)}</div><div class="metric-note">${escapeHTML(note)}</div></article>`;
}

function taskTable(tasks) {
  if (!tasks.length) return `<div class="empty">${icon('clock')}<h3>这里还没有任务</h3><p>完成检测或体验标注样例后，任务记录会出现在这里。</p></div>`;
  return `<div class="table-wrap"><table><thead><tr><th>任务名称</th><th>来源</th><th>图片 / 缺陷框</th><th>状态</th><th>人工复核</th><th>创建时间</th><th>操作</th></tr></thead><tbody>${tasks.map(task => `<tr><td>${escapeHTML(task.name)}</td><td><span class="pill ${task.mode === 'annotation_demo' ? 'amber' : 'blue'}">${sourceName(task.mode)}</span></td><td>${task.image_count} 张 / ${task.box_count} 框</td><td><span class="pill ${task.status === 'completed' ? 'green' : task.status === 'failed' ? 'red' : 'amber'}">${escapeHTML(statusNames[task.status] || task.status)}</span></td><td>${task.review_count||0} / ${task.image_count} 张</td><td>${fmtDate(task.created_at)}</td><td><button class="text-button" data-open-task="${task.id}">查看结果</button></td></tr>`).join('')}</tbody></table></div>`;
}

async function refresh() {
  [state.health, state.overview, state.tasks] = await Promise.all([api('/api/health'), api('/api/overview'), api('/api/tasks')]);
  const data = state.overview;
  $('#overview-metrics').innerHTML = metric('检测任务', data.real_tasks, '仅统计真实模型任务', 'grid') + metric('已检测图片', data.real_images, '真实模型成功处理的图片', 'scan') + metric('检出缺陷框', data.real_boxes, '一张图片可包含多个缺陷', 'chart') + metric('标注演示任务', data.demo_tasks, '独立记录，不计入模型结果', 'clock');
  $('#recent-tasks').innerHTML = data.recent_tasks.length ? taskTable(data.recent_tasks) :
    `<div class="empty overview-empty">${icon('scan')}<h3>还没有检测任务</h3><p>开始检测后，可以在这里打开结果和复核记录。</p><button type="button" class="button primary" data-go="detection">开始检测</button></div>`;
  const local = state.health.local_only;
  $('#history-storage').textContent = local ? '任务和结果保存在本机。' : '本会话可查看任务和复核备注，服务重启后清空。请及时下载报告。';
  $('#guide-runtime').textContent = local ? '本机 CPU · 无需上传云端' : '服务器 CPU · 图片上传至演示服务';
  $('#guide-storage').textContent = local ? '任务和图片保存在本机。CSV 和 HTML 报告均可下载。' : '上传图片、任务和复核备注在服务端临时保存。请及时下载 CSV 和 HTML 报告。';
  const model = state.health.model;
  const workshopStatus = $('#workshop-status');
  workshopStatus.textContent = model.ready ? '模型已就绪' : '模型不可用';
  workshopStatus.dataset.state = model.ready ? 'ready' : 'unavailable';
  $('#model-pill').textContent = model.ready ? '模型已就绪' : '模型不可用';
  $('#model-pill').className = `pill ${model.ready ? 'green' : 'amber'}`;
  $('#model-reason').textContent = model.reason;
  $('#detect-model-state').textContent = model.reason;
  $('#detect-model-state').classList.toggle('ready', model.ready);
  $('#guide-model-status').textContent = model.ready ? (local ? '已就绪 · 本机 CPU 推理' : '已就绪 · 服务器 CPU 推理') : '不可用，请检查模型配置';
  $('#guide-model-status').classList.toggle('success-text', model.ready);
  $('#class-chips').innerHTML = state.health.classes.map(item => `<span>${escapeHTML(item.name)}</span>`).join('');
  const categoryControl = $('#history-category');
  const category = categoryControl.value;
  categoryControl.innerHTML = '<option value="all">全部缺陷类别</option>' + state.health.classes.map(item =>
    `<option value="${item.id}">${escapeHTML(item.name)}</option>`).join('');
  categoryControl.value = category;
  $('#guide-classes').innerHTML = state.health.classes.map(item => `<div class="class-detail"><strong>${escapeHTML(item.name)}</strong><span>${escapeHTML(item.key)}</span></div>`).join('');
  renderAnalysis(); renderHistory(); updateDetectButton();
}

function updateDetectButton() {
  const enabled = state.health?.model.ready && state.selected.length && !state.busy;
  $('#start-detection').disabled = !enabled;
  $('#start-detection').textContent = state.health?.model.ready ? '开始真实检测' : '模型暂不可用';
}

function renderSelection() {
  $('#selection-count').textContent = state.selected.length;
  $('#selected-images').innerHTML = state.selected.length ? state.selected.map(item => `<img class="selection-item" src="${item.url}" alt="${escapeHTML(item.name)}" title="${escapeHTML(item.name)}">`).join('') : '<div class="tiny-empty">选择图片后在这里预览</div>';
  updateDetectButton();
}

async function uploadFiles(files) {
  const selected = [...files];
  if (!selected.length) return;
  if (selected.length + state.selected.length > 30) throw new Error('每个任务最多选择 30 张图片，请先清空或减少选择。');
  const data = new FormData();
  selected.forEach(file => data.append('files', file));
  const result = await api('/api/images', { method: 'POST', body: data });
  state.selected.push(...result.images);
  renderSelection();
  notify(`已导入 ${result.images.length} 张图片。${state.health.model.ready ? '可以开始检测。' : '真实模型尚未启用，图片已导入；可先体验标注样例。'}`);
}

async function runDemo() {
  await perform(async () => {
    state.task = await api('/api/demo', { method: 'POST' });
    state.resultIndex = 0;
    await refresh(); renderResult(); navigate('detection');
    notify('已加载 6 张 NEU-DET 测试图片的人工标注。这是流程演示，不代表模型预测。');
  }, '正在加载人工标注样例并保存演示记录…');
}

async function openTask(id, review = 'all', category = 'all') {
  try {
    state.task = await api(`/api/tasks/${id}`);
    state.resultIndex = Math.max(0, HistoryFilters.firstReviewMatch(state.task, review, category));
    renderResult(); navigate('detection');
    $('#notice').hidden = true;
  } catch (error) { notify(error.message, true); }
}

function renderResult() {
  if (state.task) ResultWorkspace.render(state.task, state.resultIndex);
}

const analysisColors = ['#80dcd5','#779af3','#e4bb78','#ad96e4','#e79188','#8ad0aa'];

function renderAnalysisTrend(tasks) {
  const points = tasks.filter(task => task.finished_at && ['completed','partial'].includes(task.status))
    .sort((a,b) => new Date(b.finished_at) - new Date(a.finished_at))
    .slice(0,7).reverse();
  const panel = $('#analysis-trend');
  if (!points.length) {
    panel.innerHTML = '<p class="analysis-trend-empty">暂无已完成任务，完成检测后将显示变化趋势。</p>';
    return;
  }
  const max = Math.max(1,...points.map(task => task.box_count));
  const coords = points.map((task,i) => [points.length === 1 ? 480 : 26+i*908/(points.length-1), 80-task.box_count*61/max]);
  const line = coords.map(([x,y]) => `${x},${y}`).join(' ');
  const area = points.length > 1 ? `<polygon class="trend-area" points="${coords[0][0]},83 ${line} ${coords.at(-1)[0]},83"/>` : '';
  panel.innerHTML = `<svg viewBox="0 0 960 110" role="img" aria-label="最近 ${points.length} 次任务的缺陷框趋势">
    <path class="trend-grid" d="M14 19H946 M14 49H946 M14 80H946"/>
    ${area}<polyline class="trend-line" points="${line}"/>
    ${coords.map(([x,y],i) => `<g><circle class="trend-dot" cx="${x}" cy="${y}" r="4"><title>${escapeHTML(points[i].name)}：${points[i].box_count} 框</title></circle><text class="trend-tick" x="${x}" y="102" text-anchor="middle">${String(i+1).padStart(2,'0')}</text></g>`).join('')}
  </svg><div class="analysis-trend-values" aria-label="趋势明细">${points.map((task,i) => `<span title="${escapeHTML(fmtDate(task.finished_at))} ${escapeHTML(task.name)}">${String(i+1).padStart(2,'0')} <b>${task.box_count} 框</b></span>`).join('')}</div>`;
}

function renderAnalysis() {
  if (!state.health) return;
  const mode = $('#analysis-mode').value;
  const tasks = state.tasks.filter(task => task.mode === mode);
  const results = tasks.flatMap(task => task.results).filter(result => result.status === 'completed');
  const boxes = results.flatMap(result => result.boxes);
  const scores = boxes.map(box => box.confidence).filter(Number.isFinite);
  const mean = mode === 'inference' && scores.length ? (scores.reduce((sum,value) => sum+value,0)/scores.length).toFixed(2) : '—';
  const counts = state.health.classes.map((item,i) => ({
    ...item, count: boxes.filter(box => box.class_id === item.id).length, color: analysisColors[i]
  }));
  const readouts = [
    [mode === 'annotation_demo' ? '标注演示任务' : '检测任务', tasks.length, '当前统计来源'],
    ['成功处理图片', results.length, '按任务累计'],
    [mode === 'annotation_demo' ? '人工标注框' : '检出缺陷框', boxes.length, `${counts.filter(item => item.count).length} 个类别`],
    ['平均置信度', mean, mode === 'annotation_demo' ? '人工标注无置信度' : '已检出框均值'],
  ];
  $('#analysis-metrics').innerHTML = readouts.map(([label,value,note]) =>
    `<article class="analysis-card analysis-kpi"><span>${label}</span><div><strong>${value}</strong><small>${note}</small></div></article>`).join('');
  const max = Math.max(1,...counts.map(item => item.count));
  $('#class-chart').innerHTML = counts.map(item =>
    `<button type="button" class="chart-row category-drilldown" data-history-category="${item.id}" ${item.count ? '' : 'disabled'} style="--category-color:${item.color}" aria-label="查看${escapeHTML(item.name)}任务，${item.count} 个框"><span>${escapeHTML(item.name)}</span><span class="chart-track"><span class="chart-fill" style="width:${item.count/max*100}%"></span></span><span class="chart-value">${item.count}</span></button>`).join('');
  let start = 0;
  const arcs = counts.filter(item => item.count).map(item => {
    const lower = start;
    start += item.count / boxes.length * 100;
    return `${item.color} ${lower}% ${start}%`;
  });
  $('#analysis-box-total').textContent = boxes.length;
  $('.analysis-ring').style.setProperty('--ring-fill', arcs.length ? `conic-gradient(${arcs.join(',')})` : '#23343e');
  $('#analysis-legend').innerHTML = counts.map(item =>
    `<li style="--category-color:${item.color}"><i aria-hidden="true"></i><span>${escapeHTML(item.name)}</span><b>${boxes.length ? (item.count/boxes.length*100).toFixed(1)+'%' : '—'}</b></li>`).join('');
  $('#analysis-empty').hidden = boxes.length > 0;
  $('#analysis-empty-message').textContent = tasks.length ? '当前来源暂无缺陷框。' : '当前来源暂无检测任务。';
  $('#analysis-start').textContent = mode === 'annotation_demo' ? '查看人工标注样例' : '使用示例图片检测';
  $('#analysis-context').textContent = `当前来源：${sourceName(mode)}。${mode === 'annotation_demo' ? '为人工标注统计。' : '为检测数量统计。'}`;
  renderAnalysisTrend(tasks);
}

function renderHistory() {
  const filters = {
    query: $('#history-search').value.trim().toLowerCase(),
    mode: $('#history-mode').value,
    status: $('#history-status').value,
    review: $('#history-review').value,
    category: $('#history-category').value,
    from: $('#history-from').value,
    to: $('#history-to').value,
  };
  const summary = $('#history-summary');
  if (filters.from && filters.to && filters.from > filters.to) {
    summary.textContent = '结束日期应晚于或等于开始日期。';
    $('#history-tasks').replaceChildren();
    return;
  }
  const matches = HistoryFilters.filterHistory(state.tasks, filters);
  summary.textContent = `显示 ${matches.length} / ${state.tasks.length} 条任务 · 日期按 UTC+8 计算`;
  $('#history-tasks').innerHTML = matches.length || !state.tasks.length
    ? taskTable(matches)
    : '<div class="empty"><h3>没有符合条件的任务</h3><p>可以调整筛选条件或清空筛选。</p></div>';
}

function resetHistory(review = 'all', mode = 'all', category = 'all') {
  for (const id of ['history-search', 'history-from', 'history-to']) $(`#${id}`).value = '';
  for (const id of ['history-mode', 'history-status']) $(`#${id}`).value = 'all';
  $('#history-review').value = review;
  $('#history-mode').value = mode;
  $('#history-category').value = category;
  renderHistory();
}

document.addEventListener('click', event => {
  const nav = event.target.closest('[data-page],[data-go]');
  if (nav) navigate(nav.dataset.page || nav.dataset.go);
  const task = event.target.closest('[data-open-task]');
  if (task) {
    const fromHistory = task.closest('#history-tasks');
    openTask(task.dataset.openTask, fromHistory ? $('#history-review').value : 'all',
      fromHistory ? $('#history-category').value : 'all');
  }
  const category = event.target.closest('[data-history-category]');
  if (category) {
    resetHistory('all', $('#analysis-mode').value, category.dataset.historyCategory);
    navigate('history');
    $('#history-category').focus();
  }
  const step = event.target.closest('[data-guide-step]');
  if (step) {
    for (const control of document.querySelectorAll('[data-guide-step]')) {
      const active = control === step;
      control.setAttribute('aria-pressed', active);
      document.getElementById(control.getAttribute('aria-controls')).hidden = !active;
    }
    $('#guide-demo-scene').dataset.step = step.dataset.guideStep;
  }
  const thumbnail = event.target.closest('[data-result-index]');
  if (thumbnail) { state.resultIndex = Number(thumbnail.dataset.resultIndex); renderResult(); }
});
document.addEventListener('result-review-saved', event => {
  const task = state.tasks.find(task => task.id === event.detail.taskId);
  if (task) {
    const result = task.results.find(result => result.image_id === event.detail.imageId);
    if (result) result.review = event.detail.review;
    task.review_count = task.results.filter(result=>result.review?.status && result.review.status!=='unreviewed').length;
    renderHistory();
  }
});
document.addEventListener('result-retest', event => perform(async () => {
  const {imageId, threshold} = event.detail;
  state.task = await api('/api/tasks', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({image_ids:[imageId],threshold,name:`单图复测 · 阈值 ${threshold.toFixed(2)}`})});
  state.resultIndex = 0;
  await refresh(); renderResult();
  notify(state.task.status==='completed'?'复测完成，已生成新任务。原任务和复核记录保留。':'复测未完全成功，请查看错误信息。原任务保留。',state.task.status!=='completed');
}, '正在按你选择的阈值重新检测…', {scan:true}));
['overview-demo', 'detect-demo', 'empty-demo'].forEach(id => $(`#${id}`).addEventListener('click', runDemo));
$('#upload-button').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', event => { const files = [...event.target.files]; perform(() => uploadFiles(files), '正在验证并导入图片…'); event.target.value = ''; });
$('#clear-selection').addEventListener('click', () => { state.selected = []; renderSelection(); });
$('#load-sample-images').addEventListener('click', () => perform(async () => {
  const response = await api('/api/sample-images', {method:'POST'});
  state.selected = response.images;
  renderSelection();
  notify('已选入 6 张示例图片。点击“开始真实检测”，由模型计算预测结果。');
}, '正在导入示例图片…'));
$('#threshold').addEventListener('input', event => $('#threshold-value').textContent = Number(event.target.value).toFixed(2));
$('#analysis-mode').addEventListener('change', renderAnalysis);
$('#analysis-start').addEventListener('click', () => {
  if ($('#analysis-mode').value === 'annotation_demo') {
    runDemo();
  } else {
    navigate('detection');
    $('#load-sample-images').click();
  }
});
$('#history-search').addEventListener('input', renderHistory);
for (const id of ['history-mode', 'history-status', 'history-review', 'history-from', 'history-to', 'history-category']) {
  $(`#${id}`).addEventListener('change', renderHistory);
}
$('#history-needs-review').addEventListener('click', () => resetHistory('needs_review'));
$('#history-reset').addEventListener('click', () => resetHistory());
$('#refresh-history').addEventListener('click', () => perform(async () => { await refresh(); notify('记录已更新。'); }, '正在刷新记录…'));
$('#start-detection').addEventListener('click', () => perform(async () => {
  state.task = await api('/api/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image_ids: state.selected.map(item => item.id), threshold: Number($('#threshold').value), name: $('#task-name').value.trim() || '钢材表面检测' }) });
  state.resultIndex = 0;
  await refresh(); renderResult();
  notify(state.task.status === 'completed' ? '检测完成，结果已保存。' : '任务结束，部分或全部图片处理失败，请查看错误信息。', state.task.status !== 'completed');
}, '正在进行真实模型检测，请保持页面打开，完成后将自动保存…', {scan: true}));
const dropZone = $('#upload-button');
['dragenter', 'dragover'].forEach(type => dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.add('dragover'); }));
['dragleave', 'drop'].forEach(type => dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.remove('dragover'); }));
dropZone.addEventListener('drop', event => { const files = [...event.dataTransfer.files]; perform(() => uploadFiles(files), '正在验证并导入图片…'); });
window.addEventListener('hashchange', () => navigate(location.hash.slice(1)));
navigate(location.hash.slice(1));
refresh().catch(error => {
  $('#workshop-status').textContent = '服务连接失败';
  $('#workshop-status').dataset.state = 'unavailable';
  notify(`无法连接检测服务：${error.message}`, true);
});
