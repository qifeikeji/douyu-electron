let lastSearchSidebarIndex = -1;
let currentSidebarItems = [];

function tabLabelFromUrl(url) {
  try {
    const u = new URL(url);
    const pathPart = u.pathname === '/' ? '' : u.pathname;
    return { host: u.hostname, path: pathPart || '/' };
  } catch {
    return { host: url.slice(0, 40), path: '' };
  }
}

function applySidebarWidth(width) {
  document.documentElement.style.setProperty('--sidebar-width', `${width}px`);
}

function iconFallbackChar(tab) {
  const name = (tab.name || '').trim();
  if (name) return name.charAt(0).toUpperCase();
  if (tab.kind === 'search' && tab.site) return tab.site.charAt(0).toUpperCase();
  if (tab.url) {
    try {
      return new URL(tab.url).hostname.charAt(0).toUpperCase() || '?';
    } catch {
      return '?';
    }
  }
  return '?';
}

function renderIconHtml(tab) {
  if (tab.iconSrc) {
    return `<span class="tab-icon"><img src="${escapeAttr(tab.iconSrc)}" alt="" /></span>`;
  }
  const ch = iconFallbackChar(tab);
  return `<span class="tab-icon"><span class="tab-icon-fallback">${escapeHtml(ch)}</span></span>`;
}

function getSearchQuery() {
  return document.getElementById('search-input').value.trim();
}

function applySearchIcon(cfg) {
  const img = document.getElementById('search-icon-img');
  const fallback = document.getElementById('search-icon-fallback');
  if (cfg.searchIconSrc) {
    img.src = cfg.searchIconSrc;
    img.classList.remove('hidden');
    fallback.classList.add('hidden');
  } else {
    img.classList.add('hidden');
    fallback.classList.remove('hidden');
  }
}

function setActiveTabUi(activeIndex) {
  document.querySelectorAll('.tab-item').forEach((el, i) => {
    el.classList.toggle('active', i === activeIndex);
  });
}

async function activateSidebarTab(index, { useSearchQuery = false } = {}) {
  const item = currentSidebarItems[index];
  if (!item) return;
  const query = item.kind === 'search' && useSearchQuery ? getSearchQuery() : '';
  if (item.kind === 'search') {
    lastSearchSidebarIndex = index;
  }
  await window.api.switchTab(index, query);
  setActiveTabUi(index);
}

function createTabButton(tab, index, activeIndex) {
  let title;
  let subtitle;
  if (tab.kind === 'search') {
    title = (tab.name || '').trim() || tab.site || '搜索';
    subtitle = `site:${tab.site || ''}`;
  } else {
    const { host } = tabLabelFromUrl(tab.url);
    title = (tab.name || '').trim() || host;
    subtitle = tab.url || '';
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'tab-item' +
    (index === activeIndex ? ' active' : '') +
    (tab.kind === 'search' ? ' tab-item-search' : '');
  btn.dataset.index = String(index);
  btn.innerHTML = `
    ${renderIconHtml(tab)}
    <span class="tab-label">
      <span class="tab-host">${escapeHtml(title)}</span>
      ${subtitle ? `<span class="tab-path">${escapeHtml(subtitle)}</span>` : ''}
    </span>
  `;
  btn.addEventListener('click', () => {
    activateSidebarTab(index, { useSearchQuery: tab.kind === 'search' });
  });
  return btn;
}

function renderTabs(sidebarItems, activeIndex) {
  const browseRoot = document.getElementById('browse-tab-list');
  const searchRoot = document.getElementById('search-tab-list');
  const sectionDivider = document.getElementById('tab-section-divider');
  browseRoot.replaceChildren();
  searchRoot.replaceChildren();
  currentSidebarItems = sidebarItems || [];

  const browseTabs = currentSidebarItems
    .map((tab, index) => ({ tab, index }))
    .filter(({ tab }) => tab.kind !== 'search');
  const searchTabs = currentSidebarItems
    .map((tab, index) => ({ tab, index }))
    .filter(({ tab }) => tab.kind === 'search');

  if (!browseTabs.length) {
    const empty = document.createElement('p');
    empty.className = 'tab-empty';
    empty.textContent = '请在设置中添加网页标签页';
    browseRoot.appendChild(empty);
  } else {
    browseTabs.forEach(({ tab, index }) => {
      browseRoot.appendChild(createTabButton(tab, index, activeIndex));
    });
  }

  if (!searchTabs.length) {
    const empty = document.createElement('p');
    empty.className = 'tab-empty';
    empty.textContent = '请在设置中添加搜索标签页';
    searchRoot.appendChild(empty);
  } else {
    searchTabs.forEach(({ tab, index }) => {
      searchRoot.appendChild(createTabButton(tab, index, activeIndex));
    });
  }

  sectionDivider.classList.toggle(
    'hidden',
    browseTabs.length === 0 && searchTabs.length === 0,
  );
}

function escapeHtml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, '&#39;');
}

async function refreshFromConfig(cfg, activeIndex) {
  applySidebarWidth(cfg.sidebarWidth);
  applySearchIcon(cfg);
  const items = cfg.sidebarItems || [
    ...(cfg.tabs || []).map((t) => ({ ...t, kind: 'browse' })),
    ...(cfg.searchTabs || []).map((t) => ({ ...t, kind: 'search' })),
  ];
  renderTabs(items, activeIndex);
}

async function runSearchAction() {
  let index = -1;
  const active = document.querySelector('.tab-item.active');
  if (active) {
    index = Number(active.dataset.index);
    const item = currentSidebarItems[index];
    if (item?.kind !== 'search') index = -1;
  }
  if (index < 0 && lastSearchSidebarIndex >= 0) {
    index = lastSearchSidebarIndex;
  }
  if (index < 0) {
    index = currentSidebarItems.findIndex((t) => t.kind === 'search');
  }
  if (index < 0) return;
  await activateSidebarTab(index, { useSearchQuery: true });
}

async function init() {
  document.getElementById('btn-settings').addEventListener('click', () => {
    window.api.openSettings();
  });

  document.getElementById('btn-search').addEventListener('click', () => {
    runSearchAction();
  });

  document.getElementById('search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runSearchAction();
    }
  });

  const cfg = await window.api.getConfig();
  const activeIndex = await window.api.getActiveTab();
  await refreshFromConfig(cfg, activeIndex);

  window.api.onConfigUpdated(async (updated) => {
    const idx = await window.api.getActiveTab();
    await refreshFromConfig(updated, idx);
  });
}

init();
