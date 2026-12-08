<#
  Image clean-up before OCR (used for the Anhui admission-table images; see extract-admissions-img.mjs).
  Deterministic; the original file is only read. Keeps dark print only (drops the light-blue diagonal
  watermark), erases table rules (vertical runs first, then horizontal), then upscales by -Scale.
  The *.ocr-zh.json / *.ocr-en.json coordinates refer to this cleaned image.
  Usage: powershell -File deploy/ocr-clean-image.ps1 <image> <out.png> [-Scale 2] [-Dark 120]
  (Comments are ASCII on purpose: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.)
#>
param([string]$In, [string]$Out, [double]$Scale = 2, [int]$Dark = 120)
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class Cleaner {
  public static Bitmap Clean(Bitmap src, int dark, double scale) {
    int w = src.Width, h = src.Height; var rect = new Rectangle(0, 0, w, h);
    var bmp = src.Clone(rect, PixelFormat.Format24bppRgb);
    var d = bmp.LockBits(rect, ImageLockMode.ReadWrite, bmp.PixelFormat);
    int stride = d.Stride; var buf = new byte[stride * h]; Marshal.Copy(d.Scan0, buf, 0, buf.Length);
    var ink = new bool[w * h];
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { int i = y * stride + x * 3; ink[y * w + x] = buf[i + 2] < dark && buf[i + 1] < dark && buf[i] < dark + 40; }
    for (int x = 0; x < w; x++) { int run = 0; for (int y = 0; y <= h; y++) { if (y < h && ink[y * w + x]) run++; else { if (run >= 14) for (int k = y - run; k < y; k++) ink[k * w + x] = false; run = 0; } } }
    for (int y = 0; y < h; y++) { int run = 0; for (int x = 0; x <= w; x++) { if (x < w && ink[y * w + x]) run++; else { if (run >= 60) for (int k = x - run; k < x; k++) ink[y * w + k] = false; run = 0; } } }
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { int i = y * stride + x * 3; byte v = ink[y * w + x] ? (byte)0 : (byte)255; buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; }
    Marshal.Copy(buf, 0, d.Scan0, buf.Length); bmp.UnlockBits(d);
    int bw = (int)Math.Round(w * scale), bh = (int)Math.Round(h * scale); var big = new Bitmap(bw, bh); using (var g = Graphics.FromImage(big)) { g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic; g.DrawImage(bmp, 0, 0, bw, bh); }
    return big;
  }
}
"@
$src = [System.Drawing.Bitmap]::FromFile($In)
$big = [Cleaner]::Clean($src, $Dark, $Scale)
$big.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
"cleaned -> $Out"
