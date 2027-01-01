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
  $node = Join-Path $app 'runtime\node.exe' # the release zip brings its own Node.js
  if (-not (Test-Path $node)) { $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source }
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
  $stamp = "$png|" + (Get-Item $png).LastWriteTimeUtc.Ticks # a new file or a switch to the other image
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
  $haul = if ($s -and $s.hauling) {
    $h = $s.hauling
    if ($h.error) { "Hauling planner: $($h.error)" } else {
      $btn = if ($h.buttons.error) { "MFD buttons: $($h.buttons.error)" } elseif (@($h.buttons.connected).Count) { "MFD buttons read from $(@($h.buttons.connected) -join ', ')" } else { 'MFD buttons: no MFD found' }
      "Hauling: $($h.contracts) contracts, $($h.stops) stops" + $(if ($h.ship) { ", $($h.ship)" } else { ', no ship chosen' }) + "; $btn"
    }
  }
  $watch = if ($NoWatcher) { 'Watcher disabled.' } elseif ($script:watcher -and -not $script:watcher.HasExited) { 'Watcher running.' } else { 'Watcher NOT running.' }
  (@($game) + $lines + @($ctrl) + @($haul) + @($watch) + @($(if ($s) { $s.messages }))) -join "`n"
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
    if ($script:forms[$r]) { Update-Image $script:forms[$r] (Get-RolePng $r) }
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
  Update-HaulingUi
}

function Show-Control { $control.Show(); $control.WindowState = 'Normal'; $control.Activate() }

# Separate control window (normal desktop window, not on the MFD screens).
$control = New-Object System.Windows.Forms.Form
$control.Text = 'MFD charts'; $control.ClientSize = New-Object System.Drawing.Size(1000, 900); $control.MinimumSize = New-Object System.Drawing.Size(740, 480)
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
# Starts minimised unless turned off here. The very first start shows the window, so a new user sees that the app opened.
$firstStart = -not (Test-Path -LiteralPath $settingsFile)
if ($firstStart) { Save-Setting 'startMinimized' $true }
function Test-StartMinimized { $v = (Read-Settings).startMinimized; $null -eq $v -or [bool]$v }
$minCheck = New-Object System.Windows.Forms.CheckBox
$minCheck.Text = 'Start minimised'; $minCheck.SetBounds(($x + 8), 858, 150, 30); $minCheck.Anchor = 'Bottom, Left'; $minCheck.Font = New-Object System.Drawing.Font('Segoe UI', 9)
$minCheck.Checked = Test-StartMinimized; $minCheck.Add_CheckedChanged({ Save-Setting 'startMinimized' $minCheck.Checked }); $control.Controls.Add($minCheck)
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

# ---- Hauling planner (tools/hauling, run by the watcher) ----
# The watcher plans the route from Game.log and renders hauling-l/r.png. This tab edits data/hauling/overrides.json
# (ship, fixes, manual contracts), chooses what each MFD shows (view.json) and assigns MFD buttons (settings.json).
$haulDir = Join-Path $app 'data\hauling'
$overridesFile = Join-Path $haulDir 'overrides.json'; $shipsFile = Join-Path $haulDir 'ship-settings.json'; $planFile = Join-Path $haulDir 'plan.json'
$viewFile = Join-Path $out 'view.json'; $assignFile = Join-Path $out 'assign.json'
$devOf = @{ L = 'mfd-l'; R = 'mfd-r' }
$haulActions = [ordered]@{ toggle = 'Show / hide hauling'; next = 'Next stop'; prev = 'Previous stop'; page = 'Stops / cargo page'; contracts = 'Contracts page'
  layerUp = 'Cargo layer up'; layerDown = 'Cargo layer down'; done = 'Mark stop done'; scan = 'Scan mobiGlas contract' }
# JSON objects as ordered dictionaries (Windows PowerShell 5.1 has no -AsHashtable).
function ConvertTo-Hash($o) {
  if ($null -eq $o) { return $null }
  if ($o -is [System.Management.Automation.PSCustomObject]) { $h = [ordered]@{}; foreach ($p in $o.PSObject.Properties) { $h[$p.Name] = ConvertTo-Hash $p.Value }; return $h }
  if ($o -is [System.Collections.IEnumerable] -and $o -isnot [string]) { return , @(foreach ($x in $o) { ConvertTo-Hash $x }) }
  $o
}
function Read-Json($file) { try { ConvertTo-Hash (Get-Content $file -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json) } catch { $null } }
function Write-Json($file, $value) {
  New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
  [System.IO.File]::WriteAllText("$file.tmp", ($value | ConvertTo-Json -Depth 8), (New-Object System.Text.UTF8Encoding($false)))
  Move-Item -Force "$file.tmp" $file
}
function Read-Overrides {
  $o = Read-Json $overridesFile; if (-not $o) { $o = [ordered]@{} }
  foreach ($k in 'hidden', 'done', 'manual') { $o[$k] = @($(if ($o[$k]) { $o[$k] })) }
  foreach ($k in 'places', 'amounts') { if (-not $o[$k]) { $o[$k] = [ordered]@{} } }
  foreach ($k in 'access', 'offGrid') { if (-not $o[$k]) { $o[$k] = [ordered]@{} } }
  $o
}
function Format-Km($km) { if ($null -eq $km) { 'jump' } elseif ($km -ge 1e6) { '{0:0.#} Gm' -f ($km / 1e6) } elseif ($km -ge 1000) { '{0:0.#} Mm' -f ($km / 1000) } else { '{0:0} km' -f $km } }

# What each MFD shows: the button chart, a ship page or the hauling planner (view.json, shared with the MFD buttons).
$script:viewCache = @{ Stamp = -1; View = $null }
function Get-ViewData {
  $st = if (Test-Path $viewFile) { (Get-Item $viewFile).LastWriteTimeUtc.Ticks } else { 0 }
  if ($st -ne $script:viewCache.Stamp) { $script:viewCache = @{ Stamp = $st; View = (Read-Json $viewFile) } }
  $script:viewCache.View
}
# Every planner page (stops, cargo, contracts) shows hauling-l/r.png; only 'chart' shows the button chart.
$haulPages = 'stops', 'cargo', 'contracts'
function Test-ShowsHauling($r) { $v = Get-ViewData; $d = if ($v) { $v[$devOf[$r]] } else { $null }; [bool]($d -and $d['page'] -in $haulPages) }
# Ship pages (tools/ship/views.mjs); the watcher draws the one shown to live-l/r.png.
$shipPages = [ordered]@{ ship = 'Ship'; nav = 'Navigation'; combat = 'Combat'; systems = 'Systems'; pilot = 'Pilot'; mission = 'Mission'; server = 'Game and server' }
function Get-ShownPage($r) { $v = Get-ViewData; $d = if ($v) { $v[$devOf[$r]] } else { $null }; if (Test-ShowsHauling $r) { 'hauling' } elseif ($d -and $shipPages.Contains([string]$d['page'])) { [string]$d['page'] } else { 'chart' } }
function Get-RolePng($r) { if ($shipPages.Contains((Get-ShownPage $r))) { $live = Join-Path $out "live-$($r.ToLower()).png"; if (Test-Path $live) { return $live } }; if (Test-ShowsHauling $r) { Join-Path $out "hauling-$($r.ToLower()).png" } else { $roles[$r].Png } }
function Set-Shows($r, $page) {
  $v = Read-Json $viewFile; if (-not $v) { $v = [ordered]@{} }
  $d = $v[$devOf[$r]]; if (-not $d) { $d = [ordered]@{ page = 'chart'; stop = 0; layer = 0; last = 'stops' } }
  $was = $d['page']
  if ($page -eq 'hauling') { if ($was -notin $haulPages) { $d['page'] = $(if ($d['last'] -in $haulPages) { $d['last'] } else { 'stops' }) } }
  else { if ($was -in $haulPages) { $d['last'] = $was }; $d['page'] = $page }
  $v[$devOf[$r]] = $d; Write-Json $viewFile $v
}

