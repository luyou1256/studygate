# 解锁目录：把加固过的安装目录恢复成普通可写
# 用途：加固之后要更新程序时，先跑这个（会停掉服务和看门狗）

param(
  [string]$Root = 'D:\StudyGate'
)

$ErrorActionPreference = 'Continue'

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

if (-not (Test-Path -LiteralPath $Root)) {
  throw "找不到目录：$Root"
}

Write-Host "目标目录：$Root"

# 1. 停服务和看门狗，否则文件被占用解不开
foreach ($t in @('WinUpdateHelperCheck', 'WinUpdateHelper', 'StudyGate')) {
  if ((Invoke-Native 'schtasks' @('/Query', '/TN', $t)).Code -eq 0) {
    Invoke-Native 'schtasks' @('/End', '/TN', $t) | Out-Null
    Write-Host "已停止任务：$t"
  }
}
Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

# 2. 夺取所有权
Write-Host '正在夺取所有权（文件多的话要等一会儿）……'
$t1 = Invoke-Native 'takeown' @('/F', $Root, '/R', '/D', 'Y')
if ($t1.Code -ne 0) {
  Write-Host '部分文件夺取失败，继续尝试授权。'
}

# 3. 给自己完全控制 + 恢复继承
$me = "$env:USERDOMAIN\$env:USERNAME"
$g = Invoke-Native 'icacls' @($Root, '/grant', "${me}:(OI)(CI)F", '/T', '/C')
if ($g.Code -ne 0) { Write-Host $g.Output }
$i = Invoke-Native 'icacls' @($Root, '/inheritance:e', '/T', '/C')
if ($i.Code -ne 0) { Write-Host $i.Output }

Write-Host ''
Write-Host '---------------- 解锁完成 ----------------'
Write-Host "现在可以用资源管理器正常删除/覆盖 $Root 了。"
Write-Host '改完程序后，重跑 1-安装.cmd（已含加固）即可恢复服务。'
