$env:PORT = "3001"
$env:FFWS_SANDBOX = "1"
$env:FFWS_DATA_DIR = "./var_test"
Write-Host "Starting FFWS Sandbox on http://localhost:3001 (data: ./var_test)..." -ForegroundColor Green
node server.js
