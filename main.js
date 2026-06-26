#!/usr/bin/env electron
const {
  app,
  BrowserWindow,
  ipcMain,
  session,
  WebContentsView,
  clipboard,
  Menu,
  nativeImage,
  net,
} = require('electron');
const path = require('path');
const fs = require('fs/promises');
const { pathToFileURL } = require('url');
const { userscriptToPureCss } = require('./custom-css-util');

// WebRTC 页面（如直播站）会尝试解析 UUID.local（mDNS），Linux 上常失败并刷 -105 日志
app.commandLine.appendSwitch(
  'force-webrtc-ip-handling-policy',
  'disable_non_proxied_udp',
);
app.commandLine.appendSwitch(
  'disable-features',
  'WebRtcHideLocalIpsWithMdns',
);

const SIDEBAR_BG = '#2c2c2e';

const EMPTY_PAGE_URL = `data:text/html;charset=utf-8,${encodeURIComponent(
  '<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#2c2c2e;height:100%}</style></head><body></body></html>',
)}`;

const DEFAULT_CONFIG = {
  windowWidth: 1280,
  windowHeight: 800,
  popupWindowWidth: 1024,
  popupWindowHeight: 720,
  sidebarWidth: 220,
  windowTitle: '浏览器',
  proxyMode: 'none',
  proxyHttpHost: '',
  proxyHttpPort: '',
  proxySocksHost: '',
  proxySocksPort: '',
  proxyHttp: '',
  proxySocks: '',
  hideMenuBar: false,
  ignoreCertificateErrors: false,
  closePopupsWhenMainClosed: false,
  searchIconPath: '',
  tabs: [{ url: 'https://www.douyu.com', iconPath: '', name: '' }],
  searchTabs: [],
  urlWhitelistKeywords: [],
};

app.on('certificate-error', (event, _webContents, _url, _error, _certificate, callback) => {
  if (config.ignoreCertificateErrors) {
    event.preventDefault();
    callback(true);
    return;
  }
  callback(false);
});

let mainWindow = null;
let settingsWindow = null;
let pageView = null;
let config = { ...DEFAULT_CONFIG };
let activeSidebarIndex = 0;
/** @type {Map<number, number>} webContents.id -> 来源侧栏 flat 索引 */
const webContentsTabOrigin = new Map();

function normalizeSiteDomain(site) {
  let s = String(site || '').trim();
  if (!s) return '';
  s = s.replace(/^https?:\/\//i, '');
  s = s.split('/')[0].split('?')[0].trim();
  return s;
}

function buildGoogleSiteSearchUrl(site, query) {
  const domain = normalizeSiteDomain(site);
  if (!domain) return 'https://www.google.com/';
  const q = String(query || '').trim();
  const searchText = q ? `site:${domain} ${q}` : `site:${domain}`;
  return `https://www.google.com/search?q=${encodeURIComponent(searchText)}`;
}

function buildSidebarManifest(cfg) {
  const items = [];
  (cfg.tabs || []).forEach((t, index) => {
    items.push({
      kind: 'browse',
      index,
      url: t.url,
      name: t.name || '',
      iconPath: t.iconPath || '',
      customCss: String(t.customCss || ''),
    });
  });
  (cfg.searchTabs || []).forEach((t, index) => {
    items.push({
      kind: 'search',
      index,
      site: normalizeSiteDomain(t.site || t.url),
      name: t.name || '',
      iconPath: t.iconPath || '',
      customCss: String(t.customCss || ''),
    });
  });
  return items;
}

function customCssForFlatIndex(flatIndex) {
  const items = buildSidebarManifest(config);
  const item = items[flatIndex];
  if (!item) return '';
  if (item.kind === 'browse') {
    const t = config.tabs[item.index];
    return String(t?.customCss || '').trim();
  }
  const t = config.searchTabs[item.index];
  return String(t?.customCss || '').trim();
}

/** @type {Map<number, string>} */
const insertedCustomCssKeys = new Map();

async function applyCustomCssToWebContents(wc, flatIndex) {
  if (!wc || wc.isDestroyed()) return;
  const css = userscriptToPureCss(customCssForFlatIndex(flatIndex));
  const prevKey = insertedCustomCssKeys.get(wc.id);
  if (prevKey) {
    try {
      await wc.removeInsertedCSS(prevKey);
    } catch {
      /* ignore */
    }
    insertedCustomCssKeys.delete(wc.id);
  }
  if (!css) return;
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    insertedCustomCssKeys.set(wc.id, key);
  } catch {
    /* ignore invalid css */
  }
}

