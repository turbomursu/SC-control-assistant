# MFD screen charts: checks that the two MFD displays are available, keeps the chart images current from the running game's
# configuration (via mfd-charts.mjs --watch) and shows them full width on the MFD screens. Runs from the tray; Esc on a chart exits.
#   -Align Bottom|Center|Top   vertical position of the square chart on the portrait screen (default Bottom)
#   -Left / -Right <\\.\DISPLAYn>   force the screens; otherwise the leftmost portrait screen is MFD-L. -Swap swaps them.
param([string]$Left, [string]$Right, [ValidateSet('Top', 'Center', 'Bottom')][string]$Align = 'Bottom', [switch]$Swap,
  [switch]$NotTopMost, [int]$IntervalSeconds = 2, [switch]$NoWatcher, [switch]$Restarted)
$ErrorActionPreference = 'Stop'
$launchArgs = foreach ($p in $PSBoundParameters.GetEnumerator()) {
  if ($p.Key -eq 'Restarted') { continue }
  if ($p.Value -is [System.Management.Automation.SwitchParameter]) { if ($p.Value) { "-$($p.Key)" } } else { "-$($p.Key)"; "`"$($p.Value)`"" }
}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$app = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$out = Join-Path $app 'data\mfd-charts'
New-Item -ItemType Directory -Force $out | Out-Null
$roles = [ordered]@{ L = @{ Name = 'MFD-L'; Png = Join-Path $out 'mfd-l.png' }; R = @{ Name = 'MFD-R'; Png = Join-Path $out 'mfd-r.png' } }
$layoutFile = Join-Path $out 'displays.json'

$mutex = New-Object System.Threading.Mutex($false, 'Local\SC-Control-Assistant-MFD-Charts')
if (-not $mutex.WaitOne($(if ($Restarted) { 15000 } else { 0 }))) {
  [System.Windows.Forms.MessageBox]::Show('MFD charts are already running (see the MFD charts window or tray icon).', 'MFD charts') | Out-Null; exit
}

$script:watcher = $null
function Start-Watcher {
  if ($NoWatcher) { return }
  $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
  if (-not $node) { throw 'Node.js (node.exe) is required. Install it from https://nodejs.org/' }
  $script:watcher = Start-Process $node -PassThru -WindowStyle Hidden -WorkingDirectory $app `
    -ArgumentList @("`"$app\tools\mfd-charts\mfd-charts.mjs`"", '--watch', '--parent-pid', $PID) `
    -RedirectStandardOutput (Join-Path $out 'watcher.log') -RedirectStandardError (Join-Path $out 'watcher-errors.log')
}

# Which screen is which: two portrait screens -> by position (remembered); one -> the role it had last time.
function Get-Targets {
  $all = [System.Windows.Forms.Screen]::AllScreens
  $t = @{}
  if ($Left -or $Right) {
    if ($Left) { $t.L = $all | Where-Object DeviceName -eq $Left | Select-Object -First 1 }
    if ($Right) { $t.R = $all | Where-Object DeviceName -eq $Right | Select-Object -First 1 }
    return $t
  }
  $portrait = @($all | Where-Object { $_.Bounds.Height -gt $_.Bounds.Width } | Sort-Object { $_.Bounds.X }, { $_.Bounds.Y })
  $key = { param($s) '{0},{1},{2},{3}' -f $s.Bounds.X, $s.Bounds.Y, $s.Bounds.Width, $s.Bounds.Height }
  if ($portrait.Count -ge 2) {
    $t.L = $portrait[0]; $t.R = $portrait[1]
    if ($Swap) { $t.L, $t.R = $t.R, $t.L }
    $saved = @{ L = (& $key $t.L); R = (& $key $t.R) } | ConvertTo-Json -Compress
    if (-not (Test-Path $layoutFile) -or (Get-Content $layoutFile -Raw) -ne $saved) { Set-Content $layoutFile $saved -NoNewline }
  } elseif ($portrait.Count -eq 1 -and (Test-Path $layoutFile)) {
    $saved = Get-Content $layoutFile -Raw | ConvertFrom-Json
    foreach ($r in 'L', 'R') { if ($saved.$r -eq (& $key $portrait[0])) { $t[$r] = $portrait[0] } }
  }
  $t
}

$script:forms = @{}
$script:quitting = $false
$script:restart = $false
function Exit-App([switch]$Restart) {
  if ($script:quitting) { return }
  $script:quitting = $true; $script:restart = [bool]$Restart
  $timer.Stop(); $imageTimer.Stop()
  foreach ($f in @($script:forms.Values)) { $f.Form.Close(); $f.Form.Dispose() }
  $control.Close()
  $tray.Visible = $false; $tray.Dispose()
  if ($script:watcher -and -not $script:watcher.HasExited) { Stop-Process -Id $script:watcher.Id -ErrorAction SilentlyContinue }
  [System.Windows.Forms.Application]::ExitThread()
}

function New-ChartForm($role, $screen) {
  $b = $screen.Bounds
  $f = New-Object System.Windows.Forms.Form
  $f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.Bounds = $b; $f.BackColor = 'Black'; $f.ShowInTaskbar = $false
  $f.TopMost = -not $NotTopMost; $f.Text = "$($roles[$role].Name) chart"; $f.KeyPreview = $true
  $pic = New-Object System.Windows.Forms.PictureBox
  $pic.SizeMode = 'Zoom'; $pic.Width = $b.Width; $pic.Height = $b.Width
  $pic.Top = switch ($Align) { 'Top' { 0 } 'Center' { [int](($b.Height - $b.Width) / 2) } default { $b.Height - $b.Width } }
  $msg = New-Object System.Windows.Forms.Label
  $msg.ForeColor = [System.Drawing.Color]::FromArgb(63, 122, 73); $msg.BackColor = 'Black'; $msg.TextAlign = 'MiddleCenter'
  $msg.Dock = 'Fill'; $msg.Font = New-Object System.Drawing.Font('Segoe UI', 14); $msg.Text = "$($roles[$role].Name)`nwaiting for the chart image..."
  $f.Controls.Add($pic); $f.Controls.Add($msg)
  $f.Add_KeyDown({ if ($_.KeyCode -eq 'Escape') { Exit-App } })
  $f.Show()
  @{ Form = $f; Pic = $pic; Msg = $msg; Screen = $screen.DeviceName; Bounds = $b; Stamp = $null }
}

function Update-Image($entry, $png) {
  if (-not (Test-Path $png)) { return }
  $stamp = (Get-Item $png).LastWriteTimeUtc.Ticks
  if ($entry.Stamp -eq $stamp) { return }
  try {
    $ms = New-Object System.IO.MemoryStream(, [System.IO.File]::ReadAllBytes($png))
    $tmp = [System.Drawing.Image]::FromStream($ms); $bmp = New-Object System.Drawing.Bitmap($tmp); $tmp.Dispose(); $ms.Dispose()
  } catch { return } # being replaced right now; next tick
  $old = $entry.Pic.Image; $entry.Pic.Image = $bmp; if ($old) { $old.Dispose() }
  $entry.Msg.Visible = $false; $entry.Stamp = $stamp
}

$script:lastAvail = ''
function Read-Status { try { Get-Content (Join-Path $out 'status.json') -Raw | ConvertFrom-Json } catch { $null } }
function Get-StatusText {
  $s = Read-Status
  $lines = foreach ($r in $roles.Keys) {
    $e = $script:forms[$r]; $dev = if ($r -eq 'L') { 'mfd-l' } else { 'mfd-r' }
    $m = if ($s -and $s.mfds) { $s.mfds.$dev } else { $null }
    $slot = if ($m -and $m.slot) { "$($m.slot), $($m.bindings) bindings" } else { 'not reported by the game' }
    "$($roles[$r].Name): " + $(if ($e) { "display $($e.Screen) $($e.Bounds.Width)x$($e.Bounds.Height)" } else { 'display NOT FOUND' }) + "; game: $slot"
  }
  $game = if (-not $s) { 'Waiting for the first update...' } elseif ($s.gameRunning) { 'Star Citizen is running (live configuration).' } else { 'Star Citizen is not running (last game session).' }
  $watch = if ($NoWatcher) { 'Watcher disabled.' } elseif ($script:watcher -and -not $script:watcher.HasExited) { 'Watcher running.' } else { 'Watcher NOT running.' }
  (@($game) + $lines + @($watch) + @($(if ($s) { $s.messages }))) -join "`n"
}

function Invoke-Tick {
  if ($script:quitting) { return }
  if (-not $NoWatcher -and (-not $script:watcher -or $script:watcher.HasExited)) { try { Start-Watcher } catch { } }
  $targets = Get-Targets
  foreach ($r in $roles.Keys) {
    $s = $targets[$r]; $e = $script:forms[$r]
    if ($e -and (-not $s -or $s.DeviceName -ne $e.Screen -or $s.Bounds -ne $e.Bounds)) {
      if ($e.Pic.Image) { $e.Pic.Image.Dispose() }; $e.Form.Close(); $e.Form.Dispose(); $script:forms.Remove($r); $e = $null
    }
    if ($s -and -not $e) { $script:forms[$r] = New-ChartForm $r $s }
    if ($script:forms[$r]) { Update-Image $script:forms[$r] $roles[$r].Png }
  }
  $avail = ($roles.Keys | ForEach-Object { "$($roles[$_].Name) " + $(if ($script:forms[$_]) { 'shown' } else { 'display missing' }) }) -join ', '
  if ($avail -ne $script:lastAvail) {
    $icon = if ($script:forms.Count -lt 2) { 'Warning' } else { 'Info' }
    $tray.ShowBalloonTip(4000, 'MFD charts', $avail, $icon); $script:lastAvail = $avail
  }
  $s = Read-Status
  $tip = "MFD charts: $avail" + $(if ($s -and -not $s.gameRunning) { ' (game off)' } else { '' })
  $tray.Text = $tip.Substring(0, [Math]::Min(63, $tip.Length))
  $text = (Get-StatusText) -replace "`n", "`r`n"
  if ($statusBox.Text -ne $text) { $statusBox.Text = $text }
  foreach ($d in $script:devicePages) { Update-DeviceList $s $d }
}

function Show-Control { $control.Show(); $control.WindowState = 'Normal'; $control.Activate() }

# Separate control window (normal desktop window, not on the MFD screens).
$control = New-Object System.Windows.Forms.Form
$control.Text = 'MFD charts'; $control.ClientSize = New-Object System.Drawing.Size(1000, 900); $control.MinimumSize = New-Object System.Drawing.Size(640, 480)
$control.StartPosition = 'Manual'; $control.Icon = [System.Drawing.SystemIcons]::Application
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$control.Location = New-Object System.Drawing.Point(([Math]::Max($wa.Left, $wa.Right - 1030)), [Math]::Max($wa.Top, $wa.Bottom - 950))
$statusBox = New-Object System.Windows.Forms.TextBox
$statusBox.Multiline = $true; $statusBox.ReadOnly = $true; $statusBox.ScrollBars = 'Vertical'; $statusBox.BorderStyle = 'None'
$statusBox.BackColor = $control.BackColor; $statusBox.Font = New-Object System.Drawing.Font('Segoe UI', 9)
$statusBox.SetBounds(12, 12, 976, 96); $statusBox.TabStop = $false; $statusBox.Anchor = 'Top, Left, Right'
$control.Controls.Add($statusBox)

# Bezel button spacing (distance between neighbouring buttons as a fraction of the screen width; middle buttons stay put).
$settingsFile = Join-Path $out 'settings.json'
$script:spacing = 0.15
try { $v = [double](Get-Content $settingsFile -Raw | ConvertFrom-Json).osbSpacing; if ($v -ge 0.08 -and $v -le 0.18) { $script:spacing = $v } } catch { }
$spacingLabel = New-Object System.Windows.Forms.Label
$spacingLabel.SetBounds(12, 118, 300, 24); $spacingLabel.TextAlign = 'MiddleLeft'; $spacingLabel.Font = New-Object System.Drawing.Font('Segoe UI', 9)
function Show-Spacing { $spacingLabel.Text = 'Bezel button spacing: {0:0.000} ({1} px)' -f $script:spacing, [Math]::Round($script:spacing * 768) }
function Set-Spacing([double]$v) {
  $script:spacing = [Math]::Round([Math]::Min(0.18, [Math]::Max(0.08, $v)), 3)
  Set-Content $settingsFile (@{ osbSpacing = $script:spacing } | ConvertTo-Json -Compress) -NoNewline
  Show-Spacing
}
Show-Spacing
$control.Controls.Add($spacingLabel)
$x = 772
foreach ($b in @(
    @('Closer', { Set-Spacing ($script:spacing - 0.005) }),
    @('Wider', { Set-Spacing ($script:spacing + 0.005) }),
    @('Default', { Set-Spacing 0.15 }))) {
  $btn = New-Object System.Windows.Forms.Button
  $btn.Text = $b[0]; $btn.SetBounds($x, 115, 68, 30); $btn.Anchor = 'Top, Right'; $btn.Add_Click($b[1]); $control.Controls.Add($btn); $x += 72
}
$x = 12
foreach ($b in @(
    @('Refresh images', { Set-Content (Join-Path $out 'refresh.flag') '' }),
    @('Open folder', { Start-Process explorer.exe $out }),
    @('Restart', { Exit-App -Restart }),
    @('Exit', { Exit-App }))) {
  $btn = New-Object System.Windows.Forms.Button
  $btn.Text = $b[0]; $btn.SetBounds($x, 858, 128, 30); $btn.Anchor = 'Bottom, Left'; $btn.Add_Click($b[1]); $control.Controls.Add($btn); $x += 136
}
# Closing the window only minimizes it; use Exit to quit.
$control.Add_FormClosing({ if (-not $script:quitting -and $_.CloseReason -eq 'UserClosing') { $_.Cancel = $true; $control.WindowState = 'Minimized' } })

# Device keybinds: the active profile's bindings on each device's current jsN slot (from status.json written by the watcher).
# One top-level tab per device, each with the chart image rendered by the watcher and the same bindings as a list.
$deviceTabs = New-Object System.Windows.Forms.TabControl
$deviceTabs.SetBounds(12, 156, 976, 692); $deviceTabs.Anchor = 'Top, Bottom, Left, Right'
$control.Controls.Add($deviceTabs)
$picTip = New-Object System.Windows.Forms.ToolTip
function New-DevicePage($key, $title) {
  $page = New-Object System.Windows.Forms.TabPage($title)
  $label = New-Object System.Windows.Forms.Label
  $label.Dock = 'Top'; $label.Height = 24; $label.TextAlign = 'MiddleLeft'; $label.Font = New-Object System.Drawing.Font('Segoe UI', 9, [System.Drawing.FontStyle]::Bold)
  $label.Text = "${title} keybinds: waiting for the first update..."
  $list = New-Object System.Windows.Forms.ListView
  $list.View = 'Details'; $list.FullRowSelect = $true; $list.GridLines = $true; $list.HeaderStyle = 'Nonclickable'; $list.ShowItemToolTips = $true
  $list.Dock = 'Fill'; $list.Font = New-Object System.Drawing.Font('Segoe UI', 9)
  foreach ($c in @(@('Control', 160), @('Input', 70), @('Action', 240), @('Mode', 80), @('Game action', 220))) { $list.Columns.Add($c[0], $c[1]) | Out-Null }
  $png = Join-Path $out "$key.png"
  $pic = New-Object System.Windows.Forms.PictureBox
  $pic.Dock = 'Fill'; $pic.SizeMode = 'Zoom'; $pic.BackColor = [System.Drawing.Color]::FromArgb(13, 17, 23); $pic.Cursor = 'Hand'; $pic.Tag = $png
  $pic.Add_DoubleClick({ param($sender) if (Test-Path $sender.Tag) { Start-Process $sender.Tag } })
  $picTip.SetToolTip($pic, 'Double-click to open the full-size image')
  $msg = New-Object System.Windows.Forms.Label
  $msg.Dock = 'Fill'; $msg.TextAlign = 'MiddleCenter'; $msg.Text = "Waiting for the $title chart image..."
  $views = New-Object System.Windows.Forms.TabControl; $views.Dock = 'Fill'
  $chartPage = New-Object System.Windows.Forms.TabPage('Chart'); $listPage = New-Object System.Windows.Forms.TabPage('List')
  $chartPage.Controls.Add($msg); $chartPage.Controls.Add($pic); $listPage.Controls.Add($list)
  $views.TabPages.Add($chartPage); $views.TabPages.Add($listPage)
  $page.Controls.Add($views); $page.Controls.Add($label)
  $deviceTabs.TabPages.Add($page)
  return @{ Key = $key; Title = $title; Png = $png; Label = $label; List = $list; Chart = @{ Pic = $pic; Msg = $msg; Stamp = $null }; Last = '' }
}
$script:devicePages = @(
  (New-DevicePage 'icp' 'ICP'),
  (New-DevicePage 'joystick' 'Joystick'),
  (New-DevicePage 'throttle' 'Throttle'))
function Update-DeviceList($s, $d) {
  $info = if ($s) { $s.($d.Key) } else { $null }
  $key = if ($info) { $info | ConvertTo-Json -Compress -Depth 5 } else { '' }
  if ($key -eq $d.Last) { return }
  $d.Last = $key
  $d.List.BeginUpdate(); $d.List.Items.Clear()
  if ($info -and $info.slot) {
    $d.Label.Text = "$($d.Title) keybinds: $($info.slot) ($($info.device)), $(@($info.bindings).Count) bindings in the active profile"
    foreach ($b in @($info.bindings)) {
      $it = New-Object System.Windows.Forms.ListViewItem([string]$b.control); $it.SubItems.Add($b.input) | Out-Null
      $it.SubItems.Add($b.caption) | Out-Null; $it.SubItems.Add($b.extra) | Out-Null; $it.SubItems.Add($b.action) | Out-Null
      $it.ToolTipText = "$($b.map) / $($b.action)"; $d.List.Items.Add($it) | Out-Null
    }
  } elseif ($s) { $d.Label.Text = "$($d.Title) keybinds: the device is not reported by the game log" }
  $d.List.EndUpdate()
}

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = [System.Drawing.SystemIcons]::Application; $tray.Text = 'MFD charts'; $tray.Visible = $true
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$menu.Items.Add('Show window', $null, { Show-Control }) | Out-Null
$menu.Items.Add('Refresh images now', $null, { Set-Content (Join-Path $out 'refresh.flag') '' }) | Out-Null
$menu.Items.Add('Open images folder', $null, { Start-Process explorer.exe $out }) | Out-Null
$menu.Items.Add('-') | Out-Null
$menu.Items.Add('Restart', $null, { Exit-App -Restart }) | Out-Null
$menu.Items.Add('Exit', $null, { Exit-App }) | Out-Null
$tray.ContextMenuStrip = $menu
$tray.Add_DoubleClick({ Show-Control })

try { Start-Watcher } catch { [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'MFD charts') | Out-Null; $tray.Dispose(); exit 1 }
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = [Math]::Max(1, $IntervalSeconds) * 1000
$timer.Add_Tick({ Invoke-Tick })
# Fast check for re-rendered images, so spacing changes show up quickly.
$imageTimer = New-Object System.Windows.Forms.Timer
$imageTimer.Interval = 400
$imageTimer.Add_Tick({ if (-not $script:quitting) { foreach ($r in @($script:forms.Keys)) { Update-Image $script:forms[$r] $roles[$r].Png }; foreach ($d in $script:devicePages) { Update-Image $d.Chart $d.Png } } })
$imageTimer.Start()
$control.Show()
Invoke-Tick
$timer.Start()
try { [System.Windows.Forms.Application]::Run() } finally {
  if ($script:watcher -and -not $script:watcher.HasExited) { Stop-Process -Id $script:watcher.Id -ErrorAction SilentlyContinue }
  $mutex.ReleaseMutex()
  if ($script:restart) {
    Start-Process powershell.exe -WindowStyle Hidden -ArgumentList (@('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', "`"$PSCommandPath`"", '-Restarted') + @($launchArgs))
  }
}
