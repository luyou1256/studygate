# StudyGate 诊断：把当前状态收集成一份报告
# 不需要管理员权限，只读取信息

$ErrorActionPreference = 'SilentlyContinue'

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $Here
$Out = Join-Path $Root '诊断报告.txt'

$lines = New-Object System.Collections.Generic.List[string]
function W($s) { $lines.Add([string]$s) }

W "StudyGate 诊断报告"
W ("生成时间：" + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
W ("安装目录：" + $Root)
W ''

# ---------- 1. 计划任务 ----------
W '=== 计划任务 ==='
foreach ($t in @('WinUpdateHelper', 'WinUpdateHelperCheck', 'StudyGate')) {
  $r = schtasks /Query /TN $t /FO LIST 2>&1
  if ($LASTEXITCODE -eq 0) {
    $state = ($r | Select-String -Pattern '状态|Status' | Select-Object -First 1).ToString().Trim()
    W "  $t : 存在  |  $state"
  } else {
    W "  $t : 不存在"
  }
}
W ''

# ---------- 2. 端口 ----------
W '=== 端口 8787 ==='
$conn = Get-NetTCPConnection -LocalPort 8787 -State Listen
if ($conn) {
  foreach ($c in $conn) {
    $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
    W ("  正在监听  进程ID=" + $c.OwningProcess + "  名称=" + $p.ProcessName)
  }
} else {
  W '  没有任何程序在监听 8787 —— 网页服务没在跑'
}
W ''

# ---------- 3. node 进程 ----------
W '=== node 进程 ==='
$nodes = Get-Process node -ErrorAction SilentlyContinue
if ($nodes) {
  foreach ($n in $nodes) {
    W ("  进程ID=" + $n.Id + "  启动时间=" + $n.StartTime + "  路径=" + $n.Path)
  }
} else {
  W '  没有 node 进程在运行'
}
W ''

# ---------- 4. 文件 ----------
W '=== 关键文件 ==='
foreach ($f in @('runtime\node.exe', 'src\index.js', 'public\index.html', 'data\gate.db', 'data\study-gate.log')) {
  $p = Join-Path $Root $f
  if (Test-Path $p) {
    $i = Get-Item $p
    W ("  有  " + $f + "  (" + $i.Length + " 字节, 修改 " + $i.LastWriteTime + ")")
  } else {
    W ("  缺  " + $f)
  }
}
W ''

# ---------- 5. 权限 ----------
W '=== 目录权限（前 8 行）==='
$acl = icacls $Root 2>&1
$acl | Select-Object -First 8 | ForEach-Object { W ("  " + $_) }
W ''

# ---------- 6. 日志 ----------
W '=== 主日志最后 40 行（data\study-gate.log）==='
$log = Join-Path $Root 'data\study-gate.log'
if (Test-Path $log) {
  Get-Content $log -Tail 40 | ForEach-Object { W ("  " + $_) }
} else {
  W '  还没有日志文件（说明程序一次都没成功启动过）'
}
W ''

W '=== 看门狗日志最后 20 行（data\watchdog.log）==='
$wlog = Join-Path $Root 'data\watchdog.log'
if (Test-Path $wlog) {
  Get-Content $wlog -Tail 20 | ForEach-Object { W ("  " + $_) }
} else {
  W '  还没有看门狗日志'
}
W ''

# ---------- 7. 系统 ----------
W '=== 系统 ==='
W ("  " + (Get-CimInstance Win32_OperatingSystem).Caption + " build " + [Environment]::OSVersion.Version.Build)
W ("  当前用户：" + $env:USERNAME)
W ''

$lines -join "`r`n" | Set-Content -Path $Out -Encoding UTF8
Write-Host ''
Write-Host "报告已生成：$Out"
Write-Host '正在打开……'
Start-Process notepad.exe $Out
