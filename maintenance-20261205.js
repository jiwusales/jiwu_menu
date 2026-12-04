(() => {
  'use strict';

  const { fetch: probeFetch, start, end } = document.currentScript.jiwuMaintenance;
  const primary = 'https://jiwu-mac-relay.jiwusales.workers.dev';
  const backup = 'https://jiwu-api.eu1.netbird.services';
  const probePath = '/functions/v1/jiwu-short-links?code=invalid';
  const imageURL = new URL('maintenance-20261205.png', document.currentScript.src).href;
  const maintenanceId = 'jiwu-maintenance-20261205';
  let dialog;
  let checkTimer;
  let checking = false;
  let finished = false;

  async function originResponds(origin, timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await probeFetch(origin + probePath, {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal,
      });
      // An invalid code is rejected by the Mac before database access and cannot use a snapshot.
      if (response.status !== 400) return false;
      const result = await response.json();
      return result?.ok === false && result.error === '短網址格式不正確';
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  function showMaintenance() {
    if (dialog) return;

    const style = document.createElement('style');
    style.textContent = `
      #${maintenanceId} {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        box-sizing: border-box;
        width: 100%;
        max-width: none;
        height: 100%;
        height: 100dvh;
        max-height: none;
        margin: 0;
        padding: 0;
        overflow: hidden;
        border: 0;
        background: #fff;
        color: #554a3d;
      }
      #${maintenanceId}[open] {
        display: grid;
        place-items: center;
      }
      #${maintenanceId} img {
        display: block;
        width: min(var(--jiwu-art-width), max(1px, calc((100vh - 48px) * 1681 / 1876)));
        width: min(var(--jiwu-art-width), max(1px, calc((100dvh - 48px) * 1681 / 1876)));
        height: auto;
      }
      #${maintenanceId} { --jiwu-art-width: 336px; }
      @media (max-width: 600px) {
        #${maintenanceId} { --jiwu-art-width: max(1px, calc((100vw - 48px) * .60)); }
      }
    `;
    document.head.append(style);

    dialog = document.createElement('dialog');
    dialog.id = maintenanceId;
    dialog.setAttribute('aria-label', '吉物維修公告');
    dialog.addEventListener('cancel', event => event.preventDefault());

    const image = document.createElement('img');
    image.src = imageURL;
    image.alt = '吉物維修中，預計 12:00 完成。官方 LINE @jiwusales 正常回覆。';
    image.width = 1681;
    image.height = 1876;
    dialog.append(image);
    document.body.append(dialog);

    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(checkTimer);
    clearTimeout(endTimer);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('pageshow', check);
    window.removeEventListener('online', check);

    if (dialog) {
      dialog.remove();
      // Reload the exact current URL so any failed or cached catalog request runs again.
      window.location.reload();
    }
  }

  async function check() {
    clearTimeout(checkTimer);
    if (finished) return;

    const now = Date.now();
    if (now >= end) return finish();
    if (now < start) {
      checkTimer = setTimeout(check, start - now);
      return;
    }
    if (document.hidden || checking) return;

    checking = true;
    const available = await originResponds(primary, 4000) || await originResponds(backup, 7500);
    checking = false;
    if (finished) return;
    if (Date.now() >= end || (available && dialog)) return finish();
    if (document.hidden) return;
    if (!available) showMaintenance();

    // Spread checks across visitors and check more frequently while the notice is visible.
    const interval = dialog ? 25000 : 55000;
    checkTimer = setTimeout(check, interval + Math.random() * 5000);
  }

  const endTimer = setTimeout(finish, Math.max(0, end - Date.now()));
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  window.addEventListener('online', check);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check, { once: true });
  else void check();
})();
