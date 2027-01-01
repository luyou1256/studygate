# 公共桌面快捷方式「答题攒分」：直接指向本机浏览器 + 答题页 URL，
# 不依赖系统的 "http" 协议关联（有些电脑 http 协议没注册，双击 .url 会报错）。
# 由 install.ps1 / harden.ps1 调用；卸载脚本负责删除。

$ErrorActionPreference = 'Stop'

function Find-StudyGateBrowser {
  $cands = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:ProgramFiles 'Mozilla Firefox\firefox.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Mozilla Firefox\firefox.exe'),
    (Join-Path $env:windir 'System32\iexplore.exe')
  )
  foreach ($c in $cands) {
    if ($c -and (Test-Path -LiteralPath $c)) { return $c }
  }
  return ''
}

function New-StudyGateShortcut {
  $name = '答题攒分'
  $publicDesktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
  if (-not $publicDesktop) { $publicDesktop = Join-Path $env:PUBLIC 'Desktop' }
  if (-not (Test-Path -LiteralPath $publicDesktop)) { return }

  # 清掉旧版 .url（它依赖 http 协议关联，另一台电脑可能打不开）
  $oldUrl = Join-Path $publicDesktop ($name + '.url')
  if (Test-Path -LiteralPath $oldUrl) {
    Remove-Item -LiteralPath $oldUrl -Force -ErrorAction SilentlyContinue
  }

  $browser = Find-StudyGateBrowser
  $lnk = Join-Path $publicDesktop ($name + '.lnk')
  try {
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($lnk)
    if ($browser) {
      $sc.TargetPath = $browser
      $sc.Arguments = 'http://127.0.0.1:8787/'
      $sc.WorkingDirectory = Split-Path -Parent $browser
      $sc.IconLocation = (Join-Path $env:windir 'System32\imageres.dll') + ',19'
      $sc.Description = 'StudyGate 孩子答题页'
      $sc.Save()
      Write-Host "已在公共桌面创建快捷方式：$name.lnk（浏览器：$browser）"
    } else {
      # 实在找不到浏览器时退回 .url
      $nl = [Environment]::NewLine
      $content = '[InternetShortcut]' + $nl + 'URL=http://127.0.0.1:8787/' + $nl + 'IconFile=C:\Windows\System32\imageres.dll' + $nl + 'IconIndex=19' + $nl
      Set-Content -Path (Join-Path $publicDesktop ($name + '.url')) -Value $content -Encoding ASCII -Force
      Write-Host '未找到浏览器，已退回创建 .url 快捷方式。'
    }
  } catch {
    Write-Host "桌面快捷方式创建失败（不影响服务运行）：$($_.Exception.Message)"
  }
}
