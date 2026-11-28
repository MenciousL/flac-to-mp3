Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$size = 256
$bmp = [System.Drawing.Bitmap]::new($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.Clear([System.Drawing.Color]::Transparent)

# 圆角矩形背景（B站粉）
$rect = [System.Drawing.Rectangle]::new(6, 6, 244, 244)
$path = [System.Drawing.Drawing2D.GraphicsPath]::new()
$r = 60
$path.AddArc($rect.X, $rect.Y, $r, $r, 180, 90)
$path.AddArc($rect.Right - $r, $rect.Y, $r, $r, 270, 90)
$path.AddArc($rect.Right - $r, $rect.Bottom - $r, $r, $r, 0, 90)
$path.AddArc($rect.X, $rect.Bottom - $r, $r, $r, 90, 90)
$path.CloseFigure()

$pink = [System.Drawing.Color]::FromArgb(255, 251, 114, 153)
$brush = [System.Drawing.SolidBrush]::new($pink)
$g.FillPath($brush, $path)
$brush.Dispose()

# 白色圆
$white = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)
$g.FillEllipse($white, 54, 54, 148, 148)
$white.Dispose()

# 粉色音符（♪）
$musicBrush = [System.Drawing.SolidBrush]::new($pink)
$font = [System.Drawing.Font]::new('Segoe UI Symbol', [float]100, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$fmt = [System.Drawing.StringFormat]::new()
$fmt.Alignment = [System.Drawing.StringAlignment]::Center
$fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
$rf = [System.Drawing.RectangleF]::new([float]54, [float]56, [float]148, [float]148)
$g.DrawString([string][char]0x266B, $font, $musicBrush, $rf, $fmt)
$g.Dispose()

$outDir = Join-Path $PSScriptRoot '..\release\icons'
New-Item -ItemType Directory -Path $outDir -Force | Out-Null

foreach ($s in @(256, 128, 64, 48, 32, 16)) {
  if ($s -eq 256) {
    $bmp.Save("$outDir\icon-256.png", [System.Drawing.Imaging.ImageFormat]::Png)
  } else {
    $b = [System.Drawing.Bitmap]::new($s, $s)
    $gg = [System.Drawing.Graphics]::FromImage($b)
    $gg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $gg.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $gg.DrawImage($bmp, 0, 0, $s, $s)
    $gg.Dispose()
    $b.Save("$outDir\icon-$s.png", [System.Drawing.Imaging.ImageFormat]::Png)
    $b.Dispose()
  }
}
$bmp.Dispose()

Get-ChildItem $outDir -Filter *.png | ForEach-Object { "$($_.Name) = $($_.Length) bytes" }
