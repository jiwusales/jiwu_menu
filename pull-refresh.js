// Shared by the storefront pages. Leave horizontal gestures and nested panels alone.
(() => {
  'use strict';
  if (!('ontouchstart' in window || navigator.maxTouchPoints)) return;

  const threshold = 76;
  const blocked = 'input,textarea,select,button,[contenteditable],#cart-trigger,#cart-panel,#side-menu,#menu-overlay,#cart-overlay-bg,#checkout-modal,.card-overlay,.variant-overlay,[role="dialog"]';
  const root = document.documentElement;
  root.style.overscrollBehaviorY = 'none';

  // Leave the fixed header and cart in place. Only the content follows the finger.
  const header = document.querySelector('.header-fixed');
  const main = document.querySelector('#card-container, #app');
  const content = main ? [main] : [...document.querySelectorAll('body > div, body > footer')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const hint = document.createElement('div');
  hint.id = 'jiwu-pull-refresh';
  hint.setAttribute('role', 'progressbar');
  hint.setAttribute('aria-label', '更新資料');
  hint.style.cssText = 'position:absolute;left:calc(50% - 10px);width:20px;height:20px;pointer-events:none;z-index:990';
  for (let i = 0; i < 8; i++) {
    const spoke = document.createElement('i');
    spoke.style.cssText = `position:absolute;left:8.75px;top:0;width:2.5px;height:6px;border-radius:2px;
      background:#85858a;transform-origin:1.25px 10px;transform:rotate(${45*i}deg);opacity:${0.22+i*0.11}`;
    hint.append(spoke);
  }
  hint.hidden = true;
  document.body.append(hint);

  let spin, offset = 0;
  function shift(y, ease) {
    if (y === offset) return;
    for (const node of content) {
      if (ease && !reduced.matches) {
        node.animate([{translate:'0 '+offset+'px'}, {translate:'0 '+y+'px'}],
          {duration:190, easing:'cubic-bezier(.2,.8,.3,1)'});
      }
      node.style.translate = y ? '0 '+y+'px' : '';
    }
    offset = y;
  }
  function reset() {
    spin?.cancel();
    spin = null;
    hint.hidden = true;
    shift(0, true);
  }
  async function refresh() {
    refreshing = true;
    cancel();
    shift(44, true);
    hint.style.transform = 'translateY(12px)';
    hint.style.opacity = '1';
    if (!reduced.matches) {
      spin = hint.animate([{rotate:'0deg'}, {rotate:'360deg'}],
        {duration:800, iterations:Infinity, easing:'steps(8)'});
    }
    try {
      await window.jiwuRefreshPageData();
    } catch (error) {
      console.warn('更新失敗，保留原有資料', error);
    } finally {
      refreshing = false;
      reset();
    }
  }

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
    if (!refreshing && !hint.hidden) reset();
  }

  function begin(event) {
    cancel();
    if (refreshing || typeof window.jiwuRefreshPageData !== 'function' || event.touches.length !== 1 || !atTop() ||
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
    if (!pulling) {
      hint.style.top = (header?.getBoundingClientRect().bottom || 0) + 'px';
      pulling = true;
    }
    const progress = Math.min(1, dy / threshold);
    const distance = 48 * progress + Math.min(20, Math.max(0, dy - threshold) * 0.16);
    shift(distance, false);
    hint.style.opacity = String(progress);
    hint.style.transform = `translateY(${(distance - 20) / 2}px) scale(${progress}) rotate(${progress * 225}deg)`;
    hint.hidden = false;
  }

  function end(event) {
    if (!pulling || event.touches.length || !atTop() || panelOpen()) return cancel();
    const touch = event.changedTouches[0];
    const dy = touch.clientY - start.clientY;
    if (dy < threshold || dy <= Math.abs(touch.clientX - start.clientX) * 1.25) return cancel();
    void refresh();
  }

  document.addEventListener('touchstart', begin, passive);
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    refreshing = false;
    cancel();
  });
})();
