@echo off
REM VAROTRA — compilation release + installateurs Windows (NSIS .exe + WiX .msi)
REM Prérequis : Node.js ≥18, Rust, VS Build Tools 2022 (workload C++)
cd /d "%~dp0.."
echo === Tests backend ===
cargo test --workspace || goto :err
echo === Tests frontend ===
call npm test || goto :err
echo === Compilation + bundle ===
call npm run tauri build || goto :err
echo.
echo Installateurs produits dans src-tauri\target\release\bundle\
echo   NSIS : VAROTRA-Setup.exe
echo   WiX  : VAROTRA-Setup.msi
pause
goto :eof
:err
echo La compilation a echoue — consultez les messages ci-dessus.
pause
