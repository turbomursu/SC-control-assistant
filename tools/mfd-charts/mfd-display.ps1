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
# Window settings (bezel spacing, chosen screens), shared with the watcher, which reads osbSpacing.
$settingsFile = Join-Path $out 'settings.json'
function Read-Settings {
  $h = @{}
  try { $o = Get-Content $settingsFile -Raw | ConvertFrom-Json; foreach ($p in $o.PSObject.Properties) { $h[$p.Name] = $p.Value } } catch { }
  $h
}
function Save-Setting($name, $value) {
  $h = Read-Settings; $h[$name] = $value
  Set-Content $settingsFile ($h | ConvertTo-Json -Compress -Depth 5) -NoNewline
}

# Screen chosen for each role in the window: auto (portrait screens, left to right), none, or a specific screen.
function Get-BoundsKey($s) { '{0},{1},{2},{3}' -f $s.Bounds.X, $s.Bounds.Y, $s.Bounds.Width, $s.Bounds.Height }
$script:screenSel = @{ L = @{ mode = 'auto' }; R = @{ mode = 'auto' } }
try {
  $savedSel = (Read-Settings).screens
  foreach ($r in 'L', 'R') {
    $v = $savedSel.$r
    if ($v -and $v.mode -in 'auto', 'none', 'screen') { $script:screenSel[$r] = @{ mode = [string]$v.mode; device = [string]$v.device; bounds = [string]$v.bounds } }
  }
} catch { }
# A chosen screen is found by name and position, then by name alone (it moved), then by position alone (Windows renumbered it).
function Find-Screen($sel) {
  $all = [System.Windows.Forms.Screen]::AllScreens
  $m = $all | Where-Object { $_.DeviceName -eq $sel.device -and (Get-BoundsKey $_) -eq $sel.bounds } | Select-Object -First 1
  if (-not $m) { $m = $all | Where-Object DeviceName -eq $sel.device | Select-Object -First 1 }
  if (-not $m -and $sel.bounds) { $m = $all | Where-Object { (Get-BoundsKey $_) -eq $sel.bounds } | Select-Object -First 1 }
  $m
}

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

# Which screen is which: -Left/-Right on the command line, else the screens chosen in the window. Roles left on Auto use
# the portrait screens: two -> by position (remembered); one -> the role it had last time.
function Get-Targets {
  $all = [System.Windows.Forms.Screen]::AllScreens
  $t = @{}
  if ($Left -or $Right) {
    if ($Left) { $t.L = $all | Where-Object DeviceName -eq $Left | Select-Object -First 1 }
    if ($Right) { $t.R = $all | Where-Object DeviceName -eq $Right | Select-Object -First 1 }
    return $t
  }
  $taken = @(); $auto = @()
  foreach ($r in 'L', 'R') {
    $sel = $script:screenSel[$r]
    if ($sel.mode -eq 'screen') { $s = Find-Screen $sel; if ($s -and $taken -notcontains $s.DeviceName) { $t[$r] = $s; $taken += $s.DeviceName } }
    elseif ($sel.mode -ne 'none') { $auto += $r }
  }
  if (-not $auto.Count) { return $t }
  $portrait = @($all | Where-Object { $_.Bounds.Height -gt $_.Bounds.Width -and $taken -notcontains $_.DeviceName } | Sort-Object { $_.Bounds.X }, { $_.Bounds.Y })
  if ($auto.Count -eq 1) {
    # The other role has a chosen screen: MFD-L takes the leftmost remaining portrait screen, MFD-R the rightmost.
    if ($portrait.Count) { $t[$auto[0]] = if ($auto[0] -eq 'L') { $portrait[0] } else { $portrait[-1] } }
    return $t
  }
  $key = { param($s) Get-BoundsKey $s }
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
    $sel = $script:screenSel[$r]
    $how = if ($Left -or $Right) { 'set on the command line' } elseif ($sel.mode -eq 'screen') { 'chosen' } else { 'auto' }
    $where = if ($e) { "display $($e.Screen) $($e.Bounds.Width)x$($e.Bounds.Height) ($how)" }
    elseif (-not ($Left -or $Right) -and $sel.mode -eq 'none') { 'not shown (None chosen)' }
    elseif (-not ($Left -or $Right) -and $sel.mode -eq 'screen') { "chosen display $($sel.device) NOT CONNECTED" }
    else { 'display NOT FOUND' }
    "$($roles[$r].Name): $where; game: $slot"
  }
  $game = if (-not $s) { 'Waiting for the first update...' } elseif ($s.gameRunning) { 'Star Citizen is running (live configuration).' } else { 'Star Citizen is not running (last game session).' }
  # Every jsN controller the game reports, like the MFD lines, with the chart it feeds.
  $ctrl = foreach ($c in @($(if ($s) { $s.controllers }))) {
    $uses = @(foreach ($k in 'icp', 'joystick', 'throttle') { if ($s.$k -and $s.$k.slot -eq $c.slot) { (Get-Culture).TextInfo.ToTitleCase($k) -replace '^Icp$', 'ICP' } }) +
      @(foreach ($r in $roles.Keys) { $dev = if ($r -eq 'L') { 'mfd-l' } else { 'mfd-r' }; if ($s.mfds.$dev.slot -eq $c.slot) { $roles[$r].Name } })
    "$($c.slot): " + $(if ($c.device) { $c.device } else { 'not reported by the game' }) + $(if ($uses) { " ($($uses -join ', '))" } else { '' }) + "; $($c.bindings) bindings"
  }
  $watch = if ($NoWatcher) { 'Watcher disabled.' } elseif ($script:watcher -and -not $script:watcher.HasExited) { 'Watcher running.' } else { 'Watcher NOT running.' }
  (@($game) + $lines + @($ctrl) + @($watch) + @($(if ($s) { $s.messages }))) -join "`n"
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
  $off = { param($r) -not ($Left -or $Right) -and $script:screenSel[$r].mode -eq 'none' }
  $avail = ($roles.Keys | ForEach-Object { "$($roles[$_].Name) " + $(if ($script:forms[$_]) { 'shown' } elseif (& $off $_) { 'off' } else { 'display missing' }) }) -join ', '
  if ($avail -ne $script:lastAvail) {
    $icon = if (@($roles.Keys | Where-Object { -not $script:forms[$_] -and -not (& $off $_) }).Count) { 'Warning' } else { 'Info' }
    $tray.ShowBalloonTip(4000, 'MFD charts', $avail, $icon); $script:lastAvail = $avail
  }
  $s = Read-Status
  $tip = "MFD charts: $avail" + $(if ($s -and -not $s.gameRunning) { ' (game off)' } else { '' })
  $tray.Text = $tip.Substring(0, [Math]::Min(63, $tip.Length))
  $text = (Get-StatusText) -replace "`n", "`r`n"
  if ($statusBox.Text -ne $text) { $statusBox.Text = $text }
  Update-ScreenCombos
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
$statusBox.SetBounds(12, 12, 976, 156); $statusBox.TabStop = $false; $statusBox.Anchor = 'Top, Left, Right'
$control.Controls.Add($statusBox)

