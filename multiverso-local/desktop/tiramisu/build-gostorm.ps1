param([Parameter(Mandatory=$true)][string]$Upstream, [string]$Go = 'go')
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $Upstream).Path
$api = Join-Path $source 'internal/gostorm/web/api'
$entry = New-Item -ItemType Directory -Path (Join-Path $source 'cmd/multiverso-gostorm') -Force
Copy-Item (Join-Path $PSScriptRoot 'gostorm-main.go') (Join-Path $entry.FullName 'main.go')
Copy-Item (Join-Path $PSScriptRoot 'gostorm-share.go') (Join-Path $api 'multiverso_share.go')
$route = Join-Path $api 'route.go'
$original = [IO.File]::ReadAllText($route)
$updated = $original.Replace('authorized.POST("/torrents", torrents)', "authorized.POST(""/torrents"", torrents)`n`tauthorized.POST(""/multiverso/share"", multiversoShare)")
if ($updated -eq $original) { throw 'No se encontró el registro de rutas de GoStorm' }
[IO.File]::WriteAllText($route, $updated)
$target = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../vendor')) 'gostorm.exe'
Push-Location -LiteralPath $source
try {
  $env:CGO_ENABLED = '0'
  & $Go build -trimpath -ldflags '-s -w' -o $target ./cmd/multiverso-gostorm
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo compilar GoStorm' }
} finally {
  Pop-Location
  [IO.File]::WriteAllText($route, $original)
}
