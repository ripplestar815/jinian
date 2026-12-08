# 记念 · HarmonyOS 壳（V1.3）

> **路径要求：工程路径不能含空格、中文或其它特殊字符**，否则 DevEco 打开时会直接报
> `Cannot Open Project — Invalid path`。仓库默认就带这份工程；如果你把仓库放在了含空格/中文的路径下，
> 把 `harmony-app/harmony` 挪到干净路径再做目录联接（`mklink /J`）即可，前端同步脚本照常写入。

这个目录只做一件事：把仓库根目录构建出来的前端（`dist-native/`）装进鸿蒙 App。

它负责六件事，其余全部还是网页层：

1. 用固定 origin `https://app.local` 加载 `rawfile` 里的前端（`onInterceptRequest` 映射），让 IndexedDB / localStorage 行为接近浏览器；
2. 接管 `<input type="file">`：按 `accept` 分流——图片走系统相册（随感 / 背景 / 记录，记录一次最多 4 张），JSON 文档走系统文件选择器（「从备份恢复」支持一次多选）；选中的文件拷到 `cacheDir` 时保留原文件名，网页里显示的就是 `jinian-backup-2026.json`；
3. 接管「导出备份」（系统文件保存器，WebView 里 `<a download>` 不生效）：按年份拆成多份时连续保存多个文件，保存器默认落在 `Download`；
4. 接管「到点提醒」：优先用系统「后台代理提醒」（`reminderAgentManager`）登记，App 不在前台也能响；网页把最新计划整份推上来，原生先 `cancelAllReminders` 再逐条 `publishReminder`。该能力未开通时（受限能力 `reminder_capability`）自动降级成 `setTimeout` + `notificationManager` 本地通知，设置页会标注「仅 App 运行时」；
5. 系统返回键 / 侧滑返回：先关面板，再退页面；
6. 状态栏与窗口底色跟随纸 / 黑板。

> 改界面、改逻辑都只改根目录的 React 代码，这个目录通常不用动。

## 环境要求

| 项 | 要求 |
| --- | --- |
| DevEco Studio | 26.0.x（本机已验证 26.0.1.450） |
| SDK | API 26（IDE 自带）。工程 `compatibleSdkVersion` 写的是 `5.0.0(12)`，所以装到手机上最低要求 HarmonyOS 5.0（API 12） |
| 华为账号 | 需要在 DevEco 里登录，用于自动签名 |
| 手机 | HarmonyOS NEXT，已开开发者模式 + USB 调试 |
| Node | 22+（构建前端用） |

## 已在本机验证的构建

用 IDE 自带的 hvigor 命令行构建通过（`-p buildMode=release`），产物：

```
entry/build/default/outputs/default/entry-default-unsigned.hap   约 1.6 MB
entry/build/default/outputs/default/entry-default-signed.hap     约 1.68 MB（本机调试签名）
pack.info: bundleName=com.jinian.app, versionCode=1300 / versionName=1.3.0, apiVersion.compatible=12, target=12
```

真机（nova 14 Ultra / HarmonyOS 7.0.0.111 / API 26）安装启动正常。注意：换 `bundleName` 后要重新生成调试签名，详见「上架前必改」第 2 条。

复现命令（在 `harmony/` 目录下）：

```powershell
$env:DEVECO_SDK_HOME = 'D:\DevEco Studio\sdk'
$env:PATH = "D:\DevEco Studio\tools\node;D:\DevEco Studio\tools\ohpm\bin;$env:PATH"
& 'D:\DevEco Studio\tools\hvigor\bin\hvigorw.bat' assembleHap --mode module -p product=default -p module=entry@default --no-daemon
```

若出现 `No signingConfig found for product default`，说明 `build-profile.json5` 里没指定 `signingConfig`；本机已写成 `"signingConfig": "default"`，命令行会直接用调试证书签出 `entry-default-signed.hap`（V1.0 起就是这样，装真机不用再回 IDE）。

## 目录

```
harmony/
├── AppScope/app.json5                     包名、版本号、应用图标
├── build-profile.json5                    产品与模块配置（签名信息由 IDE 写入）
├── entry/src/main/
│   ├── module.json5                       权限、入口 Ability
│   ├── ets/entryability/EntryAbility.ets  返回键处理
│   ├── ets/pages/Index.ets                Web 容器 / 资源拦截 / 相册与文件选择器
│   ├── ets/bridge/QuickDoBridge.ets       导出保存、主题同步、提醒同步入口
│   ├── ets/bridge/ReminderBridge.ets      系统代理提醒（reminderAgent）+ 通知权限
│   ├── ets/bridge/WebRef.ets              让 EntryAbility 拿到 WebviewController
│   └── resources/rawfile/                 ← dist-native 的副本（已包含，可直接跑）
└── README.md
```

