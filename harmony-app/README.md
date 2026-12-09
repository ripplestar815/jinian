# 记念 · HarmonyOS

鸿蒙版使用 ArkWeb 加载 React 前端。应用资源随安装包提供，前端无需联网。

## 前端开发

需要 Node.js 22 或更新版本。在本目录运行：

```bash
npm ci
npm run dev
npm test
npm run build
```

## 构建鸿蒙应用

运行 `npm run harmony:sync`，将前端构建产物写入鸿蒙工程的 `rawfile/`。然后在 DevEco Studio 打开 `harmony/` 并运行 `entry` 模块。前端改动后重新同步资源再构建。真机配置见[鸿蒙壳说明](harmony/README.md)。

共享前端改动请参照[仓库协作说明](../README.md#协作与分工)同步到安卓。
