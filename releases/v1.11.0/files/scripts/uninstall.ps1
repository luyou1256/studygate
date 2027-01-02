# 以管理员身份运行：卸载计划任务、清理防火墙规则、还原 hosts
$ErrorActionPreference = 'SilentlyContinue'

# 兼容加固前后的任务名
$TaskNames = @('WinUpdateHelperUI', 'WinUpdateHelperCheck', 'WinUpdateHelper', 'StudyGate')

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $p = New-Object Security.Principal.WindowsPrincipal($id)
  if (-not $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw '请以管理员身份运行本脚本。'
  }
}
Assert-Admin

# 先杀掉还在跑的提示助手和看门狗：删了任务但进程还活着，会继续弹窗
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*ui-agent.ps1*' -or $_.CommandLine -like '*watchdog.ps1*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 400

foreach ($t in $TaskNames) {
  schtasks /Query /TN $t *> $null
  if ($LASTEXITCODE -eq 0) {
    schtasks /End /TN $t *> $null
    schtasks /Delete /TN $t /F | Out-Null
    Write-Host "计划任务已删除：$t"
  }
}

Get-NetFirewallRule -DisplayName 'StudyGate-Block::*' | Remove-NetFirewallRule
Get-NetFirewallRule -DisplayName 'StudyGate 8787' | Remove-NetFirewallRule
Write-Host '防火墙规则已清理。'

# 删除安装时创建的桌面快捷方式（旧版 .url 与新版 .lnk 都清掉）
foreach ($ext in @('答题攒分.url', '答题攒分.lnk')) {
  $lnk = Join-Path $env:PUBLIC ('Desktop\' + $ext)
  if (Test-Path -LiteralPath $lnk) {
    Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue
    Write-Host '桌面快捷方式已删除：' $ext
  }
}

# 还原 hosts 里的屏蔽段
$hosts = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$text = Get-Content -Path $hosts -Raw -ErrorAction SilentlyContinue
if ($text -and $text.Contains('StudyGate block begin')) {
  $start = $text.IndexOf('# >>> StudyGate block begin')
  $end = $text.IndexOf('# <<< StudyGate block end')
  if ($start -ge 0 -and $end -gt $start) {
    $endLen = '# <<< StudyGate block end'.Length
    $text = $text.Substring(0, $start) + $text.Substring($end + $endLen)
    Set-Content -Path $hosts -Value $text.TrimEnd() -Encoding UTF8
    ipconfig /flushdns | Out-Null
    Write-Host 'hosts 已还原。'
  }
}

# 目录被加固过时，先恢复权限再提示删除
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
icacls $Root /inheritance:e /T /C | Out-Null

Write-Host ''
Write-Host '卸载完成。'
Write-Host "数据保留在：$Root\data"
Write-Host '如需彻底清除，先删除计划任务后手动删掉整个安装目录。'