function bindCustomCssInjection(wc) {
  if (!wc || wc._customCssBound) return;
  wc._customCssBound = true;
  const inject = () => {
    if (wc.isDestroyed()) return;
    const flatIndex = tabIndexForWebContents(wc);
    applyCustomCssToWebContents(wc, flatIndex).catch(() => {});
  };
  wc.on('dom-ready', inject);
  wc.on('did-finish-load', inject);
  wc.on('did-navigate-in-page', inject);
  wc.on('destroyed', () => {
    insertedCustomCssKeys.delete(wc.id);
  });
}

async function refreshActiveViewCustomCss() {
  if (!pageView?.webContents || pageView.webContents.isDestroyed()) return;
  await applyCustomCssToWebContents(
    pageView.webContents,
    activeSidebarIndex,
  );
}

function sidebarItemCount(cfg = config) {
  return buildSidebarManifest(cfg).length;
}

function tabTitleForIndex(flatIndex) {
  const items = buildSidebarManifest(config);
  const item = items[flatIndex];
  if (!item) return config.windowTitle || DEFAULT_CONFIG.windowTitle;
  const name = (item.name || '').trim();
  if (name) return name;
  if (item.kind === 'search') return item.site || config.windowTitle;
  try {
    return new URL(item.url).hostname;
  } catch {
    return item.url || config.windowTitle || DEFAULT_CONFIG.windowTitle;
  }
}

function tabIndexForWebContents(wc) {
  if (!wc || wc.isDestroyed()) return activeSidebarIndex;
  return webContentsTabOrigin.get(wc.id) ?? activeSidebarIndex;
}

function formatChildWindowTitle(tabIndex, pageTitle) {
  const tabLabel = tabTitleForIndex(tabIndex);
  const page = String(pageTitle || '').trim();
  if (!page) return `【${tabLabel}】`;
  return `【${tabLabel}】${page}`;
}

function applyChildWindowTitle(win, tabIndex) {
  if (!win || win.isDestroyed()) return;
  win.setTitle(formatChildWindowTitle(tabIndex, ''));
  if (win._tabTitlePinned) return;
  win._tabTitlePinned = true;

  const apply = (pageTitle) => {
    if (!win.isDestroyed()) {
      win.setTitle(formatChildWindowTitle(tabIndex, pageTitle));
    }
  };

  win.on('page-title-updated', (event, title) => {
    event.preventDefault();
    apply(title);
  });

  const wc = win.webContents;
  if (wc && !wc.isDestroyed()) {
    wc.on('page-title-updated', (event, title) => {
      event.preventDefault();
      apply(title);
    });
    wc.on('did-finish-load', () => {
      apply(wc.getTitle());
    });
  }
}

/** @type {Set<import('electron').BrowserWindow>} */
const childPopupWindows = new Set();

function trackChildPopupWindow(win) {
  if (!win || win.isDestroyed()) return;
  childPopupWindows.add(win);
  win.on('closed', () => {
    childPopupWindows.delete(win);
  });
}

function closeAllChildPopups() {
  for (const win of childPopupWindows) {
    if (!win.isDestroyed()) win.close();
  }
  childPopupWindows.clear();
}

function popupWindowSizeFromConfig() {
  return {
    width: config.popupWindowWidth,
    height: config.popupWindowHeight,
  };
}

