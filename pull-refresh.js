// Shared by the storefront pages. Leave horizontal gestures and nested panels alone.
(() => {
  'use strict';
  if (!('ontouchstart' in window || navigator.maxTouchPoints)) return;

  const threshold = 84;
  const blocked = 'input,textarea,select,button,[contenteditable],#cart-trigger,#cart-panel,#side-menu,#menu-overlay,#cart-overlay-bg,#checkout-modal,.card-overlay,.variant-overlay,[role="dialog"]';
  const root = document.documentElement;
  root.style.overscrollBehaviorY = 'none';

  const hint = document.createElement('div');
  hint.id = 'jiwu-pull-refresh';
  hint.setAttribute('role', 'status');
  hint.style.cssText = `
    position:fixed;top:calc(10px + env(safe-area-inset-top,0px));left:50%;
    z-index:30000;pointer-events:none;padding:9px 16px;border-radius:24px;
    font:600 14px/1.4 system-ui,sans-serif;white-space:nowrap;
    background:#fffaf5;color:#604938;box-shadow:0 2px 12px #62492d33;
  `;
  hint.hidden = true;
  document.body.append(hint);

  const passive = { capture: true, passive: true };
  let target, start, pulling = false, refreshing = false;
  const atTop = () => window.scrollY <= 0 && (window.visualViewport?.scale ?? 1) <= 1;
  function panelOpen() {
    return document.querySelector('#cart-panel.open,#side-menu.open,.card-overlay,.variant-overlay,[aria-modal="true"],dialog[open]') ||
      document.getElementById('checkout-modal')?.getClientRects().length;
  }

  function cancel() {
    start = null;
    pulling = false;
    if (target) {
      target.removeEventListener('touchmove', move, true);
      target.removeEventListener('touchend', end, true);
      target.removeEventListener('touchcancel', cancel, true);
      target = null;
    }
    if (!refreshing) hint.hidden = true;
  }

  function begin(event) {
    cancel();
    if (refreshing || event.touches.length !== 1 || !atTop() ||
        event.target.closest(blocked) || panelOpen()) return;
    start = event.touches[0];
    // Data can replace the touched card before release. Touch events still go to that node.
    target = event.target;
    target.addEventListener('touchmove', move, { capture: true, passive: false });
    target.addEventListener('touchend', end, passive);
    target.addEventListener('touchcancel', cancel, passive);
  }

  function move(event) {
    if (event.touches.length !== 1 || !event.cancelable || !atTop()) return cancel();
    const dx = Math.abs(event.touches[0].clientX - start.clientX);
    const dy = event.touches[0].clientY - start.clientY;
    if (!pulling && Math.max(dx, Math.abs(dy)) < 5) return;
    if (dy <= dx * 1.25) return cancel();
    event.preventDefault();
    pulling = true;
    const text = dy >= threshold ? '放開刷新' : '下拉刷新';
    if (hint.textContent !== text) hint.textContent = text;
    hint.style.transform = `translate(-50%, ${Math.min(dy / threshold, 1) * 52 - 52}px)`;
    hint.hidden = false;
  }

  function end(event) {
    if (!pulling || event.touches.length || !atTop() || panelOpen()) return cancel();
    const touch = event.changedTouches[0];
    const dy = touch.clientY - start.clientY;
    if (dy < threshold || dy <= Math.abs(touch.clientX - start.clientX) * 1.25) return cancel();
    refreshing = true;
    cancel();
    hint.textContent = '刷新中…';
    location.reload();
  }

  document.addEventListener('touchstart', begin, passive);
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    refreshing = false;
    cancel();
  });
})();
