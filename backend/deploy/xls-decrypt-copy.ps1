# Some boards publish workbooks encrypted with Excel's default read-only password, which SheetJS cannot open.
# This saves a decrypted .xlsx copy with Excel (COM) so method A (SheetJS) can parse it; method B still reads the original
# with Excel directly. Only a temporary copy of the original is ever opened, so the official file is never touched.
# Usage: powershell -NoProfile -File deploy/xls-decrypt-copy.ps1 <original> <output .xlsx>
param([Parameter(Mandatory)] [string]$Path, [Parameter(Mandatory)] [string]$Out)
$ErrorActionPreference = 'Stop'
$orig = (Resolve-Path $Path).Path
$head = [byte[]]::new(4); $fs = [IO.File]::OpenRead($orig); [void]$fs.Read($head, 0, 4); $fs.Close()
$ext = if ($head[0] -eq 0xD0 -and $head[1] -eq 0xCF) { '.xls' } else { [IO.Path]::GetExtension($orig) }
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("xlsdec-" + [guid]::NewGuid().ToString() + $ext)
Copy-Item -LiteralPath $orig -Destination $tmp
$target = [IO.Path]::GetFullPath($Out)
$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false; $excel.DisplayAlerts = $false
try {
  $wb = $excel.Workbooks.Open($tmp, 0, $true)
  try { $wb.Password = '' } catch {}; try { $wb.WritePassword = '' } catch {}
  $wb.SaveAs($target, 51, '', '', $false)   # 51 = xlOpenXMLWorkbook; empty open and write passwords, not read-only recommended
  $wb.Close($false)
  Write-Output "written $target"
} finally {
  $excel.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel)
  Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
}
