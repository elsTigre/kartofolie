@echo off
cd /d "%~dp0"
where cloudflared >nul 2>nul
if errorlevel 1 (
  echo cloudflared n est pas installe. Lance d abord cette commande, puis relance ce fichier :
  echo   winget install Cloudflare.cloudflared
  pause
  exit /b 1
)
if not exist node_modules call npm install
start "Kartofolie - serveur" cmd /k node server.js
echo.
echo Partage a tes amis l adresse https://....trycloudflare.com qui s affiche ci-dessous.
echo Elle change a chaque lancement. Ferme cette fenetre pour couper l acces.
echo.
cloudflared tunnel --url http://localhost:3000
pause
