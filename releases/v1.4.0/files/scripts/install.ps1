# StudyGate 安装脚本 —— 必须以管理员身份运行
# 作用：注册开机自启的 SYSTEM 计划任务，让限制在孩子登录前就生效

$ErrorActionPreference = 'Stop'

$TaskName = 'StudyGate'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $Here

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $p = New-Object Security.Principal.WindowsPrincipal($id)
  if (-not $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw '请右键“以管理员身份运行” PowerShell 再执行本脚本。'
  }
}

# 关键：schtasks 在"任务不存在"时会往 stderr 写提示，
# 配合 $ErrorActionPreference='Stop' 会被误判成致命错误。
# 统一改成：临时用 Continue、捕获输出、自己检查退出码。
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

Assert-Admin

Write-Host "安装目录：$Root"

# 装 D 盘可以，但必须是本机固定硬盘（U 盘/移动硬盘开机会掉盘）
$vol = $null
try {
  $letter = (Split-Path $Root -Qualifier).TrimEnd(':')
  $vol = Get-Volume -DriveLetter $letter -ErrorAction Stop
} catch {
  $vol = $null
}
if ($vol -and $vol.DriveType -ne 'Fixed') {
  throw "安装目录必须放在本机固定硬盘上（当前盘类型：$($vol.DriveType)）。"
}

# 优先用包里自带的 node.exe，没有才找系统安装的
$BundledNode = Join-Path $Root 'runtime\node.exe'
if (Test-Path $BundledNode) {
  $nodePath = $BundledNode
  Write-Host "使用内置运行时：$nodePath"
} else {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) {
    throw '找不到 node.exe：包里没有 runtime\node.exe，系统也没装 Node.js。'
  }
  $nodePath = $node.Source
  Write-Host "使用系统 Node：$nodePath"
}

$entry = Join-Path $Root 'src\index.js'
if (-not (Test-Path $entry)) { throw "找不到入口文件：$entry" }
Write-Host "入口：$entry"

# 1) 停掉并删除旧任务（不存在是正常情况，不能当成错误）
$q = Invoke-Native 'schtasks' @('/Query', '/TN', $TaskName)
if ($q.Code -eq 0) {
  Invoke-Native 'schtasks' @('/End', '/TN', $TaskName) | Out-Null
  Invoke-Native 'schtasks' @('/Delete', '/TN', $TaskName, '/F') | Out-Null
  Write-Host '旧的计划任务已清理。'
} else {
  Write-Host '没有旧任务，继续。'
}

# 2) 建 SYSTEM 权限、开机启动的任务
$action = "$nodePath `"$entry`" --enforce"
$c = Invoke-Native 'schtasks' @(
  '/Create', '/TN', $TaskName,
  '/TR', $action,
  '/SC', 'ONSTART',
  '/RU', 'SYSTEM',
  '/RL', 'HIGHEST',
  '/F'
)
if ($c.Code -ne 0) {
  Write-Host '--- schtasks 输出 ---'
  Write-Host $c.Output
  throw "创建计划任务失败（退出码 $($c.Code)）。"
}
Write-Host '计划任务已创建（SYSTEM / 开机自启 / 最高权限）。'

# 3) 立即启动
$r = Invoke-Native 'schtasks' @('/Run', '/TN', $TaskName)
if ($r.Code -eq 0) {
  Write-Host '已启动。'
} else {
  Write-Host $r.Output
  Write-Host '任务已建好但没能立刻启动，重启电脑后会自动起来。'
}
Start-Sleep -Seconds 3

# 4) 放行局域网访问家长端（手机看周报用）
$ruleName = 'StudyGate 8787'
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow | Out-Null
Write-Host '已放行 TCP 8787（局域网内手机可访问家长端）。'

# 5) 桌面提示助手：登录时自动启动，负责弹卡片 + 语音
$uiTask = 'WinUpdateHelperUI'
$uiScript = Join-Path $Root 'scripts\ui-agent.ps1'

# 先结束正在运行的旧助手：单实例互斥会让新实例直接退出，
# 改了代码却没重启助手，等于没改
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*ui-agent.ps1*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 400

if (Test-Path $uiScript) {
  $uiTr = "wscript.exe //B `"$Here\ui-agent.vbs`""
  if ((Invoke-Native 'schtasks' @('/Query', '/TN', $uiTask)).Code -eq 0) {
    Invoke-Native 'schtasks' @('/Delete', '/TN', $uiTask, '/F') | Out-Null
  }
  $u = Invoke-Native 'schtasks' @(
    '/Create', '/TN', $uiTask, '/TR', $uiTr,
    '/SC', 'ONLOGON', '/RL', 'LIMITED', '/F'
  )
  if ($u.Code -eq 0) {
    Write-Host "已创建桌面提示助手：$uiTask（登录时自动启动）"
    Invoke-Native 'schtasks' @('/Run', '/TN', $uiTask) | Out-Null
  } else {
    Write-Host $u.Output
    Write-Host '桌面助手没建成功，提示会退回系统弹窗。'
  }
}

Write-Host ''
Write-Host '---------------- 安装完成 ----------------'
Write-Host '孩子端： http://127.0.0.1:8787'
Write-Host '家长端： http://127.0.0.1:8787/parent   （默认密码 1234，请立刻改）'
Write-Host '手机端： http://<本机IP>:8787/parent'
Write-Host ''
Write-Host '下一步：双击 5-加固.cmd（可选但推荐）'
Write-Host '卸载：  scripts\uninstall.ps1'
