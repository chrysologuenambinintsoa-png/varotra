@echo off
setlocal
cd /d "%~dp0.."

echo Starting VAROTRA API...
start "VAROTRA API" cmd /k cargo run -p varotra-server

set /a attempts=0
:wait_api
curl.exe -fsS http://127.0.0.1:8080/health >nul 2>&1
if not errorlevel 1 goto start_portal
set /a attempts+=1
if %attempts% GEQ 120 (
  echo.
  echo VAROTRA API did not become ready after 120 seconds.
  echo Check the "VAROTRA API" window for startup errors.
  pause
  exit /b 1
)
timeout /t 1 /nobreak >nul
goto wait_api

:start_portal
echo Starting VAROTRA portal...
start "VAROTRA PORTAL" cmd /k npm run portal:dev
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:3000/?portal=license"
endlocal
