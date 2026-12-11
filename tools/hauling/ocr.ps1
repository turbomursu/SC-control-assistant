# Reads the screen Star Citizen is on (or an image file) with Windows' built-in OCR and prints the text lines as JSON:
# [{ "text": "...", "x": .., "y": .., "w": .., "h": .. }] in screen pixels. Used by the hauling planner's mobiGlas scan.
# Read-only: it takes a screenshot and nothing else. The image is enlarged first, which makes the small mobiGlas font
# readable (2.5x of a 1920x1080 screen reads it almost perfectly).
param([string]$Image, [double]$Scale = 2.5)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) # not the console code page, where '•' becomes a control character
Add-Type -AssemblyName System.Drawing, System.Windows.Forms, System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }

if ($Image) { $src = [System.Drawing.Image]::FromFile($Image) }
else {
  $game = Get-Process StarCitizen -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1
  $screen = if ($game) { [System.Windows.Forms.Screen]::FromHandle($game.MainWindowHandle) } else { [System.Windows.Forms.Screen]::PrimaryScreen }
  $b = $screen.Bounds
  $src = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
  $g = [System.Drawing.Graphics]::FromImage($src); $g.CopyFromScreen($b.X, $b.Y, 0, 0, $src.Size); $g.Dispose()
}
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { throw 'Windows OCR is not available for your display language. Add English in Windows language settings.' }
$Scale = [Math]::Min($Scale, ([Windows.Media.Ocr.OcrEngine]::MaxImageDimension - 1) / [Math]::Max($src.Width, $src.Height))
$w = [int]($src.Width * $Scale); $h = [int]($src.Height * $Scale)
$big = New-Object System.Drawing.Bitmap($w, $h); $g = [System.Drawing.Graphics]::FromImage($big)
$g.InterpolationMode = 'HighQualityBicubic'; $g.DrawImage($src, 0, 0, $w, $h); $g.Dispose(); $src.Dispose()
$ms = New-Object System.IO.MemoryStream; $big.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $big.Dispose()
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync([System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms))) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$lines = foreach ($line in $result.Lines) {
  $r = $line.Words | ForEach-Object BoundingRect
  $x = ($r | Measure-Object X -Minimum).Minimum; $y = ($r | Measure-Object Y -Minimum).Minimum
  $x2 = ($r | ForEach-Object { $_.X + $_.Width } | Measure-Object -Maximum).Maximum; $y2 = ($r | ForEach-Object { $_.Y + $_.Height } | Measure-Object -Maximum).Maximum
  [pscustomobject]@{ text = ($line.Text -replace '[\x00-\x1F\x7F]', ''); x = [int]($x / $Scale); y = [int]($y / $Scale); w = [int](($x2 - $x) / $Scale); h = [int](($y2 - $y) / $Scale) }
}
ConvertTo-Json -InputObject @($lines) -Compress