$haulPage = New-Object System.Windows.Forms.TabPage('Hauling')
$null = $deviceTabs.Handle # Insert is ignored until the tab control has a window handle
$deviceTabs.TabPages.Insert(0, $haulPage); $deviceTabs.SelectedIndex = 0
$haulTop = New-Object System.Windows.Forms.Panel; $haulTop.Dock = 'Top'; $haulTop.Height = 72
$uiFont = New-Object System.Drawing.Font('Segoe UI', 9)
function New-Label($text, $x, $y, $w) { $l = New-Object System.Windows.Forms.Label; $l.Text = $text; $l.SetBounds($x, $y, $w, 24); $l.TextAlign = 'MiddleLeft'; $l.Font = $uiFont; $l }
$haulTop.Controls.Add((New-Label 'Ship:' 6 8 40))
$shipCombo = New-Object System.Windows.Forms.ComboBox
$shipCombo.SetBounds(48, 9, 290, 24); $shipCombo.Font = $uiFont; $shipCombo.DropDownStyle = 'DropDown'; $shipCombo.AutoCompleteMode = 'SuggestAppend'; $shipCombo.AutoCompleteSource = 'ListItems'; $shipCombo.MaxDropDownItems = 24
$haulTop.Controls.Add($shipCombo)
$accessButton = New-Object System.Windows.Forms.Button
$accessButton.Text = 'Cargo access / off grid...'; $accessButton.SetBounds(346, 7, 180, 28); $accessButton.Font = $uiFont; $accessButton.Add_Click({ Show-AccessDialog })
$picTip.SetToolTip($accessButton, 'Which sides of each cargo grid are open: doors at the front, rear or sides, or an external grid')
$haulTop.Controls.Add($accessButton)
$haulSummary = New-Label '' 536 8 422; $haulSummary.Anchor = 'Top, Left, Right'; $haulTop.Controls.Add($haulSummary)
$showKeys = @('chart', 'hauling') + @($shipPages.Keys)
$showNames = @('Button chart', 'Hauling planner') + @($shipPages.Values | ForEach-Object { "$_ page" })
$script:showCombos = @{}; $x = 6
foreach ($r in 'L', 'R') {
  $haulTop.Controls.Add((New-Label "$($roles[$r].Name) shows:" $x 40 96))
  $c = New-Object System.Windows.Forms.ComboBox
  $c.SetBounds($x + 98, 41, 170, 24); $c.Font = $uiFont; $c.DropDownStyle = 'DropDownList'; $c.Tag = $r; [void]$c.Items.AddRange($showNames)
  $c.Add_SelectedIndexChanged({ param($sender) if (-not $script:fillingHaul) { Set-Shows $sender.Tag $showKeys[$sender.SelectedIndex]; $script:viewCache.Stamp = -1 } })
  $script:showCombos[$r] = $c; $haulTop.Controls.Add($c); $x += 290
}
$followCheck = New-Object System.Windows.Forms.CheckBox; $followCheck.Text = 'Use the cargo ship I fly'; $followCheck.SetBounds(590, 40, 260, 26); $followCheck.Font = $uiFont
$followCheck.Checked = (Read-Settings).followShip -ne $false; $followCheck.Add_CheckedChanged({ Save-Setting 'followShip' $followCheck.Checked }); $haulTop.Controls.Add($followCheck)
$picTip.SetToolTip($followCheck, 'Changes the ship when you fly another cargo ship (needs Game Telemetry). A ship chosen here stays until then.')

$haulTabs = New-Object System.Windows.Forms.TabControl; $haulTabs.Dock = 'Fill'
$contractsPage = New-Object System.Windows.Forms.TabPage('Contracts'); $buttonsPage = New-Object System.Windows.Forms.TabPage('MFD buttons'); $previewPage = New-Object System.Windows.Forms.TabPage('Preview')
$haulTabs.TabPages.AddRange(@($contractsPage, $buttonsPage, $previewPage))
$haulPage.Controls.Add($haulTabs); $haulPage.Controls.Add($haulTop)

# Contracts: one row per delivery, from the watcher's plan.json.
$jobList = New-Object System.Windows.Forms.ListView
$jobList.View = 'Details'; $jobList.FullRowSelect = $true; $jobList.GridLines = $true; $jobList.HideSelection = $false; $jobList.MultiSelect = $false; $jobList.Dock = 'Fill'; $jobList.Font = $uiFont
$jobColumns = 'Contract', 'Cargo', 'SCU', 'Boxes', 'Pickup', 'Drop-off', 'Status'
foreach ($c in @(@('Contract', 230), @('Cargo', 150), @('SCU', 50), @('Boxes', 110), @('Pickup', 170), @('Drop-off', 170), @('Status', 150))) { $jobList.Columns.Add($c[0], $c[1]) | Out-Null }
$jobList.Add_DoubleClick({ Edit-Job })
# Click a column header to sort by it; click it again to reverse. -1 = the planner's own order.
$script:jobSort = @{ Col = -1; Desc = $false }
$jobList.Add_ColumnClick({ param($s, $e)
  if ($script:jobSort.Col -eq $e.Column) { $script:jobSort.Desc = -not $script:jobSort.Desc } else { $script:jobSort = @{ Col = $e.Column; Desc = $false } }
  Update-Hauling -Force })
