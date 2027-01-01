# Proval CLI installer for Windows x64.
# Usage: irm https://proval.app/cli/install.ps1 | iex
#
# Environment:
#   PROVAL_CLI_VERSION   Pin a stable version in X.Y.Z format.
#   PROVAL_CLI_BASE_URL  Release base URL. Defaults to GitHub Releases.
#   PROVAL_INSTALL_DIR   Install directory. Defaults to %LOCALAPPDATA%\Programs\proval.
#   PROVAL_CLI_DRY_RUN   Set to 1 to print version, asset URL, and install path without installing.

function Install-Proval {
    $ErrorActionPreference = "Stop"
    $ProgressPreference = "SilentlyContinue"

    if ($PSVersionTable.PSVersion.Major -lt 6) {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    }

    $isWindowsPlatform = $true
    if (Get-Variable -Name IsWindows -ErrorAction SilentlyContinue) {
        $isWindowsPlatform = [bool]$IsWindows
    }
    if (-not $isWindowsPlatform) {
        throw "Proval CLI installer supports Windows only."
    }

    $architecture = $env:PROCESSOR_ARCHITEW6432
    if ([string]::IsNullOrWhiteSpace($architecture)) {
        $architecture = $env:PROCESSOR_ARCHITECTURE
    }
    if ([string]::IsNullOrWhiteSpace($architecture)) {
        throw "Could not determine the Windows processor architecture."
    }
    if ($architecture -ieq "ARM64") {
        throw "Windows ARM64 is not supported. Proval CLI requires Windows x64."
    }
    if ($architecture -ine "AMD64") {
        throw "Unsupported Windows architecture: $architecture. Proval CLI requires Windows x64."
    }

    $baseUrl = $env:PROVAL_CLI_BASE_URL
    if ([string]::IsNullOrWhiteSpace($baseUrl)) {
        $baseUrl = "https://github.com/seoes/proval/releases/download"
    }
    $baseUrl = $baseUrl.TrimEnd("/")
    $baseUrlPattern = '^(https://[^/]+|http://127\.0\.0\.1(:[0-9]+)?|http://localhost(:[0-9]+)?)(/.*)?$'
    if ($baseUrl -cnotmatch $baseUrlPattern) {
        throw "PROVAL_CLI_BASE_URL must use HTTPS (HTTP is allowed only for 127.0.0.1 or localhost)."
    }

    # Windows PowerShell follows a redirect from HTTPS to HTTP, so each hop is checked here.
    function Get-ReleaseFile([Uri]$url) {
        for ($hop = 0; $hop -lt 10; $hop++) {
            $request = [System.Net.WebRequest]::Create($url)
            $request.AllowAutoRedirect = $false
            $request.UserAgent = "proval-install"
            $response = $request.GetResponse()
            try {
                $location = $response.Headers["Location"]
                if ([string]::IsNullOrEmpty($location)) {
                    $buffer = New-Object System.IO.MemoryStream
                    $response.GetResponseStream().CopyTo($buffer)
                    return ,$buffer.ToArray()
                }
            } finally {
                $response.Close()
            }
            $url = New-Object System.Uri($url, $location)
            if ($url.Scheme -cne "https") {
                throw "Refusing a redirect to $url because it does not use HTTPS."
            }
        }
        throw "Too many redirects while downloading a release file."
    }

    $version = ""
    if (-not [string]::IsNullOrWhiteSpace($env:PROVAL_CLI_VERSION)) {
        $pinnedVersion = $env:PROVAL_CLI_VERSION
        if ($pinnedVersion -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') {
            throw "PROVAL_CLI_VERSION must be in X.Y.Z format, got $pinnedVersion"
        }
        $version = $pinnedVersion
    } else {
        $latestUrl = "$baseUrl/cli-latest/latest.txt"
        for ($attempt = 1; $attempt -le 3; $attempt++) {
            try {
                $candidate = [System.Text.Encoding]::UTF8.GetString((Get-ReleaseFile $latestUrl)).Trim()
                if ($candidate -match '^[0-9]+\.[0-9]+\.[0-9]+$') {
                    $version = $candidate
                    break
                }
            } catch {
                # Retry while the release pointer is being replaced.
            }
            if ($attempt -lt 3) {
                Start-Sleep -Seconds 2
            }
        }
        if ([string]::IsNullOrEmpty($version)) {
            throw "Could not read a valid latest version from $latestUrl"
        }
    }

    $installDir = $env:PROVAL_INSTALL_DIR
    if ([string]::IsNullOrWhiteSpace($installDir)) {
        if ([string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
            throw "LOCALAPPDATA is not set. Set PROVAL_INSTALL_DIR to a writable directory."
        }
        $installDir = Join-Path $env:LOCALAPPDATA "Programs\proval"
    }
    if ($installDir.Length -gt 1) {
        $installDir = $installDir.TrimEnd("\")
    }

    $installPath = Join-Path $installDir "proval.exe"
    $assetName = "proval-cli-$version-windows-x64.zip"
    $releaseUrl = "$baseUrl/cli-$version"
    $assetUrl = "$releaseUrl/$assetName"
    $sumsUrl = "$releaseUrl/SHA256SUMS"

    if ($env:PROVAL_CLI_DRY_RUN -eq "1") {
        Write-Output "version: $version"
        Write-Output "asset: $assetUrl"
        Write-Output "install path: $installPath"
        return
    }

    $tempDir = $null
    $stagedPath = $null
    try {
        $tempRoot = [System.IO.Path]::GetTempPath()
        $tempDir = Join-Path $tempRoot ("proval-install-" + [Guid]::NewGuid().ToString("N"))
        New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

        $archivePath = Join-Path $tempDir $assetName
        $sumsPath = Join-Path $tempDir "SHA256SUMS"
        [System.IO.File]::WriteAllBytes($archivePath, (Get-ReleaseFile $assetUrl))
        [System.IO.File]::WriteAllBytes($sumsPath, (Get-ReleaseFile $sumsUrl))

        $hashList = @()
        foreach ($line in Get-Content -Path $sumsPath) {
            $trimmed = $line.Trim()
            if ([string]::IsNullOrEmpty($trimmed)) {
                continue
            }
            $parts = $trimmed -split '\s+', 2
            if ($parts.Count -lt 2) {
                continue
            }
            $entryName = $parts[1].Trim()
            if ($entryName.StartsWith("*")) {
                $entryName = $entryName.Substring(1)
            }
            if ($entryName -ceq $assetName) {
                $hashList += $parts[0]
            }
        }
        if ($hashList.Count -eq 0) {
            throw "SHA256SUMS has no entry for $assetName"
        }
        if ($hashList.Count -gt 1) {
            throw "SHA256SUMS has more than one entry for $assetName"
        }
        $expectedHash = $hashList[0].ToLowerInvariant()
        $actualHash = (Get-FileHash -Path $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -cne $expectedHash) {
            throw "Checksum mismatch for $assetName"
        }

        $extractDir = Join-Path $tempDir "extract"
        Expand-Archive -Path $archivePath -DestinationPath $extractDir -Force
        $extractedPath = Join-Path $extractDir "proval.exe"
        if (-not (Test-Path -LiteralPath $extractedPath -PathType Leaf)) {
            throw "The archive does not contain proval.exe"
        }

        if (-not (Test-Path -LiteralPath $installDir -PathType Container)) {
            try {
                New-Item -ItemType Directory -Path $installDir -Force | Out-Null
            } catch {
                throw "Cannot create $installDir. Set PROVAL_INSTALL_DIR to a writable directory."
            }
        }
        $stagedPath = Join-Path $installDir (".proval-install-" + [Guid]::NewGuid().ToString("N") + ".exe")
        Copy-Item -LiteralPath $extractedPath -Destination $stagedPath -Force

        $versionOutput = (& $stagedPath --version 2>$null | Out-String).Trim()
        if ($LASTEXITCODE -ne 0) {
            throw "The downloaded binary could not be run."
        }
        if ($versionOutput -cne "proval $version") {
            throw "Downloaded binary reported '$versionOutput' but expected 'proval $version'"
        }

        $oldPath = "$installPath.old"
        if (Test-Path -LiteralPath $oldPath) {
            Remove-Item -LiteralPath $oldPath -Force -ErrorAction SilentlyContinue
        }
        $hadExisting = Test-Path -LiteralPath $installPath -PathType Leaf
        $movedOld = $false
        if ($hadExisting) {
            try {
                Move-Item -LiteralPath $installPath -Destination $oldPath -Force -ErrorAction Stop
                $movedOld = $true
            } catch {
                throw "Could not replace $installPath. Close running proval processes and try again."
            }
        }
        try {
            Move-Item -LiteralPath $stagedPath -Destination $installPath -Force -ErrorAction Stop
            $stagedPath = $null
        } catch {
            if ($movedOld -and (Test-Path -LiteralPath $oldPath)) {
                Move-Item -LiteralPath $oldPath -Destination $installPath -Force -ErrorAction SilentlyContinue
            }
            throw "Could not replace $installPath. Close running proval processes and try again."
        }
        if ($movedOld) {
            Remove-Item -LiteralPath $oldPath -Force -ErrorAction SilentlyContinue
        }

        Write-Output "Installed proval $version to $installPath"

        $pathValue = $env:PATH
        if ([string]::IsNullOrEmpty($pathValue)) {
            $pathValue = ""
        }
        $normalizedInstallDir = $installDir.TrimEnd("\")
        $inPath = $false
        foreach ($entry in ($pathValue -split ";")) {
            if ($entry.Trim().TrimEnd("\") -ieq $normalizedInstallDir) {
                $inPath = $true
                break
            }
        }
        if (-not $inPath) {
            Write-Output "Add $installDir to your user PATH:"
            if ([string]::IsNullOrEmpty([Environment]::GetEnvironmentVariable("Path", "User"))) {
                Write-Output ('  [Environment]::SetEnvironmentVariable("Path", "' + $installDir + '", "User")')
            } else {
                Write-Output ('  [Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";' + $installDir + '", "User")')
            }
        }
    } finally {
        if (-not [string]::IsNullOrEmpty($stagedPath) -and (Test-Path -LiteralPath $stagedPath)) {
            Remove-Item -LiteralPath $stagedPath -Force -ErrorAction SilentlyContinue
        }
        if (-not [string]::IsNullOrEmpty($tempDir) -and (Test-Path -LiteralPath $tempDir)) {
            Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Install-Proval
