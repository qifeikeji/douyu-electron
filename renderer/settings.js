const modulesRoot = document.getElementById('tab-modules');
const searchModulesRoot = document.getElementById('search-tab-modules');
const proxyModeHttp = document.getElementById('proxyModeHttp');
const proxyModeSocks = document.getElementById('proxyModeSocks');

function bindExclusiveProxyToggles() {
  proxyModeHttp.addEventListener('change', () => {
    if (proxyModeHttp.checked) {
      proxyModeSocks.checked = false;
    }
  });
  proxyModeSocks.addEventListener('change', () => {
    if (proxyModeSocks.checked) {
      proxyModeHttp.checked = false;
    }
  });
}

function readProxyModeFromForm() {
  if (proxyModeHttp.checked) return 'http';
  if (proxyModeSocks.checked) return 'socks';
  return 'none';
}

function setProxyModeOnForm(mode) {
  proxyModeHttp.checked = mode === 'http';
  proxyModeSocks.checked = mode === 'socks';
}

function defaultSchemeForHost(hostPart) {
  const h = String(hostPart || '').toLowerCase();
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    /^\d+\.\d+\.\d+\.\d+$/.test(h) ||
    h.endsWith('.local')
  ) {
    return 'http';
  }
  return 'https';
}

function applyUrlToModule(schemeSelect, inputUrl, url) {
  const raw = String(url || '').trim();
  if (!raw) {
    schemeSelect.value = 'https';
    inputUrl.value = '';
    return;
  }
  if (/^http:\/\//i.test(raw)) {
    schemeSelect.value = 'http';
    inputUrl.value = raw.replace(/^http:\/\//i, '');
    return;
  }
  if (/^https:\/\//i.test(raw)) {
    schemeSelect.value = 'https';
    inputUrl.value = raw.replace(/^https:\/\//i, '');
    return;
  }
  const hostPart = raw.split('/')[0].split(':')[0];
  schemeSelect.value = defaultSchemeForHost(hostPart);
  inputUrl.value = raw;
}

function readUrlFromModule(schemeSelect, inputUrl) {
  const rest = inputUrl.value.trim();
  if (!rest) return '';
  if (/^https?:\/\//i.test(rest)) return rest;
  return `${schemeSelect.value}://${rest.replace(/^\/+/, '')}`;
}

function createEmptyTab() {
  return { url: '', iconPath: '', name: '', customCss: '' };
}

function normalizeCustomCssField(value) {
  return String(value ?? '');
}

function appendCustomCssField(card, data) {
  const wrap = document.createElement('label');
  wrap.className = 'module-css-field';
  const title = document.createElement('span');
  title.textContent =
    '注入 CSS / 油猴脚本（原样保存；打开页面时自动提取 CSS 注入）';
  const textarea = document.createElement('textarea');
  textarea.className = 'input-custom-css';
  textarea.rows = 6;
  textarea.placeholder = 'body { background: #1a1a1a !important; }';
  textarea.value = data.customCss || '';
  textarea.spellcheck = false;
  wrap.append(title, textarea);
  card.appendChild(wrap);
}

function createEmptySearchTab() {
  return { site: '', iconPath: '', name: '', customCss: '' };
}

function normalizeSiteInput(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^https?:\/\//i, '');
  s = s.split('/')[0].split('?')[0].trim();
  return s;
}

function createSearchTabModule(data = createEmptySearchTab()) {
  const card = document.createElement('div');
  card.className = 'tab-module';

  const rowIcon = document.createElement('div');
  rowIcon.className = 'module-row';

  const preview = document.createElement('div');
  preview.className = 'icon-preview';
  preview.title = 'Tab 图标预览';

  const inputName = document.createElement('input');
  inputName.type = 'text';
  inputName.className = 'input-tab-name';
  inputName.placeholder = 'Tab 名称';
  inputName.value = data.name || '';
  inputName.autocomplete = 'off';

  const inputIcon = document.createElement('input');
  inputIcon.type = 'text';
  inputIcon.className = 'input-icon-path';
  inputIcon.placeholder = '图标路径（本地文件）';
  inputIcon.value = data.iconPath || '';
  inputIcon.autocomplete = 'off';

  const btnPasteIcon = document.createElement('button');
  btnPasteIcon.type = 'button';
  btnPasteIcon.className = 'btn mini';
  btnPasteIcon.textContent = '粘贴';

  rowIcon.append(preview, inputName, inputIcon, btnPasteIcon);

  const rowSite = document.createElement('div');
  rowSite.className = 'module-row';

  const inputSite = document.createElement('input');
  inputSite.type = 'text';
  inputSite.className = 'input-site';
  inputSite.placeholder = 'baidu.com';
  inputSite.value = data.site || '';
  inputSite.autocomplete = 'off';

  const btnPasteSite = document.createElement('button');
  btnPasteSite.type = 'button';
  btnPasteSite.className = 'btn mini';
  btnPasteSite.textContent = '粘贴';

  const btnDelete = document.createElement('button');
  btnDelete.type = 'button';
  btnDelete.className = 'btn mini danger';
  btnDelete.textContent = '删除';

  rowSite.append(inputSite, btnPasteSite, btnDelete);

  card.append(rowIcon, rowSite);
  appendCustomCssField(card, data);

  const refreshPreview = () => updateIconPreview(preview, inputIcon.value);
  inputIcon.addEventListener('input', refreshPreview);
  refreshPreview();

  btnPasteIcon.addEventListener('click', async () => {
    const text = await window.api.readClipboardText();
    if (text) {
      inputIcon.value = text.trim();
      refreshPreview();
    }
  });

  btnPasteSite.addEventListener('click', async () => {
    const text = await window.api.readClipboardText();
    if (text) inputSite.value = normalizeSiteInput(text);
  });

  btnDelete.addEventListener('click', () => {
    card.remove();
    if (!searchModulesRoot.children.length) {
      searchModulesRoot.appendChild(createSearchTabModule(createEmptySearchTab()));
    }
  });

  return card;
}

function renderSearchTabModules(searchTabs) {
  searchModulesRoot.replaceChildren();
  const list = searchTabs.length ? searchTabs : [createEmptySearchTab()];
  list.forEach((t) => {
    searchModulesRoot.appendChild(createSearchTabModule(t));
  });
}

function collectSearchTabsFromDom() {
  const tabs = [];
  searchModulesRoot.querySelectorAll('.tab-module').forEach((card) => {
    const site = normalizeSiteInput(card.querySelector('.input-site').value);
    const iconPath = card.querySelector('.input-icon-path').value.trim();
    const name = card.querySelector('.input-tab-name').value.trim();
    if (site) {
      tabs.push({
        site,
        iconPath,
        name,
        customCss: normalizeCustomCssField(
          card.querySelector('.input-custom-css')?.value || '',
        ),
      });
    }
  });
  return tabs;
}

async function refreshSearchIconPreview() {
  const path = document.getElementById('searchIconPath').value.trim();
  await updateIconPreview(document.getElementById('search-icon-preview'), path);
}

async function updateIconPreview(previewEl, iconPath) {
  const src = await window.api.iconPathToSrc(iconPath);
  previewEl.replaceChildren();
  if (src) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    previewEl.appendChild(img);
  } else {
    const span = document.createElement('span');
    span.className = 'icon-preview-fallback';
    span.textContent = '◆';
    previewEl.appendChild(span);
  }
}

function createTabModule(data = createEmptyTab()) {
  const card = document.createElement('div');
  card.className = 'tab-module';

  const rowIcon = document.createElement('div');
  rowIcon.className = 'module-row';

  const preview = document.createElement('div');
  preview.className = 'icon-preview';
  preview.title = 'Tab 图标预览';

  const inputName = document.createElement('input');
  inputName.type = 'text';
  inputName.className = 'input-tab-name';
  inputName.placeholder = 'Tab 名称';
  inputName.value = data.name || '';
  inputName.autocomplete = 'off';

  const inputIcon = document.createElement('input');
  inputIcon.type = 'text';
  inputIcon.className = 'input-icon-path';
  inputIcon.placeholder = '图标路径（本地文件）';
  inputIcon.value = data.iconPath || '';
  inputIcon.autocomplete = 'off';

  const btnPasteIcon = document.createElement('button');
  btnPasteIcon.type = 'button';
  btnPasteIcon.className = 'btn mini';
  btnPasteIcon.textContent = '粘贴';

  rowIcon.append(preview, inputName, inputIcon, btnPasteIcon);

  const rowUrl = document.createElement('div');
  rowUrl.className = 'module-row';

  const schemeSelect = document.createElement('select');
  schemeSelect.className = 'input-url-scheme';
  ['http', 'https'].forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = s;
    schemeSelect.appendChild(opt);
  });

  const inputUrl = document.createElement('input');
  inputUrl.type = 'text';
  inputUrl.className = 'input-url';
  inputUrl.placeholder = '192.168.1.1:8080/…';
  inputUrl.autocomplete = 'off';
  applyUrlToModule(schemeSelect, inputUrl, data.url || '');

  const btnPasteUrl = document.createElement('button');
  btnPasteUrl.type = 'button';
  btnPasteUrl.className = 'btn mini';
  btnPasteUrl.textContent = '粘贴';

  const btnDelete = document.createElement('button');
  btnDelete.type = 'button';
  btnDelete.className = 'btn mini danger';
  btnDelete.textContent = '删除';

  rowUrl.append(schemeSelect, inputUrl, btnPasteUrl, btnDelete);

  card.append(rowIcon, rowUrl);
  appendCustomCssField(card, data);

  const refreshPreview = () => updateIconPreview(preview, inputIcon.value);
  inputIcon.addEventListener('input', refreshPreview);
  refreshPreview();

  btnPasteIcon.addEventListener('click', async () => {
    const text = await window.api.readClipboardText();
    if (text) {
      inputIcon.value = text.trim();
      refreshPreview();
    }
  });

  btnPasteUrl.addEventListener('click', async () => {
    const text = await window.api.readClipboardText();
    if (text) applyUrlToModule(schemeSelect, inputUrl, text.trim());
  });

  btnDelete.addEventListener('click', () => {
    card.remove();
    if (!modulesRoot.children.length) {
      modulesRoot.appendChild(createTabModuleElement(createEmptyTab()));
    }
  });

  return card;
}

