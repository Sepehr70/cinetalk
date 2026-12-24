param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$Arguments = '',
  [string]$Video = 'C:\Users\tak\AppData\Local\Temp\sample.mp4',
  [int]$WaitSeconds = 14,
  [string]$OpenEnv = 'CINETALK_OPEN',
  [string]$ProcessName = 'electron'
)
$ErrorActionPreference = 'Stop'
Get-Process PersonaPlay, CineTalk, electron -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Exe
$psi.Arguments = $Arguments
$psi.UseShellExecute = $false
$psi.EnvironmentVariables[$OpenEnv] = $Video
if (-not $psi.EnvironmentVariables.ContainsKey('CINETALK_DATA_DIR')) {
  $psi.EnvironmentVariables['CINETALK_DATA_DIR'] = 'F:\Workspace\cinetalk\.devdata'
}
$proc = [System.Diagnostics.Process]::Start($psi)
Start-Sleep -Seconds $WaitSeconds

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinRect {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
}
"@
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$win = Get-Process $ProcessName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $win) { Write-Output 'no window'; exit 1 }
$r = New-Object WinRect+RECT
[void][WinRect]::GetWindowRect($win.MainWindowHandle, [ref]$r)
$wx = $r.Left; $wy = $r.Top; $ww = $r.Right - $r.Left; $wh = $r.Bottom - $r.Top
Write-Output ("window '{0}' {1},{2} {3}x{4}" -f $win.MainWindowTitle, $wx, $wy, $ww, $wh)

$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$g.Dispose()

function Stats($x0, $y0, $w, $h, $label) {
  $x0 = [Math]::Max(0, $x0); $y0 = [Math]::Max(0, $y0)
  $sum = 0.0; $sum2 = 0.0; $n = 0
  for ($y = $y0; $y -lt [Math]::Min($b.Height, $y0 + $h); $y += 10) {
    for ($x = $x0; $x -lt [Math]::Min($b.Width, $x0 + $w); $x += 10) {
      $c = $bmp.GetPixel($x, $y)
      $v = ($c.R + $c.G + $c.B) / 3.0
      $sum += $v; $sum2 += $v * $v; $n++
    }
  }
  if ($n -eq 0) { Write-Output "$label no pixels"; return }
  $mean = $sum / $n
  $sd = [Math]::Sqrt([Math]::Max(0, $sum2 / $n - $mean * $mean))
  Write-Output ("{0,-14} mean={1,6:N1} sd={2,6:N1} pixels={3}" -f $label, $mean, $sd, $n)
}

# Inside the app window: the video surface sits left of the chat panel and
# between the title bar and the controls.
Stats ([int]($wx + $ww * 0.28)) ([int]($wy + $wh * 0.20)) ([int]($ww * 0.32)) ([int]($wh * 0.42)) 'video-area'
Stats ([int]($wx + $ww * 0.82)) ([int]($wy + $wh * 0.15)) ([int]($ww * 0.15)) ([int]($wh * 0.35)) 'chat-panel'
Stats ([int]($wx + $ww * 0.02)) ([int]($wy + $wh * 0.12)) ([int]($ww * 0.10)) ([int]($wh * 0.20)) 'library'
Stats ([int]$wx) ([int]$wy) $ww $wh 'app-window'
$bmp.Save('C:\Users\tak\AppData\Local\Temp\screen-stats.png')
$bmp.Dispose()

Get-Process PersonaPlay, CineTalk, electron -ErrorAction SilentlyContinue | Stop-Process -Force
