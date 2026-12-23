# Builds Spaces for Windows: the program, the brain with its packages and its own Node, the original app it starts
# from, ripgrep for the agent's shell, and a Setup.exe that installs it for this person (no administrator needed).
# The Windows counterpart of scripts/bundle.sh and scripts/dmg.sh. Run it from the repository on Windows:
#   powershell -ExecutionPolicy Bypass -File scripts\windows\package.ps1 [-NoBuild]
# Needs: Rust with MSVC, Node 24 or later on the PATH (it is copied in), the brain's packages (npm.cmd --prefix brain
# install), and Inno Setup 6 (winget install JRSoftware.InnoSetup). Writes target\windows\Spaces\ and
# target\windows\Spaces-Setup-<version>.exe.
param([switch]$NoBuild)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..\..")
$root = (Get-Location).Path

$version = (Select-String -Path Cargo.toml -Pattern '^version = "(.*)"$' | Select-Object -First 1).Matches[0].Groups[1].Value
if (-not $NoBuild) {
  # A release names no folder of the machine that built it in its panics, as on a Mac (bundle.sh).
  $env:RUSTFLAGS = "$env:RUSTFLAGS --remap-path-prefix=$env:USERPROFILE=/home --remap-path-prefix=$root=/spaces"
  cargo build --release
  if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }
}

$node = (Get-Command node -ErrorAction Stop).Source
$major = [int]((& $node -p "process.versions.node.split('.')[0]"))
if ($major -lt 24) { throw "$node is Node $major; the brain needs 24 or later" }
if (-not (Test-Path brain\node_modules)) { throw "the brain's packages are missing: run npm.cmd --prefix brain install" }

$out = Join-Path $root "target\windows"
$app = Join-Path $out "Spaces"
if (Test-Path $app) { Remove-Item -Recurse -Force $app }
New-Item -ItemType Directory -Force $app | Out-Null

Copy-Item target\release\spaces.exe (Join-Path $app "Spaces.exe")
Copy-Item $node (Join-Path $app "node.exe")
Copy-Item assets\windows\spaces.ico (Join-Path $app "Spaces.ico")

# The brain and the original app, without what .gitignore leaves out of them (generated declarations, logs).
# robocopy's exit codes below 8 are successes.
robocopy seed (Join-Path $app "seed") /E /NFL /NDL /NJH /NJS /NP /XF gpui-kit.d.ts jsconfig.json .DS_Store "._*" | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copying seed failed" }
robocopy brain (Join-Path $app "brain") /E /NFL /NDL /NJH /NJS /NP /XD node_modules test /XF .DS_Store "._*" | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copying brain failed" }
# The packages whole, without type declarations or jiti's cache, which names the path of the machine that filled it.
robocopy brain\node_modules (Join-Path $app "brain\node_modules") /E /NFL /NDL /NJH /NJS /NP /XD "@types" .cache (Join-Path (Get-Location) "brain\node_modules\node_modules") /XF .DS_Store | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copying the brain's packages failed" }

# ripgrep, which the agent's guide searches with; Git Bash does not have it. Last on the PATH (SPACES_BIN).
$rgVersion = "14.1.1"
$cache = Join-Path $out "cache"
New-Item -ItemType Directory -Force $cache | Out-Null
$rgZip = Join-Path $cache "ripgrep-$rgVersion.zip"
if (-not (Test-Path $rgZip)) {
  $ProgressPreference = "SilentlyContinue"
  Invoke-WebRequest "https://github.com/BurntSushi/ripgrep/releases/download/$rgVersion/ripgrep-$rgVersion-x86_64-pc-windows-msvc.zip" -OutFile $rgZip
}
$rgDir = Join-Path $cache "ripgrep-$rgVersion"
if (-not (Test-Path $rgDir)) { Expand-Archive $rgZip -DestinationPath $rgDir }
New-Item -ItemType Directory -Force (Join-Path $app "bin") | Out-Null
Copy-Item (Get-ChildItem $rgDir -Recurse -Filter rg.exe | Select-Object -First 1).FullName (Join-Path $app "bin\rg.exe")

# The licences of everything compiled or copied in (scripts\licenses.mjs), and Spaces' own.
& $node scripts\licenses.mjs (Join-Path $app "THIRD-PARTY-LICENSES.txt")
if ($LASTEXITCODE -ne 0) { throw "writing the licences failed" }
Copy-Item LICENSE, NOTICE $app

# The installer.
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw "Inno Setup 6 is not installed: winget install JRSoftware.InnoSetup" }
& $iscc /Q "/DAppVersion=$version" "/DSource=$app" "/DOutput=$out" scripts\windows\spaces.iss
if ($LASTEXITCODE -ne 0) { throw "the installer did not build" }
Get-Item (Join-Path $out "Spaces-Setup-$version.exe") | Select-Object FullName, Length