# Screen for each MFD chart: Auto, None or one of the connected screens. Saved in settings.json.
$script:screenCombos = @{}; $script:comboValues = @{ L = @(); R = @() }; $script:screensSig = $null; $script:fillingCombos = $false
function Get-ScreenText($s) {
  $tags = @($(if ($s.Bounds.Height -gt $s.Bounds.Width) { 'portrait' } else { 'landscape' })) + @($(if ($s.Primary) { 'primary' }))
  '{0}  {1}x{2} at {3},{4}  ({5})' -f ($s.DeviceName -replace '^\\\\\.\\', ''), $s.Bounds.Width, $s.Bounds.Height, $s.Bounds.X, $s.Bounds.Y, ($tags -join ', ')
}
function Update-ScreenCombos([switch]$Force) {
  $all = [System.Windows.Forms.Screen]::AllScreens
  $sig = (($all | ForEach-Object { "$($_.DeviceName)=$(Get-BoundsKey $_)" }) -join ';') + '|' + (($script:screenSel.L, $script:screenSel.R | ForEach-Object { "$($_.mode),$($_.device),$($_.bounds)" }) -join '|')
  if (-not $Force -and $sig -eq $script:screensSig) { return }
  if (@($script:screenCombos.Values | Where-Object DroppedDown).Count) { return } # don't rebuild a list the user has open
  $script:screensSig = $sig; $script:fillingCombos = $true
  try {
    foreach ($r in 'L', 'R') {
      $c = $script:screenCombos[$r]; $sel = $script:screenSel[$r]
      $vals = @(@{ mode = 'auto' }, @{ mode = 'none' }); $texts = @('Auto (portrait screens, left to right)', 'None (do not show)')
      $index = if ($sel.mode -eq 'none') { 1 } else { 0 }
      $found = if ($sel.mode -eq 'screen') { Find-Screen $sel } else { $null }
      foreach ($s in $all) {
        $vals += @{ mode = 'screen'; device = $s.DeviceName; bounds = (Get-BoundsKey $s) }; $texts += Get-ScreenText $s
        if ($found -and $found.DeviceName -eq $s.DeviceName) { $index = $vals.Count - 1 }
      }
      if ($sel.mode -eq 'screen' -and -not $found) { $vals += $sel; $texts += "$($sel.device -replace '^\\\\\.\\', '')  (not connected)"; $index = $vals.Count - 1 }
      $c.BeginUpdate(); $c.Items.Clear(); foreach ($x in $texts) { [void]$c.Items.Add($x) }; $c.SelectedIndex = $index; $c.EndUpdate()
      $script:comboValues[$r] = $vals
    }
  } finally { $script:fillingCombos = $false }
}
function Set-ScreenChoice($role, [int]$index) {
  if ($script:fillingCombos -or $index -lt 0) { return }
  $new = $script:comboValues[$role][$index].Clone(); $other = if ($role -eq 'L') { 'R' } else { 'L' }
  # Picking the screen the other chart uses swaps them.
  $o = $script:screenSel[$other]
  if ($new.mode -eq 'screen' -and $o.mode -eq 'screen' -and ($o.device -eq $new.device -or (Find-Screen $o).DeviceName -eq $new.device)) {
    $script:screenSel[$other] = $script:screenSel[$role]
  }
  $script:screenSel[$role] = $new
  Save-Setting 'screens' $script:screenSel
  Update-ScreenCombos -Force; Invoke-Tick
}
# Shows each screen's name in its middle for a few seconds, to tell which is which.
function Show-ScreenIds {
  foreach ($s in [System.Windows.Forms.Screen]::AllScreens) {
    $b = $s.Bounds; $w = [Math]::Min(460, $b.Width - 40); $h = 220
    $f = New-Object System.Windows.Forms.Form
    $f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.TopMost = $true; $f.ShowInTaskbar = $false; $f.BackColor = [System.Drawing.Color]::FromArgb(16, 40, 22)
    $f.Bounds = New-Object System.Drawing.Rectangle([int]($b.X + ($b.Width - $w) / 2), [int]($b.Y + ($b.Height - $h) / 2), [int]$w, $h)
    $role = @($script:forms.Keys | Where-Object { $script:forms[$_].Screen -eq $s.DeviceName } | ForEach-Object { $roles[$_].Name })
    $l = New-Object System.Windows.Forms.Label
    $l.Dock = 'Fill'; $l.TextAlign = 'MiddleCenter'; $l.ForeColor = [System.Drawing.Color]::FromArgb(140, 255, 150)
    $l.Font = New-Object System.Drawing.Font('Segoe UI', 24, [System.Drawing.FontStyle]::Bold)
    $l.Text = "$($s.DeviceName -replace '^\\\\\.\\', '')`n$($b.Width)x$($b.Height)" + $(if ($role) { "`n$($role -join ', ')" } else { '' })
    $f.Controls.Add($l); $f.Show()
    $tm = New-Object System.Windows.Forms.Timer
    $tm.Interval = 4000; $tm.Tag = $f
    $tm.Add_Tick({ param($sender) $sender.Stop(); $sender.Tag.Close(); $sender.Tag.Dispose(); $sender.Dispose() })
    $l.Add_Click({ param($sender) $sender.FindForm().Hide() })
    $tm.Start()
  }
}
$x = 12
foreach ($r in 'L', 'R') {
  $lbl = New-Object System.Windows.Forms.Label
  $lbl.Text = "$($roles[$r].Name) screen:"; $lbl.SetBounds($x, 178, 92, 24); $lbl.TextAlign = 'MiddleLeft'; $lbl.Font = New-Object System.Drawing.Font('Segoe UI', 9)
  $combo = New-Object System.Windows.Forms.ComboBox
  $combo.DropDownStyle = 'DropDownList'; $combo.SetBounds($x + 94, 179, 300, 24); $combo.Tag = $r; $combo.Font = $lbl.Font
  $combo.Add_SelectedIndexChanged({ param($sender) Set-ScreenChoice $sender.Tag $sender.SelectedIndex })
  if ($Left -or $Right) { $combo.Enabled = $false; $picTipScreens = New-Object System.Windows.Forms.ToolTip; $picTipScreens.SetToolTip($lbl, 'Set with -Left/-Right on the command line') }
  $script:screenCombos[$r] = $combo
  $control.Controls.Add($lbl); $control.Controls.Add($combo); $x += 406
}
$idBtn = New-Object System.Windows.Forms.Button
$idBtn.Text = 'Identify screens'; $idBtn.SetBounds(844, 175, 144, 30); $idBtn.Anchor = 'Top, Right'; $idBtn.Add_Click({ Show-ScreenIds })
$control.Controls.Add($idBtn)

