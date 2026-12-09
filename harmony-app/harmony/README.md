# 记念 · HarmonyOS 壳

本工程使用 ArkWeb 加载本地资源，并处理原生提醒、文件选择、备份保存和系统返回。

1. 在 `harmony-app/` 运行 `npm ci` 和 `npm run harmony:sync`。
2. 在 DevEco Studio 打开本目录。若 IDE 提示路径无效，将工程放在路径简洁的位置。
3. 在 **Project Structure → Signing Configs** 配置本机调试签名。
4. 打开设备的开发者模式和 USB 调试，选择设备并运行 `entry`。

每次构建前端后，通过 `npm run harmony:sync` 更新壳内的资源。版本配置位于 `AppScope/app.json5`。正式发布使用 AppGallery Connect 的发布签名。
