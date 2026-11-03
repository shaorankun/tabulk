# Generates the real PNG icons 16/48/128 from the Tabulk mark: a group of tab rows, three
# left-aligned bars in ink #1c1f1d on the safety-yellow tile #f0c000. System.Drawing (Windows only), so
# no node_modules is needed.
#
# No font is used, on purpose. The previous version drew the letter "T" in Segoe UI Bold, which
# made the icon unreproducible (it depended on the font being installed) and left four blurred
# pixels at 16px. The geometry below is the same drawing as src/shared/Logo.tsx, and
# src/shared/Logo.test.tsx pins both.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot '..\public\icons'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$accent = [System.Drawing.Color]::FromArgb(240, 192, 0)    # #f0c000
$ink    = [System.Drawing.Color]::FromArgb(28, 31, 29)     # #1c1f1d

# The 24x24 viewBox from Logo.tsx: tile radius 5, bars at x=5 with height 4.2, radius 2.1,
# widths 14/11/7 and y 4.5/9.9/15.3 (4.5 of space above the first bar and below the last).
$bars = @(
  @{ x = 5;    y = 4.5;  w = 14 },
  @{ x = 5;    y = 9.9;  w = 11 },
  @{ x = 5;    y = 15.3; w = 7 }
)
$barH = 4.2
$tileRadius = 5

# At 16px a 4.2-unit bar is under 3px tall, so the gaps have to be rounded to whole pixels or the
# rows blur together. System.Drawing takes floats, so this is purely about where the edges land.
function New-RoundedRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $d = $r * 2
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc(($x + $w) - $d, $y, $d, $d, 270, 90)
  $p.AddArc(($x + $w) - $d, ($y + $h) - $d, $d, $d, 0, 90)
  $p.AddArc($x, ($y + $h) - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

foreach ($sizeRaw in 16, 48, 128) {
  $size = [single]$sizeRaw
  # One 24-unit unit, in pixels, for this size.
  $u = $size / 24

  $bmp = New-Object System.Drawing.Bitmap($sizeRaw, $sizeRaw)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.InterpolationMode = 'HighQualityBicubic'
  $g.PixelOffsetMode = 'HighQuality'
  $g.Clear([System.Drawing.Color]::Transparent)

  $tileBrush = New-Object System.Drawing.SolidBrush($accent)
  $tilePath = New-RoundedRect 0 0 $size $size ($tileRadius * $u)
  $g.FillPath($tileBrush, $tilePath)

  $barBrush = New-Object System.Drawing.SolidBrush($ink)
  foreach ($b in $bars) {
    $barPath = New-RoundedRect ($b.x * $u) ($b.y * $u) ($b.w * $u) ($barH * $u) (2.1 * $u)
    $g.FillPath($barBrush, $barPath)
  }

  $out = Join-Path $outDir "icon$sizeRaw.png"
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
  Write-Host "wrote $out"
}
