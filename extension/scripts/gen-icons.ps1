# Generates real PNG icons 16/48/128: monogram "T" in accent #e8590c on background #fafaf9.
# System.Drawing (Windows-only) — no node_modules needed.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot '..\public\icons'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$bg = [System.Drawing.Color]::FromArgb(250, 250, 249)   # #fafaf9
$accent = [System.Drawing.Color]::FromArgb(232, 89, 12)  # #e8590c

foreach ($sizeRaw in 16, 48, 128) {
  $size = [double]$sizeRaw
  $bmp = New-Object System.Drawing.Bitmap($sizeRaw, $sizeRaw)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAlias'

  $g.Clear($bg)

  $fontSize = $size * 0.62
  $font = New-Object System.Drawing.Font('Segoe UI', $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object System.Drawing.StringFormat
  $sf.Alignment = 'Center'
  $sf.LineAlignment = 'Center'

  # light rounded frame, same look as the app icon
  $pad = $size * 0.04
  $w = $size - (2 * $pad)
  $h = $size - (2 * $pad)
  $rect = New-Object System.Drawing.RectangleF($pad, $pad, $w, $h)
  $radius = $size * 0.18
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $radius * 2
  $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
  $path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
  $path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
  $path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  $brush = New-Object System.Drawing.SolidBrush($accent)
  $g.FillPath($brush, $path)

  $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $centerRect = New-Object System.Drawing.RectangleF(0, 0, $sizeRaw, $sizeRaw)
  $g.DrawString('T', $font, $white, $centerRect, $sf)

  $file = Join-Path $outDir "icon$sizeRaw.png"
  $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); $font.Dispose(); $path.Dispose(); $brush.Dispose(); $white.Dispose(); $sf.Dispose()
  Write-Host "wrote $file"
}