function bindTabPopupPolicy(wc, tabIndex) {
  if (!wc || wc.isDestroyed()) return;
  webContentsTabOrigin.set(wc.id, tabIndex);
  if (wc._tabPopupPolicyBound) return;
  wc._tabPopupPolicyBound = true;

  wc.on('destroyed', () => {
    webContentsTabOrigin.delete(wc.id);
  });

  wc.setWindowOpenHandler(() => {
    const originIndex = tabIndexForWebContents(wc);
    const title = formatChildWindowTitle(originIndex, '');
    const { width, height } = popupWindowSizeFromConfig();
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        title,
        width,
        height,
        minWidth: 320,
        minHeight: 240,
        backgroundColor: SIDEBAR_BG,
        autoHideMenuBar: config.hideMenuBar,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      },
    };
  });

  wc.on('did-create-window', (childWindow) => {
    const originIndex = tabIndexForWebContents(wc);
    const { width, height } = popupWindowSizeFromConfig();
    childWindow.setSize(width, height);
    applyChildWindowTitle(childWindow, originIndex);
    trackChildPopupWindow(childWindow);
    bindNavigationWhitelist(childWindow.webContents);
    bindWebContextMenu(childWindow.webContents);
    bindCustomCssInjection(childWindow.webContents);
    bindTabPopupPolicy(childWindow.webContents, originIndex);
  });
}

function syncPageViewTabOrigin() {
  if (!pageView?.webContents || pageView.webContents.isDestroyed()) return;
  webContentsTabOrigin.set(pageView.webContents.id, activeSidebarIndex);
}

function normalizeSearchTabs(raw) {
  if (!Array.isArray(raw.searchTabs)) return [];
  return raw.searchTabs
      .map((t) => ({
        site: normalizeSiteDomain(t.site || t.url),
        iconPath: String(t.iconPath || t.icon || '').trim(),
        name: String(t.name || '').trim(),
        customCss: String(t.customCss ?? ''),
      }))
    .filter((t) => t.site);
}

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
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

