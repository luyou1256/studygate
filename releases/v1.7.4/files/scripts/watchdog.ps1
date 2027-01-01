# 看门狗：每 5 分钟检查服务是否还活着，挂了就拉起来
# 由计划任务 WinUpdateHelperCheck 以 SYSTEM 身份调用

$ErrorActionPreference = 'SilentlyContinue'
$port = 8787

$listen = Get-NetTCPConnection -LocalPort $port -State Listen
if ($listen) { exit 0 }

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$dataDir = Join-Path $root 'data'
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$log = Join-Path $dataDir 'watchdog.log'
Add-Content -Path $log -Value "$(Get-Date -Format o)  端口 $port 没在监听，准备重启"

foreach ($name in @('WinUpdateHelper', 'StudyGate', 'StudyGate')) {
  $out = schtasks /Query /TN $name /FO LIST 2>$null
  if ($LASTEXITCODE -ne 0) { continue }
  if ($out -match 'Running|正在运行') {
    Add-Content -Path $log -Value "$(Get-Date -Format o)  任务 $name 显示运行中，跳过"
    exit 0
  }
  schtasks /Run /TN $name | Out-Null
  Add-Content -Path $log -Value "$(Get-Date -Format o)  已重新启动任务 $name"
  exit 0
}

Add-Content -Path $log -Value "$(Get-Date -Format o)  找不到任何 StudyGate 任务"
