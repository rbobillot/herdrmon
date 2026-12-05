# Herdrmon's music player (Windows: ffplay / mpv when on PATH, else MediaPlayer).
#   play.ps1 ranges   <file.mp3> <vol> <from> <to> [<from> <to> ...]
#   play.ps1 segments <file>     <vol> <start> <dur> [<start> <dur> ...]
#   play.ps1 files    <vol>      <at> <file> [<at> <file> ...]
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$ArgsList)

if (-not $ArgsList -or $ArgsList.Count -lt 3) { exit 0 }

# Players, in order: ffplay, mpv, then Windows' own MediaPlayer (PresentationCore).

function Find-Player {
  foreach ($name in @("ffplay", "mpv")) {
    $cmd = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return @{ Name = $name; Path = $cmd.Source } }
  }
  return $null
}
$script:player = Find-Player

# ffplay / mpv: the same players as play.sh on Linux (winget's ffmpeg ships ffplay).
function Play-WithProgram([string]$File, [double]$Vol, [double]$StartSec, [double]$DurSec) {
  $pct = [int][Math]::Round([Math]::Max(0.0, [Math]::Min(1.0, $Vol)) * 100)
  $inv = [Globalization.CultureInfo]::InvariantCulture
  if ($script:player.Name -eq "ffplay") {
    $argv = @("-nodisp", "-autoexit", "-loglevel", "quiet", "-volume", "$pct")
    if ($StartSec -gt 0) { $argv += @("-ss", $StartSec.ToString($inv)) }
    if ($DurSec -gt 0) { $argv += @("-t", $DurSec.ToString($inv)) }
  } else {
    $argv = @("--no-video", "--really-quiet", "--volume=$pct")
    if ($StartSec -gt 0) { $argv += "--start=$($StartSec.ToString($inv))" }
    if ($DurSec -gt 0) { $argv += "--length=$($DurSec.ToString($inv))" }
  }
  & $script:player.Path @argv $File
}

# A console has no WPF message loop, so MediaPlayer's open/ended work only happens when we pump
# its dispatcher ourselves (DoEvents) while waiting.
function Invoke-DoEvents {
  $frame = New-Object System.Windows.Threading.DispatcherFrame
  $done = [System.Windows.Threading.DispatcherOperationCallback]{ param($f) $f.Continue = $false; $null }
  [void][System.Windows.Threading.Dispatcher]::CurrentDispatcher.BeginInvoke([System.Windows.Threading.DispatcherPriority]::Background, $done, $frame)
  [System.Windows.Threading.Dispatcher]::PushFrame($frame)
}

function Wait-Pumped([int]$Milliseconds) {
  Invoke-DoEvents
  Start-Sleep -Milliseconds $Milliseconds
}

# Fallback: WPF MediaPlayer. Event -Action blocks run in their own scope, so they set flags in a
# shared hashtable (-MessageData), and a time limit from the media's own duration ends the wait
# even when no event arrives (no dispatcher is pumped in a console).
function Play-WithMediaPlayer([string]$File, [double]$Vol, [double]$StartSec, [double]$DurSec) {
  $player = New-Object System.Windows.Media.MediaPlayer
  $flags = [hashtable]::Synchronized(@{ ended = $false; failed = $false })
  $endSub = Register-ObjectEvent -InputObject $player -EventName MediaEnded -MessageData $flags -Action { $Event.MessageData.ended = $true }
  $errSub = Register-ObjectEvent -InputObject $player -EventName MediaFailed -MessageData $flags -Action { $Event.MessageData.failed = $true }
  try {
    $player.Open([Uri]::new((Resolve-Path -LiteralPath $File).Path))
    $player.Volume = [Math]::Max(0.0, [Math]::Min(1.0, $Vol))
    $waitOpen = [DateTime]::UtcNow.AddSeconds(5)
    while (-not $player.NaturalDuration.HasTimeSpan -and -not $flags.failed -and [DateTime]::UtcNow -lt $waitOpen) {
      Wait-Pumped 30
    }
    if ($flags.failed -or -not $player.NaturalDuration.HasTimeSpan) {
      [Console]::Error.WriteLine("play.ps1: MediaPlayer could not open $File (failed=$($flags.failed))")
      return
    }
    if ($StartSec -gt 0) { $player.Position = [TimeSpan]::FromSeconds($StartSec) }
    $remaining = [Math]::Max(0.2, $player.NaturalDuration.TimeSpan.TotalSeconds - $StartSec)
    if ($DurSec -gt 0) { $remaining = [Math]::Min($remaining, $DurSec) }
    $player.Play()
    $limit = [DateTime]::UtcNow.AddSeconds($remaining + 0.3)
    while (-not $flags.ended -and -not $flags.failed -and [DateTime]::UtcNow -lt $limit) {
      Wait-Pumped 100
    }
  } finally {
    Unregister-Event -SubscriptionId $endSub.Id -ErrorAction SilentlyContinue
    Unregister-Event -SubscriptionId $errSub.Id -ErrorAction SilentlyContinue
    $player.Stop()
    $player.Close()
  }
}

function Play-AudioSegment([string]$File, [double]$Vol, [double]$StartSec, [double]$DurSec) {
  if (-not $script:player -and -not $script:mediaLoaded) {
    Add-Type -AssemblyName PresentationCore, WindowsBase -ErrorAction Stop
    $script:mediaLoaded = $true
  }
  if ($script:player) { Play-WithProgram $File $Vol $StartSec $DurSec }
  else { Play-WithMediaPlayer $File $Vol $StartSec $DurSec }
}

$mode = $ArgsList[0]
$tmp = Join-Path $env:TEMP ("herdrmon-track-$PID.mp3")
try {
  if ($mode -eq "ranges") {
    $file = $ArgsList[1]
    $vol = [double]$ArgsList[2]
    for ($i = 3; $i + 1 -lt $ArgsList.Count; $i += 2) {
      $from = [int64]$ArgsList[$i]
      $to = [int64]$ArgsList[$i + 1]
      $len = [int]([Math]::Max(0, $to - $from))
      $inStream = [System.IO.File]::OpenRead($file)
      try {
        [void]$inStream.Seek($from, [System.IO.SeekOrigin]::Begin)
        $buf = New-Object byte[] $len
        $read = 0
        while ($read -lt $len) {
          $n = $inStream.Read($buf, $read, $len - $read)
          if ($n -le 0) { break }
          $read += $n
        }
        # Resize, not $buf[0..n]: slicing boxes every byte (seconds per track) and 0..-1 is two items.
        if ($read -lt $len) { [Array]::Resize([ref]$buf, $read) }
        [System.IO.File]::WriteAllBytes($tmp, $buf)
      } finally {
        $inStream.Dispose()
      }
      if ($read -gt 0) { Play-AudioSegment $tmp $vol 0 0 }
    }
  } elseif ($mode -eq "segments") {
    $file = $ArgsList[1]
    $vol = [double]$ArgsList[2]
    for ($i = 3; $i + 1 -lt $ArgsList.Count; $i += 2) {
      Play-AudioSegment $file $vol ([double]$ArgsList[$i]) ([double]$ArgsList[$i + 1])
    }
  } elseif ($mode -eq "files") {
    $vol = [double]$ArgsList[1]
    for ($i = 2; $i + 1 -lt $ArgsList.Count; $i += 2) {
      Play-AudioSegment $ArgsList[$i + 1] $vol ([double]$ArgsList[$i]) 0
    }
  }
} finally {
  Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
}
