# Second, independent reader for official admission xls/xlsx files: Excel itself (COM) reads the
# workbook and every cell value is written to UTF-8 JSON  { "sheets": [ { "name": "...", "rows": [[...], ...] } ] }.
# It shares no code with the SheetJS parse used by extract-admissions-*.mjs (method A).
# Numbers that are whole are written without decimals; everything else as text.
# Usage: powershell -NoProfile -File deploy/xls-dump-excel.ps1 <xls path> <output json path>
# (Comments and messages are ASCII on purpose: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.)
param([Parameter(Mandatory)] [string]$Path, [Parameter(Mandatory)] [string]$Out)
$ErrorActionPreference = 'Stop'
$orig = (Resolve-Path $Path).Path
# Excel can rewrite an old-format .xls even when it is opened read-only (seen: SHA-256 changed after a dump),
# so it only ever opens a temporary copy; the official original is never touched.
# The copy is named by the real format (first bytes), not the served extension: some boards serve old .xls as ".xlsx".
$head = [byte[]]::new(4); $fs = [IO.File]::OpenRead($orig); [void]$fs.Read($head, 0, 4); $fs.Close()
$ext = if ($head[0] -eq 0xD0 -and $head[1] -eq 0xCF) { '.xls' } elseif ($head[0] -eq 0x50 -and $head[1] -eq 0x4B) { '.xlsx' } else { [IO.Path]::GetExtension($orig) }
$full = Join-Path ([IO.Path]::GetTempPath()) ("xlsdump-" + [guid]::NewGuid().ToString() + $ext)
Copy-Item -LiteralPath $orig -Destination $full
$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $false
try {
  $wb = $excel.Workbooks.Open($full, 0, $true)   # UpdateLinks=0, ReadOnly=true
  $sheets = @()
  foreach ($ws in $wb.Worksheets) {
    $used = $ws.UsedRange
    $lastRow = $used.Row + $used.Rows.Count - 1
    $lastCol = $used.Column + $used.Columns.Count - 1
    $range = $ws.Range($ws.Cells.Item(1, 1), $ws.Cells.Item($lastRow, $lastCol))
    $vals = $range.Value2
    $rows = New-Object System.Collections.Generic.List[object]
    if ($lastRow -eq 1 -and $lastCol -eq 1) { $rows.Add(@([string]$vals)) }
    else {
      for ($r = 1; $r -le $lastRow; $r++) {
        $line = New-Object string[] $lastCol
        for ($c = 1; $c -le $lastCol; $c++) {
          $v = $vals[$r, $c]
          if ($v -is [double]) { if ([math]::Floor($v) -eq $v) { $line[$c - 1] = ([int64]$v).ToString() } else { $line[$c - 1] = $v.ToString([Globalization.CultureInfo]::InvariantCulture) } }
          elseif ($null -eq $v) { $line[$c - 1] = '' }
          else { $line[$c - 1] = [string]$v }
        }
        $rows.Add($line)
      }
    }
    $sheets += [pscustomobject]@{ name = $ws.Name; rows = $rows }
  }
  $wb.Close($false)
  $json = [pscustomobject]@{ sheets = $sheets } | ConvertTo-Json -Depth 5 -Compress
  [IO.File]::WriteAllText($Out, $json, (New-Object Text.UTF8Encoding $false))
  Write-Output ("written {0}: {1} sheet(s)" -f $Out, $sheets.Count)
} finally {
  $excel.Quit()
  Remove-Item -LiteralPath $full -ErrorAction SilentlyContinue
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel)
}
