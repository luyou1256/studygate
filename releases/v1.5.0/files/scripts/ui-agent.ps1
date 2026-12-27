# StudyGate 提示助手：在用户桌面弹卡片 + 语音播报
# 由计划任务 WinUpdateHelperUI 在登录时启动，常驻托盘区

param(
  [string]$Server = 'http://127.0.0.1:8787',
  [int]$PollSeconds = 2,
  [switch]$SelfTest,
  [switch]$TestNotice
)

$ErrorActionPreference = 'SilentlyContinue'

# 助手自己的日志：出问题时看这个文件就能定位
$script:logPath = Join-Path $env:LOCALAPPDATA 'StudyGate-agent.log'
function Write-AgentLog($msg) {
  try {
    $line = '[' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '] ' + $msg
    Add-Content -LiteralPath $script:logPath -Value $line -Encoding UTF8
  } catch { }
}

# 单实例：用 Local\ 而不是 Global\。
# Global\ 是整台机器共用的，家长先登录时孩子会话里的助手会直接退出，
# 结果孩子那边一个弹窗都收不到；Local\ 按登录会话隔离，各自跑一个。
$mutex = New-Object System.Threading.Mutex($false, 'Local\StudyGateUIAgent')
if (-not $mutex.WaitOne(0)) { exit 0 }

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Speech

# 判断窗口是不是"真的在使用"：
# 隐藏的（缩到托盘）→ false；尺寸过小或挪到屏幕外 → false；其余 true
if (-not ('Win32.Win' -as [type])) {
  Add-Type -Namespace Win32 -Name Win -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
'@
}

function Test-RealWindow($handle) {
  $h = [IntPtr]$handle
  if ($h -eq [IntPtr]::Zero) { return $false }
  try {
    if (-not [Win32.Win]::IsWindowVisible($h)) { return $false }
    # 最小化到任务栏不等于在用。抖音/WeGame 开机自启缩在任务栏时，
    # IsWindowVisible 仍然为 true，会把"没玩"算成"在玩"
    if ([Win32.Win]::IsIconic($h)) { return $false }
    # 结构体完整类型名是「命名空间.类+结构体」，写错会抛异常，所以整段包 try 里
    $r = New-Object 'Win32.Win+RECT'
    if ([Win32.Win]::GetWindowRect($h, [ref]$r)) {
      $w = $r.Right - $r.Left
      $ht = $r.Bottom - $r.Top
      if ($w -lt 80 -or $ht -lt 80) { return $false }
      if ($r.Right -le 0 -or $r.Bottom -le 0) { return $false }
    }
    return $true
  } catch {
    # 判断失败时按"可见"处理：宁可多算，也不要一个窗口都识别不到
    return $true
  }
}

# ---- 语音 ----
# 关键：有些机器能列出中文语音但实际发不出声，这里先空跑一句验证
$synth = $null
try {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $zh = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1
  if ($zh) {
    try { $s.SelectVoice($zh.VoiceInfo.Name) } catch { }
  }
  $s.Rate = 0
  $s.Volume = 85
  # 输出到空设备试一句，确认引擎能用（不出声）
  $s.SetOutputToNull()
  $s.Speak('测试')
  $s.SetOutputToDefaultAudioDevice()
  $synth = $s
} catch {
  $synth = $null
}