# Bezel button spacing (distance between neighbouring buttons as a fraction of the screen width; middle buttons stay put).
$script:spacing = 0.15
try { $v = [double](Read-Settings).osbSpacing; if ($v -ge 0.08 -and $v -le 0.18) { $script:spacing = $v } } catch { }
$spacingLabel = New-Object System.Windows.Forms.Label
$spacingLabel.SetBounds(12, 214, 300, 24); $spacingLabel.TextAlign = 'MiddleLeft'; $spacingLabel.Font = New-Object System.Drawing.Font('Segoe UI', 9)
function Show-Spacing { $spacingLabel.Text = 'Bezel button spacing: {0:0.000} ({1} px)' -f $script:spacing, [Math]::Round($script:spacing * 768) }
function Set-Spacing([double]$v) {
  $script:spacing = [Math]::Round([Math]::Min(0.18, [Math]::Max(0.08, $v)), 3)
  Save-Setting 'osbSpacing' $script:spacing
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
  $btn.Text = $b[0]; $btn.SetBounds($x, 211, 68, 30); $btn.Anchor = 'Top, Right'; $btn.Add_Click($b[1]); $control.Controls.Add($btn); $x += 72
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
$deviceTabs.SetBounds(12, 252, 976, 596); $deviceTabs.Anchor = 'Top, Bottom, Left, Right'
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