function normalizeTabUrl(url) {
  const u = String(url || '').trim();
  if (!u) return u;
  if (/^https?:\/\//i.test(u)) return u;
  const hostPart = u.split('/')[0].split(':')[0];
  return `${defaultSchemeForHost(hostPart)}://${u.replace(/^\/+/, '')}`;
}

function normalizeTabs(raw) {
  if (Array.isArray(raw.tabs)) {
    return raw.tabs
      .map((t) => ({
        url: normalizeTabUrl(t.url),
        iconPath: String(t.iconPath || t.icon || '').trim(),
        name: String(t.name || '').trim(),
        customCss: String(t.customCss ?? ''),
      }))
      .filter((t) => t.url);
  }
  if (Array.isArray(raw.urls)) {
    return raw.urls
      .map((u) => ({
        url: normalizeTabUrl(u),
        iconPath: '',
        name: '',
        customCss: '',
      }))
      .filter((t) => t.url);
  }
  return [...DEFAULT_CONFIG.tabs];
}

function splitHostPort(combined) {
  const v = String(combined || '').trim();
  if (!v) return { host: '', port: '' };
  if (v.startsWith('[')) {
    const end = v.indexOf(']');
    if (end !== -1) {
      const host = v.slice(0, end + 1);
      const rest = v.slice(end + 1);
      if (rest.startsWith(':')) {
        return { host, port: rest.slice(1).trim() };
      }
      return { host, port: '' };
    }
  }
  const idx = v.lastIndexOf(':');
  if (idx > 0 && /^\d+$/.test(v.slice(idx + 1))) {
    return { host: v.slice(0, idx).trim(), port: v.slice(idx + 1).trim() };
  }
  return { host: v, port: '' };
}

function joinHostPort(host, port) {
  const h = String(host || '').trim();
  const p = String(port || '').trim();
  if (!h) return '';
  if (!p) return h;
  return `${h}:${p}`;
}

function normalizeProxyEndpoints(merged) {
  let httpHost = String(merged.proxyHttpHost ?? '').trim();
  let httpPort = String(merged.proxyHttpPort ?? '').trim();
  let socksHost = String(merged.proxySocksHost ?? '').trim();
  let socksPort = String(merged.proxySocksPort ?? '').trim();

  if (!httpHost && !httpPort && merged.proxyHttp) {
    const p = splitHostPort(merged.proxyHttp);
    httpHost = p.host;
    httpPort = p.port;
  }
  if (!socksHost && !socksPort && merged.proxySocks) {
    const p = splitHostPort(merged.proxySocks);
    socksHost = p.host;
    socksPort = p.port;
  }

  merged.proxyHttpHost = httpHost;
  merged.proxyHttpPort = httpPort;
  merged.proxySocksHost = socksHost;
  merged.proxySocksPort = socksPort;
  merged.proxyHttp = joinHostPort(httpHost, httpPort);
  merged.proxySocks = joinHostPort(socksHost, socksPort);
}

function normalizeConfig(raw) {
  const merged = { ...DEFAULT_CONFIG, ...raw };
  merged.windowWidth = Math.min(
    3840,
    Math.max(640, Number(merged.windowWidth) || DEFAULT_CONFIG.windowWidth),
  );
  merged.windowHeight = Math.min(
    2160,
    Math.max(480, Number(merged.windowHeight) || DEFAULT_CONFIG.windowHeight),
  );
  merged.popupWindowWidth = Math.min(
    3840,
    Math.max(320, Number(merged.popupWindowWidth) || DEFAULT_CONFIG.popupWindowWidth),
  );
  merged.popupWindowHeight = Math.min(
    2160,
    Math.max(240, Number(merged.popupWindowHeight) || DEFAULT_CONFIG.popupWindowHeight),
  );
  merged.sidebarWidth = Math.min(
    400,
    Math.max(120, Number(merged.sidebarWidth) || DEFAULT_CONFIG.sidebarWidth),
  );
  merged.proxyHttp = String(merged.proxyHttp || '').trim();
  merged.proxySocks = String(merged.proxySocks || '').trim();
  normalizeProxyEndpoints(merged);
  merged.windowTitle = String(
    merged.windowTitle ?? DEFAULT_CONFIG.windowTitle,
  ).trim() || DEFAULT_CONFIG.windowTitle;
  merged.hideMenuBar = Boolean(merged.hideMenuBar);
  merged.ignoreCertificateErrors = Boolean(merged.ignoreCertificateErrors);
  merged.closePopupsWhenMainClosed = Boolean(merged.closePopupsWhenMainClosed);
  const mode = String(merged.proxyMode || '').toLowerCase();
  if (mode === 'http' || mode === 'socks') {
    merged.proxyMode = mode;
  } else if (merged.proxyUseHttp) {
    merged.proxyMode = 'http';
  } else if (merged.proxyUseSocks) {
    merged.proxyMode = 'socks';
  } else if (merged.proxyHttp && !merged.proxySocks) {
    merged.proxyMode = 'http';
  } else if (merged.proxySocks && !merged.proxyHttp) {
    merged.proxyMode = 'socks';
  } else {
    merged.proxyMode = 'none';
  }
  delete merged.proxyUseHttp;
  delete merged.proxyUseSocks;
  merged.tabs = normalizeTabs(merged);
  merged.searchTabs = normalizeSearchTabs(merged);
  merged.searchIconPath = String(merged.searchIconPath || '').trim();
  merged.urlWhitelistKeywords = normalizeUrlWhitelistKeywords(merged);
  delete merged.urls;
  return merged;
}

function normalizeUrlWhitelistKeywords(raw) {
  if (Array.isArray(raw.urlWhitelistKeywords)) {
    return raw.urlWhitelistKeywords
      .map((k) => String(k).trim())
      .filter(Boolean);
  }
  if (typeof raw.urlWhitelist === 'string') {
    return raw.urlWhitelist
      .split('\n')
      .map((k) => k.trim())
      .filter(Boolean);
  }
  return [];
}

function isPrivateIpv4(host) {
  const parts = host.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 127) return true;
  return false;
}

function isInternalNetworkUrl(urlString) {
  try {
    const u = new URL(urlString);
    const host = u.hostname.toLowerCase();
    if (!host) return false;
    if (host === 'localhost' || host.endsWith('.local')) return true;
    if (host === '::1' || host === '[::1]') return true;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return isPrivateIpv4(host);
    }
    return false;
  } catch {
    return false;
  }
}