`rawfile/` 是构建产物，已经随仓库带入，所以工程拿到就能直接运行。**但前端每次改动后都要重新同步**，否则手机上还是旧界面。

## 第一次跑起来

1. 安装 DevEco Studio，首次启动时登录华为账号，等它把 SDK 装好。
2. `File → Open` 选择 **`harmony-app/harmony`**（不是仓库根目录，也不能是带空格的 `记念` 路径）。
3. 等右下角 Sync 完成。若提示缺少 SDK / 需要迁移工程，按提示处理。
4. `File → Project Structure → Signing Configs`：勾选 **Automatically generate signature**（会自动登录华为账号并写入调试证书）。
5. 手机：设置 → 关于本机 → 连点「版本号」进开发者模式 → 开发者选项 → 打开 USB 调试 → 插线，手机上允许调试。
6. 右上角设备选择你的手机，点 **Run 'entry'**。

## 每次更新前端

```bash
# 仓库根目录
npm run harmony:sync        # = build:native + 复制到 entry/.../rawfile
```

然后在 DevEco 里再 Run 一次（或 `Build → Rebuild`）。`harmony:sync` 会清空并重建 `rawfile/`，并校验 `index.html`、`assets/*.js`、`assets/*.css` 都在。

## 调试

- `Index.ets` 顶部 `DEBUG_WEB = true` 时已开启 WebView 调试：电脑 Chrome 打开 `chrome://inspect`，能看到 `https://app.local` 页面，可看 Console / Network / Application（IndexedDB 也在里面）。
- 上架前把 `DEBUG_WEB` 改成 `false`。

## 出问题怎么查

| 现象 | 多半是 | 处理 |
| --- | --- | --- |
| 白屏 | 资源拦截的问题（MIME 不对 / 路径没命中） | 看 `chrome://inspect` 的 Network：JS 是否 200、Content-Type 是否 `text/javascript` |
| 点「从相册选择照片」没反应 | `onShowFileSelector` 没走到 | 检查 `Index.ets` 里 `onShowFileSelector` 与 `pickImagesForInput`；用 `hdc hilog` 看异常 |
| 点「从备份恢复」弹出的是相册 | `accept` 解析没命中，被当成图片分支 | 前端 input 必须写 `accept="application/json,.json"`；`pickDocumentsForInput` 里的 `fileSuffixFilters` 若过滤不到文件，先去掉该限制再试 |
| 导出备份没反应 | 桥没注册上 | `chrome://inspect` 里执行 `typeof window.QuickDoNative`，应为 `object` |
| 数据没了 | 卸载 / 清理数据会清空 WebView 存储 | 先「设置 → 导出备份」再清理；换机用「从备份恢复」 |
| 深色模式状态栏不跟 | `setThemeMode` 没被调用 | 检查 `theme.ts` 是否在 `applyTheme` 里调了 `setNativeThemeMode` |
| 返回键直接退出 | `onBackPressed` 没命中 | 确认 `EntryAbility.onBackPressed` 返回 true；`accessBackward()` 在首屏会返回 false，属正常 |
| DevEco / hdc 里看不到设备 | 手机的**调试口没起来**：Windows 里只有 `WIA`(传输照片) + `WPD`(传输文件) 两个接口，没有 `HDC Device` / `HDB Interface` | 手机端撤销 USB 调试授权 → 重新插线 → **几秒内点掉「是否允许 USB 调试」弹窗**（不点会自己消失，接口随之收回，看起来就是“闪一下又没了”）；再不行重启手机，并退出华为电脑管家 |
| `hdc` 一直 `USB Offline` | hdc server 状态是旧的 | `hdc kill -r` 后重新 `hdc list targets` |
| 无线调试 `hdc tconn` 报 `Connect failed` | 电脑和手机不在同一网段 / 被 AP 隔离 | 先 `ping` 手机 IP、再 `Test-NetConnection 手机IP 端口`；两者不通就换到同一网段（手机开热点让电脑连） |

抓日志：

```bash
hdc shell hilog | Select-String "QuickDO|ArkWeb|TypeError"
```

## 上架前必改