[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        ShowInTaskbar="False" Topmost="True" ResizeMode="NoResize"
        SizeToContent="WidthAndHeight" Opacity="0">
  <Border x:Name="Card" CornerRadius="22" Width="430">
    <Border.Background>
      <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
        <GradientStop Color="#1C2333" Offset="0"/>
        <GradientStop Color="#0D1016" Offset="1"/>
      </LinearGradientBrush>
    </Border.Background>
    <Border.RenderTransform>
      <TranslateTransform x:Name="Slide" Y="28"/>
    </Border.RenderTransform>
    <Border.Effect>
      <DropShadowEffect BlurRadius="34" ShadowDepth="8" Opacity="0.5" Color="#000000"/>
    </Border.Effect>
    <Grid>
      <Border x:Name="Accent" Width="6" HorizontalAlignment="Left" CornerRadius="22,0,0,22">
        <Border.Background>
          <LinearGradientBrush StartPoint="0,0" EndPoint="0,1">
            <GradientStop Color="#4F8CFF" Offset="0"/>
            <GradientStop Color="#7B5BFF" Offset="1"/>
          </LinearGradientBrush>
        </Border.Background>
      </Border>
      <StackPanel Margin="30,24,26,24">
        <StackPanel Orientation="Horizontal">
          <Ellipse x:Name="Dot" Width="9" Height="9" Fill="#4F8CFF" VerticalAlignment="Center"/>
          <TextBlock x:Name="Title" Text="剩余娱乐时间" Foreground="#8E98A8" FontSize="12"
                     FontFamily="Microsoft YaHei UI" Margin="9,0,0,0" VerticalAlignment="Center"/>
        </StackPanel>
        <TextBlock x:Name="Big" Text="" Foreground="#FFFFFF" FontSize="42" FontWeight="Bold"
                   FontFamily="Microsoft YaHei UI" Margin="0,10,0,0"/>
        <TextBlock x:Name="Msg" Text="" Foreground="#C3CBD8" FontSize="15"
                   FontFamily="Microsoft YaHei UI" TextWrapping="Wrap" Margin="0,6,0,0" LineHeight="23"/>
      </StackPanel>
    </Grid>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader $xaml
$win = [Windows.Markup.XamlReader]::Load($reader)

$card = $win.FindName('Card')
$slide = $win.FindName('Slide')
$accent = $win.FindName('Accent')
$dot = $win.FindName('Dot')
$bigText = $win.FindName('Big')
$msgText = $win.FindName('Msg')
$titleText = $win.FindName('Title')

if ($SelfTest) {
  $names = @('Card', 'Slide', 'Accent', 'Dot', 'Big', 'Msg', 'Title')
  $missing = $names | Where-Object { -not $win.FindName($_) }
  if ($missing) {
    Write-Host ('缺少控件：' + ($missing -join ', '))
    exit 1
  }
  $voice = if ($synth) { '中文语音可用' } else { '没有中文语音，将只播放提示音' }
  Write-Host "界面与控件加载正常；$voice"
  exit 0
}

$script:hideTimer = New-Object System.Windows.Threading.DispatcherTimer
$script:hideTimer.Interval = [TimeSpan]::FromSeconds(9)

function Show-Notice($text, $level) {
  $script:hideTimer.Stop()
  if ($synth) { $synth.SpeakAsyncCancelAll() }

  $color = '#4F8CFF'
  $title = '剩余娱乐时间'
  if ($level -eq 'warn') { $color = '#E0A83A'; $title = '剩余时间提醒' }
  if ($level -eq 'block') { $color = '#E05A5A'; $title = '娱乐时间用完了' }

  $accent.Background = New-Object System.Windows.Media.SolidColorBrush(
    [System.Windows.Media.ColorConverter]::ConvertFromString($color))
  $dot.Fill = New-Object System.Windows.Media.SolidColorBrush(
    [System.Windows.Media.ColorConverter]::ConvertFromString($color))
  $titleText.Text = $title

  # 从文字里抠出分钟数，做成大数字
  $big = ''
  if ($text -match '(\d+)\s*分钟') { $big = $Matches[1] }
  $bigText.Text = if ($big) { "$big 分钟" } else { '' }
  $bigText.Visibility = if ($big) { 'Visible' } else { 'Collapsed' }
  $msgText.Text = $text

  $win.Show()
  $win.UpdateLayout()
  $wa = [System.Windows.SystemParameters]::WorkArea
  $win.Left = $wa.Right - $win.ActualWidth - 28
  $win.Top = $wa.Bottom - $win.ActualHeight - 28
  $win.Activate()

  $slide.Y = 28
  $slideAnim = New-Object System.Windows.Media.Animation.DoubleAnimation 28, 0,
    ([System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(260)))
  $slideAnim.EasingFunction = New-Object System.Windows.Media.Animation.CubicEase -Property @{
    EasingMode = 'EaseOut'
  }
  $slide.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $slideAnim)

  $fade = New-Object System.Windows.Media.Animation.DoubleAnimation 0, 1,
    ([System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(200)))
  $win.BeginAnimation([System.Windows.Window]::OpacityProperty, $fade)

  if ($synth) {
    try { $synth.SpeakAsync($text) } catch { [System.Media.SystemSounds]::Asterisk.Play() }
  } else {
    [System.Media.SystemSounds]::Asterisk.Play()
  }

  $script:hideTimer.Start()
}

$script:hideTimer.Add_Tick({
  $script:hideTimer.Stop()
  $fade = New-Object System.Windows.Media.Animation.DoubleAnimation 1, 0,
    ([System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(320)))
  $fade.Add_Completed({ $win.Hide() })
  $win.BeginAnimation([System.Windows.Window]::OpacityProperty, $fade)
})