function isRequestUrlAllowed(urlString) {
  const url = String(urlString || '');
  if (
    !url ||
    url.startsWith('data:') ||
    url.startsWith('about:') ||
    url.startsWith('file:')
  ) {
    return true;
  }
  if (!/^https?:\/\//i.test(url) && !/^wss?:\/\//i.test(url)) {
    return true;
  }
  if (isInternalNetworkUrl(url)) return true;
  const keywords = config.urlWhitelistKeywords || [];
  if (!keywords.length) return true;
  const hay = url.toLowerCase();
  return keywords.some((kw) => hay.includes(String(kw).toLowerCase()));
}

let urlWhitelistWebRequestInstalled = false;

function installUrlWhitelistWebRequest() {
  if (urlWhitelistWebRequestInstalled) return;
  urlWhitelistWebRequestInstalled = true;
  const filter = {
    urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'],
  };
  session.defaultSession.webRequest.onBeforeRequest(filter, (details, callback) => {
    if (isRequestUrlAllowed(details.url)) {
      callback({});
    } else {
      callback({ cancel: true });
    }
  });
}

function bindNavigationWhitelist(wc) {
  if (!wc || wc.isDestroyed() || wc._navWhitelistBound) return;
  wc._navWhitelistBound = true;
  const guard = (event, url) => {
    if (!isRequestUrlAllowed(url)) {
      event.preventDefault();
    }
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
}

function browserWindowForWebContents(wc) {
  if (!wc || wc.isDestroyed()) return mainWindow;
  return BrowserWindow.fromWebContents(wc) || mainWindow;
}

async function copyImageFromUrlToClipboard(imageUrl) {
  const url = String(imageUrl || '').trim();
  if (!url) return false;
  try {
    const response = await net.fetch(url);
    if (!response.ok) return false;
    const buffer = Buffer.from(await response.arrayBuffer());
    const img = nativeImage.createFromBuffer(buffer);
    if (img.isEmpty()) return false;
    clipboard.writeImage(img);
    return true;
  } catch {
    return false;
  }
}

function isImageContextMenuParams(params) {
  if (params.mediaType === 'image' || params.mediaType === 'canvas') {
    return true;
  }
  const src = String(params.srcURL || '');
  if (!src) return false;
  return /^data:image\//i.test(src) || /^blob:/i.test(src) || /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(\?|#|$)/i.test(src);
}

async function copyImageAtToClipboard(wc, params) {
  if (!wc || wc.isDestroyed()) return;
  try {
    const maybePromise = wc.copyImageAt(params.x, params.y);
    if (maybePromise && typeof maybePromise.then === 'function') {
      await maybePromise;
      return;
    }
  } catch {
    // copyImageAt 失败时改用 URL
  }
  await copyImageFromUrlToClipboard(params.srcURL);
}

function bindWebContextMenu(wc) {
  if (!wc || wc.isDestroyed() || wc._contextMenuBound) return;
  wc._contextMenuBound = true;

  wc.on('context-menu', (event, params) => {
    const win = browserWindowForWebContents(wc);
    const template = [];

    if (params.linkURL) {
      template.push({
        label: '打开链接',
        click: () => {
          wc.loadURL(params.linkURL).catch(() => {});
        },
      });
      template.push({
        label: '复制链接地址',
        click: () => {
          clipboard.writeText(params.linkURL);
        },
      });
      template.push({ type: 'separator' });
    }

    if (isImageContextMenuParams(params)) {
      template.push({
        label: '复制图片',
        click: () => {
          void copyImageAtToClipboard(wc, params);
        },
      });
      if (params.srcURL) {
        template.push({
          label: '复制图片地址',
          click: () => {
            clipboard.writeText(params.srcURL);
          },
        });
      }
      template.push({ type: 'separator' });
    }

    if (params.isEditable) {
      template.push(
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      );
      template.push({ type: 'separator' });
    } else if (params.selectionText) {
      template.push({ role: 'copy', label: '复制' });
      template.push({ type: 'separator' });
    }

    template.push(
      {
        label: '复制当前网页地址',
        enabled: Boolean(wc.getURL()),
        click: () => {
          const url = wc.getURL();
          if (url) clipboard.writeText(url);
        },
      },
      { type: 'separator' },
      {
        label: '后退',
        enabled: wc.canGoBack(),
        click: () => {
          wc.goBack();
        },
      },
      {
        label: '前进',
        enabled: wc.canGoForward(),
        click: () => {
          wc.goForward();
        },
      },
      { role: 'reload', label: '重新加载' },
      { type: 'separator' },
      {
        label: '检查元素',
        click: () => {
          wc.inspectElement(params.x, params.y);
          if (!wc.isDevToolsOpened()) {
            wc.openDevTools({ mode: 'detach' });
          }
        },
      },
    );

    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: win && !win.isDestroyed() ? win : undefined });
  });
}

