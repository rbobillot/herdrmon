# Herdrmon's music player (Windows).
#   play.ps1 ranges   <file.mp3> <vol> <from> <to> [<from> <to> ...]
#   play.ps1 segments <file>     <vol> <start> <dur> [<start> <dur> ...]
#   play.ps1 files    <vol>      <at> <file> [<at> <file> ...]
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$ArgsList)

if (-not $ArgsList -or $ArgsList.Count -lt 3) { exit 0 }

Add-Type -AssemblyName PresentationCore -ErrorAction Stop

function Play-AudioSegment([string]$File, [double]$Vol, [double]$StartSec, [double]$DurSec) {
  $player = New-Object System.Windows.Media.MediaPlayer
  $script:ended = $false
  $script:failed = $false
  $endSub = Register-ObjectEvent -InputObject $player -EventName MediaEnded -Action { $script:ended = $true }
  $errSub = Register-ObjectEvent -InputObject $player -EventName MediaFailed -Action { $script:failed = $true }
  try {
    $player.Open([Uri]::new((Resolve-Path -LiteralPath $File).Path))
    $player.Volume = [Math]::Max(0.0, [Math]::Min(1.0, $Vol))
    $waitOpen = [DateTime]::UtcNow.AddSeconds(5)
    while (-not $player.NaturalDuration.HasTimeSpan -and -not $script:failed -and [DateTime]::UtcNow -lt $waitOpen) {
      Start-Sleep -Milliseconds 30
    }
    if ($script:failed) { return }
    if ($StartSec -gt 0) {
      $player.Position = [TimeSpan]::FromSeconds($StartSec)
    }
    $player.Play()
    $limit = if ($DurSec -gt 0) { [DateTime]::UtcNow.AddSeconds($DurSec) } else { [DateTime]::MaxValue }
    while (-not $script:ended -and -not $script:failed -and [DateTime]::UtcNow -lt $limit) {
      Start-Sleep -Milliseconds 100
    }
  } finally {
    Unregister-Event -SubscriptionId $endSub.Id -ErrorAction SilentlyContinue
    Unregister-Event -SubscriptionId $errSub.Id -ErrorAction SilentlyContinue
    $player.Stop()
    $player.Close()
  }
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
        [System.IO.File]::WriteAllBytes($tmp, $buf[0..($read - 1)])
      } finally {
        $inStream.Dispose()
      }
      Play-AudioSegment $tmp $vol 0 0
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
