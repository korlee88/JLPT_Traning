param(
  [string]$BindAddress = '192.168.219.104',
  [int]$Port = 8767
)

$previewDirectory = Join-Path $env:LOCALAPPDATA 'JLPT-Preview'
$server = Join-Path $PSScriptRoot 'local_sync.py'
$database = Join-Path $previewDirectory 'accounts/learning.sqlite3'
$certificate = Join-Path $previewDirectory 'tls/server.pem'
$privateKey = Join-Path $previewDirectory 'tls/server.key'

py -3 $server --bind $BindAddress --port $Port --db $database --cert $certificate --key $privateKey
exit $LASTEXITCODE
