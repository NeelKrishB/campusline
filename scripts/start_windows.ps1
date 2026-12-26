$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $RootDir

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env from .env.example"
}

Set-Location "$RootDir\backend"
if (-not (Test-Path ".venv")) {
    python -m venv .venv
}

& .\.venv\Scripts\pip.exe install -r requirements.txt -q
& .\.venv\Scripts\alembic.exe upgrade head
& .\.venv\Scripts\python.exe -m app.seed

$LanIp = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -match "Wi-Fi|Ethernet" -and $_.IPAddress -notlike "169.*" } | Select-Object -First 1 -ExpandProperty IPAddress)
if (-not $LanIp) { $LanIp = "localhost" }

Write-Host ""
Write-Host "=========================================================="
Write-Host " CampusLine API + Web is starting!"
Write-Host " Laptop Browser : http://localhost:8000"
Write-Host " Phones on Wi-Fi: http://${LanIp}:8000"
Write-Host " API Docs       : http://localhost:8000/docs"
Write-Host "=========================================================="
Write-Host ""
& .\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 8000
