param([Parameter(Mandatory = $true)][string]$Directory)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ExcelFixtureWindow {
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint process);
}
'@

$existing = @(Get-Process EXCEL -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$app = $null
$book = $null
$other = $null
$owned = $false
try {
    $app = New-Object -ComObject Excel.Application
    [uint32]$process = 0
    [void][ExcelFixtureWindow]::GetWindowThreadProcessId([IntPtr]$app.Hwnd, [ref]$process)
    if (!$process -or $existing -contains $process) { throw 'The Excel test must own a fresh instance.' }
    $owned = $true
    $app.DisplayAlerts = $false
    $app.WindowState = -4140
    $book = $app.Workbooks.Add()
    $sheet = $book.Worksheets.Item(1)
    $sheet.Name = 'Budget'
    $sheet.Range('A1').Value2 = 'Outside the selection'
    $sheet.Range('A2').Value2 = 'Item'
    $sheet.Range('B2').Value2 = 'Amount'
    $sheet.Range('A3').Value2 = 'Paper'
    $sheet.Range('B3').Value2 = [double]44
    $sheet.Range('A4').Value2 = 'Total'
    $sheet.Range('B4').Formula = '=B3+47'
    $sheet.Range('C3:D3').NumberFormat = '@'
    $sheet.Range('C3').Value2 = '0012'
    $sheet.Range('D3').Value2 = '=2+2'
    $sheet.Range('E3').NumberFormat = 'yyyy-mm-dd'
    $sheet.Range('E3').Value2 = [double]46500
    $sheet.Range('F3').Formula = '=1/0'
    [void]$sheet.Calculate()
    $source = Join-Path $Directory 'desktop-excel-source.xlsx'
    $book.SaveAs($source, 51)
    [void]$sheet.Range('A2:F5').Select()
    $app.Visible = $true
    $window = [string]$app.Hwnd
    $other = $app.Workbooks.Add()
    $other.Worksheets.Item(1).Range('A1').Value2 = 'Other workbook'
    [Console]::WriteLine((@{ window = $window; other = [string]$app.Hwnd; workbook = $book.Name; file = $source } | ConvertTo-Json -Compress))
    while ($action = [Console]::ReadLine()) {
        if ($action -eq 'quit') { break }
        if ($action -eq 'edit') {
            $sheet.Range('B3').Value2 = [double]47
            [void]$sheet.Calculate()
        } elseif ($action -eq 'hide') {
            $sheet.Rows.Item(3).Hidden = $true
        } elseif ($action -eq 'show') {
            $sheet.Rows.Item(3).Hidden = $false
        }
        [Console]::WriteLine((@{ action = $action; value = $sheet.Range('B4').Value2; saved = $book.Saved; hidden = $sheet.Range('A3').EntireRow.Hidden } | ConvertTo-Json -Compress))
    }
} finally {
    if ($other) { $other.Close($false) }
    if ($book) { $book.Close($false) }
    if ($owned) { $app.Quit() }
}