async function resolveIconFileUrl(iconPath) {
  const trimmed = String(iconPath || '').trim();
  if (!trimmed) return '';
  const resolved = path.isAbsolute(trimmed)
    ? trimmed
    : path.resolve(trimmed);
  try {
    await fs.access(resolved);
    return pathToFileURL(resolved).href;
  } catch {
    return '';
  }
}

async function configForRenderer(cfg) {
  const tabs = await Promise.all(
    (cfg.tabs || []).map(async (t) => ({
      kind: 'browse',
      url: t.url,
      name: t.name || '',
      iconPath: t.iconPath || '',
      customCss: t.customCss || '',
      iconSrc: await resolveIconFileUrl(t.iconPath),
    })),
  );
  const searchTabs = await Promise.all(
    (cfg.searchTabs || []).map(async (t) => ({
      kind: 'search',
      site: normalizeSiteDomain(t.site || t.url),
      name: t.name || '',
      iconPath: t.iconPath || '',
      customCss: t.customCss || '',
      iconSrc: await resolveIconFileUrl(t.iconPath),
    })),
  );
  const sidebarItems = [...tabs, ...searchTabs];
  return {
    windowWidth: cfg.windowWidth,
    windowHeight: cfg.windowHeight,
    popupWindowWidth: cfg.popupWindowWidth,
    popupWindowHeight: cfg.popupWindowHeight,
    sidebarWidth: cfg.sidebarWidth,
    windowTitle: cfg.windowTitle,
    proxyMode: cfg.proxyMode,
    proxyHttpHost: cfg.proxyHttpHost,
    proxyHttpPort: cfg.proxyHttpPort,
    proxySocksHost: cfg.proxySocksHost,
    proxySocksPort: cfg.proxySocksPort,
    proxyHttp: cfg.proxyHttp,
    proxySocks: cfg.proxySocks,
    hideMenuBar: cfg.hideMenuBar,
    ignoreCertificateErrors: cfg.ignoreCertificateErrors,
    closePopupsWhenMainClosed: cfg.closePopupsWhenMainClosed,
    searchIconPath: cfg.searchIconPath || '',
    searchIconSrc: await resolveIconFileUrl(cfg.searchIconPath),
    urlWhitelistKeywords: cfg.urlWhitelistKeywords || [],
    tabs,
    searchTabs,
    sidebarItems,
  };
}

async function loadConfig() {
  try {
    const text = await fs.readFile(configPath(), 'utf8');
    config = normalizeConfig(JSON.parse(text));
  } catch {
    config = normalizeConfig({});
    await saveConfigToDisk(config);
  }
}

async function saveConfigToDisk(data) {
  await fs.mkdir(path.dirname(configPath()), { recursive: true });
  await fs.writeFile(configPath(), JSON.stringify(data, null, 2), 'utf8');
}

