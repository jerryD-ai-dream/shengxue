<#
  把图片或扫描版 PDF 交给 Windows 自带的 OCR（Windows.Media.Ocr），输出每个词的文字和位置（JSON），
  供 build-admission-refs.mjs 按行拼回表格。只读原件：PDF 用 Windows.Data.Pdf 渲染到内存，不改原文件。

  用法：powershell -File deploy/ocr-table.ps1 <图片或PDF> <输出.json> [-Scale 2] [-Lang zh-Hans-CN]
  输出：[{ page, width, height, words: [{ t, x, y, w, h }] }]
#>
param(
  [Parameter(Mandatory = $true)][string]$InputPath,
  [Parameter(Mandatory = $true)][string]$OutputPath,
  [double]$Scale = 2,
  [string]$Lang = 'zh-Hans-CN'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Wait-Op($op, [Type]$type) { $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Wait-Action($op) { $task = $asTaskAction.Invoke($null, @($op)); $task.Wait(-1) | Out-Null }

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($Lang))
if (-not $engine) { throw "没有 $Lang 的 OCR 语言包" }
$full = (Resolve-Path $InputPath).Path
$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($full)) ([Windows.Storage.StorageFile])

function Read-Bitmap($stream) {
  $decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  Wait-Op ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)) ([Windows.Graphics.Imaging.SoftwareBitmap])
}
function Read-Words($bitmap, $pageNo) {
  $result = Wait-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $words = foreach ($line in $result.Lines) { foreach ($w in $line.Words) { [ordered]@{ t = $w.Text; x = [math]::Round($w.BoundingRect.X, 1); y = [math]::Round($w.BoundingRect.Y, 1); w = [math]::Round($w.BoundingRect.Width, 1); h = [math]::Round($w.BoundingRect.Height, 1) } } }
  [ordered]@{ page = $pageNo; width = $bitmap.PixelWidth; height = $bitmap.PixelHeight; words = @($words) }
}

$pages = @()
if ($full -match '\.pdf$') {
  $pdf = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
  for ($i = 0; $i -lt $pdf.PageCount; $i++) {
    $page = $pdf.GetPage($i)
    $opts = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
    $opts.DestinationWidth = [uint32]([math]::Min($page.Size.Width * $Scale, 9999))
    $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
    Wait-Action ($page.RenderToStreamAsync($stream, $opts))
    $pages += Read-Words (Read-Bitmap $stream) ($i + 1)
  }
} else {
  $stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $pages += Read-Words (Read-Bitmap $stream) 1
}
$json = ConvertTo-Json -InputObject @($pages) -Depth 6 -Compress
[System.IO.File]::WriteAllText($OutputPath, $json, [System.Text.UTF8Encoding]::new($false))
Write-Output ("OCR 完成：{0} 页，{1} 个词 → {2}" -f $pages.Count, (($pages | ForEach-Object { $_.words.Count }) | Measure-Object -Sum).Sum, $OutputPath)