$jobButtons = New-Object System.Windows.Forms.FlowLayoutPanel; $jobButtons.Dock = 'Bottom'; $jobButtons.Height = 38; $jobButtons.Padding = New-Object System.Windows.Forms.Padding(2, 4, 2, 2)
$contractsPage.Controls.Add($jobList); $contractsPage.Controls.Add($jobButtons)
function Get-SelectedJob { if ($jobList.SelectedItems.Count) { $jobList.SelectedItems[0].Tag } else { $null } }
$script:planStamp = $null; $script:plan = $null
function Update-Hauling([switch]$Force) {
  $st = if (Test-Path $planFile) { (Get-Item $planFile).LastWriteTimeUtc.Ticks } else { 0 }
  if (-not $Force -and $st -eq $script:planStamp) { return }
  $script:planStamp = $st
  $p = try { Get-Content $planFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $null }
  $script:plan = $p
  $sel = Get-SelectedJob
  # Planned box sizes per contract row, from the loading plan: every box once (by id), plus boxes with no room.
  $boxes = @{}; $noRoom = @{}; $seen = @{}
  if ($p -and $p.loading) {
    foreach ($L in @($p.loading)) {
      foreach ($b in @($L.boxes)) { if ($b -and -not $seen.ContainsKey([string]$b.id)) { $seen[[string]$b.id] = 1; if (-not $boxes[[string]$b.job]) { $boxes[[string]$b.job] = New-Object System.Collections.ArrayList }; [void]$boxes[[string]$b.job].Add([int]$b.scu) } }
      foreach ($b in @($L.leftOver)) { if ($b) { if (-not $noRoom[[string]$b.job]) { $noRoom[[string]$b.job] = New-Object System.Collections.ArrayList }; [void]$noRoom[[string]$b.job].Add([int]$b.scu) } }
    }
  }
  $times = [string][char]0x00D7
  $countText = { param($sizes) (@($sizes) | Group-Object | Sort-Object { [int]$_.Name } -Descending | ForEach-Object { "$($_.Count)$times$($_.Name)" }) -join ', ' }
  $rows = New-Object System.Collections.ArrayList
  if ($p) {
    $order = 0
    foreach ($j in $p.jobs.PSObject.Properties) {
      $v = $j.Value
      $status = if ($v.done) { 'Done (marked)' } elseif ($v.pickedUp) { 'On board' } else { 'To pick up' }
      if ($null -eq $v.scu) { $status += '; SCU unknown' } elseif ($v.scanned) { $status += '; scanned' }
      if ($v.manual) { $status += '; manual' }
      if ($v.estimated) { $status += "; SCU guessed ($($v.pickups) pickups)" }
      $mine = @(); $left = @()
      if ($boxes.ContainsKey($j.Name)) { $mine = @($boxes[$j.Name]) }; if ($noRoom.ContainsKey($j.Name)) { $left = @($noRoom[$j.Name]) }
      $boxText = (@($(if ($mine.Count) { & $countText $mine }), $(if ($left.Count) { "no room: $(& $countText $left)" })) | Where-Object { $_ }) -join '; '
      $cells = @($(if ($v.tag) { "$($v.tag) - $($v.title)" } else { [string]$v.title }), $v.cargo, $(if ($null -eq $v.scu) { '?' } elseif ($v.estimated) { "~$($v.scu)" } else { $v.scu }), $boxText, $(if ($v.pickedUp) { '(on board)' } else { $v.from }), $v.to, $status)
      $all = @($mine) + @($left)
      # Sort keys: numbers for SCU (unknown last) and boxes (biggest box, then how many); text for the rest.
      $keys = @($cells | ForEach-Object { ([string]$_).ToLowerInvariant() })
      $keys[2] = $(if ($null -eq $v.scu) { -1 } else { [double]$v.scu })
      $keys[3] = $(if ($all.Count) { ($all | Measure-Object -Maximum).Maximum * 1000 + $all.Count } else { -1 })
      [void]$rows.Add([pscustomobject]@{ Id = $j.Name; Job = $v; Cells = $cells; Keys = $keys; Order = $order++; NoRoom = [bool]$left.Count })
    }
  }
  $col = $script:jobSort.Col
  $sorted = if ($col -ge 0) { @($rows | Sort-Object -Property @{ Expression = { $_.Keys[$col] }; Descending = $script:jobSort.Desc }, @{ Expression = { $_.Order } }) } else { @($rows) }
  $jobList.BeginUpdate(); $jobList.Items.Clear()
  for ($i = 0; $i -lt $jobColumns.Count; $i++) {
    $jobList.Columns[$i].Text = $jobColumns[$i] + $(if ($i -eq $col) { ' ' + [string][char]$(if ($script:jobSort.Desc) { 0x25BC } else { 0x25B2 }) } else { '' })
  }
  foreach ($r in $sorted) {
    $it = New-Object System.Windows.Forms.ListViewItem([string]$r.Cells[0]); $it.UseItemStyleForSubItems = $false
    foreach ($t in $r.Cells[1..($r.Cells.Count - 1)]) { $it.SubItems.Add([string]$t) | Out-Null }
    $it.Tag = @{ Id = $r.Id; Job = $r.Job }
    if ($r.Job.done) { foreach ($si in $it.SubItems) { $si.ForeColor = [System.Drawing.Color]::Gray } }
    if ($r.NoRoom) { $it.SubItems[3].ForeColor = [System.Drawing.Color]::Firebrick }
    $jobList.Items.Add($it) | Out-Null
    if ($sel -and $sel.Id -eq $r.Id) { $it.Selected = $true }
  }
  $jobList.EndUpdate()
  $haulSummary.Text = if (-not $p) { 'Waiting for the planner...' } elseif (-not @($p.stops).Count) { 'No active hauling contracts in Game.log.' } else {
    "$(@($p.contracts).Count) contracts, $(@($p.stops).Count) stops, $(Format-Km $p.totalKm)" + $(if ($p.ship -and $p.ship.offGrid) { ", +$($p.ship.offGrid.scu) SCU off grid" } else { '' }) + $(if (-not $p.exact) { ' (approximate order)' } else { '' }) + $(if (@($p.flags).Count) { "; $(@($p.flags).Count) warnings" } else { '' }) }
}

# Place and cargo names for the edit dialogs (from the planner's wiki cache).
$script:placeNames = $null; $script:cargoNames = $null
function Get-Names($file) { try { @((Get-Content $file -Raw -Encoding UTF8 | ConvertFrom-Json).data | ForEach-Object { if ($_ -is [string]) { $_ } else { $_.name } } | Sort-Object -Unique) } catch { @() } }
function Show-JobDialog($title, $job, [switch]$Manual) {
  if (-not $script:placeNames) { $script:placeNames = Get-Names (Join-Path $haulDir 'places.json'); $script:cargoNames = Get-Names (Join-Path $haulDir 'commodities.json') }
  $f = New-Object System.Windows.Forms.Form
  $f.Text = $title; $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false; $f.StartPosition = 'CenterParent'; $f.ClientSize = New-Object System.Drawing.Size(470, 232); $f.Font = $uiFont
  $fields = [ordered]@{}; $y = 12
  $rows = @(@('title', 'Contract', $false), @('cargo', 'Cargo', $true), @('scu', 'SCU', $false), @('from', 'Pickup', $true), @('to', 'Drop-off', $true))
  foreach ($row in $rows) {
    if ($row[0] -eq 'title' -and -not $Manual) { continue }
    $f.Controls.Add((New-Label $row[1] 12 $y 80))
    $c = if ($row[2]) { New-Object System.Windows.Forms.ComboBox } else { New-Object System.Windows.Forms.TextBox }
    $c.SetBounds(96, $y, 360, 24)
    if ($row[2]) {
      $c.DropDownStyle = 'DropDown'; $c.AutoCompleteMode = 'SuggestAppend'; $c.AutoCompleteSource = 'CustomSource'
      $src = New-Object System.Windows.Forms.AutoCompleteStringCollection
      $src.AddRange([string[]]$(if ($row[0] -eq 'cargo') { $script:cargoNames } else { $script:placeNames })); $c.AutoCompleteCustomSource = $src
    }
    $c.Text = [string]$job[$row[0]]; $fields[$row[0]] = $c; $f.Controls.Add($c); $y += 32
  }
  if (-not $Manual -and $job.onBoard) { $fields.from.Enabled = $false; $fields.from.Text = '(on board)' }
  $ok = New-Object System.Windows.Forms.Button; $ok.Text = 'OK'; $ok.DialogResult = 'OK'; $ok.SetBounds(296, $y + 8, 76, 28)
  $cancel = New-Object System.Windows.Forms.Button; $cancel.Text = 'Cancel'; $cancel.DialogResult = 'Cancel'; $cancel.SetBounds(380, $y + 8, 76, 28)
  $f.Controls.AddRange(@($ok, $cancel)); $f.AcceptButton = $ok; $f.CancelButton = $cancel; $f.ClientSize = New-Object System.Drawing.Size(470, ($y + 48))
  $result = $null
  if ($f.ShowDialog($control) -eq 'OK') {
    $result = @{}; foreach ($k in $fields.Keys) { $result[$k] = $fields[$k].Text.Trim() }
    if ($result.scu -and $result.scu -notmatch '^\d+$') { [System.Windows.Forms.MessageBox]::Show('SCU must be a whole number.', 'Hauling') | Out-Null; $result = $null }
  }
  $f.Dispose(); $result
}
function Save-Overrides($o) { Write-Json $overridesFile $o; $script:planStamp = $null }
function Edit-Job {
  $sel = Get-SelectedJob; if (-not $sel) { return }
  $j = $sel.Job; $o = Read-Overrides
  if ($j.manual) {
    $m = @($o.manual | Where-Object { $_.id -eq $j.manual })[0]; if (-not $m) { return }
    $r = Show-JobDialog 'Edit manual contract' @{ title = $m.title; cargo = $m.cargo; scu = $m.scu; from = $m.from; to = $m.to } -Manual; if (-not $r) { return }
    foreach ($k in 'title', 'cargo', 'from', 'to') { $m[$k] = $r[$k] }; $m['scu'] = $(if ($r.scu) { [int]$r.scu } else { $null })
    Save-Overrides $o; return
  }
  $r = Show-JobDialog "Fix: $($j.title)" @{ cargo = $j.cargo; scu = $j.scu; from = $j.from; to = $j.to; onBoard = $j.pickedUp }; if (-not $r) { return }
  if ($r.cargo -ne [string]$j.cargo -or $r.scu -ne [string]$j.scu) {
    $a = [ordered]@{}; if ($r.scu) { $a['scu'] = [int]$r.scu }; if ($r.cargo) { $a['cargo'] = $r.cargo }
    if ($a.Count) { $o.amounts[$sel.Id] = $a } else { $o.amounts.Remove($sel.Id) }
  }
  if ($r.to -ne [string]$j.to) { if ($r.to) { $o.places[$sel.Id] = $r.to } else { $o.places.Remove($sel.Id) } }
  if (-not $j.pickedUp -and $j.pickup -and $r.from -ne [string]$j.from) { if ($r.from) { $o.places[$j.pickup] = $r.from } else { $o.places.Remove($j.pickup) } }
  Save-Overrides $o
}
foreach ($b in @(
    @('Edit / fix...', { Edit-Job }),
    @('Mark done / not done', { $sel = Get-SelectedJob; if ($sel) { $o = Read-Overrides; if ($o.done -contains $sel.Id) { $o.done = @($o.done | Where-Object { $_ -ne $sel.Id }) } else { $o.done = @($o.done) + $sel.Id }; Save-Overrides $o } }),
    @('Hide contract', { $sel = Get-SelectedJob; if ($sel -and $sel.Job.mission) { $o = Read-Overrides; $o.hidden = @($o.hidden) + $sel.Job.mission; Save-Overrides $o } }),
    @('Show hidden', { $o = Read-Overrides; $o.hidden = @(); Save-Overrides $o }),
    @('Add contract...', {
        $r = Show-JobDialog 'Add a contract by hand' @{} -Manual
        if ($r -and $r.to) { $o = Read-Overrides; $o.manual = @($o.manual) + [ordered]@{ id = [guid]::NewGuid().ToString('n').Substring(0, 8); title = $(if ($r.title) { $r.title } else { 'Manual' }); cargo = $r.cargo; scu = $(if ($r.scu) { [int]$r.scu } else { $null }); from = $r.from; to = $r.to }; Save-Overrides $o }
      }),
    @('Delete manual', { $sel = Get-SelectedJob; if ($sel -and $sel.Job.manual) { $o = Read-Overrides; $o.manual = @($o.manual | Where-Object { $_.id -ne $sel.Job.manual }); Save-Overrides $o } }),
    @('Clear all fixes', { if ([System.Windows.Forms.MessageBox]::Show('Remove all manual fixes, done marks, hidden contracts and manual contracts? The ship choice stays.', 'Hauling', 'OKCancel') -eq 'OK') { $o = Read-Overrides; foreach ($k in 'hidden', 'done', 'manual') { $o[$k] = @() }; foreach ($k in 'places', 'amounts') { $o[$k] = [ordered]@{} }; Save-Overrides $o } }))) {
  $btn = New-Object System.Windows.Forms.Button; $btn.Text = $b[0]; $btn.AutoSize = $true; $btn.Height = 28; $btn.Font = $uiFont; $btn.Add_Click($b[1]); $jobButtons.Controls.Add($btn)
}

