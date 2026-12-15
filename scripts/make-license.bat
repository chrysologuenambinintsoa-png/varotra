@echo off
REM VAROTRA — OUTIL EDITEUR : générer une licence signée (jamais distribuer aux clients)
REM Usage : make-license.bat "Nom du client" perpetual 0 license.lic
REM         make-license.bat "Nom du client" term 365 license.lic
cd /d "%~dp0.."
if "%~1"=="" ( echo Usage : make-license.bat "Client" perpetual^|term^|demo jours fichier & pause & exit /b 1 )
if "%LOCALAPPDATA%"=="" ( echo Erreur : LOCALAPPDATA est introuvable. & pause & exit /b 1 )
set "LICENSE_KEY=%LOCALAPPDATA%\VAROTRA\license-keys\varotra-private.b64"
if not exist "%LICENSE_KEY%" (
  echo Erreur : cle privee introuvable : "%LICENSE_KEY%"
  echo Placez la cle de signature dans ce dossier protege, sans la committer.
  pause
  exit /b 1
)
set DAYS=
if not "%~3"=="0" set DAYS=--days %~3
cargo run -p varotra-license-generator -- generate --key "%LICENSE_KEY%" --licensee "%~1" --type %~2 %DAYS% --output "%~4" --format file
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" echo Erreur : generation de licence echouee.
pause
exit /b %RESULT%
