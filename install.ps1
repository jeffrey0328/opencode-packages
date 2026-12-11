[CmdletBinding()]
param(
  [string[]]$Plugin = @("stats", "ue-build-button"),
  [string]$Config = (Join-Path $env:USERPROFILE ".config\opencode\opencode.json"),
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

$options = @{
  "ue-build-button" = @{ rev = 2 }
}

$runner = if (Get-Command bun -ErrorAction SilentlyContinue) { "bun" } elseif (Get-Command npm -ErrorAction SilentlyContinue) { "npm" } else { throw "Neither bun nor npm was found. Install bun first." }

function Invoke-Step($dir, $file, $arguments) {
  Push-Location $dir
  try {
    & $file @arguments
    if ($LASTEXITCODE -ne 0) { throw "$file $($arguments -join ' ') failed in $dir" }
  } finally {
    Pop-Location
  }
}

foreach ($name in $Plugin) {
  $dir = Join-Path $root $name
  if (-not (Test-Path (Join-Path $dir "package.json"))) { throw "Unknown plugin: $name" }
  if ($SkipBuild) { continue }

  Write-Host "Building $name with $runner"
  Invoke-Step $dir $runner @("install")
  if ($runner -eq "bun") { Invoke-Step $dir "bun" @("run", "build") } else { Invoke-Step $dir "npm" @("run", "build") }
}

if (-not (Test-Path $Config)) {
  New-Item -ItemType Directory -Force -Path (Split-Path $Config) | Out-Null
  [IO.File]::WriteAllText($Config, "{}", (New-Object Text.UTF8Encoding($false)))
}

$text = [IO.File]::ReadAllText($Config)
try {
  $json = $text | ConvertFrom-Json
} catch {
  throw "$Config is not plain JSON (comments?). Add the plugin paths by hand; see README.md."
}

$entries = @()
if ($json.PSObject.Properties["plugins"]) { $entries = @($json.plugins) }

$backup = "$Config.bak"
Copy-Item $Config $backup -Force

foreach ($name in $Plugin) {
  $path = (Join-Path $root $name) -replace "\\", "/"
  $found = $entries | Where-Object {
    $existing = if ($_ -is [string]) { $_ } else { $_.package }
    ($existing -replace "\\", "/") -ieq $path
  }

  if ($found) {
    Write-Host "Already in plugins: $name"
    continue
  }

  if ($options.ContainsKey($name)) {
    $entries += [pscustomobject]@{ package = $path; options = [pscustomobject]$options[$name] }
  } else {
    $entries += $path
  }

  Write-Host "Added to plugins: $name"
}

if ($json.PSObject.Properties["plugins"]) { $json.plugins = $entries } else { $json | Add-Member -NotePropertyName plugins -NotePropertyValue $entries }

[IO.File]::WriteAllText($Config, ($json | ConvertTo-Json -Depth 20), (New-Object Text.UTF8Encoding($false)))

Write-Host "Done. Config: $Config (backup: $backup)"
Write-Host "Restart the OpenCode desktop app to load the plugins."