# Ship choice: saved in overrides.json; the ship sets the capacity and the cargo grids. Cargo access and off grid: ship-settings.json.
$script:fillingHaul = $false; $script:ships = @()
$script:shipStamp = 0
function Select-Ship($slug) {
  $was = $script:fillingHaul; $script:fillingHaul = $true
  try { $shipCombo.SelectedIndex = 1 + [Array]::FindIndex([object[]]$script:ships, [Predicate[object]] { param($s) $s.slug -eq $slug }) } finally { $script:fillingHaul = $was }
}
function Update-ShipList {
  if ($script:ships.Count) { # the watcher changes the ship too, when you fly another one
    $st = if (Test-Path $overridesFile) { (Get-Item $overridesFile).LastWriteTimeUtc.Ticks } else { 0 }
    if ($st -ne $script:shipStamp -and -not $shipCombo.ContainsFocus) { $script:shipStamp = $st; Select-Ship (Read-Overrides).ship }
    return
  }
  $script:ships = @(try { (Get-Content (Join-Path $haulDir 'cargo-ships.json') -Raw -Encoding UTF8 | ConvertFrom-Json).data } catch { })
  if (-not $script:ships.Count) { return }
  $o = Read-Overrides; $script:fillingHaul = $true
  try {
    $shipCombo.BeginUpdate(); $shipCombo.Items.Clear(); [void]$shipCombo.Items.Add('(none: no loading plan)')
    foreach ($s in $script:ships) { [void]$shipCombo.Items.Add("$($s.name) ($($s.capacity) SCU)") }
    $shipCombo.EndUpdate()
    Select-Ship $o.ship
  } finally { $script:fillingHaul = $false }
}
function Set-Ship {
  if ($script:fillingHaul -or $shipCombo.SelectedIndex -lt 0) { return }
  $o = Read-Overrides; $slug = if ($shipCombo.SelectedIndex -gt 0) { $script:ships[$shipCombo.SelectedIndex - 1].slug } else { $null }
  if ($o.ship -ne $slug) { $o.ship = $slug; Save-Overrides $o }
}
$shipCombo.Add_SelectedIndexChanged({ Set-Ship })
$shipCombo.Add_Leave({ $i = $shipCombo.FindString($shipCombo.Text); if ($i -ge 0 -and $i -ne $shipCombo.SelectedIndex) { $shipCombo.SelectedIndex = $i } })
# Open sides of each cargo grid of the chosen ship. The API has no door data; external grids start open on every side,
# enclosed ones at the rear. Saved per ship as overrides.access[slug] = one "front,rear,..." list per grid.
$faceNames = [ordered]@{ front = 'Front'; rear = 'Rear'; left = 'Left'; right = 'Right'; top = 'Top' }
# Per-ship settings kept for good in ship-settings.json: { slug: { access: ["front,rear", ...], offGrid: { "32": 2, "4": 3 } } }.
# Older versions kept them in overrides.json under access / offGrid; those are read when ship-settings.json has nothing.
$offSizes = @(1, 2, 4, 8, 16, 24, 32)
function Get-ShipSettings($slug) {
  $all = Read-Json $shipsFile; $s = if ($all -and $all[$slug]) { $all[$slug] } else { [ordered]@{} }
  $o = Read-Overrides
  if (-not $s['access'] -and $o.access[$slug]) { $s['access'] = @($o.access[$slug]) }
  if (-not $s.Contains('offGrid') -and $o.offGrid[$slug]) {
    $old = $o.offGrid[$slug]; $counts = [ordered]@{}
    if ($old.Contains('scu')) { # { scu, maxBox }: that many SCU in boxes up to maxBox
      $left = [int]$old['scu']; foreach ($b in ($offSizes | Where-Object { $_ -le [int]$old['maxBox'] } | Sort-Object -Descending)) { $n = [Math]::Floor($left / $b); if ($n) { $counts["$b"] = $n; $left -= $n * $b } }
    } else { $counts = $old }
    $s['offGrid'] = $counts
  }
  $s
}
function Save-ShipSettings($slug, $access, $offGrid) {
  $all = Read-Json $shipsFile; if (-not $all) { $all = [ordered]@{} }
  $all[$slug] = [ordered]@{ access = [string[]]@($access); offGrid = $offGrid }
  Write-Json $shipsFile $all
  $o = Read-Overrides; $o.access.Remove($slug); $o.offGrid.Remove($slug); Save-Overrides $o # moved to ship-settings.json
}
function Format-OffGrid($counts) {
  $parts = foreach ($b in ($offSizes | Sort-Object -Descending)) { $n = [int]$counts["$b"]; if ($n -gt 0) { "${n}x$b" } }
  if ($parts) { ($parts -join ' + ') + " = $(($offSizes | ForEach-Object { [int]$counts["$_"] * $_ } | Measure-Object -Sum).Sum) SCU" } else { 'none' }
}
function Get-GridAccess($grid, $chosen) {
  $list = @("$chosen" -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $faceNames.Contains($_) })
  if ($list.Count) { $list } elseif ($grid.external) { @($faceNames.Keys) } else { @('rear') }
}
function Show-AccessDialog {
  $o = Read-Overrides
  $ship = $script:ships | Where-Object { $_.slug -eq $o.ship } | Select-Object -First 1
  if (-not $ship) { [System.Windows.Forms.MessageBox]::Show('Choose your ship first.', 'Cargo access') | Out-Null; return }
  $settings = Get-ShipSettings $ship.slug
  $saved = @($(if ($settings['access']) { $settings['access'] }))
  $f = New-Object System.Windows.Forms.Form
  $f.Text = "Cargo access: $($ship.name)"; $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false; $f.StartPosition = 'CenterParent'; $f.Font = $uiFont
  $grids = @($ship.grids)
  $info = New-Label 'Tick the open sides of each grid: doors at the front, rear or sides, and Top for a grid loaded from above. An external grid (Raft, Hull) is open on every side. Cargo for later stops is placed furthest from every open side. Front is towards the nose.' 12 8 600
  $info.Height = 52; $info.TextAlign = 'TopLeft'; $f.Controls.Add($info)
  $panel = New-Object System.Windows.Forms.Panel; $panel.AutoScroll = $true; $panel.SetBounds(12, 64, 610, [Math]::Min(420, 30 * $grids.Count + 8))
  $f.Controls.Add($panel)
  $boxes = @()
  for ($i = 0; $i -lt $grids.Count; $i++) {
    $g = $grids[$i]; $y = 4 + 30 * $i
    $text = "Grid {0}: {1}x{2}x{3}, {4} SCU, max {5}{6}" -f ($i + 1), $g.w, $g.h, $g.l, $g.scu, $g.maxBox, $(if ($g.external) { ', external' } else { '' })
    $panel.Controls.Add((New-Label $text 0 $y 250))
    $open = Get-GridAccess $g $(if ($i -lt $saved.Count) { $saved[$i] } else { '' })
    $row = [ordered]@{}; $x = 254
    foreach ($k in $faceNames.Keys) {
      $c = New-Object System.Windows.Forms.CheckBox; $c.Text = $faceNames[$k]; $c.SetBounds($x, $y, 64, 24); $c.Checked = $open -contains $k
      $panel.Controls.Add($c); $row[$k] = $c; $x += 66
    }
    $boxes += , $row
  }
  # Overloading: box spots outside the grids (cabin, ramp), used once the grids are full. Kept per ship; add to them as you learn what fits.
  $y = $panel.Bottom + 10
  $cur = $settings['offGrid']; if (-not $cur) { $cur = @{} }
  $offInfo = New-Label 'Off grid (overload): how many boxes of each size fit outside the grids (cabin, ramp). A spot also takes smaller boxes that add up to it. Saved for this ship; add to it as you find more room.' 12 $y 610
  $offInfo.Height = 36; $offInfo.TextAlign = 'TopLeft'; $f.Controls.Add($offInfo)
  $y += 40; $x = 12; $offBoxes = [ordered]@{}
  foreach ($b in $offSizes) {
    $f.Controls.Add((New-Label "$b SCU" $x ($y + 2) 46))
    $n = New-Object System.Windows.Forms.NumericUpDown; $n.SetBounds(($x + 46), $y, 40, 24); $n.Maximum = 99; $n.Value = [Math]::Min(99, [int]$cur["$b"])
    $f.Controls.Add($n); $offBoxes["$b"] = $n; $x += 90
  }
  $y += 30
  $offNote = New-Label '' 12 $y 610; $f.Controls.Add($offNote)
  # A ship with an external grid (open on every side) cannot be overloaded.
  $checkOverload = {
    $ext = @($boxes | Where-Object { $row = $_; @($faceNames.Keys | Where-Object { $row[$_].Checked }).Count -eq $faceNames.Count }).Count -gt 0
    foreach ($n in $offBoxes.Values) { $n.Enabled = -not $ext }
    $total = ($offBoxes.Keys | ForEach-Object { [int]$offBoxes[$_].Value * [int]$_ } | Measure-Object -Sum).Sum
    $offNote.Text = if ($ext) { 'Not possible: this ship has an external grid (open on every side). The saved spots are kept.' } else { "Off grid: $total SCU on top of the grids' $($ship.capacity) SCU." }
    $offNote.ForeColor = if ($ext) { [System.Drawing.Color]::FromArgb(170, 80, 0) } else { [System.Drawing.SystemColors]::ControlText }
  }.GetNewClosure()
  foreach ($row in $boxes) { foreach ($c in $row.Values) { $c.Add_CheckedChanged($checkOverload) } }
  foreach ($n in $offBoxes.Values) { $n.Add_ValueChanged($checkOverload) }
  & $checkOverload
  $y += 34
  $same = New-Object System.Windows.Forms.Button; $same.Text = 'Same as grid 1 for all'; $same.SetBounds(12, $y, 160, 28)
  $same.Add_Click({ foreach ($row in $boxes) { foreach ($k in $faceNames.Keys) { $row[$k].Checked = $boxes[0][$k].Checked } } }.GetNewClosure())
  $reset = New-Object System.Windows.Forms.Button; $reset.Text = 'Defaults'; $reset.SetBounds(178, $y, 90, 28)
  $reset.Add_Click({ for ($i = 0; $i -lt $grids.Count; $i++) { $d = Get-GridAccess $grids[$i] ''; foreach ($k in $faceNames.Keys) { $boxes[$i][$k].Checked = $d -contains $k } } }.GetNewClosure())
  $ok = New-Object System.Windows.Forms.Button; $ok.Text = 'OK'; $ok.DialogResult = 'OK'; $ok.SetBounds(464, $y, 76, 28)
  $cancel = New-Object System.Windows.Forms.Button; $cancel.Text = 'Cancel'; $cancel.DialogResult = 'Cancel'; $cancel.SetBounds(546, $y, 76, 28)
  $f.Controls.AddRange(@($same, $reset, $ok, $cancel)); $f.AcceptButton = $ok; $f.CancelButton = $cancel
  $f.ClientSize = New-Object System.Drawing.Size(650, ($y + 40))
  if ($f.ShowDialog($control) -eq 'OK') {
    $list = foreach ($row in $boxes) { (@($faceNames.Keys | Where-Object { $row[$_].Checked }) -join ',') }
    if (@($list | Where-Object { -not $_ }).Count) { [System.Windows.Forms.MessageBox]::Show('A grid with no open side uses its default (rear, or every side if external).', 'Cargo access') | Out-Null }
    $counts = [ordered]@{}; foreach ($k in $offBoxes.Keys) { if ($offBoxes[$k].Value -gt 0) { $counts[$k] = [int]$offBoxes[$k].Value } }
    Save-ShipSettings $ship.slug $list $counts
  }
  $f.Dispose()
}