function buildProxyRules(cfg) {
  const httpAddr = joinHostPort(cfg.proxyHttpHost, cfg.proxyHttpPort) || cfg.proxyHttp;
  const socksAddr =
    joinHostPort(cfg.proxySocksHost, cfg.proxySocksPort) || cfg.proxySocks;

  if (cfg.proxyMode === 'http' && httpAddr) {
    return `http=${httpAddr};https=${httpAddr}`;
  }
  if (cfg.proxyMode === 'socks' && socksAddr) {
    // Chromium 需把 http/https 显式指向 socks5，仅 socks5= 往往不生效
    return `http=socks5://${socksAddr};https=socks5://${socksAddr}`;
  }
  return 'direct://';
}

function proxyConfigFor(cfg) {
  // <local> 不含 192.168.x.x，内网路由器必须直连，否则加载失败且页面仍停留在上一站
  const proxyBypassRules =
    '<local>,127.0.0.1,localhost,192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,169.254.0.0/16';
  return {
    proxyRules: buildProxyRules(cfg),
    proxyBypassRules,
  };
}

function buildApplicationMenu() {
  const isMac = process.platform === 'darwin';
  return Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    ...(isMac
      ? [{ role: 'help' }]
      : [
          {
            role: 'help',
            submenu: [{ role: 'about' }],
          },
        ]),
  ]);
}

function applyMenuBar(cfg) {
  if (cfg.hideMenuBar) {
    Menu.setApplicationMenu(null);
  } else {
    Menu.setApplicationMenu(buildApplicationMenu());
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAutoHideMenuBar(Boolean(cfg.hideMenuBar));
    if (cfg.hideMenuBar) {
      mainWindow.setMenuBarVisibility(false);
    } else {
      mainWindow.setMenuBarVisibility(true);
    }
  }
}

function applyWindowChrome(cfg) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setTitle(cfg.windowTitle || DEFAULT_CONFIG.windowTitle);
  applyMenuBar(cfg);
}

async function applyProxy(cfg) {
  const opts = proxyConfigFor(cfg);
  await session.defaultSession.setProxy(opts);
  if (pageView?.webContents && !pageView.webContents.isDestroyed()) {
    await pageView.webContents.session.setProxy(opts);
  }
}

function reloadPageAfterProxyChange() {
  return loadSidebarItem(activeSidebarIndex, { force: true });
}

async function loadSidebarItem(flatIndex, options = {}) {
  const { force = false, searchQuery = '' } = options;
  if (!pageView) return;
  setPageViewDarkBackground();
  const items = buildSidebarManifest(config);
  const item = items[flatIndex];
  const wc = pageView.webContents;

  if (!item) {
    if (force || wc.getURL() !== EMPTY_PAGE_URL) {
      wc.stop();
      await wc.loadURL(EMPTY_PAGE_URL).catch(() => {});
    }
    syncPageViewTabOrigin();
    return;
  }

  let target = '';
  if (item.kind === 'search') {
    target = buildGoogleSiteSearchUrl(item.site, searchQuery);
  } else {
    target = normalizeTabUrl(item.url);
  }

  const current = wc.getURL();
  const same =
    current === target ||
    current === `${target}/` ||
    current.replace(/\/$/, '') === target.replace(/\/$/, '');

  if (force || !same) {
    wc.stop();
    await wc.loadURL(EMPTY_PAGE_URL).catch(() => {});
    await wc.loadURL(target).catch(() => {});
  }
  syncPageViewTabOrigin();
  await applyCustomCssToWebContents(wc, flatIndex);
}

/** @deprecated 兼容旧调用 */
async function loadActiveTabUrl(options = {}) {
  return loadSidebarItem(activeSidebarIndex, options);
}

function rendererPath(file) {
  return path.join(__dirname, 'renderer', file);
}

function updatePageViewBounds() {
  if (!mainWindow || !pageView || mainWindow.isDestroyed()) return;
  const { width, height } = mainWindow.getContentBounds();
  const sidebar = config.sidebarWidth;
  pageView.setBounds({
    x: sidebar,
    y: 0,
    width: Math.max(0, width - sidebar),
    height,
  });
}

function raisePageView() {
  if (!mainWindow || !pageView || mainWindow.isDestroyed()) return;
  const contentView = mainWindow.contentView;
  contentView.removeChildView(pageView);
  contentView.addChildView(pageView);
  updatePageViewBounds();
}

