@echo off
REM VAROTRA — démarrage développement Windows
REM Prérequis : Node.js ≥18, Rust (rustup), VS Build Tools 2022
cd /d "%~dp0.."
if not exist node_modules ( npm install || goto :err )
cargo test --workspace -q
npm run tauri dev
goto :eof
:err
echo Erreur : vérifiez Node.js, Rust et VS Build Tools.
pause
