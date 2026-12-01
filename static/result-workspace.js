'use strict';

window.ResultWorkspace = (() => {
  const drafts = new Map();
  const saving = new Set();
  const colors = ['#3166e6','#d56c29','#8756d2','#078978','#bd4770','#1683ac'];
  let current = null;
  let category = 'all', minimum = 0, selected = null, zoom = 100;
  const q = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const key = () => current ? `${current.task.id}/${current.result.image_id}` : '';
  const reviewDefault = () => current.result.review || {status:'unreviewed',note:'',revision:0,updated_at:null};
  const visible = () => ResultLogic.filterBoxes(current.result.boxes,category,minimum);

  function rememberDraft() {
    if (!current || !q('#review-note')) return;
    const saved = reviewDefault();
    const note = q('#review-note').value, status = q('#review-status').value;
    if (note !== saved.note || status !== saved.status) drafts.set(key(),{note,status,revision:saved.revision});
    else drafts.delete(key());
  }

  function render(task, index) {
    rememberDraft();
    const result = task.results[index];
    if (!result) return;
    if (!current || key() !== `${task.id}/${result.image_id}`) {category='all'; minimum=0; selected=null;}
    current = {task,result,index};
    const demo = task.mode === 'annotation_demo';
    q('#result-mode').textContent = demo ? '人工标注参考' : '真实模型检测';
    q('#result-mode').className = `pill ${demo ? 'amber':'blue'}`;
    const review = drafts.get(key()) || reviewDefault();
    const categories = [...new Map(result.boxes.map(b=>[b.class_id,b.label])).entries()];
    const source = demo ? '人工标注参考 · 不代表模型预测，无模型置信度' : `模型：${esc(task.model)} · 本次阈值 ${Number(task.threshold).toFixed(2)}`;
    const thumbs = task.results.map((r,i)=>`<button class="result-thumb ${i===index?'selected':''}" data-result-index="${i}" aria-label="查看 ${esc(r.name)}" aria-pressed="${i===index}"><img src="${r.original_url}" alt="${esc(r.name)}"></button>`).join('');
    const diagnostics = Number.isFinite(result.diagnostics?.highest_candidate_confidence) ? `<span>最高候选 <b>${(result.diagnostics.highest_candidate_confidence*100).toFixed(1)}%</b></span>` : '';
    q('#detection-result').innerHTML = `<div class="result-source ${demo?'':'model-source'}">${source}</div><div class="result-title-row"><h3>${esc(task.name)}</h3><span class="pill ${result.status==='failed'?'red':'green'}">${result.status==='failed'?'处理失败':'运算完成'}</span></div><div class="result-summary"><span><strong>${task.image_count}</strong>张图片</span><span><strong>${task.box_count}</strong>${demo?'个人工标注框':'个任务总框'}</span><span>当前图片 ${result.boxes.length} 框</span></div><div class="result-selector">${thumbs}</div><div class="result-filename">${esc(result.name)} · ${index+1} / ${task.results.length}</div><div class="processing-facts"><span>尺寸 <b>${result.width} × ${result.height}</b></span><span>处理耗时 <b>${Number(result.elapsed_ms||0).toFixed(1)} ms</b></span>${diagnostics}</div>
    <div class="result-toolbar"><div class="result-filters"><label>类别<select id="result-category" class="input"><option value="all">全部类别</option>${categories.map(([id,label])=>`<option value="${id}" ${category===String(id)?'selected':''}>${esc(label)}</option>`).join('')}</select></label><label>展示分数 ≥<input class="input" id="result-minimum" type="number" min="0" max="1" step="0.05" value="${minimum}" ${demo?'disabled':''}></label></div><button class="button" data-open-viewer>放大对照 ↗</button></div><div id="result-images"></div><div id="result-filter-summary" class="filter-summary" role="status"></div><div id="result-box-list"></div>
    ${!demo?`<div class="retest-panel"><div><strong>需要调整检测阈值？</strong><p>显式选择阈值后重新计算，保留原任务。调低阈值可能增加误检。</p></div><div class="retest-controls"><label>新阈值<input class="input" id="retest-threshold" type="number" min="0.01" max="0.99" step="0.01" value="${Number(task.threshold).toFixed(2)}"></label><button class="button" id="retest-image">按此阈值重新检测</button></div></div>`:''}
    <section class="review-editor" aria-label="当前图片人工复核"><div class="panel-heading"><h3>人工复核</h3><span class="small-note">独立保存，不修改模型原始预测</span></div><label class="field-label" for="review-status">复核状态</label><select id="review-status" class="input"><option value="unreviewed" ${review.status==='unreviewed'?'selected':''}>未复核</option><option value="reviewed" ${review.status==='reviewed'?'selected':''}>已查看</option><option value="needs_review" ${review.status==='needs_review'?'selected':''}>需进一步复核</option></select><label class="field-label" for="review-note">复核备注</label><textarea id="review-note" class="input" rows="3" maxlength="2000" placeholder="例如：疑似漏检区域、需要复查的检测框…">${esc(review.note)}</textarea><div class="review-actions"><span id="review-save-state" role="status">${review.updated_at?'已保存 · '+esc(review.updated_at.slice(0,19).replace('T',' ')):'尚未保存复核记录'}</span><button class="button primary" id="save-review">保存复核</button></div></section>
    <div class="download-row"><a class="button" href="/api/tasks/${task.id}/images.zip" download>下载全部标注图片</a><a class="button" href="/api/tasks/${task.id}/export.csv" download>导出完整明细</a><a class="button" href="/api/tasks/${task.id}/report.html" download>导出任务报告</a></div><p class="small-note">展示筛选不改变原始预测、任务统计或导出内容。</p>`;
    updateView();
    if (saving.has(key())) {
      q('#save-review').disabled=true;q('#review-note').disabled=true;q('#review-status').disabled=true;
      q('#review-save-state').textContent='正在保存…';
    }
  }

  function stages() {
    const r = current.result, demo = current.task.mode==='annotation_demo';
    const width=r.width||200,height=r.height||200;
    const marks=visible().map(box=>{
      const rect=ResultLogic.normalizeRect(box,width,height), active=selected===box.index;
      const labelY=Math.max(3,rect.y);
      return `<g class="box-marker ${active?'active':''} ${selected!==null&&!active?'dimmed':''}" data-box-index="${box.index}" role="button" tabindex="0" aria-label="定位第${box.index+1}个框 ${esc(box.label)}" aria-pressed="${active}" style="--box-color:${colors[box.class_id]}"><rect class="box-outline" x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}"/><rect class="box-number-bg" x="${rect.x}" y="${labelY-3.8}" width="7" height="3.8" rx=".7"/><text class="box-number" x="${rect.x+1}" y="${labelY-1}">${box.index+1}</text></g>`;
    }).join('');
    return `<div class="image-comparison interactive-comparison"><div class="image-frame"><figure><figcaption>原始图片</figcaption><div class="image-canvas-wrap"><div class="interactive-stage" style="aspect-ratio:${width}/${height}"><img src="${r.original_url}" alt="原始图片 ${esc(r.name)}" draggable="false"></div></div></figure></div><div class="image-frame"><figure><figcaption>${demo?'人工标注参考':'可交互检测结果'} · 点击框定位</figcaption><div class="image-canvas-wrap"><div class="interactive-stage" style="aspect-ratio:${width}/${height}"><img src="${r.original_url}" alt="${demo?'人工标注':'模型检测'}底图" draggable="false"><svg class="boxes-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="${visible().length}个可见缺陷框">${marks}</svg></div></div></figure></div></div>`;
  }

  function updateView() {
    const boxes=visible(), result=current.result;
    if (!boxes.some(box=>box.index===selected)) selected=null;
    q('#result-images').innerHTML=stages();

    if (boxes.length) {
      q('#result-box-list').innerHTML=`<div class="table-wrap"><table class="box-table"><thead><tr><th>定位</th><th>类别</th><th>置信度</th><th>位置（像素）</th></tr></thead><tbody>${boxes.map(box=>`<tr data-box-row="${box.index}" class="${selected===box.index?'focused-row':''}"><td><button class="box-locate" data-box-index="${box.index}" aria-label="定位第${box.index+1}个框 ${esc(box.label)}" aria-pressed="${selected===box.index}">#${box.index+1}</button></td><td>${esc(box.label)}</td><td>${box.confidence===null?'人工标注':(box.confidence*100).toFixed(1)+'%'}</td><td>${box.xyxy.map(Math.round).join(', ')}</td></tr>`).join('')}</tbody></table></div>`;
    } else if (result.boxes.length) {
      q('#result-box-list').innerHTML='<div class="zero-result"><strong>当前展示筛选没有匹配项</strong><p>原始检测结果仍保留，可降低展示分数或切换类别。</p></div>';
    } else {
      q('#result-box-list').innerHTML=`<div class="zero-result ${result.status==='failed'?'failed':''}"><strong>${result.status==='failed'?'图片处理失败':'运算完成 · 本次未检出框'}</strong><p>${esc(ResultLogic.zeroResultMessage(result,current.task.threshold))}</p><p>${result.error?esc(result.error):'建议对照原图人工复核。可手动修改下方阈值重新检测，结果不等同于产品合格判定。'}</p></div>`;
    }
    const dialog=q('#result-image-dialog');
    if (dialog.open) {q('#viewer-canvas').innerHTML=stages(); q('#viewer-canvas').style.width=zoom+'%';}
    updateSelection();
  }

  function updateSelection() {
    const boxes = visible();
    const box = boxes.find(item => item.index === selected);
    q('#result-filter-summary').textContent = `当前图片展示 ${boxes.length} / ${current.result.boxes.length} 个框${box ? ' · 已定位 #' + (box.index + 1) + ' ' + box.label : ' · 点击列表或图片中的框可联动定位'}`;
    for (const marker of document.querySelectorAll('[data-box-index]')) {
      const active = Number(marker.dataset.boxIndex) === selected;
      marker.setAttribute('aria-pressed', active);
      marker.classList.toggle('active', active);
      marker.classList.toggle('dimmed', marker.classList.contains('box-marker') && box !== undefined && !active);
    }
    for (const row of document.querySelectorAll('[data-box-row]')) {
      row.classList.toggle('focused-row', Number(row.dataset.boxRow) === selected);
    }
  }

  async function saveReview() {
    rememberDraft();
    const taskId=current.task.id,imageId=current.result.image_id, draft=drafts.get(key())||reviewDefault();
    const targetResult=current.result, targetKey=key();
    if (saving.has(targetKey)) return;
    saving.add(targetKey);
    const button=q('#save-review');button.disabled=true;
    const noteField=q('#review-note'),statusField=q('#review-status');
    noteField.disabled=true;statusField.disabled=true;
    try {
      const review=await api(`/api/tasks/${taskId}/reviews/${imageId}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:draft.status,note:draft.note,expected_revision:draft.revision})});
      drafts.delete(`${taskId}/${imageId}`);
      targetResult.review=review;
      if (current.task.id===taskId&&current.result.image_id===imageId) {
        current.result.review=review;
        q('#review-note').value=review.note;q('#review-status').value=review.status;
        q('#review-save-state').textContent='已保存 · '+review.updated_at.slice(0,19).replace('T',' ');
      }
      document.dispatchEvent(new CustomEvent('result-review-saved',{detail:{taskId,imageId,review}}));
      notify('人工复核已保存，导出报告会附上复核备注。');
    } catch(error) {notify(error.message,true);} finally {
      saving.delete(targetKey);
      button.disabled=false;noteField.disabled=false;statusField.disabled=false;
      if (key()===targetKey) {
        q('#save-review').disabled=false;q('#review-note').disabled=false;q('#review-status').disabled=false;
      }
    }
  }

  function activateBox(index) {selected=selected===index?null:index;updateSelection();}
  document.addEventListener('click',event=>{
    const box=event.target.closest('[data-box-index]');
    const row = event.target.closest('[data-box-row]');
    if (current && (box || row)) activateBox(Number(box ? box.dataset.boxIndex : row.dataset.boxRow));
    if (event.target.closest('[data-open-viewer]')&&current) {
      zoom=100;q('#viewer-title').textContent=current.result.name+' · 大图对照';
      q('#viewer-zoom').textContent='100%';q('#result-image-dialog').showModal();updateView();
    }
    if (event.target.closest('#save-review')) saveReview();
    if (event.target.closest('#retest-image')&&current) {
      const threshold=Number(q('#retest-threshold').value);
      if (!Number.isFinite(threshold)||threshold<.01||threshold>.99) {notify('新阈值需在0.01至0.99之间。',true);return;}
      rememberDraft();document.dispatchEvent(new CustomEvent('result-retest',{detail:{imageId:current.result.image_id,threshold}}));
    }
    const control=event.target.closest('[data-zoom]');
    if (control&&current) {
      zoom=control.dataset.zoom==='reset'?100:Math.max(50,Math.min(300,zoom+Number(control.dataset.zoom)));
      q('#viewer-zoom').textContent=zoom+'%';q('#viewer-canvas').style.width=zoom+'%';
    }
  });
  document.addEventListener('keydown',event=>{
    const box=event.target.closest('[data-box-index]');
    if (box?.matches('g')&&(event.key==='Enter'||event.key===' ')) {event.preventDefault();activateBox(Number(box.dataset.boxIndex));}
  });
  document.addEventListener('change',event=>{
    if (event.target.id==='result-category') {category=event.target.value;updateView();}
    if (event.target.id==='review-status') {rememberDraft();q('#review-save-state').textContent='有未保存的修改';}
  });
  document.addEventListener('input',event=>{
    if (event.target.id==='result-minimum') {minimum=Math.max(0,Math.min(1,Number(event.target.value)||0));updateView();}
    if (event.target.id==='review-note') {rememberDraft();q('#review-save-state').textContent='有未保存的修改';}
  });
  q('#viewer-close').addEventListener('click',()=>q('#result-image-dialog').close());
  return {render};
})();
