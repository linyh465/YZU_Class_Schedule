# scripts/deploy_web.ps1
# Windows 版的 deploy_web.sh：建置並部署網站（Firebase Hosting + Firestore rules）。
# 先登入一次 Firebase CLI（firebase login），再在專案根目錄執行：
#   powershell -ExecutionPolicy Bypass -File scripts\deploy_web.ps1                  首頁為新版，舊版留在 /classic
#   powershell -ExecutionPolicy Bypass -File scripts\deploy_web.ps1 -MainUi classic  首頁改回舊版
# firebase CLI：優先用 PATH 上的 firebase，否則用 %LOCALAPPDATA%\firebase-tools-cli 裡安裝的版本
#   （npm install --prefix "$env:LOCALAPPDATA\firebase-tools-cli" firebase-tools）。
param(
  [string]$ProjectId = $(if ($env:PROJECT_ID) { $env:PROJECT_ID } else { 'inventory-app-486605' }),
  [string]$SiteHost = $(if ($env:SITE_HOST) { $env:SITE_HOST } else { 'yzu-class.piyou.me' }),
  [ValidateSet('classic', 'new001')]
  [string]$MainUi = $(if ($env:DEPLOY_MAIN_UI) { $env:DEPLOY_MAIN_UI } else { 'new001' }),
  [string]$SdkConfig = $(if ($env:SDK_CONFIG) { $env:SDK_CONFIG } else { Join-Path $PSScriptRoot '..\..\sdk.json' }),
  # 1.9.0：部署後冒煙測試；加 -SkipSmoke 可略過。
  [switch]$SkipSmoke
)
$ErrorActionPreference = 'Stop'
$env:NODE_NO_WARNINGS = '1'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '..')
$SdkConfig = [IO.Path]::GetFullPath($SdkConfig)

function Invoke-Firebase {
  $local = Join-Path $env:LOCALAPPDATA 'firebase-tools-cli\node_modules\firebase-tools\lib\bin\firebase.js'
  if (Get-Command firebase -ErrorAction SilentlyContinue) { & firebase @args }
  elseif (Test-Path -LiteralPath $local) { & node $local @args }
  else { throw '找不到 firebase CLI。請先安裝：npm install --prefix "$env:LOCALAPPDATA\firebase-tools-cli" firebase-tools' }
  if ($LASTEXITCODE -ne 0) { throw "firebase $($args -join ' ') 失敗（exit $LASTEXITCODE）" }
}

# 公開的 Web SDK 設定（不是密鑰）：沒有時從 Firebase 取得並存在專案外層，之後重複使用。
if (-not (Test-Path -LiteralPath $SdkConfig) -or (Get-Item -LiteralPath $SdkConfig).Length -eq 0) {
  $apps = (Invoke-Firebase apps:list WEB --project $ProjectId --json | Out-String | ConvertFrom-Json).result
  $app = $apps | Where-Object { $_.displayName -eq 'yzu-class' } | Select-Object -First 1
  if (-not $app) { $app = $apps | Select-Object -First 1 }
  if (-not $app) { throw "專案 $ProjectId 沒有 Web App。" }
  $sdk = Invoke-Firebase apps:sdkconfig WEB $app.appId --project $ProjectId --json | Out-String
  # PowerShell 5.1 的 > 會寫成 UTF-16；這裡寫成不含 BOM 的 UTF-8，buildCloud.js 才讀得懂。
  [IO.File]::WriteAllText($SdkConfig, $sdk)
}

if (Test-Path -LiteralPath dist) { Remove-Item -LiteralPath dist -Recurse -Force }
$env:DEPLOY_MAIN_UI = $MainUi
# buildCloud.js 會建置、產生 version.json，並把 new／guide 頁的舊網址換成正式網域。
& node scripts/buildCloud.js $SdkConfig $SiteHost
if ($LASTEXITCODE -ne 0) { throw "建置失敗（exit $LASTEXITCODE）" }

# 逗號要放在引號裡，否則 PowerShell 會把它當成陣列。
Invoke-Firebase deploy --only 'firestore:rules,hosting' --project $ProjectId --non-interactive
Write-Host ""
Write-Host "Deployed. Main UI: $MainUi"

if (-not $SkipSmoke) {
  # 失敗時 exit code 不是 0，請先確認網站再繼續。
  & node scripts/smoke.mjs "https://$SiteHost" --release auto
  if ($LASTEXITCODE -ne 0) { throw "冒煙測試失敗（exit $LASTEXITCODE），請檢查上面的結果。" }
}
