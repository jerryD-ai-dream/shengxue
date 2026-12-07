<#
  Pixel reading for digit cells of scanned tables (second, non-OCR method; see extract-admissions-ocr.mjs).
  Renders each needed PDF page in memory (the original file is never modified), crops the given cells,
  keeps grey/black print (the pink watermark is dropped), drops table rules, splits the cell into glyphs
  (column runs, joined while narrower than one digit; if that does not give the expected count n, equal
  slots at the fixed digit pitch), widens each glyph over its faint ink and writes it as a 10x14 grid of
  graded darkness (faintly printed strokes still count).

  Usage: powershell -File deploy/ocr-cell-glyphs.ps1 <pdf> <cells.json> <out.json> [-Scale 2]
  cells.json: [{ id, page, y0, y1, x0, x1, n }]  (fractions of page height / width; n = expected digits)
  out.json:   [{ id, glyphs: [ { w, h, ink, grid: "0-9 digits, 140 chars" } ] }]
  (Comments are ASCII on purpose: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.)
#>
param(
  [Parameter(Mandatory = $true)][string]$PdfPath,
  [Parameter(Mandatory = $true)][string]$CellsPath,
  [Parameter(Mandatory = $true)][string]$OutputPath,
  [double]$Scale = 2
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$g = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Wait-Op($op, [Type]$t) { $k = $g.MakeGenericMethod($t).Invoke($null, @($op)); $k.Wait(-1) | Out-Null; $k.Result }
$a = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class CellGlyphs {
  // Returns one line per cell: glyphs separated by ';', each glyph "w,h,ink,grid".
  public static string[] Read(Bitmap bmp, double[] boxes, int[] counts) {
    var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
    var data = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
    var bytes = new byte[data.Stride * bmp.Height];
    Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
    int stride = data.Stride;
    bmp.UnlockBits(data);
    int n = boxes.Length / 4;
    var outp = new string[n];
    for (int c = 0; c < n; c++) {
      int x0 = (int)(boxes[c * 4] * bmp.Width), x1 = (int)(boxes[c * 4 + 1] * bmp.Width);
      int y0 = (int)(boxes[c * 4 + 2] * bmp.Height), y1 = (int)(boxes[c * 4 + 3] * bmp.Height);
      x0 = Math.Max(0, x0); y0 = Math.Max(0, y0); x1 = Math.Min(bmp.Width - 1, x1); y1 = Math.Min(bmp.Height - 1, y1);
      int W = x1 - x0, H = y1 - y0;
      if (W <= 2 || H <= 2) { outp[c] = ""; continue; }
      var dark = new bool[W, H];
      var dk = new double[W, H];
      for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
        int i = (y + y0) * stride + (x + x0) * 3;
        int b = bytes[i], gg = bytes[i + 1], r = bytes[i + 2];
        // print pixels: darker than 170 in every channel and not reddish (the watermark is pink/red);
        // thin horizontal strokes of the scanned digits are only mid-grey, a stricter cut splits "0" into two strokes.
        // dk = graded darkness (0 at 205, 1 at 95 and darker): some digits are printed faintly (the diagonal and
        // bar of "4" are only 170-200), so the glyph grid uses dk, not the on/off cut, or a faint "4" looks like "1".
        int mx = Math.Max(r, Math.Max(gg, b)), mn = Math.Min(gg, b);
        bool red = r - mn >= 50;
        dark[x, y] = mx < 170 && !red;
        dk[x, y] = red ? 0 : Math.Max(0, Math.Min(1, (205 - mx) / 110.0));
      }
      // drop table rules: columns / rows that are dark over most of the crop
      for (int x = 0; x < W; x++) { int k = 0; for (int y = 0; y < H; y++) if (dark[x, y]) k++; if (k > H * 0.7) for (int y = 0; y < H; y++) { dark[x, y] = false; dk[x, y] = 0; } }
      for (int y = 0; y < H; y++) { int k = 0; for (int x = 0; x < W; x++) if (dark[x, y]) k++; if (k > W * 0.6) for (int x = 0; x < W; x++) { dark[x, y] = false; dk[x, y] = 0; } }
      var cols = new int[W];
      for (int x = 0; x < W; x++) for (int y = 0; y < H; y++) if (dark[x, y]) cols[x]++;
      // 1) column runs of ink -> pieces; 2) drop specks (shorter than half the tallest piece);
      // 3) a scanned digit can fall apart into strokes (the faint top/bottom of "0"), so repeatedly join the two
      //    neighbouring pieces with the smallest gap while the joined piece stays narrower than 0.75 x glyph height
      //    (one digit is about 0.6 x its height wide; two digits together are well over 1 x)
      var segs = new List<int[]>(); // s, e, top, bot, ink
      int s = -1;
      for (int x = 0; x <= W; x++) {
        bool on = x < W && cols[x] > 0;
        if (on && s < 0) s = x;
        if (!on && s >= 0) {
          int e = x - 1, top = H, bot = -1, ink = 0;
          for (int xx = s; xx <= e; xx++) for (int y = 0; y < H; y++) if (dark[xx, y]) { ink++; if (y < top) top = y; if (y > bot) bot = y; }
          // pieces 1-2 px wide are leftovers of a table rule or a scan line, not part of a digit
          if (ink >= 6 && bot - top >= 4 && e - s >= 2) segs.Add(new int[] { s, e, top, bot, ink });
          s = -1;
        }
      }
      int hmax = 0; foreach (var g in segs) hmax = Math.Max(hmax, g[3] - g[2] + 1);
      var raw = new List<int[]>(); foreach (var g in segs) raw.Add((int[])g.Clone());
      double maxW = hmax * 0.75;
      while (true) {
        int best = -1, bestGap = int.MaxValue;
        for (int i = 0; i + 1 < segs.Count; i++) { int gap = segs[i + 1][0] - segs[i][1]; if (segs[i + 1][1] - segs[i][0] + 1 <= maxW && gap < bestGap) { best = i; bestGap = gap; } }
        if (best < 0) break;
        var a = segs[best]; var bb = segs[best + 1];
        segs[best] = new int[] { a[0], bb[1], Math.Min(a[2], bb[2]), Math.Max(a[3], bb[3]), a[4] + bb[4] };
        segs.RemoveAt(best + 1);
      }
      // specks are dropped only now: a faint stroke can fall apart into short pieces that belong to a digit
      segs.RemoveAll(g => g[3] - g[2] + 1 < hmax * 0.5);
      // 3b) when the expected digit count is known and joining did not give it (inside "600" the gap within a "0"
      //     is as wide as the gap between digits), use the fixed digit pitch instead: cut the inked span into
      //     n equal slots and give every piece to the slot holding its centre. Used only if every slot gets ink.
      int want = counts != null && c < counts.Length ? counts[c] : 0;
      if (want > 0 && segs.Count != want && raw.Count >= want) {
        int minx = int.MaxValue, maxx = -1; foreach (var g in raw) { minx = Math.Min(minx, g[0]); maxx = Math.Max(maxx, g[1]); }
        double pitch = (maxx - minx + 1) / (double)want;
        var slots = new int[want][];
        foreach (var g in raw) {
          int k = Math.Max(0, Math.Min(want - 1, (int)(((g[0] + g[1]) / 2.0 - minx) / pitch)));
          slots[k] = slots[k] == null ? (int[])g.Clone() : new int[] { Math.Min(slots[k][0], g[0]), Math.Max(slots[k][1], g[1]), Math.Min(slots[k][2], g[2]), Math.Max(slots[k][3], g[3]), slots[k][4] + g[4] };
        }
        bool ok = true; foreach (var sl in slots) if (sl == null || sl[3] - sl[2] + 1 < hmax * 0.5 || sl[1] - sl[0] + 1 > maxW * 1.15) ok = false;
        if (ok) segs = new List<int[]>(slots);
      }
      // 4) widen each glyph over neighbouring faint ink (not past its neighbours, not wider than maxW)
      for (int i = 0; i < segs.Count; i++) {
        var g = segs[i];
        int lim0 = i > 0 ? segs[i - 1][1] + 1 : 0, lim1 = i + 1 < segs.Count ? segs[i + 1][0] - 1 : W - 1;
        Func<int, bool> faint = xx => { for (int y = g[2]; y <= g[3]; y++) if (dk[xx, y] > 0.05) return true; return false; };
        Func<int, int, bool> near = (xx, lim) => faint(xx) || (xx != lim && faint(xx + (xx > g[1] ? 1 : -1)));
        while (g[0] - 1 >= lim0 && g[1] - (g[0] - 1) + 1 <= maxW && near(g[0] - 1, lim0)) g[0]--;
        while (g[1] + 1 <= lim1 && (g[1] + 1) - g[0] + 1 <= maxW && near(g[1] + 1, lim1)) g[1]++;
      }
      var parts = new List<string>();
      foreach (var g in segs) {
        int gs = g[0], e = g[1], top = g[2], bot = g[3], ink = g[4];
        int gw = e - gs + 1, gh = bot - top + 1;
        var sb = new StringBuilder();
        for (int gy = 0; gy < 14; gy++) for (int gx = 0; gx < 10; gx++) {
          int ax = gs + gx * gw / 10, bx = gs + (gx + 1) * gw / 10, ay = top + gy * gh / 14, by = top + (gy + 1) * gh / 14;
          if (bx <= ax) bx = ax + 1; if (by <= ay) by = ay + 1;
          double k = 0; int t = 0;
          for (int xx = ax; xx < bx && xx <= e; xx++) for (int y = ay; y < by && y <= bot; y++) { t++; k += dk[xx, y]; }
          int v = t == 0 ? 0 : (int)Math.Round(9.0 * k / t);
          sb.Append((char)('0' + v));
        }
        parts.Add(gw + "," + gh + "," + ink + "," + sb.ToString());
      }
      outp[c] = string.Join(";", parts);
    }
    return outp;
  }
}
'@

