# 把当前账户桌面上的快捷方式复制到「公共桌面」，让所有账户都能看到
# 不移动、不删除任何文件，只是复制 .lnk

$ErrorActionPreference = 'Stop'

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$p = New-Object Security.Principal.WindowsPrincipal($id)
if (-not $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw '请以管理员身份运行。'
}

$src = Join-Path $env:USERPROFILE 'Desktop'
$dst = 'C:\Users\Public\Desktop'

if (-not (Test-Path $src)) { throw "找不到桌面目录：$src" }
New-Item -ItemType Directory -Force -Path $dst | Out-Null

$links = Get-ChildItem -Path $src -Filter *.lnk -ErrorAction SilentlyContinue
if (-not $links) {
  Write-Host "当前账户桌面上没有快捷方式：$src"
  exit 0
}

$n = 0
foreach ($l in $links) {
  Copy-Item -LiteralPath $l.FullName -Destination $dst -Force
  $n++
  Write-Host "  + $($l.BaseName)"
}

Write-Host ''
Write-Host "已复制 $n 个快捷方式到公共桌面。"
Write-Host '用孩子账户登录，桌面上就能看到这些图标了。'
Write-Host ''
Write-Host '注意：只复制图标，不复制程序。程序仍然只有一份，不占额外空间。'
