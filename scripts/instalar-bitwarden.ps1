# Baixa a extensao do Bitwarden (versao para Edge, release oficial do GitHub) e coloca na pasta de
# extensoes do Kestrel, que carrega ao abrir. O painel dela abre pelo menu de tres pontos.
#
# Uso:  powershell -ExecutionPolicy Bypass -File scripts\instalar-bitwarden.ps1 [-Versao 2026.11.1]
param([string]$Versao = "2026.11.1")
$ErrorActionPreference = "Stop"

$destino = Join-Path $env:LOCALAPPDATA "io.github.wiliammp.kestrel\extensoes\bitwarden"
$url = "https://github.com/bitwarden/clients/releases/download/browser-v$Versao/bit-dist-edge-$Versao.zip"
$temp = Join-Path ([IO.Path]::GetTempPath()) "kestrel-bitwarden-$Versao"
$zip = "$temp.zip"

Write-Host "Baixando $url"
Invoke-WebRequest $url -OutFile $zip
if (Test-Path $temp) { Remove-Item $temp -Recurse -Force }
Expand-Archive $zip -DestinationPath $temp
if (-not (Test-Path (Join-Path $temp "manifest.json"))) { throw "O zip nao tem manifest.json: nao parece a extensao" }

if (Test-Path $destino) { Remove-Item $destino -Recurse -Force }
New-Item -ItemType Directory -Force (Split-Path $destino) | Out-Null
Move-Item $temp $destino
Remove-Item $zip

Write-Host "Bitwarden $Versao instalado em $destino"
Write-Host "Abra o Kestrel: o Bitwarden aparece no menu de tres pontos."