# MFD buttons: click an action, then press the MFD button to use for it (the watcher catches the press).
$script:assignButtons = @{}; $script:toggleCopies = @{}; $script:assigning = $null
$y = 10
$buttonsPage.Controls.Add((New-Label 'Action' 10 $y 190)); $buttonsPage.Controls.Add((New-Label 'MFD-L' 210 $y 200)); $buttonsPage.Controls.Add((New-Label 'MFD-R' 480 $y 200)); $y += 28
# One row of an assignment table: an MFD-L and an MFD-R button for the action.
function Add-AssignRow($page, $a, $text, $y) {
  $page.Controls.Add((New-Label $text 10 $y 190)); $x = 210
  foreach ($r in 'L', 'R') {
    $b = New-Object System.Windows.Forms.Button; $b.SetBounds($x, $y, 220, 28); $b.Font = $uiFont; $b.Tag = @{ Dev = $devOf[$r]; Action = $a }
    $b.Add_Click({ param($sender) Start-Assign $sender.Tag.Dev $sender.Tag.Action })
    $clear = New-Object System.Windows.Forms.Button; $clear.SetBounds($x + 224, $y, 28, 28); $clear.Text = 'x'; $clear.Font = $uiFont; $clear.Tag = $b.Tag
    $clear.Add_Click({ param($sender) Set-HaulButton $sender.Tag.Dev $sender.Tag.Action $null })
    $picTip.SetToolTip($clear, 'Remove this button')
    $page.Controls.Add($b); $page.Controls.Add($clear); $script:assignButtons["$($devOf[$r])|$a"] = $b; $x += 270
  }
}
foreach ($a in $haulActions.Keys) {
  Add-AssignRow $buttonsPage $a $haulActions[$a] $y; $x = 750
  if ($a -eq 'scan') {
    # Reads the screen from here too: counts down so you can switch to the game with the contract open in the mobiGlas.
    $scanNow = New-Object System.Windows.Forms.Button; $scanNow.Text = 'Scan now (in 3 s)'; $scanNow.SetBounds($x + 10, $y, 150, 28); $scanNow.Font = $uiFont
    $scanNow.Add_Click({ Start-ScanCountdown })
    $picTip.SetToolTip($scanNow, 'Switch to the game with the contract open in the mobiGlas; the screen is read after 3 seconds')
    $buttonsPage.Controls.Add($scanNow)
  }
  $y += 32
}
$assignNote = New-Label 'Click a box, then press the MFD button you want for that action. A button that is also bound in your game profile acts in the game too.' 10 ($y + 6) 900
$assignNote.Height = 40; $assignNote.TextAlign = 'TopLeft'; $assignNote.Anchor = 'Top, Left, Right'
$buttonsPage.Controls.Add($assignNote)
$scanResult = New-Label '' 10 ($y + 50) 900; $scanResult.Anchor = 'Top, Left, Right'; $scanResult.Font = New-Object System.Drawing.Font('Segoe UI', 9, [System.Drawing.FontStyle]::Bold)
$buttonsPage.Controls.Add($scanResult)
$script:scanCount = 0
$scanTimer = New-Object System.Windows.Forms.Timer; $scanTimer.Interval = 1000
$scanTimer.Add_Tick({
    $script:scanCount--
    if ($script:scanCount -gt 0) { $scanNow.Text = "Scanning in $($script:scanCount) s..."; return }
    $scanTimer.Stop(); $scanNow.Text = 'Scan now (in 3 s)'; $scanNow.Enabled = $true
    Set-Content (Join-Path $out 'scan.flag') '' -NoNewline
    $scanResult.Text = 'Reading the screen...'
  })
