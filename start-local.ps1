$ErrorActionPreference = "Stop"
Set-Location "$PSScriptRoot\hub"

# Auto-enable local proxy if port 7890 (Clash/mihomo/Bettbox) is listening
$proxyOpen = $false
try {
  $tcp = New-Object System.Net.Sockets.TcpClient
  $ar = $tcp.BeginConnect("127.0.0.1", 7890, $null, $null)
  $proxyOpen = $ar.AsyncWaitHandle.WaitOne(250, $false) -and $tcp.Connected
  $tcp.Close()
} catch {}

if ($proxyOpen -and -not $env:HTTPS_PROXY) {
  $scheme = "http:" + "//"
  $env:NODE_USE_ENV_PROXY = "1"
  $env:HTTP_PROXY = "${scheme}127.0.0.1:7890"
  $env:HTTPS_PROXY = "${scheme}127.0.0.1:7890"
  $env:NO_PROXY = "127.0.0.1,localhost"
  Write-Host "[start-local] Detected local proxy on 127.0.0.1:7890 -> enabled NODE_USE_ENV_PROXY" -ForegroundColor Cyan
}

$port = if ($env:PORT) { $env:PORT } else { "8787" }
$scheme = "http:" + "//"
Write-Host "[start-local] Desktop URL : ${scheme}127.0.0.1:${port}" -ForegroundColor Green
Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
  $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*"
} | ForEach-Object {
  Write-Host "[start-local] Mobile/LAN  : ${scheme}$($_.IPAddress):${port}  ($($_.InterfaceAlias))" -ForegroundColor Yellow
}

node --no-warnings src/server.mjs