$cells = Get-Content -Raw -Encoding UTF8 $CellsPath | ConvertFrom-Json
$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync((Resolve-Path $PdfPath).Path)) ([Windows.Storage.StorageFile])
$pdf = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$result = New-Object System.Collections.Generic.List[object]
foreach ($grp in ($cells | Group-Object page)) {
  $page = $pdf.GetPage([int]$grp.Name - 1)
  $opts = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
  $opts.DestinationWidth = [uint32]([math]::Min($page.Size.Width * $Scale, 9999))
  $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
  $t = $a.Invoke($null, @($page.RenderToStreamAsync($stream, $opts))); $t.Wait(-1) | Out-Null
  $bmp = [System.Drawing.Bitmap]::FromStream([System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream.GetInputStreamAt(0)))
  $list = @($grp.Group)
  $boxes = New-Object double[] ($list.Count * 4)
  for ($i = 0; $i -lt $list.Count; $i++) { $boxes[$i * 4] = $list[$i].x0; $boxes[$i * 4 + 1] = $list[$i].x1; $boxes[$i * 4 + 2] = $list[$i].y0; $boxes[$i * 4 + 3] = $list[$i].y1 }
  $counts = New-Object int[] ($list.Count)
  for ($i = 0; $i -lt $list.Count; $i++) { if ($list[$i].n) { $counts[$i] = [int]$list[$i].n } }
  $lines = [CellGlyphs]::Read($bmp, $boxes, $counts)
  $bmp.Dispose()
  for ($i = 0; $i -lt $list.Count; $i++) {
    $glyphs = @(); foreach ($part in ($lines[$i] -split ';' | Where-Object { $_ })) { $f = $part -split ','; $glyphs += [ordered]@{ w = [int]$f[0]; h = [int]$f[1]; ink = [int]$f[2]; grid = $f[3] } }
    $result.Add([ordered]@{ id = $list[$i].id; glyphs = $glyphs })
  }
}
[System.IO.File]::WriteAllText($OutputPath, (ConvertTo-Json -InputObject $result.ToArray() -Depth 6 -Compress), [System.Text.UTF8Encoding]::new($false))
Write-Output ("glyphs: {0} cells -> {1}" -f $result.Count, $OutputPath)
