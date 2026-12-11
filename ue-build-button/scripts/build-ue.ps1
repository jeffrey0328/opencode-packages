# Generic UE editor build/launch helper bundled with the ue-build-button OpenCode plugin.
# Engine discovery mirrors the project-local Scripts/UeCore/lib/Common-UeProject.ps1 logic.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$ProjectRoot,
    [switch]$Open
)

$ErrorActionPreference = "Stop"
$Configuration = "Development"
$Platform = "Win64"

function Test-UeRoot {
    param([string]$Root)
    return [bool]$Root -and (Test-Path -LiteralPath (Join-Path $Root "Engine\Binaries\Win64\UnrealEditor.exe"))
}

function Get-EngineAssociationFromUproject {
    param([string]$UprojectPath)
    try {
        $Json = Get-Content -LiteralPath $UprojectPath -Raw | ConvertFrom-Json
        if ($Json.EngineAssociation) { return [string]$Json.EngineAssociation }
    }
    catch { }
    return ""
}

function Get-UeRootFromRegistry {
    param([string]$PreferredVersion = "")
    $IsGuid = $PreferredVersion -match '^\{[0-9A-Fa-f\-]+\}$'
    if (-not $IsGuid) {
        foreach ($KeyPath in @(
                "HKLM:\SOFTWARE\EpicGames\Unreal Engine",
                "HKLM:\SOFTWARE\WOW6432Node\EpicGames\Unreal Engine"
            )) {
            if (-not (Test-Path -LiteralPath $KeyPath)) { continue }
            foreach ($subKey in Get-ChildItem -LiteralPath $KeyPath -ErrorAction SilentlyContinue) {
                $sub = Get-ItemProperty -LiteralPath $subKey.PSPath -ErrorAction SilentlyContinue
                if ($sub.InstalledDirectory -and (Test-UeRoot $sub.InstalledDirectory)) {
                    return $sub.InstalledDirectory.TrimEnd('\')
                }
            }
        }
    }
    $BuildsKey = "HKCU:\SOFTWARE\Epic Games\Unreal Engine\Builds"
    if (Test-Path -LiteralPath $BuildsKey) {
        $Props = Get-ItemProperty -LiteralPath $BuildsKey
        if ($IsGuid) {
            $GuidPath = [string]$Props.$PreferredVersion
            if ($GuidPath -and (Test-UeRoot $GuidPath)) { return $GuidPath.TrimEnd('\') }
            return $null
        }
        $Candidates = $Props.PSObject.Properties |
            Where-Object { $_.Name -notin @("PSPath", "PSParentPath", "PSChildName", "PSDrive", "PSProvider") } |
            ForEach-Object { [string]$_.Value } |
            Where-Object { $_ -and (Test-UeRoot $_) }
        if ($PreferredVersion) {
            $Match = $Candidates | Where-Object { $_ -match [regex]::Escape($PreferredVersion) } | Select-Object -First 1
            if ($Match) { return $Match.TrimEnd('\') }
        }
        $Preferred = $Candidates | Where-Object { $_ -match "UE_5\." } | Select-Object -First 1
        if ($Preferred) { return $Preferred.TrimEnd('\') }
        if ($Candidates) { return ($Candidates | Select-Object -First 1).TrimEnd('\') }
    }
    return $null
}

function Test-EditorRunningForProject {
    param([string]$Uproject)
    $ProjectLeaf = [System.IO.Path]::GetFileNameWithoutExtension($Uproject)
    $Processes = Get-CimInstance Win32_Process -Filter "Name='UnrealEditor.exe' OR Name='UnrealEditor-Win64-DebugGame.exe'" -ErrorAction SilentlyContinue
    foreach ($Proc in $Processes) {
        if ($Proc.CommandLine -and ($Proc.CommandLine -like "*$ProjectLeaf*")) { return $true }
    }
    return $false
}

function Test-UbtLogLiveCodingBlocked {
    $UbtLog = Join-Path $env:LOCALAPPDATA "UnrealBuildTool\Log.txt"
    if (-not (Test-Path -LiteralPath $UbtLog)) { return $false }
    return [bool](Select-String -LiteralPath $UbtLog -Pattern "Unable to build while Live Coding is active" -SimpleMatch -Quiet)
}

$Root = (Resolve-Path -LiteralPath $ProjectRoot).Path
$Uproject = Get-ChildItem -LiteralPath $Root -Filter "*.uproject" -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notmatch '\.tmp$' } | Select-Object -First 1
if (-not $Uproject) { throw "No .uproject found in: $Root" }
$UprojectPath = $Uproject.FullName
$ProjectName = [System.IO.Path]::GetFileNameWithoutExtension($UprojectPath)

$EditorTarget = "${ProjectName}Editor"
$TargetFiles = Get-ChildItem -LiteralPath (Join-Path $Root "Source") -Recurse -Filter "*Editor.Target.cs" -File -ErrorAction SilentlyContinue
foreach ($File in $TargetFiles) {
    $Base = [System.IO.Path]::GetFileNameWithoutExtension($File.Name)
    if ($Base -match '^(.+)Editor$') { $EditorTarget = $Matches[1] + "Editor"; break }
}

$Association = Get-EngineAssociationFromUproject -UprojectPath $UprojectPath
$UeRoot = Get-UeRootFromRegistry -PreferredVersion $Association
if (-not $UeRoot) { throw "Build engine not found. Register the project's EngineAssociation in Epic Launcher." }
Write-Host "Build engine: $UeRoot"

$BuildBat = Join-Path $UeRoot "Engine\Build\BatchFiles\Build.bat"
Write-Host "Building $EditorTarget $Platform $Configuration ..."
& $BuildBat $EditorTarget $Platform $Configuration "-Project=$UprojectPath" -WaitMutex
if ($LASTEXITCODE -eq 0) {
    Write-Host "Build OK."
}
elseif ($LASTEXITCODE -eq 6 -and (Test-UbtLogLiveCodingBlocked)) {
    # Reuse the project's own Live Coding helper when it ships one; otherwise tell the user how to fix.
    $Helper = Join-Path $Root "Scripts\UeCore\trigger-ue-live-coding.ps1"
    if ((Test-EditorRunningForProject -Uproject $UprojectPath) -and (Test-Path -LiteralPath $Helper)) {
        & $Helper -UprojectPath $UprojectPath
        if ($LASTEXITCODE -eq 0) {
            Write-Host "Live Coding compile triggered in editor."
        }
        else {
            throw "Build failed (exit 6, Live Coding active)."
        }
    }
    else {
        throw "Build failed (exit 6, Live Coding active). Close the editor, or press Ctrl+Alt+F11 in it, then build again."
    }
}
else {
    throw "Build failed (exit $LASTEXITCODE)."
}

if ($Open) {
    if (Test-EditorRunningForProject -Uproject $UprojectPath) {
        Write-Host "Editor already running for $ProjectName - skipping launch."
    }
    else {
        $EditorExe = Join-Path $UeRoot "Engine\Binaries\Win64\UnrealEditor.exe"
        if (-not (Test-Path -LiteralPath $EditorExe)) { throw "Editor executable not found: $EditorExe" }
        Write-Host "Launching UnrealEditor.exe ..."
        Start-Process -FilePath $EditorExe -ArgumentList "`"$UprojectPath`"", "-skipcompile"
    }
}