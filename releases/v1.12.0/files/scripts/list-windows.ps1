# 列出某个程序的所有窗口，用来判断"为什么关了还在计时"
# 用法：右键 9-查窗口.cmd → 以管理员身份运行（默认查 douyin.exe）

param(
  [string]$Name = 'douyin'
)

$ErrorActionPreference = 'SilentlyContinue'

Add-Type -Namespace W -Name U -MemberDefinition @'
public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder sb, int max);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder sb, int max);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
'@

$targets = @(Get-Process | Where-Object { $_.ProcessName -like "*$Name*" })
if (-not $targets) {
  Write-Host "没有找到进程名包含「$Name」的程序。"
  Write-Host '如果游戏/软件名字不一样，可以这样跑：'
  Write-Host '  powershell -ExecutionPolicy Bypass -File 9-查窗口.ps1 -Name "进程名"'
  exit 0
}

$pids = @($targets | ForEach-Object { [int]$_.Id })
Write-Host ''
Write-Host ("找到 " + $targets.Count + " 个进程：" + (($targets | ForEach-Object { "$($_.ProcessName)($($_.Id))" }) -join ', '))
Write-Host ''

$script:rows = New-Object System.Collections.ArrayList

$cb = [W.U+EnumWindowsProc]{
  param($hWnd, $lParam)
  $procId = 0
  [void][W.U]::GetWindowThreadProcessId($hWnd, [ref]$procId)
  if ($pids -contains [int]$procId) {
    $sbTitle = New-Object System.Text.StringBuilder 512
    [void][W.U]::GetWindowText($hWnd, $sbTitle, 512)
    $sbClass = New-Object System.Text.StringBuilder 256
    [void][W.U]::GetClassName($hWnd, $sbClass, 256)
    $r = New-Object 'W.U+RECT'
    $okRect = [W.U]::GetWindowRect($hWnd, [ref]$r)
    [void]$script:rows.Add([pscustomobject]@{
      handle  = [int64]$hWnd
      title   = $sbTitle.ToString()
      class   = $sbClass.ToString()
      visible = [W.U]::IsWindowVisible($hWnd)
      iconic  = [W.U]::IsIconic($hWnd)
      rectOk  = $okRect
      size    = if ($okRect) { "$($r.Right - $r.Left)x$($r.Bottom - $r.Top)" } else { '?' }
      pos     = if ($okRect) { "($($r.Left),$($r.Top))" } else { '?' }
    })
  }
  return $true
}

[void][W.U]::EnumWindows($cb, [IntPtr]::Zero)

if ($script:rows.Count -eq 0) {
  Write-Host '这个进程当前没有任何窗口（说明已经完全退出了）。'
  exit 0
}

Write-Host ('窗口总数：' + $script:rows.Count)
Write-Host ''
Write-Host ('{0,-12} {1,-6} {2,-5} {3,-11} {4,-12} {5,-22} {6}' -f '句柄', '可见', '最小化', '尺寸', '位置', '窗口类名', '标题')
Write-Host ('-' * 130)
foreach ($r in $script:rows) {
  Write-Host ('{0,-12} {1,-6} {2,-5} {3,-11} {4,-12} {5,-22} {6}' -f `
    $r.handle, $r.visible, $r.iconic, $r.size, $r.pos, $r.class, $r.title)
}

Write-Host ''
Write-Host '说明：'
Write-Host '  「可见=True」的窗口，如果标题里带软件名，就会被判定为"正在使用"。'
Write-Host '  「可见=False」的窗口已经关闭（缩到托盘就是这种），不会计时。'
Write-Host '  如果看到一个「可见=True」但尺寸很小（比如 1x1）或位置是负数的窗口，把它截图发我。'