function Start-ScanCountdown {
  if ($NoWatcher) { $scanResult.Text = 'The watcher is off (-NoWatcher); nothing can read the screen.'; return }
  $script:scanCount = 3; $scanNow.Enabled = $false; $scanNow.Text = 'Scanning in 3 s...'; $scanTimer.Start()
}
function Update-ScanResult {
  $s = Read-Status
  $m = if ($s -and $s.hauling -and $s.hauling.message) { $s.hauling.message } else { $null }
  if ($m -and $scanResult.Text -ne "Last: $($m.text)" -and $m.text -notmatch '^Stop \d') { $scanResult.Text = "Last: $($m.text)" }
}
function Get-HaulButtons { $h = ConvertTo-Hash (Read-Settings).haulingButtons; if (-not $h) { $h = [ordered]@{} }; foreach ($d in 'mfd-l', 'mfd-r') { if (-not $h[$d]) { $h[$d] = [ordered]@{} } }; $h }
function Set-HaulButton($dev, $action, $token) {
  $h = Get-HaulButtons
  if ($token) { foreach ($k in @($h[$dev].Keys)) { if ($h[$dev][$k] -eq $token) { $h[$dev].Remove($k) } }; $h[$dev][$action] = $token } else { $h[$dev].Remove($action) }
  Save-Setting 'haulingButtons' $h; Update-AssignButtons
}
function Update-AssignButtons {
  $h = Get-HaulButtons; $s = Read-Status
  $boxes = @(foreach ($k in $script:assignButtons.Keys) { , @($k, $script:assignButtons[$k]) }) + @(foreach ($k in $script:toggleCopies.Keys) { , @($k, $script:toggleCopies[$k]) })
  foreach ($box in $boxes) {
    $k = $box[0]; $b = $box[1]; $dev = $b.Tag.Dev; $t = $h[$dev][$b.Tag.Action]
    if ($script:assigning -and $script:assigning.Key -eq $k) { $b.Text = 'Press an MFD button... (click to cancel)'; $b.BackColor = [System.Drawing.Color]::FromArgb(255, 236, 160); continue }
    $spot = if ($t -and $s -and $s.buttonSpots -and $s.buttonSpots.$dev) { $s.buttonSpots.$dev.$t } else { $null }
    $bound = $t -and $s -and $s.boundButtons -and (@($s.boundButtons.$dev) -contains $t)
    $b.Text = if ($t) { "$t" + $(if ($spot) { " ($spot)" } else { '' }) + $(if ($bound) { ' - bound in game!' } else { '' }) } else { 'Not set (click to assign)' }
    $b.BackColor = if ($bound) { [System.Drawing.Color]::FromArgb(255, 214, 190) } else { [System.Drawing.SystemColors]::Control }
    $b.UseVisualStyleBackColor = -not $bound
  }
}
function Start-Assign($dev, $action) {
  $key = "$dev|$action"
  if ($script:assigning -and $script:assigning.Key -eq $key) { $script:assigning = $null; Remove-Item $assignFile -ErrorAction SilentlyContinue; Update-AssignButtons; return }
  $script:assigning = @{ Key = $key; Dev = $dev; Action = $action; Until = (Get-Date).AddSeconds(30) }
  Write-Json $assignFile ([ordered]@{ dev = $dev; action = $action })
  Update-AssignButtons
}
function Test-Assign {
  if (-not $script:assigning) { return }
  $a = Read-Json $assignFile
  if ($a -and $a['button'] -and $a['dev'] -eq $script:assigning.Dev) {
    $x = $script:assigning; $script:assigning = $null; Remove-Item $assignFile -ErrorAction SilentlyContinue
    Set-HaulButton $x.Dev $x.Action $a['button']
  } elseif ((Get-Date) -gt $script:assigning.Until -or -not (Test-Path $assignFile)) {
    $script:assigning = $null; Remove-Item $assignFile -ErrorAction SilentlyContinue; Update-AssignButtons
  }
}
Remove-Item $assignFile -ErrorAction SilentlyContinue

# Ship pages: the MFD button of each page, and how the pages behave.
$shipTab = New-Object System.Windows.Forms.TabPage('Ship pages'); $shipTab.AutoScroll = $true
$deviceTabs.TabPages.Insert(1, $shipTab)
$y = 10
$shipTab.Controls.Add((New-Label 'Page' 10 $y 190)); $shipTab.Controls.Add((New-Label 'MFD-L' 210 $y 200)); $shipTab.Controls.Add((New-Label 'MFD-R' 480 $y 200)); $y += 28
$shipActions = [ordered]@{ 'show:chart' = 'Button chart (both MFDs)'; toggle = 'Show / hide hauling (both)' }
foreach ($k in $shipPages.Keys) { $shipActions["show:$k"] = $shipPages[$k] }
$shipActions['pageNext'] = 'Next page'; $shipActions['pagePrev'] = 'Previous page'

