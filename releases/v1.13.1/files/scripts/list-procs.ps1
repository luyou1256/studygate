# 列出本机进程，用来找出游戏/模拟器的真实进程名
# 跑完会在桌面生成「进程清单.txt」并自动打开

$ErrorActionPreference = 'SilentlyContinue'
$out = Join-Path (Split-Path -Parent $PSScriptRoot) '进程清单.txt'
$lines = New-Object System.Collections.ArrayList

function Add-Line($s) { [void]$lines.Add($s) }

Add-Line '=========================================='
Add-Line ' StudyGate 进程清单'
Add-Line (' 生成时间：' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
Add-Line ' 用法：把整个文件内容发给开发者'
Add-Line '=========================================='
Add-Line ''

Add-Line '=== 1. 有窗口的进程（游戏通常在这里）==='
Get-Process | Where-Object { $_.MainWindowTitle } | Sort-Object ProcessName | ForEach-Object {
  Add-Line ('{0,-30} pid={1,-8} 窗口标题：{2}' -f $_.ProcessName, $_.Id, $_.MainWindowTitle)
}
Add-Line ''

Add-Line '=== 2. 疑似游戏/模拟器/应用宝的进程 ==='
$kw = 'Tencent|应用宝|AppMarket|Eggy|蛋仔|DanZi|aow|emu|Player|GameLoop|Mumu'
Get-CimInstance Win32_Process | Where-Object {
  ($_.ExecutablePath -match $kw) -or ($_.Name -match $kw) -or ($_.CommandLine -match $kw)
} | Sort-Object Name | ForEach-Object {
  Add-Line ('{0,-30} pid={1,-8}' -f $_.Name, $_.ProcessId)
  Add-Line ('    路径：' + $_.ExecutablePath)
  if ($_.CommandLine) { Add-Line ('    命令：' + $_.CommandLine) }
}
Add-Line ''

Add-Line '=== 3. 全部进程（名称 + 路径）==='
Get-CimInstance Win32_Process | Sort-Object Name | ForEach-Object {
  Add-Line ('{0,-30} pid={1,-8} {2}' -f $_.Name, $_.ProcessId, $_.ExecutablePath)
}

if ($lines.Count -lt 10) {
  Add-Line ''
  Add-Line '!!! 没有读到进程信息。请右键这个 cmd，选择「以管理员身份运行」再试一次。'
}

$lines | Set-Content -LiteralPath $out -Encoding UTF8
Write-Host ''
Write-Host ('已保存到：' + $out)
Write-Host '把文件内容发给我，或者直接截图第 1、2 部分。'
Start-Process notepad.exe -ArgumentList $out