function createTabModuleElement(data) {
  return createTabModule(data);
}

function renderTabModules(tabs) {
  modulesRoot.replaceChildren();
  const list = tabs.length ? tabs : [createEmptyTab()];
  list.forEach((t) => {
    modulesRoot.appendChild(createTabModuleElement(t));
  });
}

function collectTabsFromDom() {
  const tabs = [];
  modulesRoot.querySelectorAll('.tab-module').forEach((card) => {
    const url = readUrlFromModule(
      card.querySelector('.input-url-scheme'),
      card.querySelector('.input-url'),
    );
    const iconPath = card.querySelector('.input-icon-path').value.trim();
    const name = card.querySelector('.input-tab-name').value.trim();
    if (url) {
      tabs.push({
        url,
        iconPath,
        name,
        customCss: normalizeCustomCssField(
          card.querySelector('.input-custom-css')?.value || '',
        ),
      });
    }
  });
  return tabs;
}

async function loadForm() {
  const cfg = await window.api.getConfig();
  document.getElementById('windowTitle').value = cfg.windowTitle || '';
  document.getElementById('hideMenuBar').checked = Boolean(cfg.hideMenuBar);
  document.getElementById('closePopupsWhenMainClosed').checked = Boolean(
    cfg.closePopupsWhenMainClosed,
  );
  document.getElementById('proxyHttpHost').value = cfg.proxyHttpHost || '';
  document.getElementById('proxyHttpPort').value = cfg.proxyHttpPort || '';
  document.getElementById('proxySocksHost').value = cfg.proxySocksHost || '';
  document.getElementById('proxySocksPort').value = cfg.proxySocksPort || '';
  setProxyModeOnForm(cfg.proxyMode || 'none');
  document.getElementById('ignoreCertificateErrors').checked = Boolean(
    cfg.ignoreCertificateErrors,
  );
  document.getElementById('windowWidth').value = cfg.windowWidth;
  document.getElementById('windowHeight').value = cfg.windowHeight;
  document.getElementById('popupWindowWidth').value =
    cfg.popupWindowWidth ?? 1024;
  document.getElementById('popupWindowHeight').value =
    cfg.popupWindowHeight ?? 720;
  document.getElementById('sidebarWidth').value = cfg.sidebarWidth;
  document.getElementById('urlWhitelist').value = (cfg.urlWhitelistKeywords || []).join(
    '\n',
  );
  document.getElementById('searchIconPath').value = cfg.searchIconPath || '';
  await refreshSearchIconPreview();
  renderTabModules(
    (cfg.tabs || []).map((t) => ({
      url: t.url,
      iconPath: t.iconPath || '',
      name: t.name || '',
      customCss: t.customCss || '',
    })),
  );
  renderSearchTabModules(
    (cfg.searchTabs || []).map((t) => ({
      site: t.site || '',
      iconPath: t.iconPath || '',
      name: t.name || '',
      customCss: t.customCss || '',
    })),
  );
}