function setPageViewDarkBackground() {
  if (!pageView) return;
  if (typeof pageView.setBackgroundColor === 'function') {
    pageView.setBackgroundColor(SIDEBAR_BG);
  }
}

function attachPageView() {
  if (!mainWindow || pageView) return;
  pageView = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  setPageViewDarkBackground();
  mainWindow.contentView.addChildView(pageView);
  updatePageViewBounds();
  bindTabPopupPolicy(pageView.webContents, activeSidebarIndex);
  bindNavigationWhitelist(pageView.webContents);
  bindWebContextMenu(pageView.webContents);
  bindCustomCssInjection(pageView.webContents);
  applyProxy(config).catch(() => {});
  loadSidebarItem(activeSidebarIndex, { force: true }).catch(() => {});
  raisePageView();
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: config.windowWidth,
    height: config.windowHeight,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: SIDEBAR_BG,
    title: config.windowTitle || DEFAULT_CONFIG.windowTitle,
    autoHideMenuBar: config.hideMenuBar,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(rendererPath('index.html'));
  bindWebContextMenu(mainWindow.webContents);
  applyMenuBar(config);

  mainWindow.on('resize', updatePageViewBounds);
  mainWindow.on('close', () => {
    if (config.closePopupsWhenMainClosed) {
      closeAllChildPopups();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    pageView = null;
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.close();
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    attachPageView();
  });
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 520,
    height: 720,
    minWidth: 440,
    minHeight: 480,
    parent: mainWindow,
    modal: true,
    show: false,
    backgroundColor: '#1c1c1e',
    title: '设置',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  settingsWindow.loadFile(rendererPath('settings.html'));
  settingsWindow.webContents.on('did-finish-load', () => {
    bindWebContextMenu(settingsWindow.webContents);
  });
  settingsWindow.once('ready-to-show', () => settingsWindow.show());
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

function broadcastConfigUpdated() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    configForRenderer(config).then((payload) => {
      mainWindow.webContents.send('config-updated', payload);
    });
  }
}

function registerIpc() {
  ipcMain.handle('get-config', () => configForRenderer(config));

  ipcMain.handle('get-active-tab', () => activeSidebarIndex);

  ipcMain.handle('icon-path-to-src', (_, iconPath) =>
    resolveIconFileUrl(iconPath),
  );

  ipcMain.handle('read-clipboard-text', () => clipboard.readText());

  ipcMain.handle('switch-tab', async (_, index, searchQuery) => {
    const i = Number(index);
    const count = sidebarItemCount();
    if (!Number.isInteger(i) || i < 0 || i >= count) {
      return activeSidebarIndex;
    }
    activeSidebarIndex = i;
    const items = buildSidebarManifest(config);
    const item = items[i];
    const query = item?.kind === 'search' ? String(searchQuery ?? '') : '';
    await loadSidebarItem(i, { force: true, searchQuery: query });
    raisePageView();
    broadcastConfigUpdated();
    return activeSidebarIndex;
  });

  ipcMain.handle('save-config', async (_, payload) => {
    config = normalizeConfig({ ...config, ...payload });
    await saveConfigToDisk(config);
    await applyProxy(config);
    await reloadPageAfterProxyChange();

    const count = sidebarItemCount();
    if (count === 0) {
      activeSidebarIndex = 0;
    } else if (activeSidebarIndex >= count) {
      activeSidebarIndex = 0;
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setSize(config.windowWidth, config.windowHeight);
      applyWindowChrome(config);
      updatePageViewBounds();
      await loadSidebarItem(activeSidebarIndex, { force: true });
      await refreshActiveViewCustomCss();
      broadcastConfigUpdated();
    }

    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.close();
    }
    return configForRenderer(config);
  });

  ipcMain.handle('open-settings', () => {
    openSettingsWindow();
  });
}

app.whenReady().then(async () => {
  await loadConfig();
  installUrlWhitelistWebRequest();
  await applyProxy(config);
  registerIpc();
  createMainWindow();
  applyWindowChrome(config);
});

app.on('window-all-closed', () => {
  app.quit();
});
