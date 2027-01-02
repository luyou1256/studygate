# 重置家长端密码（带完整诊断输出，失败时会写 重置结果.txt）
param(
  [string]$NewPassword
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$logPath = Join-Path $root '重置结果.txt'
$lines = New-Object System.Collections.ArrayList
function Say($msg) {
  Write-Host $msg
  [void]$lines.Add($msg)
}

Say '=========================================='
Say (' StudyGate 密码重置    ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
Say '=========================================='
Say ('安装目录：' + $root)

# 1. 检查关键文件
$nodeExe = Join-Path $root 'runtime\node.exe'
if (-not (Test-Path $nodeExe)) {
  $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
}
if (-not $nodeExe) {
  Say '[错误] 找不到 node.exe（runtime\node.exe 和系统 node 都没有）'
  Say '       说明这个目录不是完整的安装目录。'
  $lines | Set-Content -LiteralPath $logPath -Encoding UTF8
  exit 1
}
Say ('node 路径：' + $nodeExe)

$dbJs = Join-Path $root 'src\db.js'
if (-not (Test-Path $dbJs)) {
  Say '[错误] 找不到 src\db.js，这个目录不是 StudyGate 安装目录。'
  $lines | Set-Content -LiteralPath $logPath -Encoding UTF8
  exit 1
}

$dataDir = Join-Path $root 'data'
if (-not (Test-Path $dataDir)) {
  New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
  Say '[提示] 没有 data 目录，已新建（说明这台电脑可能还没正式运行过）'
}

# 主动停止标记：下面停服务、重启后不会被误记成"保护程序被停止过"
try { Set-Content -Path (Join-Path $dataDir 'restart.flag') -Value (Get-Date).ToString('o') -Encoding ASCII -Force } catch { }

# 2. 停掉占用数据库的进程
Say ''
Say '正在停止服务……'
& schtasks /End /TN WinUpdateHelper 2>&1 | Out-Null
Start-Sleep -Seconds 1

$killed = 0
Get-Process node -ErrorAction SilentlyContinue | ForEach-Object {
  $p = $null
  try { $p = $_.Path } catch {}
  if ($p -and $p.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
    $killed++
  }
}
Say ('已结束 ' + $killed + ' 个本目录的 node 进程')
Start-Sleep -Seconds 2

# 3. 调用重置脚本
Say ''
Say '正在写入新密码……'
$env:SG_ROOT = $root
$env:SG_PASS = $NewPassword
$env:STUDYGATE_DATA = $dataDir

$out = & $nodeExe (Join-Path $root 'scripts\reset-password.js') 2>&1
Say ('输出：' + ($out -join ' | '))
$code = $LASTEXITCODE

# 4. 结果
Say ''
if ($code -eq 0) {
  Say ('[成功] 家长端密码已改为：' + $NewPassword)
  Say '       现在重新启动服务……'
  & schtasks /Run /TN WinUpdateHelper 2>&1 | Out-Null
  Say '       打开 http://127.0.0.1:8787/parent 用新密码登录'
} else {
  Say ('[失败] 退出码 ' + $code)
  Say '       数据库可能被占用，请重启电脑后再运行一次。'
}

Remove-Item Env:\SG_ROOT, Env:\SG_PASS, Env:\STUDYGATE_DATA -ErrorAction SilentlyContinue
$lines | Set-Content -LiteralPath $logPath -Encoding UTF8
Say ''
Say ('完整结果已保存到：' + $logPath)
