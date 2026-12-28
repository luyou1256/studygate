# 加固/修复：改名 + 看门狗 + 目录权限恢复
# 从 v1.4.1 起 1-安装.cmd 已默认包含全部加固步骤，正常安装不需要再跑这个；
# 本脚本保留作修复用（例如看门狗任务被删、从老版本手动升级后）。需管理员。

$ErrorActionPreference = 'Stop'

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $Here

$OldTask = 'StudyGate'
$NewTask = 'WinUpdateHelper'
$CheckTask = 'WinUpdateHelperCheck'

function Invoke-Native {
  param([string]$Exe, [string[]]$Arguments)
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $Exe @Arguments 2>&1 | ForEach-Object { $_.ToString() }
    return [pscustomobject]@{ Code = $LASTEXITCODE; Output = ($out -join "`n") }
  } finally {
    $ErrorActionPreference = $prev
  }
}

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$p = New-Object Security.Principal.WindowsPrincipal($id)
if (-not $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw '请以管理员身份运行。'
}

# 找 node
$BundledNode = Join-Path $Root 'runtime\node.exe'
if (Test-Path $BundledNode) {
  $nodePath = $BundledNode
} else {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw '找不到 node.exe' }
  $nodePath = $node.Source
}
$entry = Join-Path $Root 'src\index.js'

Write-Host "安装目录：$Root"

# 主动停止标记：重装任务、重启服务前打标记，避免启动时被误记成"保护程序被停止过"
$dataDir = Join-Path $Root 'data'
if (Test-Path $dataDir) {
  try {
    Set-Content -Path (Join-Path $dataDir 'restart.flag') -Value (Get-Date).ToString('o') -Encoding ASCII -Force
  } catch { }
}

# ---------- 1. 主任务改名 ----------
if ((Invoke-Native 'schtasks' @('/Query', '/TN', $OldTask)).Code -eq 0) {
  Invoke-Native 'schtasks' @('/End', '/TN', $OldTask) | Out-Null
  Invoke-Native 'schtasks' @('/Delete', '/TN', $OldTask, '/F') | Out-Null
  Write-Host "已移除旧任务 $OldTask"
}

$action = "$nodePath `"$entry`" --enforce"
$c = Invoke-Native 'schtasks' @(
  '/Create', '/TN', $NewTask, '/TR', $action,
  '/SC', 'ONSTART', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/F'
)
if ($c.Code -ne 0) {
  Write-Host $c.Output
  throw "创建主任务失败（退出码 $($c.Code)）。"
}
Invoke-Native 'schtasks' @('/Run', '/TN', $NewTask) | Out-Null
Write-Host "已创建主任务：$NewTask"

# ---------- 2. 看门狗 ----------
$watchdog = Join-Path $Here 'watchdog.ps1'
if (-not (Test-Path $watchdog)) { throw "找不到看门狗脚本：$watchdog" }
$tr = "wscript.exe //B `"$Here\watchdog.vbs`""

if ((Invoke-Native 'schtasks' @('/Query', '/TN', $CheckTask)).Code -eq 0) {
  Invoke-Native 'schtasks' @('/Delete', '/TN', $CheckTask, '/F') | Out-Null
}
$w = Invoke-Native 'schtasks' @(
  '/Create', '/TN', $CheckTask, '/TR', $tr,
  '/SC', 'MINUTE', '/MO', '5', '/ST', '00:00',
  '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/F'
)
if ($w.Code -ne 0) {
  Write-Host $w.Output
  throw "创建看门狗任务失败（退出码 $($w.Code)）。"
}
Write-Host "已创建看门狗：$CheckTask（每 5 分钟检查一次）"

# ---------- 2.6 公共桌面快捷方式「答题攒分」（所有账户可见）----------
$publicDesktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
if (-not $publicDesktop) { $publicDesktop = Join-Path $env:PUBLIC 'Desktop' }
if (Test-Path $publicDesktop) {
  $shortcut = Join-Path $publicDesktop '答题攒分.url'
  $nl = [Environment]::NewLine
  $content = '[InternetShortcut]' + $nl + 'URL=http://127.0.0.1:8787/' + $nl + 'IconFile=C:\Windows\System32\imageres.dll' + $nl + 'IconIndex=19' + $nl
  try {
    Set-Content -Path $shortcut -Value $content -Encoding ASCII -Force
    Write-Host '已在公共桌面创建快捷方式：答题攒分'
  } catch {
    Write-Host '桌面快捷方式创建失败（不影响服务）。'
  }
}

# ---------- 2.5 桌面提示助手（登录时启动，弹卡片 + 语音）----------
$UiTask = 'WinUpdateHelperUI'
$uiScript = Join-Path $Here 'ui-agent.ps1'

# 先结束正在运行的旧助手：单实例互斥会让新实例直接退出，改了代码也不会生效
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
  Where-Object { $_.CommandLine -like '*ui-agent.ps1*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 400

if (Test-Path $uiScript) {
  $uiTr = "wscript.exe //B `"$Here\ui-agent.vbs`""
  if ((Invoke-Native 'schtasks' @('/Query', '/TN', $UiTask)).Code -eq 0) {
    Invoke-Native 'schtasks' @('/Delete', '/TN', $UiTask, '/F') | Out-Null
  }
  $ui = Invoke-Native 'schtasks' @(
    '/Create', '/TN', $UiTask, '/TR', $uiTr,
    '/SC', 'ONLOGON', '/RL', 'LIMITED', '/F'
  )
  if ($ui.Code -eq 0) {
    Write-Host "已创建桌面提示助手：$UiTask（登录时自动启动）"
    Invoke-Native 'schtasks' @('/Run', '/TN', $UiTask) | Out-Null
  } else {
    Write-Host '桌面助手没建成功，提示会退回系统弹窗。'
  }
}

# ---------- 3. 目录权限：保持正常，不锁 ----------
# 之前锁过的话顺手放开，避免"更新时提示需要管理员权限"
$acl = Invoke-Native 'icacls' @($Root, '/inheritance:e', '/T', '/C')
if ($acl.Code -eq 0) {
  Write-Host '目录权限正常（以后更新可以直接覆盖）'
} else {
  Write-Host '目录权限处理跳过。'
}

# 不再删除目录里的安装/卸载脚本：
# 目录不锁，删了也挡不住有心人，反而让你更新时更麻烦。

Write-Host ''
Write-Host '---------------- 加固完成（修复模式） ----------------'
Write-Host "主任务：$NewTask（开机自启，SYSTEM）"
Write-Host "看门狗：$CheckTask（每 5 分钟）"
Write-Host ''
Write-Host '提示：1-安装.cmd 已默认包含这些步骤，平时不用再跑本脚本。'
Write-Host '卸载：3-卸载.cmd'
