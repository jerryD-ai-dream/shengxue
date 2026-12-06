# 用 .NET 自带的 zip 和 XML 读取 xlsx，把每个工作表逐格导出为 TSV（第二种、互相独立的读取方法，用于和 Node 读取结果逐格比对）。
# 用法：powershell -File deploy/xlsx-dump-dotnet.ps1 <xlsx> <输出目录> [-Peek]
param([string]$Xlsx, [string]$OutDir, [switch]$Peek)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path $Xlsx))
function Read-Entry($name) {
  $e = $zip.Entries | Where-Object { $_.FullName -eq $name } | Select-Object -First 1
  if (-not $e) { return $null }
  $sr = New-Object System.IO.StreamReader($e.Open(), [Text.Encoding]::UTF8)
  $x = New-Object System.Xml.XmlDocument; $x.PreserveWhitespace = $true; $x.LoadXml($sr.ReadToEnd()); $sr.Close(); return $x
}
$ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
$shared = @()
$ss = Read-Entry 'xl/sharedStrings.xml'
if ($ss) {
  $m = New-Object System.Xml.XmlNamespaceManager($ss.NameTable); $m.AddNamespace('s', $ns)
  # 只取正文 <t> 和富文本 <r><t>，不取拼音注音 <rPh>。
  $list = New-Object System.Collections.Generic.List[string]
  foreach ($si in $ss.SelectNodes('//s:si', $m)) { $list.Add((($si.SelectNodes('s:t | s:r/s:t', $m) | ForEach-Object { $_.InnerText }) -join '')) }
  $shared = $list.ToArray()
}
$wb = Read-Entry 'xl/workbook.xml'; $wm = New-Object System.Xml.XmlNamespaceManager($wb.NameTable); $wm.AddNamespace('s', $ns); $wm.AddNamespace('r', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')
$rels = Read-Entry 'xl/_rels/workbook.xml.rels'
$relMap = @{}; foreach ($r in $rels.DocumentElement.ChildNodes) { if ($r.Attributes) { $relMap[$r.GetAttribute('Id')] = $r.GetAttribute('Target') } }
function Col-Index($ref) { $letters = ($ref -replace '[0-9]', ''); $n = 0; foreach ($ch in $letters.ToCharArray()) { $n = $n * 26 + ([int][char]$ch - 64) }; return $n - 1 }
if (-not $Peek) { New-Item -ItemType Directory -Force $OutDir | Out-Null }
$sheetNo = 0
foreach ($sh in $wb.SelectNodes('//s:sheet', $wm)) {
  $sheetNo++
  $target = $relMap[$sh.GetAttribute('id', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')]
  $path = if ($target.StartsWith('/')) { $target.TrimStart('/') } else { 'xl/' + $target }
  $doc = Read-Entry $path; $m = New-Object System.Xml.XmlNamespaceManager($doc.NameTable); $m.AddNamespace('s', $ns)
  $lines = New-Object System.Collections.Generic.List[string]
  foreach ($row in $doc.SelectNodes('//s:sheetData/s:row', $m)) {
    $cells = @{}; $max = -1
    foreach ($c in $row.SelectNodes('s:c', $m)) {
      $i = Col-Index $c.GetAttribute('r'); $t = $c.GetAttribute('t'); $v = $c.SelectSingleNode('s:v', $m)
      if ($t -eq 's') { $val = $shared[[int]$v.InnerText] } elseif ($t -eq 'inlineStr') { $val = (($c.SelectNodes('s:is/s:t | s:is/s:r/s:t', $m) | ForEach-Object { $_.InnerText }) -join '') } elseif ($v) { $val = $v.InnerText } else { $val = '' }
      $cells[$i] = ($val -replace "[`t`r`n]", ' '); if ($i -gt $max) { $max = $i }
    }
    $vals = for ($k = 0; $k -le $max; $k++) { if ($cells.ContainsKey($k)) { $cells[$k] } else { '' } }
    $lines.Add("$($row.GetAttribute('r'))`t" + ($vals -join "`t"))
  }
  $merged = $doc.SelectNodes('//s:mergeCell', $m).Count
  if ($Peek) { "== sheet $sheetNo [$($sh.GetAttribute('name'))] rows=$($lines.Count) merged=$merged"; $lines | Select-Object -First 6; $lines | Select-Object -Last 2 }
  else { [IO.File]::WriteAllLines((Join-Path $OutDir "sheet$sheetNo.tsv"), $lines, (New-Object Text.UTF8Encoding $false)); "sheet $sheetNo [$($sh.GetAttribute('name'))] rows=$($lines.Count) merged=$merged" }
}
$zip.Dispose()
