$ErrorActionPreference = 'SilentlyContinue'
$key = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
$v = Get-ItemProperty -Path $key

Write-Output "== registry $key"
Write-Output "ProductName      : $($v.ProductName)"
Write-Output "EditionID        : $($v.EditionID)"
Write-Output "DisplayVersion   : $($v.DisplayVersion)"
Write-Output "CurrentBuild     : $($v.CurrentBuild).$($v.UBR)"
Write-Output "BuildLabEx       : $($v.BuildLabEx)"
Write-Output "InstallationType : $($v.InstallationType)"
Write-Output "CompositionEditionID: $($v.CompositionEditionID)"
Write-Output "RegisteredOwner  : $($v.RegisteredOwner)"

Write-Output ""
Write-Output "== DISM edition"
Get-WindowsEdition -Online | Format-List | Out-String | Write-Output

Write-Output "== runtime files"
foreach ($f in @('ucrtbase.dll','vcruntime140.dll','vcruntime140_1.dll','msvcp140.dll','api-ms-win-crt-runtime-l1-1-0.dll','api-ms-win-core-synch-l1-2-0.dll','api-ms-win-core-winrt-error-l1-1-1.dll')) {
  $p = Join-Path $env:WINDIR "System32\$f"
  $exists = Test-Path $p
  $size = if ($exists) { (Get-Item $p).Length } else { 0 }
  Write-Output ("{0,-45} exists={1} size={2}" -f $f, $exists, $size)
}

Write-Output ""
Write-Output "== api-ms file counts"
foreach ($dir in @("$env:WINDIR\System32", "$env:WINDIR\System32\downlevel", "$env:WINDIR\SysWOW64")) {
  $count = (Get-ChildItem $dir -Filter 'api-ms-*.dll' -ErrorAction SilentlyContinue | Measure-Object).Count
  Write-Output ("{0,-45} api-ms dlls={1}" -f $dir, $count)
}

Write-Output ""
Write-Output "== activation"
$lic = Get-CimInstance SoftwareLicensingProduct | Where-Object { $_.PartialProductKey -and $_.Name -like 'Windows*' } | Select-Object -First 1
Write-Output "LicenseStatus: $($lic.LicenseStatus) (1 = licensed)"
Write-Output "Name: $($lic.Name)"

Write-Output ""
Write-Output "== integrity of key Windows files (file version signatures)"
$sys = Join-Path $env:WINDIR 'System32\kernel32.dll'
Write-Output "kernel32.dll FileVersion: $((Get-Item $sys).VersionInfo.FileVersion)"
Write-Output "kernel32.dll CompanyName: $((Get-Item $sys).VersionInfo.CompanyName)"
Write-Output "kernel32.dll ProductName: $((Get-Item $sys).VersionInfo.ProductName)"
