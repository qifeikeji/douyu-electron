# Electron 多 Tab 侧边栏浏览器

本地可用系统 Electron 直接运行，或使用 npm 安装 Electron 后启动；GitHub Actions 可在线打包 AppImage。

## 启动

### 系统 Electron（无 npm）

任选一种方式（需 `electron` 在 PATH，且 `main.js` 已可执行）：

```bash
chmod +x /home/sun/thunar-actions/cursor/斗鱼electron/main.js
/home/sun/thunar-actions/cursor/斗鱼electron/main.js
```

或：

```bash
electron /home/sun/thunar-actions/cursor/斗鱼electron/main.js
```

`main.js` 首行为 `#!/usr/bin/env electron`，可直接作为可执行文件运行。

### npm（开发与本地打包）

```bash
cd /path/to/斗鱼electron
npm install electron@latest electron-builder@latest --save-dev
npm start
npm run build:appimage   # 输出 dist/*.AppImage
```

## GitHub Actions 打包 AppImage

1. 将仓库推送到 GitHub。
2. 打开 **Actions** → **Build AppImage** → **Run workflow**（手动触发）。
3. 运行结束后，在该次 run 页面底部 **Artifacts** 中下载 `AppImage-linux-x64`。

CI 每次构建都会安装 **最新版 Electron** 与 electron-builder，在 Ubuntu 上生成 x64 AppImage。

## 功能

- 左侧垂直标签页（可配置本地图标路径），右侧网页浏览
- 无页面或未加载时，右侧背景与左侧栏同色深灰（`#2c2c2e`）
- 设置中通过「新增标签页」模块添加 URL 与图标路径，支持粘贴与删除
- 代理、窗口尺寸、左侧栏宽度

配置保存在 Electron `userData` 目录下的 `config.json`（字段 `tabs`: `{ url, iconPath }[]`）。