document.getElementById('btn-add-tab').addEventListener('click', () => {
  modulesRoot.appendChild(createTabModuleElement(createEmptyTab()));
});

document.getElementById('btn-add-search-tab').addEventListener('click', () => {
  searchModulesRoot.appendChild(createSearchTabModule(createEmptySearchTab()));
});

document.getElementById('searchIconPath').addEventListener('input', () => {
  refreshSearchIconPreview();
});

document.getElementById('btn-paste-search-icon').addEventListener('click', async () => {
  const text = await window.api.readClipboardText();
  if (text) {
    document.getElementById('searchIconPath').value = text.trim();
    await refreshSearchIconPreview();
  }
});

document.getElementById('btn-cancel').addEventListener('click', () => {
  window.close();
});

document.getElementById('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = {
    windowTitle: document.getElementById('windowTitle').value.trim(),
    hideMenuBar: document.getElementById('hideMenuBar').checked,
    closePopupsWhenMainClosed: document.getElementById(
      'closePopupsWhenMainClosed',
    ).checked,
    ignoreCertificateErrors: document.getElementById('ignoreCertificateErrors')
      .checked,
    proxyMode: readProxyModeFromForm(),
    proxyHttpHost: document.getElementById('proxyHttpHost').value.trim(),
    proxyHttpPort: String(document.getElementById('proxyHttpPort').value).trim(),
    proxySocksHost: document.getElementById('proxySocksHost').value.trim(),
    proxySocksPort: String(document.getElementById('proxySocksPort').value).trim(),
    windowWidth: Number(document.getElementById('windowWidth').value),
    windowHeight: Number(document.getElementById('windowHeight').value),
    popupWindowWidth: Number(document.getElementById('popupWindowWidth').value),
    popupWindowHeight: Number(
      document.getElementById('popupWindowHeight').value,
    ),
    sidebarWidth: Number(document.getElementById('sidebarWidth').value),
    searchIconPath: document.getElementById('searchIconPath').value.trim(),
    urlWhitelistKeywords: document
      .getElementById('urlWhitelist')
      .value.split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    tabs: collectTabsFromDom(),
    searchTabs: collectSearchTabsFromDom(),
  };
  await window.api.saveConfig(data);
});

loadForm();
bindExclusiveProxyToggles();
