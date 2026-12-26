param(
    [switch]$Run
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "=== Space Setup ===" -ForegroundColor Cyan

# Check prerequisites
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: Python 3.11+ is not installed or not on PATH." -ForegroundColor Red
    Write-Host "Download it from https://www.python.org/downloads/ (check 'Add Python to PATH')."
    exit 1
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: Node.js 20+ is not installed or not on PATH." -ForegroundColor Red
    Write-Host "Download it from https://nodejs.org/"
    exit 1
}

# Backend virtual environment
$VenvPython = Join-Path $Root "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
    Write-Host "[1/4] Creating Python virtual environment..." -ForegroundColor Yellow
    python -m venv (Join-Path $Root "backend\.venv")
}

Write-Host "[2/4] Ensuring Python dependencies..." -ForegroundColor Yellow
& $VenvPython -m pip install --disable-pip-version-check -q -r (Join-Path $Root "backend\requirements.txt")

# Backend .env
$EnvFile = Join-Path $Root "backend\.env"
if (-not (Test-Path $EnvFile)) {
    Copy-Item (Join-Path $Root "backend\.env.example") $EnvFile
    Write-Host "[3/4] Created backend\.env (add STEAMGRIDDB_API_KEY later for online artwork)." -ForegroundColor Green
} else {
    Write-Host "[3/4] backend\.env already exists." -ForegroundColor DarkGray
}

# Frontend packages
if (-not (Test-Path (Join-Path $Root "node_modules"))) {
    Write-Host "[4/4] Installing frontend dependencies..." -ForegroundColor Yellow
    npm install
} else {
    Write-Host "[4/4] node_modules already installed." -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "Setup complete!" -ForegroundColor Green

if ($Run) {
    $UseTauri = (Get-Command cargo -ErrorAction SilentlyContinue) -ne $null
    if ($UseTauri) {
        Write-Host "Starting Space desktop app (Tauri)..." -ForegroundColor Cyan
        npm run tauri dev
    } else {
        Write-Host "Rust/Cargo not found — starting Space in browser mode." -ForegroundColor Cyan
        Write-Host "Open http://127.0.0.1:5173 once ready (press Ctrl+C to stop)." -ForegroundColor DarkGray
        $BackendProc = Start-Process -FilePath $VenvPython -ArgumentList "-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", "8742" -WorkingDirectory $Root -PassThru -WindowStyle Hidden
        try {
            npm run dev
        } finally {
            if ($BackendProc -and -not $BackendProc.HasExited) {
                Stop-Process -Id $BackendProc.Id -Force -ErrorAction SilentlyContinue
            }
        }
    }
}
