<#
.SYNOPSIS
  Sweeps an IIS server for NemesIIS artefacts using the Huntress YARA rules and
  writes key=value log lines suitable for Splunk ingestion.

.DESCRIPTION
  Scans: both "Temporary ASP.NET Files" folders (Framework and Framework64),
  any compilation tempDirectory set in the machine-level or site web.config,
  and each IIS site's physical path. Run it as an administrator.

  Output lines (one per event):
    time=... host=... event=yara_hit rule=... path="..." sha256=...
    time=... host=... event=yara_scan_complete dirs=N hits=N

  A hit under "Temporary ASP.NET Files" suggests injected source or a successful
  compile. A hit in a repo or analysis folder may just be a copied PoC.

.PARAMETER RulePath   Path to the .yar file containing the Huntress rules.
.PARAMETER YaraExe    Path to yara64.exe.
.PARAMETER LogPath    Log file to append to (monitor this file with the UF).
.PARAMETER ExtraPath  Additional directories to scan.

.EXAMPLE
  .\Invoke-NemesIISYaraScan.ps1 -RulePath C:\ProgramData\yara\nemesiis.yar
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$RulePath,
    [string]$YaraExe = "$env:ProgramData\yara\yara64.exe",
    [string]$LogPath = "$env:ProgramData\NemesIIS\yara_scan.log",
    [string[]]$ExtraPath = @()
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $YaraExe))  { throw "yara not found at $YaraExe" }
if (-not (Test-Path -LiteralPath $RulePath)) { throw "rules not found at $RulePath" }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $LogPath) | Out-Null

function Get-Stamp { (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
function Write-LogLine([string]$Line) { Add-Content -Path $LogPath -Value $Line -Encoding UTF8 }

$hostName = $env:COMPUTERNAME
$targets  = New-Object System.Collections.Generic.List[string]

# Default ASP.NET compilation folders (64-bit and 32-bit app pools)
foreach ($fw in 'Framework64', 'Framework') {
    $targets.Add("$env:WINDIR\Microsoft.NET\$fw\v4.0.30319\Temporary ASP.NET Files")
}

# Custom tempDirectory in the machine-level web.config
foreach ($fw in 'Framework64', 'Framework') {
    $cfg = "$env:WINDIR\Microsoft.NET\$fw\v4.0.30319\Config\web.config"
    if (Test-Path -LiteralPath $cfg) {
        try {
            $t = ([xml](Get-Content -LiteralPath $cfg -Raw)).configuration.'system.web'.compilation.tempDirectory
            if ($t) { $targets.Add([Environment]::ExpandEnvironmentVariables($t)) }
        } catch { }
    }
}

# IIS site roots, plus any tempDirectory set in a site's own web.config
try {
    Import-Module WebAdministration -ErrorAction Stop
    foreach ($site in Get-Website) {
        $p = [Environment]::ExpandEnvironmentVariables($site.PhysicalPath)
        if ($p) { $targets.Add($p) }
        $wc = Join-Path $p 'web.config'
        if (Test-Path -LiteralPath $wc) {
            try {
                $t = ([xml](Get-Content -LiteralPath $wc -Raw)).configuration.'system.web'.compilation.tempDirectory
                if ($t) { $targets.Add([Environment]::ExpandEnvironmentVariables($t)) }
            } catch { }
        }
    }
} catch { }

foreach ($p in $ExtraPath) { $targets.Add($p) }

$dirs = $targets |
    Where-Object { $_ -and (Test-Path -LiteralPath $_) } |
    Sort-Object -Unique

$hitCount = 0
foreach ($dir in $dirs) {
    # yara prints "<rule> <path>" per match; stderr (unreadable files) is discarded
    $out = & $YaraExe -r $RulePath $dir 2>$null
    foreach ($line in $out) {
        if ($line -match '^(?<rule>\S+)\s+(?<path>.+)$') {
            $path = $Matches['path']
            $hash = ''
            try { $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash } catch { }
            Write-LogLine ("time={0} host={1} event=yara_hit rule={2} path=""{3}"" sha256={4}" -f (Get-Stamp), $hostName, $Matches['rule'], $path, $hash)
            $hitCount++
        }
    }
}

Write-LogLine ("time={0} host={1} event=yara_scan_complete dirs={2} hits={3}" -f (Get-Stamp), $hostName, @($dirs).Count, $hitCount)
Write-Output ("Scanned {0} directories, {1} hit(s). Log: {2}" -f @($dirs).Count, $hitCount, $LogPath)