foreach ($a in $shipActions.Keys) {
  if ($a -eq 'toggle') { $kept = @{}; foreach ($d in $devOf.Values) { $kept[$d] = $script:assignButtons["$d|toggle"] } }
  Add-AssignRow $shipTab $a $shipActions[$a] $y; $y += 32
  # Show / hide hauling is on the Hauling tab too: both buttons show the same assignment.
  if ($a -eq 'toggle') { foreach ($d in $devOf.Values) { $script:toggleCopies["$d|toggle"] = $script:assignButtons["$d|toggle"]; $script:assignButtons["$d|toggle"] = $kept[$d] } }
}
$suggest = New-Object System.Windows.Forms.Button; $suggest.Text = 'Use suggested buttons'; $suggest.SetBounds(750, 38, 170, 28); $suggest.Font = $uiFont
$suggest.Add_Click({ Set-SuggestedButtons }); $shipTab.Controls.Add($suggest)
$picTip.SetToolTip($suggest, 'Puts pages on the top row of each MFD. Buttons already used here or bound in the game are left alone.')
$suggestNote = New-Label '' 750 70 180; $suggestNote.Height = 90; $suggestNote.TextAlign = 'TopLeft'; $shipTab.Controls.Add($suggestNote)
function Set-SuggestedButtons {
  $s = Read-Status
  if (-not $s -or -not $s.buttonSpots) { $suggestNote.Text = 'Waiting for the first update. Try again in a moment.'; return }
  $want = @{ 'mfd-l' = [ordered]@{ 'Top 1' = 'show:chart'; 'Top 2' = 'show:ship'; 'Top 3' = 'show:nav'; 'Top 4' = 'show:combat'; 'Top 5' = 'show:systems' }
    'mfd-r' = [ordered]@{ 'Top 1' = 'toggle'; 'Top 3' = 'show:pilot'; 'Top 4' = 'show:mission'; 'Top 5' = 'show:server' } }
  $h = Get-HaulButtons; $set = 0; $skipped = 0
  foreach ($dev in 'mfd-l', 'mfd-r') {
    foreach ($spot in $want[$dev].Keys) {
      $action = $want[$dev][$spot]; if ($h[$dev][$action]) { continue }
      $token = $s.buttonSpots.$dev.PSObject.Properties | Where-Object Value -eq $spot | Select-Object -First 1 -ExpandProperty Name
      if (-not $token -or @($s.boundButtons.$dev) -contains $token -or @($h[$dev].Values) -contains $token) { $skipped++; continue }
      $h[$dev][$action] = $token; $set++
    }
  }
  Save-Setting 'haulingButtons' $h; Update-AssignButtons
  $suggestNote.Text = "$set buttons set." + $(if ($skipped) { " $skipped left out: that button is in use or not marked in the viewer." })
}

$y += 10
function Add-Choice($text, $y, $names, $keys, $current, $onChange) {
  $shipTab.Controls.Add((New-Label $text 10 $y 300))
  $c = New-Object System.Windows.Forms.ComboBox; $c.SetBounds(316, $y, 220, 24); $c.Font = $uiFont; $c.DropDownStyle = 'DropDownList'
  [void]$c.Items.AddRange($names); $c.SelectedIndex = [Math]::Max(0, [Array]::IndexOf($keys, $current))
  $c.Tag = @{ Keys = $keys; Save = $onChange }
  $c.Add_SelectedIndexChanged({ param($sender) & $sender.Tag.Save $sender.Tag.Keys[$sender.SelectedIndex] })
  $shipTab.Controls.Add($c); $c
}
$saved = Read-Settings
$modeKeys = @('mfd-l', 'mfd-r', 'both', 'off')
$null = Add-Choice 'NAV / SCM mode changes the page on:' $y @('MFD-L', 'MFD-R', 'Both MFDs', 'Neither (off)') $modeKeys ([string]$saved.modePages) { param($k) Save-Setting 'modePages' $k }; $y += 32
$startKeys = @('', 'chart') + @($shipPages.Keys); $startNames = @('What it showed last', 'Button chart') + @($shipPages.Values | ForEach-Object { "$_ page" })
$null = Add-Choice 'MFD-L starts with:' $y $startNames $startKeys ([string]$saved.startPages.'mfd-l') { param($k) Save-StartPage 'mfd-l' $k }; $y += 32
$null = Add-Choice 'MFD-R starts with:' $y $startNames $startKeys ([string]$saved.startPages.'mfd-r') { param($k) Save-StartPage 'mfd-r' $k }; $y += 32
function Save-StartPage($dev, $key) { $h = ConvertTo-Hash (Read-Settings).startPages; if (-not $h) { $h = [ordered]@{} }; $h[$dev] = $key; Save-Setting 'startPages' $h }
# The game sends the shield faces as numbers only. Each side of the square picks its face; two sides swap when they clash.
$sides = 'front', 'rear', 'left', 'right'
function Get-ShieldOrder { $o = @((Read-Settings).shieldOrder); if ($o.Count -eq 4 -and -not @($sides | Where-Object { $o -notcontains $_ }).Count) { $o } else { $sides } }
$script:shieldCombos = @{}; $script:fillingShield = $false
$shipTab.Controls.Add((New-Label 'Shield square, face number on each side:' 10 $y 300)); $x = 316
foreach ($side in $sides) {
  $shipTab.Controls.Add((New-Label ((Get-Culture).TextInfo.ToTitleCase($side)) $x $y 40))
  $c = New-Object System.Windows.Forms.ComboBox; $c.SetBounds(($x + 42), $y, 44, 24); $c.Font = $uiFont; $c.DropDownStyle = 'DropDownList'; $c.Tag = $side
  [void]$c.Items.AddRange(@('1', '2', '3', '4'))
  $c.Add_SelectedIndexChanged({ param($sender)
      if ($script:fillingShield) { return }
      $o = [string[]]@(Get-ShieldOrder); $to = $sender.SelectedIndex; $from = [Array]::IndexOf($o, [string]$sender.Tag)
      $o[$from] = $o[$to]; $o[$to] = [string]$sender.Tag; Save-Setting 'shieldOrder' $o; Show-ShieldOrder })
  $script:shieldCombos[$side] = $c; $shipTab.Controls.Add($c); $x += 100
}
function Show-ShieldOrder { $o = @(Get-ShieldOrder); $script:fillingShield = $true; foreach ($s in $sides) { $script:shieldCombos[$s].SelectedIndex = [Array]::IndexOf($o, $s) }; $script:fillingShield = $false }
Show-ShieldOrder; $y += 36
$shipNote = New-Label 'Click a box, then press the MFD button you want. A button that is also bound in your game profile acts in the game too. NAV mode shows Navigation and SCM mode shows Combat, but not while the MFD shows hauling. Turn on Game Telemetry in the game options to get ship data.' 10 $y 900
$shipNote.Height = 40; $shipNote.TextAlign = 'TopLeft'; $shipTab.Controls.Add($shipNote); $y += 44
$shipState = New-Label '' 10 $y 900; $shipTab.Controls.Add($shipState)

