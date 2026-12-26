(() => {
  'use strict';

  const button = document.querySelector('.top-bar .menu-btn');
  const catalogs = [
    ['吉伊卡哇', 'CHWBM.html', '12-2025xia-ri-1_9ee5e5c6.png'],
    ['吉伊卡哇樂園', 'CParkBM.html', 'ckwp-icon_3c0d01bb.png'],
    ['劇場版人魚島', 'CKRUD.html', 'image_5ac485f6.png'],
    ['Nagano白熊', 'NGNBM.html', 'icon019_c9abf023.png']
  ];
  const imageBase = 'https://raw.githubusercontent.com/jiwusales/imgh/main/images_1350/';
  const priority = [
    ['吉伊卡哇', /吉伊|ちいかわ|chiikawa/i],
    ['白熊', /白熊|ナガノ|nagano/i],
    ['三麗鷗', /三麗鷗|三麗鴎|サンリオ|sanrio/i],
    ['寶可夢', /寶可夢|ポケモン|pok[eé]mon/i]
  ];

  document.body.insertAdjacentHTML('afterbegin', `
    <div id="menu-overlay" hidden></div>
    <nav id="side-menu" aria-label="網站選單" inert>
      <a href="./" class="menu-header">
        <img src="${imageBase}she-jiaoicon-W_3aa0fd03.png" class="header-icon" alt="">JIWU．吉物販售
      </a>
      <details id="launch-menu">
        <summary class="menu-item launch-summary">
          <img src="icons/jiwu-cat-20261105.png" alt="">
          <span>最新開團</span><span class="launch-chevron" aria-hidden="true"></span>
        </summary>
        <div class="launch-group-list" tabindex="0" aria-label="開團清單"></div>
      </details>
      <div id="side-menu-items">
        ${catalogs.map(([name, page, image]) => `
          <a class="menu-item" href="${page}">
            <img src="${imageBase}${image}" alt="" loading="lazy" decoding="async">${name}
          </a>`).join('')}
      </div>
      <details id="stock-menu">
        <summary class="menu-item launch-summary">
          <img src="icons/stock-sign.png" alt="">
          <span>綜合現貨</span><span class="launch-chevron" aria-hidden="true"></span>
        </summary>
        <div class="launch-group-list" tabindex="0" aria-label="綜合現貨"></div>
      </details>
    </nav>
  `);

  const menu = document.getElementById('side-menu');
  const overlay = document.getElementById('menu-overlay');
  const details = document.getElementById('launch-menu');
  const summary = details.querySelector('summary');
  const list = details.querySelector('.launch-group-list');
  const header = menu.querySelector('.menu-header');
  const items = document.getElementById('side-menu-items');

  function categoryFor({name, ip, animeTagged}) {
    // 吉伊和白熊可能共用 IP 欄位，此時以團名區分。
    const shared = /吉伊(?:卡哇)?\s*[&＆]\s*白熊/.test(ip);
    const explicit = !shared && priority.find(([, pattern]) => pattern.test(ip));
    const match = explicit || priority.find(([, pattern]) => pattern.test(name));
    if (match) return match[0];
    if (shared) return '吉伊卡哇';
    return animeTagged ? '綜合動漫' : '綜合IP';
  }

  function renderGroups(groups) {
    const categories = [...priority.map(([name]) => name), '綜合動漫', '綜合IP'];
    const sections = new Map(categories.map(name => [name, []]));
    for (const group of groups) {
      sections.get(categoryFor(group)).push(group.name);
    }
    const content = document.createDocumentFragment();
    for (const [category, names] of sections) {
      if (!names.length) continue;
      const section = document.createElement('section');
      section.className = 'launch-ip-group';
      const heading = document.createElement('h3');
      heading.textContent = category;
      section.append(heading);
      for (const name of names) {
        const link = document.createElement('a');
        link.className = 'launch-group-link';
        link.href = 'NEWGOODS.html?group=' + encodeURIComponent(name);
        link.textContent = name;
        section.append(link);
      }
      content.append(section);
    }
    if (!content.childElementCount) content.append('目前沒有開團');
    list.replaceChildren(content);
  }

  let lastUpdate = 0;
  let loading = false;
  // 最新開團頁沿用該團的回應。其他入口只在展開時讀取公開團名與分類。
  function updateGroups(groups) {
    if (!Array.isArray(groups)) return false;
    renderGroups(groups);
    lastUpdate = Date.now();
    return true;
  }
  window.jiwuUpdateLaunchMenu = updateGroups;

  async function loadGroups() {
    if (loading || Date.now() - lastUpdate < 60000) return;
    loading = true;
    if (!lastUpdate) list.textContent = '載入中…';
    const started = lastUpdate;
    try {
      const updates = {};
      const response = await window.jiwuReadCatalog(
        'https://jiwu-mac-relay.jiwusales.workers.dev/functions/v1/jiwu-public?sheet=最新開團&view=banners',
        {cache: 'no-store'}, updates
      );
      if (!response.ok) throw Error('開團清單讀取失敗');
      const data = await response.json();
      if (started !== lastUpdate) return;
      updateGroups(data.groupMenu);
      const saved = lastUpdate;
      const latest = await updates.next;
      if (latest && saved === lastUpdate) updateGroups(JSON.parse(latest).groupMenu);
      if (!lastUpdate) throw Error('缺少公開開團清單');
    } catch {
      if (!lastUpdate) {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = '讀取失敗，點此重試';
        retry.addEventListener('click', loadGroups);
        list.replaceChildren(retry);
      }
    } finally {
      loading = false;
    }
  }

  const stock = document.getElementById('stock-menu');
  const stockList = stock.querySelector('.launch-group-list');
  let stockUpdated = 0, stockLoading = false;
  function updateStock(ips) {
    if (!Array.isArray(ips)) throw Error('缺少現貨清單');
    const section = document.createElement('section');
    const selected = new URLSearchParams(location.search).get('ip') || '';
    for (const ip of ['', ...ips]) {
      const link = document.createElement('a');
      link.className = 'launch-group-link';
      link.textContent = ip || '全部現貨';
      link.href = 'STOCK.html' + (ip ? '?ip=' + encodeURIComponent(ip) : '');
      if (location.pathname.endsWith('/STOCK.html') && selected === ip) link.setAttribute('aria-current', 'page');
      section.append(link);
    }
    stockList.replaceChildren(section);
    stockUpdated = Date.now();
  }
  window.jiwuUpdateStockMenu = updateStock;

  // 目錄內沿用現貨頁的 IP 名單。其他頁面只在展開時讀取 IP，不抓商品。
  async function loadStock() {
    if (stockLoading || Date.now() - stockUpdated < 60000) return;
    stockLoading = true;
    const started = stockUpdated;
    if (!started) stockList.textContent = '載入中…';
    try {
      const updates = {};
      const response = await window.jiwuReadCatalog(
        'https://jiwu-mac-relay.jiwusales.workers.dev/functions/v1/jiwu-public?sheet=商品庫存&catalog=STOCK_MENU',
        {cache: 'no-store'}, updates
      );
      if (!response.ok) throw Error('現貨清單讀取失敗');
      const data = await response.json();
      if (started !== stockUpdated) return;
      updateStock(data.stockIps);
      const saved = stockUpdated;
      const latest = await updates.next;
      if (latest && saved === stockUpdated) updateStock(JSON.parse(latest).stockIps);
    } catch {
      if (!stockUpdated) {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = '讀取失敗，點此重試';
        retry.addEventListener('click', loadStock);
        stockList.replaceChildren(retry);
      }
    } finally {
      stockLoading = false;
    }
  }

  function toggleMenu(open) {
    button.setAttribute('aria-expanded', String(open));
    overlay.hidden = !open;
    menu.toggleAttribute('inert', !open);
    menu.classList.toggle('open', open);
    if (open) {
      const fixedHeight = header.offsetHeight + summary.offsetHeight + stock.querySelector("summary").offsetHeight + items.offsetHeight;
      menu.style.setProperty('--menu-fixed-height', fixedHeight + 'px');
      if (details.open) loadGroups();
      if (stock.open) loadStock();
    } else {
      button.focus({preventScroll: true});
    }
  }

  button.addEventListener('click', () => toggleMenu(true));
  button.disabled = false;
  overlay.addEventListener('click', () => toggleMenu(false));
  stock.addEventListener('toggle', () => {
    if (stock.open) {
      details.open = false;
      loadStock();
      requestAnimationFrame(() => stock.scrollIntoView({block: 'nearest'}));
    }
  });
  details.addEventListener('toggle', () => {
    if (details.open) { stock.open = false; loadGroups(); }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.classList.contains('open')) toggleMenu(false);
  });
})();
