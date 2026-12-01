(function(root) {
  'use strict';
  function filterBoxes(boxes, category, minimum) {
    return boxes.map((box, index) => ({...box, index})).filter(box =>
      (category === 'all' || box.class_id === Number(category)) && (box.confidence === null || box.confidence >= minimum));
  }
  function normalizeRect(box, width, height) {
    return {x:box.xyxy[0]/width*100,y:box.xyxy[1]/height*100,
      width:(box.xyxy[2]-box.xyxy[0])/width*100,height:(box.xyxy[3]-box.xyxy[1])/height*100};
  }
  function zeroResultMessage(result, threshold) {
    if (result.status === 'failed') return '图片处理失败，请查看错误信息后重试。';
    const best = result.diagnostics?.highest_candidate_confidence;
    if (Number.isFinite(best) && best < threshold) return `模型已完成运算，最高候选分数为 ${(best*100).toFixed(1)}%，低于本次 ${(threshold*100).toFixed(0)}% 的阈值。`;
    return '模型已完成运算，当前阈值下未检出缺陷；这不等于产品合格。';
  }
  const api = {filterBoxes,normalizeRect,zeroResultMessage};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ResultLogic = api;
})(typeof window === 'undefined' ? globalThis : window);
