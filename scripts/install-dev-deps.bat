@echo off
REM VAROTRA — préparation environnement de développement Windows
where node >nul 2>nul || echo ⚠ Installez Node.js ≥ 18 (https://nodejs.org)
where cargo >nul 2>nul || echo ⚠ Installez Rust (https://rustup.rs)
rustup target add x86_64-pc-windows-msvc
cd /d "%~dp0.."
npm install
npm install-scripts approve esbuild 2>nul
npm rebuild esbuild 2>nul
echo Environnement prêt. Utilisez scripts\dev-windows.bat pour démarrer.
pause
