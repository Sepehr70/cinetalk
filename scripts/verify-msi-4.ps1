param(
  [string]$Installer = 'F:\Workspace\cinetalk\dist\CineTalk 1.0.0.msi',
  [string]$Video = 'C:\Users\tak\AppData\Local\Temp\sample.mp4',
  [string]$Log = 'F:\Workspace\cinetalk\docs\msi-verified.log'
)
$ErrorActionPreference = 'Continue'
function Say($text) { Write-Host $text; Add-Content -Path $Log -Value $text -Encoding UTF8 }

"CineTalk MSI verification" | Set-Content -Path $Log -Encoding UTF8
Say "time : $(Get-Date -Format o)"
Say "msi  : $Installer  ($(if (Test-Path $Installer) { (Get-Item $Installer).LastWriteTime } else { 'MISSING' }))"
Say "video: $Video"
Say ''

Get-Process CineTalk, PersonaPlay -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

Say '=== 1. silent per-user install of the final MSI'
$install = Start-Process msiexec.exe -ArgumentList @('/i', "`"$Installer`"", '/qn') -Wait -PassThru
Say "msiexec /i exit: $($install.ExitCode)"
$exe = "$env:LOCALAPPDATA\Programs\cinetalk\CineTalk.exe"
if (-not (Test-Path $exe)) { $exe = "$env:LOCALAPPDATA\Programs\CineTalk\CineTalk.exe" }
Say "exe present   : $(Test-Path $exe)  $exe"
$shortcut = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\CineTalk.lnk"
Say "start menu    : $(Test-Path $shortcut)  $shortcut"
Say ''

Say '=== 2. launch from the Start Menu shortcut with the sample video'
$env:CINETALK_OPEN = $Video
$env:CINETALK_CAPTURE = 'F:\Workspace\cinetalk\docs\msi-run.png'
Start-Process -FilePath $shortcut
Start-Sleep -Seconds 6
$p = Get-Process CineTalk -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($p) {
  Say "process : pid=$($p.Id) exe=$($p.Path)"
  Say "window  : $($p.MainWindowTitle)"
} else {
  Say 'WARN: no window at 6 s (capture mode may have quit already)'
}
Start-Sleep -Seconds 10
Say "screenshot: docs/msi-run.png size=$(if (Test-Path 'F:\Workspace\cinetalk\docs\msi-run.png') { (Get-Item 'F:\Workspace\cinetalk\docs\msi-run.png').Length } else { 0 })"
Say ''

Say '=== 3. paths the installed app wrote'
foreach ($p in @("$env:APPDATA\CineTalk", "$env:APPDATA\CineTalk\db", "$env:LOCALAPPDATA\CineTalk\cache\subtitles")) {
  Say "$p exists=$(Test-Path $p)"
}
$db = "$env:APPDATA\CineTalk\db\cinetalk.db"
if (Test-Path $db) { Say "database: $db" }
Say ''

Say '=== 4. real screen pixels of the installed app while a video is open'
Remove-Item Env:\CINETALK_CAPTURE -ErrorAction SilentlyContinue
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'F:\Workspace\cinetalk\scripts\screen-stats.ps1' -Exe $exe -OpenEnv CINETALK_OPEN -ProcessName CineTalk 2>&1 |
  Where-Object { $_ -match 'window|video-area|app-window|chat-panel|library' } |
  ForEach-Object { Say $_ }
Say 'video-area mean above 0 means the picture is on screen; the old build measured 0.0 (pure black).'
Say ''

Get-Process CineTalk -ErrorAction SilentlyContinue | Stop-Process -Force
Say 'done'
