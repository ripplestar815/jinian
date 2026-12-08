<#
  真机安装调试包：打 debug 签名 HAP → 安装到手机 → 启动。

  前提：DevEco 里的签名必须是「自动生成签名」（debugKey，profile 里带本机设备 ID）。
  用发布签名（上架用的 p12）打的包 hdc 装不上，会报 code:9568322
  "signature verification failed due to not trusted app source"。

  用法（在工程根目录）：
    powershell -ExecutionPolicy Bypass -File scripts\install-harmony-hap.ps1 -Device <设备序列号>
    powershell -ExecutionPolicy Bypass -File scripts\install-harmony-hap.ps1 -Device <设备序列号> -SkipBuild
#>
param(
  [Parameter(Mandatory = $true)][string]$Device,
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$hdc = if ($env:HDC) { $env:HDC } else { Join-Path $env:DEVECO_SDK_HOME 'default\openharmony\toolchains\hdc.exe' }
$project = Join-Path $root 'harmony-app\harmony'
$signConfig = Join-Path $project '.sign\sign-config.json5'

if (-not (Test-Path $hdc)) { throw "找不到 hdc：$hdc" }
if (-not (Test-Path $signConfig)) { throw "找不到签名配置：$signConfig" }

# 1) 签名体检：必须是自动签名，否则白打
$text = Get-Content $signConfig -Raw
if ($text -notmatch 'debugKey') {
  Write-Host '✗ 当前签名不是「自动生成签名」（debugKey）。' -ForegroundColor Yellow
  Write-Host '  发布签名的包不能 hdc 安装（错误 9568322 not trusted app source），这是正常的。' -ForegroundColor Yellow
  Write-Host '  请先在 DevEco Studio：File → Project Structure → Signing Configs，' -ForegroundColor Yellow
  Write-Host '  勾上「Automatically generate signature」→ Apply，再重跑本脚本。' -ForegroundColor Yellow
  exit 1
}

# 2) 构建
if (-not $SkipBuild) {
  $env:DEVECO_SDK_HOME = 'D:\DevEco Studio\sdk'
  $env:Path = 'D:\DevEco Studio\tools\node;D:\DevEco Studio\tools\ohpm\bin;' + $env:Path
  Push-Location $project
  try {
    & 'D:\DevEco Studio\tools\hvigor\bin\hvigorw.bat' assembleHap --mode module -p product=default -p module=entry@default -p buildMode=debug --no-daemon |
      Select-Object -Last 3
  } finally {
    Pop-Location
  }
}

$hap = Join-Path $project 'entry\build\default\outputs\default\entry-default-signed.hap'
if (-not (Test-Path $hap)) { throw "构建没有产出签名包：$hap" }

# 3) 安装 + 启动
$targets = & $hdc list targets
if (($targets -join '') -notmatch $Device) {
  throw "手机没连上（hdc list targets 里没有 $Device）。插上数据线、确认 USB 调试已开启再试。"
}

& $hdc -t $Device install -r $hap
if ($LASTEXITCODE -ne 0) { throw '安装失败，看上面的错误码' }
& $hdc -t $Device shell aa start -a EntryAbility -b com.jinian.app

Write-Host '✅ 已安装并启动，可以在手机上手动验证了' -ForegroundColor Green