@echo off
setlocal EnableExtensions
title Light Palette Lab - Portable Stop
cd /d "%~dp0"
set "ROOT=%CD%"
set "NODE_DIR=%ROOT%\tools\node"

echo ============================================
echo  Light Palette Lab - Stop Portable Database
echo ============================================
echo.
echo First close the website window (start-website.bat),
echo then press any key here to stop MongoDB cleanly.
pause >nul
echo.
if exist "%NODE_DIR%\node.exe" goto stop_db
echo Portable Node.js not found. MongoDB was probably never started.
goto done
:stop_db
"%NODE_DIR%\node.exe" scripts\stop-mongodb.js
:done
echo.
echo Done. Your accounts and works are saved in the data folder.
echo Now zip this WHOLE folder and take it with you.
echo Next time: unzip anywhere and double-click start-website.bat.
pause
exit /b 0