1. ~~`Index.ets` 的 `DEBUG_WEB` 改为 `false`~~ ✅ 已改（`setWebDebuggingAccess` 不再调用；联调临时开，验完恢复）。
2. `AppScope/app.json5`：`bundleName`（当前 `com.jinian.app`，**上架后不可改**）、`versionCode` / `versionName`。
   - ⚠️ 改 `bundleName` 后必须回 DevEco 重新生成一次自动签名（File → Project Structure → Signing Configs → Automatically generate signature），否则打包报 `00303074 The bundleName in app.json5 does not match the bundleName in the generated SigningConfigs`。DevEco 若提示「The signature already exists and does not need to be regenerated」，先把 `.sign/sign-config.json5` 挪到别处再勾一次。
   - 改包名同时要改 `entry/src/main/ets/bridge/ReminderBridge.ets` 里的 `BUNDLE` 常量（点通知回到应用靠它）。
3. 图标：`AppScope/resources/base/media/app_icon.png`（1024）、`entry/.../media/icon.png`、`startIcon.png`。三个文件都由 `harmony-app/assets/app-icon.png` 经 `python scripts/make-icons.py` 生成，换图标改源图再跑脚本即可（1024 那张不进 rawfile，WebView 里只用 192 / 512）。
4. 应用名：`AppScope/resources/base/element/string.json` 的 `app_name`。
5. 权限：`entry/src/main/module.json5` 只声明 `ohos.permission.PUBLISH_AGENT_REMINDER`（带 `usedScene`）。**不要加回 `ohos.permission.INTERNET`**：WebView 只加载 rawfile 里的本地资源，去掉网络权限后功能完全正常，且应用可以按「单机、不联网」声明。
6. 隐私政策：应用内「设置 → 关于 → 隐私政策」可离线查看（内容来自 `harmony-app/src/lib/privacy.ts`，与 `docs/privacy.html` 一致，上架前把 `STORE_CONTACT` 换成真实邮箱）。
7. 调试入口：「发测试提醒」藏在**连点版本号 7 次**之后（`SettingsView.tsx` 的 `debugMode`），正常界面与截图里看不到；上架材料见仓库根目录 `docs/`。

## 已知限制（V1.3）

- 到点提醒分两级：优先用系统「后台代理提醒」（`reminderAgentManager`），但它是 HarmonyOS NEXT 的**受限能力**（`reminder_capability`），需要华为侧为应用开通，调试签名包会被云侧校验拒绝（日志 `VerifyCloudCapability failed ... capability = reminder_capability`，对外报 1700002）。被拒后自动降级为 `setTimeout` + `notificationManager` 本地通知：**App 进程活着时准点弹，被系统清理后不响**；设置页会显示「（仅 App 运行时）」和说明。上架后申请开通该能力即可自动切回「App 不在也响」。两种提醒发出的通知都带 `wantAgent`（指向 `EntryAbility`），点通知能回到应用并高亮对应日程（wantAgent 里带 `qdScheduleId`，冷启动由网页 `takeLaunchIntent` 取走、热启动由 `EntryAbility.onNewWant` 调 `window.__qdLaunch` 推给页面）；**前提是用户已允许本应用的通知权限**，没开权限时 `publish` 会被系统拒掉、通知根本不出现。
- 每条提醒都要用户打开本应用的通知权限，否则登记了也不显示；设置页的「发测试提醒」可以验证这条链路。每个应用最多 30 条代理提醒，记念 只排最近的 29 条（留 1 条给测试提醒）。
- 没有局域网直传 / 多端同步，换机仍靠导出 / 导入备份。
- 随感一篇最多 9 张照片（记录一条可放 4 张），面板里可加/删、点开看大图；照片以 base64 存在 IndexedDB 里，备份按年份拆成多个 JSON、单年超过约 50MB 再切 part，所以单文件不会撑爆导入上限，但照片上千张时导出仍会慢，后续再考虑流式 ZIP。
- 卸载 App 或清理应用数据会清空全部数据；换机、重装前先「设置 → 导出备份」（会得到多个年份文件），再在新机「从备份恢复」时一次多选全部文件。
- 调试签名只能装开发者模式的机器，正式上架需要换成 AGC 发布证书。
- V1.2 已在 nova 14 Ultra（HarmonyOS 7.0.0.111 / API 26）实测：页面渲染、深色跟随、覆盖安装保留数据、「从备份恢复」弹系统文件选择器并可一次多选 2 份、`已选 2/30`、面板显示原始文件名、导入汇总提示、「导出备份」弹系统保存器且默认落 `Download`。随感/记录选图与返回键链路这轮没动，下轮顺手复核。