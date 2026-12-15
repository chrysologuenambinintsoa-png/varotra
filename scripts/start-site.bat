@echo off
setlocal
cd /d "%~dp0..\varotra-site"

where py >nul 2>nul
if %errorlevel%==0 (
  start "VAROTRA site" py -3 -m http.server 8000 --bind 127.0.0.1
) else (
  where python >nul 2>nul
  if %errorlevel%==0 (
    start "VAROTRA site" python -m http.server 8000 --bind 127.0.0.1
  ) else (
    echo Python 3 est requis pour demarrer le site vitrine.
    pause
    exit /b 1
  )
)

timeout /t 1 /nobreak >nul
start "" "http://127.0.0.1:8000/"
exit /b 0