# 启动时先问服务"当前最新一条是几号"，从它之后开始显示。
# 绝不能从 0 开始：服务端按 id 分页返回，助手只跳过第一批，
# 剩下的历史提示会在每次登录/重启时被当新消息弹一遍（"什么都没开就弹时间到"的根因）
function Get-NoticeHead {
  try {
    $r = Invoke-RestMethod -Uri "$Server/api/notices?head=1" -TimeoutSec 3
    if ($null -ne $r.maxId) { return [int]$r.maxId }
  } catch { }
  # 旧版服务没有 head=1：翻页翻到最后一条，拿到当前最大 id（两者不必严格同版本）
  $s = 0
  for ($i = 0; $i -lt 50; $i++) {
    try { $r = Invoke-RestMethod -Uri "$Server/api/notices?since=$s" -TimeoutSec 3 } catch { return -1 }
    $list = @($r.notices)
    if ($list.Count -eq 0) { break }
    $s = [int]$list[$list.Count - 1].id
    if ($null -ne $r.maxId) { break }
    if ($list.Count -lt 20) { break }
  }
  return $s
}

$script:since = 0
$script:ready = $false
$script:winTick = 0

$poll = New-Object System.Windows.Threading.DispatcherTimer
$poll.Interval = [TimeSpan]::FromSeconds($PollSeconds)
$poll.Add_Tick({
  try {
    if (-not $script:ready) {
      $head = Get-NoticeHead
      if ($head -lt 0) { return } # 服务还没起来，下一轮再试（期间不显示任何历史）
      $script:since = $head
      $script:ready = $true
      Write-AgentLog ("助手就绪，只显示 #" + $script:since + " 之后的新提示")
    }
    $r = Invoke-RestMethod -Uri "$Server/api/notices?since=$($script:since)" -TimeoutSec 3
    foreach ($n in @($r.notices)) {
      $id = [int]$n.id
      # 比已读更旧的（重启前就存在）一律不弹，只推进游标
      if ($id -le $script:since) { continue }
      $script:since = $id
      Write-AgentLog ("收到通知 #" + $id + " [" + $n.level + "] " + $n.text)
      try {
        Show-Notice $n.text $n.level
        Write-AgentLog ("已显示 #" + $id)
      } catch {
        Write-AgentLog ("显示失败 #" + $id + "：" + $_.Exception.Message)
      }
    }
    Invoke-RestMethod -Uri "$Server/api/agent/ping" -Method Post -TimeoutSec 3 | Out-Null

    # 上报自己看到的窗口标题：服务是 SYSTEM 会话，读不到用户桌面的窗口
    try {
      $wins = @(Get-Process |
        Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } |
        Where-Object { Test-RealWindow $_.MainWindowHandle } |
        ForEach-Object {
          [pscustomobject]@{ pid = [int]$_.Id; title = [string]$_.MainWindowTitle }
        })
      if ($wins.Count -gt 0) {
        $script:winTick = ($script:winTick + 1) % 15
        if ($script:winTick -eq 0) {
          Write-AgentLog ("可见窗口 " + $wins.Count + " 个：" + (($wins | ForEach-Object { $_.title }) -join ' / '))
        }
        $json = @{ windows = $wins } | ConvertTo-Json -Compress -Depth 3
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
        Invoke-RestMethod -Uri "$Server/api/agent/windows" -Method Post -Body $bytes `
          -ContentType 'application/json; charset=utf-8' -TimeoutSec 3 | Out-Null
      }
    } catch { }
  } catch {
    # 服务没起来就等下一轮
  }
})

$win.Add_Closed({ $poll.Stop(); [System.Windows.Application]::Current.Shutdown() })

# 起一个只跑消息循环的 Application，窗口按需显示
$app = New-Object System.Windows.Application
$app.ShutdownMode = [System.Windows.ShutdownMode]::OnExplicitShutdown

Write-AgentLog ('助手启动，服务 ' + $Server)

# 手动测试：直接弹一张卡，12 秒后退出
if ($TestNotice) {
  Write-AgentLog '测试模式：弹一张卡片'
  Show-Notice '这是一条测试提示：今天还剩 15 分钟' 'warn'
  $testTimer = New-Object System.Windows.Threading.DispatcherTimer
  $testTimer.Interval = [TimeSpan]::FromSeconds(12)
  $testTimer.Add_Tick({
    $testTimer.Stop()
    [System.Windows.Application]::Current.Shutdown()
  })
  $testTimer.Start()
} else {
  $poll.Start()
}

$app.Run() | Out-Null


