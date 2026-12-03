param(
    [Parameter(Mandatory)][string]$Apk,
    [Parameter(Mandatory)][string]$Sha256,
    [Parameter(Mandatory)][string]$CertificateSha256,
    [Parameter(Mandatory)][int]$MinimumVersion
)
$ErrorActionPreference = 'Stop'
if (!$env:ANDROID_HOME) { throw 'Define ANDROID_HOME.' }
$buildTools = Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
if ((Get-FileHash -LiteralPath $Apk -Algorithm SHA256).Hash -ne $Sha256) { throw 'El APK no coincide con el archivo publicado.' }
$verified = & (Join-Path $buildTools 'apksigner.bat') verify --print-certs $Apk
if ($LASTEXITCODE -ne 0) { throw 'El APK no tiene una firma válida.' }
$certificate = [regex]::Match(($verified -join [Environment]::NewLine),'Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})').Groups[1].Value
if ($certificate -ne $CertificateSha256) { throw 'El APK fue firmado con otro certificado.' }
$badging = & (Join-Path $buildTools 'aapt2.exe') dump badging $Apk
if ($LASTEXITCODE -ne 0) { throw 'No se pudo leer la identidad del APK.' }
$package = [regex]::Match(($badging -join [Environment]::NewLine),"package: name='local.multiverso.luma.android' versionCode='([0-9]+)'")
if (!$package.Success -or [int]$package.Groups[1].Value -lt $MinimumVersion) { throw 'El identificador o la versión no son válidos.' }
Write-Output 'Firma, SHA-256, identidad y versión verificados.'
