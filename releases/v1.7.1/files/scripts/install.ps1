# StudyGate 安装脚本 —— 一步到位：安装 + 加固，必须以管理员身份运行
# 作用：
#   1. 清理旧任务（StudyGate / WinUpdateHelper / 看门狗 / 桌面助手）
#   2. 注册 SYSTEM 开机自启主任务 WinUpdateHelper（孩子登录前就生效）
#   3. 放行防火墙 8787（局域网访问家长端）
#   4. 注册桌面提示助手 WinUpdateHelperUI（登录时启动）
#   5. 注册看门狗 WinUpdateHelperCheck（每 5 分钟检查服务是否存活）
#   6. 恢复安装目录正常权限（以后一键更新可直接覆盖）
#   7. 立即启动服务
# 另在公共桌面创建「答题攒分」快捷方式（所有账户可见，双击直接打开答题页）。
# 单独的 5-加固.cmd 已改名为 2-修复.cmd，正常安装不需要再点。

$ErrorActionPreference = 'Stop'

$TaskName = 'WinUpdateHelper'
$LegacyTask = 'StudyGate'
$CheckTask = 'WinUpdateHelperCheck'
$UiTask = 'WinUpdateHelperUI'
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

# 主动停止标记：下面停旧任务/重装时，服务启动看到 restart.flag 就知道是正常重启，
# 不会把这次停止误记成"保护程序被停止过"
$dataDir = Join-Path $Root 'data'
if (Test-Path $dataDir) {
  try {
    Set-Content -Path (Join-Path $dataDir 'restart.flag') -Value (Get-Date).ToString('o') -Encoding ASCII -Force
  } catch { }
}

# 1) 停掉并删除旧任务（先停看门狗，再停主任务；不存在是正常情况）
foreach ($t in @($CheckTask, $TaskName, $LegacyTask, $UiTask)) {
  $q = Invoke-Native 'schtasks' @('/Query', '/TN', $t)
  if ($q.Code -eq 0) {
    if ($t -ne $UiTask) { Invoke-Native 'schtasks' @('/End', '/TN', $t) | Out-Null }
    Invoke-Native 'schtasks' @('/Delete', '/TN', $t, '/F') | Out-Null
    Write-Host "旧任务已清理：$t"
  }
}

# 顺手结束旧的桌面提示助手，避免单实例互斥导致新助手不生效
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*ui-agent.ps1*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 400

# 2) 建 SYSTEM 权限、开机启动的主任务（加固后的名字）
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
Write-Host "主任务已创建：$TaskName（SYSTEM / 开机自启 / 最高权限）"

# 3) 放行局域网访问家长端（手机看周报用）
$ruleName = 'StudyGate 8787'
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow | Out-Null
Write-Host '已放行 TCP 8787（局域网内手机可访问家长端）。'

# 3.5) 公共桌面快捷方式「答题攒分」：所有账户都能看到，双击直接打开孩子答题页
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
    Write-Host '桌面快捷方式创建失败（不影响服务运行）。'
  }
}

# 4) 桌面提示助手：登录时自动启动，负责弹卡片 + 语音
$uiScript = Join-Path $Here 'ui-agent.ps1'
if (Test-Path $uiScript) {
  $uiTr = "wscript.exe //B `"$Here\ui-agent.vbs`""
  $u = Invoke-Native 'schtasks' @(
    '/Create', '/TN', $UiTask, '/TR', $uiTr,
    '/SC', 'ONLOGON', '/RL', 'LIMITED', '/F'
  )
  if ($u.Code -eq 0) {
    Write-Host "桌面提示助手已创建：$UiTask（登录时自动启动）"
    Invoke-Native 'schtasks' @('/Run', '/TN', $UiTask) | Out-Null
  } else {
    Write-Host $u.Output
    Write-Host '桌面助手没建成功，提示会退回系统弹窗。'
  }
}

# 5) 看门狗：每 5 分钟检查一次，服务挂了自动拉起
$watchdog = Join-Path $Here 'watchdog.ps1'
$wdVbs = Join-Path $Here 'watchdog.vbs'
if ((Test-Path $watchdog) -and (Test-Path $wdVbs)) {
  $wdTr = "wscript.exe //B `"$wdVbs`""
  $w = Invoke-Native 'schtasks' @(
    '/Create', '/TN', $CheckTask, '/TR', $wdTr,
    '/SC', 'MINUTE', '/MO', '5', '/ST', '00:00',
    '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/F'
  )
  if ($w.Code -eq 0) {
    Write-Host "看门狗已创建：$CheckTask（每 5 分钟）"
  } else {
    Write-Host $w.Output
    Write-Host '看门狗没建成功，服务被杀后不会自动恢复（可稍后重跑 1-安装.cmd）。'
  }
} else {
  Write-Host '缺少 watchdog 脚本，跳过看门狗。'
}

# 6) 目录权限：保持正常可写（之前版本可能锁过，顺手恢复，保证一键更新能覆盖）
$x = Invoke-Native 'icacls' @($Root, '/inheritance:e', '/T', '/C')
if ($x.Code -eq 0) {
  Write-Host '目录权限正常（以后更新可以直接覆盖）'
} else {
  Write-Host '目录权限处理跳过。'
}

# 7) 立即启动
$r = Invoke-Native 'schtasks' @('/Run', '/TN', $TaskName)
if ($r.Code -eq 0) {
  Write-Host '服务已启动。'
} else {
  Write-Host $r.Output
  Write-Host '任务已建好但没能立刻启动，重启电脑后会自动起来。'
}
Start-Sleep -Seconds 3

Write-Host ''
Write-Host '---------------- 安装完成（安装 + 加固一步到位） ----------------'
Write-Host "主任务：$TaskName（开机自启，SYSTEM）"
Write-Host "看门狗：$CheckTask（每 5 分钟）"
Write-Host '孩子端： http://127.0.0.1:8787'
Write-Host '家长端： http://127.0.0.1:8787/parent   （默认密码 1234，请立刻改）'
Write-Host '手机端： http://<本机IP>:8787/parent'
Write-Host ''
Write-Host '桌面上已生成「答题攒分」快捷方式，孩子双击即可答题。'
Write-Host '2-修复.cmd 只用于修复（比如看门狗任务丢了），装好后不需要再点。'
Write-Host '卸载：  scripts\uninstall.ps1'