# FoxVox: spoken ship status, alerts and the automatic helmet (tools\foxvox). Started with the Star Citizen library when this
# window starts. A FoxVox that is already open is left as it is, whatever library it has. It stays open when this window closes.
$foxDir = Join-Path $app 'data\foxvox'; $script:foxError = ''; $script:foxNote = ''
function Get-FoxVoxExe {
  foreach ($k in 'HKCU:\Software\Classes\FoxVox.Library\shell\open\command', 'HKLM:\Software\Classes\FoxVox.Library\shell\open\command') {
    $c = (Get-ItemProperty $k -ErrorAction SilentlyContinue).'(default)'
    if ($c -match '^"([^"]+\.exe)"' -and (Test-Path -LiteralPath $Matches[1])) { return $Matches[1] }
  }
  $f = Join-Path $env:ProgramFiles 'FoxVox\FoxVox.exe'; if (Test-Path -LiteralPath $f) { $f }
}
function Test-FoxVoxOn { $v = (Read-Settings).foxvox; $null -eq $v -or [bool]$v }
function Initialize-FoxVox {
  $node = Join-Path $app 'runtime\node.exe'; if (-not (Test-Path $node)) { $node = 'node.exe' }
  $r = & $node (Join-Path $app 'tools\foxvox\foxvox.mjs') --prepare | ConvertFrom-Json
  if (-not $r -or -not (Test-Path -LiteralPath (Join-Path $foxDir 'Star Citizen.fvx'))) { throw 'The Star Citizen library could not be written.' }
  $script:foxNote = if (@($r.waiting).Count) { ' New FoxVox plugins are waiting: close FoxVox and start it again.' } else { '' }
}
function Start-FoxVox {
  $script:foxError = ''
  try {
    $exe = Get-FoxVoxExe; if (-not $exe) { return }
    Initialize-FoxVox
    if (@(Get-Process FoxVox -ErrorAction SilentlyContinue).Count) { return }
    Start-Process $exe -ArgumentList ('"' + (Join-Path $foxDir 'Star Citizen.fvx') + '"') -WorkingDirectory $foxDir
  } catch { $script:foxError = $_.Exception.Message }
}
function Get-FoxVoxText {
  if ($script:foxError) { return "FoxVox could not be started: $($script:foxError)" }
  $p = @(Get-Process FoxVox -ErrorAction SilentlyContinue)[0]
  if (-not $p) { if (Get-FoxVoxExe) { return 'FoxVox is not running.' } else { return 'FoxVox is not installed on this computer.' } }
  $lib = if ($p.MainWindowTitle -match ' - (.+)$') { $Matches[1] } else { '' }
  if (-not $lib) { "FoxVox is running.$($script:foxNote)" }
  elseif ($lib -like 'Star Citizen*') { "FoxVox is running with the library $lib.$($script:foxNote)" }
  else { "FoxVox is running with another library: $lib. Close it and click Start FoxVox to use the Star Citizen one." }
}
$foxTab = New-Object System.Windows.Forms.TabPage('FoxVox'); $foxTab.AutoScroll = $true; $deviceTabs.TabPages.Insert(2, $foxTab)
$foxCheck = New-Object System.Windows.Forms.CheckBox; $foxCheck.Text = 'Start FoxVox with the Star Citizen library when MFD charts starts'; $foxCheck.SetBounds(10, 12, 600, 26); $foxCheck.Font = $uiFont
$foxCheck.Checked = Test-FoxVoxOn; $foxCheck.Add_CheckedChanged({ Save-Setting 'foxvox' $foxCheck.Checked }); $foxTab.Controls.Add($foxCheck)
$foxState = New-Label '' 10 44 900; $foxTab.Controls.Add($foxState)
$x = 10
foreach ($b in @(
    @('Start FoxVox', { Start-FoxVox }),
    @('Push-to-talk button...', { Open-FoxFile 'ptt.txt' }),
    @('Alert levels...', { Open-FoxFile 'alert-levels.txt' }))) {
  $btn = New-Object System.Windows.Forms.Button; $btn.Text = $b[0]; $btn.SetBounds($x, 78, 180, 30); $btn.Font = $uiFont; $btn.Add_Click($b[1]); $foxTab.Controls.Add($btn); $x += 190
}
function Open-FoxFile($name) { try { Initialize-FoxVox; Start-Process notepad.exe ('"' + (Join-Path $foxDir $name) + '"') } catch { $script:foxError = $_.Exception.Message } }
$foxHelp = New-Label ("FoxVox warns you out loud about hits, low shields, hull, fuel and boost, low health and oxygen, hunger and thirst, and a missing helmet, tells you when the shields are full again, and answers voice commands:`n`n" +
  "fuel status, shield status, hull status, ship status, weapon status, countermeasure status, quantum status, gear status, mode status, health status, elevator status, where am I, stop talking, sound check, alerts on, alerts off`n`n" +
  "In air you can't breathe it presses Left Alt + H to put on a helmet that hangs on your suit. Restart FoxVox after changing the push-to-talk button or the alert levels.") 10 122 900
$foxHelp.Height = 170; $foxHelp.TextAlign = 'TopLeft'; $foxTab.Controls.Add($foxHelp)

# Preview: both MFDs' hauling pages as the watcher rendered them.
$previewGrid = New-Object System.Windows.Forms.TableLayoutPanel; $previewGrid.Dock = 'Fill'; $previewGrid.ColumnCount = 2; $previewGrid.RowCount = 1
[void]$previewGrid.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle('Percent', 50))); [void]$previewGrid.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle('Percent', 50)))
$previewPage.Controls.Add($previewGrid)
$script:haulPreviews = foreach ($r in 'L', 'R') {
  $pic = New-Object System.Windows.Forms.PictureBox; $pic.Dock = 'Fill'; $pic.SizeMode = 'Zoom'; $pic.BackColor = 'Black'
  $msg = New-Object System.Windows.Forms.Label; $msg.Text = "Waiting for the $($roles[$r].Name) hauling page..."; $msg.Dock = 'Fill'; $msg.TextAlign = 'MiddleCenter'
  $cell = New-Object System.Windows.Forms.Panel; $cell.Dock = 'Fill'; $cell.Controls.Add($msg); $cell.Controls.Add($pic); $previewGrid.Controls.Add($cell)
  @{ Entry = @{ Pic = $pic; Msg = $msg; Stamp = $null }; Png = (Join-Path $out "hauling-$($r.ToLower()).png") }
}
function Update-HaulingUi {
  Update-ShipList; Update-Hauling
  if (-not (@($script:showCombos.Values) | Where-Object DroppedDown)) {
    $script:fillingHaul = $true
    try { foreach ($r in 'L', 'R') { $i = [Array]::IndexOf($showKeys, (Get-ShownPage $r)); if ($script:showCombos[$r].SelectedIndex -ne $i) { $script:showCombos[$r].SelectedIndex = $i } } } finally { $script:fillingHaul = $false }
  }
  if (-not $script:assigning) { Update-AssignButtons }
  Update-ScanResult
  $s = Read-Status
  $text = if ($s -and $s.ship) { if ($s.ship.error) { "Ship pages: $($s.ship.error)" } else { "Ship page in the browser: http://127.0.0.1:$($s.ship.port)" } } else { '' }
  if ($shipState.Text -ne $text) { $shipState.Text = $text }
  $text = Get-FoxVoxText; if ($foxState.Text -ne $text) { $foxState.Text = $text }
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
$imageTimer.Interval = 200
$imageTimer.Add_Tick({
    if ($script:quitting) { return }
    foreach ($r in @($script:forms.Keys)) { Update-Image $script:forms[$r] (Get-RolePng $r) }
    foreach ($d in $script:devicePages) { Update-Image $d.Chart $d.Png }
    foreach ($h in $script:haulPreviews) { Update-Image $h.Entry $h.Png }
    Test-Assign
  })
$imageTimer.Start()
if (-not $firstStart -and (Test-StartMinimized)) { $control.WindowState = 'Minimized' }
$control.Show()
if (Test-FoxVoxOn) { Start-FoxVox }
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
