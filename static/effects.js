'use strict';

// The visual stage is decorative. It never changes task or model state.
(() => {
  const toggles = document.querySelectorAll('#motion-toggle, #workshop-motion');
  const scene = document.getElementById('inspection-scene');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const precise = window.matchMedia('(hover: hover) and (pointer: fine)');
  let paused = false;
  try { paused = localStorage.getItem('inspection-motion-paused') === 'true'; } catch { /* Storage may be disabled. */ }

  function updateMotion() {
    document.body.classList.toggle('motion-off', paused || reduced.matches);
    for (const toggle of toggles) {
      toggle.disabled = reduced.matches;
      toggle.setAttribute('aria-pressed', String(paused));
      toggle.textContent = reduced.matches ? '已减少动效' : paused ? '开启动效' : '暂停动效';
    }
    if (paused || reduced.matches) resetTilt();
    document.dispatchEvent(new Event('inspection-motion-change'));
  }

  function resetTilt() {
    scene.style.setProperty('--scene-x', '0deg');
    scene.style.setProperty('--scene-y', '0deg');
  }

  window.InspectionMotion = { enabled: () => !paused && !reduced.matches };
  for (const toggle of toggles) toggle.addEventListener('click', () => {
    paused = !paused;
    try { localStorage.setItem('inspection-motion-paused', String(paused)); } catch { /* No persistence without storage. */ }
    updateMotion();
  });
  reduced.addEventListener('change', updateMotion);
  scene.addEventListener('pointermove', event => {
    if (paused || reduced.matches || !precise.matches) return;
    const rect = scene.getBoundingClientRect();
    scene.style.setProperty('--scene-x', `${((event.clientY - rect.top) / rect.height - 0.5) * -5}deg`);
    scene.style.setProperty('--scene-y', `${((event.clientX - rect.left) / rect.width - 0.5) * 8}deg`);
  });
  scene.addEventListener('pointerleave', resetTilt);
  document.addEventListener('visibilitychange', () => document.body.classList.toggle('motion-suspended', document.hidden));
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      document.body.classList.toggle('scene-offscreen', !entries[0].isIntersecting);
    }, {threshold: 0}).observe(scene);
  }
  updateMotion();
})();
