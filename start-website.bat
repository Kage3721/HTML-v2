@echo off
setlocal EnableExtensions
title Light Palette Lab - Portable Start
cd /d "%~dp0"
set "ROOT=%CD%"
set "NODE_VER=v26.15.1"
set "NODE_ZIP=node-%NODE_VER%-win-x64.zip"
set "NODE_URL=https://nodejs.org/dist/%NODE_VER%/%NODE_ZIP%"
set "NODE_DIR=%ROOT%\tools\node"
set "MONGO_VER=9.0.9"
set "MONGO_ZIP=mongodb-windows-x86_64-%MONGO_VER%.zip"
set "MONGO_URL=https://fastdl.mongodb.org/windows/%MONGO_ZIP%"
set "MONGO_DIR=%ROOT%\tools\mongodb"

echo ============================================
echo  Light Palette Lab - Portable Edition
echo  Everything runs inside this folder.
echo  No installation, no admin rights needed.
echo ============================================
echo.

if not exist "tools" mkdir "tools"
if not exist "data\db" mkdir "data\db"
if not exist "data\log" mkdir "data\log"

rem ---------- Step 1: portable Node.js ----------
if exist "%NODE_DIR%\node.exe" goto node_ready
echo [1/5] Downloading Node.js %NODE_VER% (about 41 MB, first run only)...
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '%NODE_URL%' -OutFile 'tools\%NODE_ZIP%'; Expand-Archive -Path 'tools\%NODE_ZIP%' -DestinationPath 'tools\_node_extract' -Force; Move-Item 'tools\_node_extract\node-%NODE_VER%-win-x64' 'tools\node'; Remove-Item 'tools\_node_extract' -Recurse -Force; Remove-Item 'tools\%NODE_ZIP%' -Force"
if errorlevel 1 goto download_fail
if not exist "%NODE_DIR%\node.exe" goto download_fail
:node_ready
echo [1/5] Node.js ready.
set "PATH=%NODE_DIR%;%PATH%"

rem ---------- Step 2: portable MongoDB ----------
if exist "%MONGO_DIR%\bin\mongod.exe" goto mongo_ready_files
echo [2/5] Downloading MongoDB %MONGO_VER% (about 990 MB, first run only, please wait)...
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '%MONGO_URL%' -OutFile 'tools\%MONGO_ZIP%'; Expand-Archive -Path 'tools\%MONGO_ZIP%' -DestinationPath 'tools\_mongo_extract' -Force; Move-Item 'tools\_mongo_extract\mongodb-win32-x86_64-windows-%MONGO_VER%' 'tools\mongodb'; Remove-Item 'tools\_mongo_extract' -Recurse -Force; Remove-Item 'tools\%MONGO_ZIP%' -Force; Get-ChildItem 'tools\mongodb' -Recurse -Filter *.pdb | Remove-Item -Force"
if errorlevel 1 goto download_fail
if not exist "%MONGO_DIR%\bin\mongod.exe" goto download_fail
:mongo_ready_files
echo [2/5] MongoDB ready.

rem ---------- Step 3: start MongoDB with data inside this folder ----------
set "MONGO_PORT="
if not exist "data\mongod.port" goto pick_port
set /p MONGO_PORT=<"data\mongod.port"
"%NODE_DIR%\node.exe" scripts\port-check.js %MONGO_PORT%
if not errorlevel 1 goto mongo_running
set "MONGO_PORT="
:pick_port
for %%P in (27017 27018 27019) do (
  "%NODE_DIR%\node.exe" scripts\port-check.js %%P
  if errorlevel 1 if not defined MONGO_PORT set "MONGO_PORT=%%P"
)
if not defined MONGO_PORT goto port_fail
echo [3/5] Starting MongoDB on port %MONGO_PORT% (data folder: data\db)...
start "Light Palette Lab MongoDB" /min "%MONGO_DIR%\bin\mongod.exe" --dbpath "%ROOT%\data\db" --port %MONGO_PORT% --bind_ip 127.0.0.1 --logpath "%ROOT%\data\log\mongod.log" --logappend
echo %MONGO_PORT%>"data\mongod.port"
for /L %%I in (1,1,60) do (
  "%NODE_DIR%\node.exe" scripts\port-check.js %MONGO_PORT%
  if not errorlevel 1 goto mongo_running
  timeout /t 1 >nul
)
echo MongoDB did not start in time. Please check data\log\mongod.log
goto fail
:mongo_running
echo [3/5] MongoDB is running on port %MONGO_PORT%.

rem ---------- Step 4: .env and packages ----------
for /f %%P in ('"%NODE_DIR%\node.exe" scripts\ensure-env.js %MONGO_PORT%') do set "WEB_PORT=%%P"
if not defined WEB_PORT set "WEB_PORT=3000"
"%NODE_DIR%\node.exe" scripts\port-check.js %WEB_PORT%
if not errorlevel 1 goto web_already_running
if exist "node_modules\express" goto packages_ready
echo [4/5] Installing website packages (first run only)...
call "%NODE_DIR%\npm.cmd" install --omit=dev
if errorlevel 1 goto fail
:packages_ready
echo [4/5] Website packages ready.

rem ---------- Step 5: start website ----------
echo [5/5] Starting website at http://localhost:%WEB_PORT%
echo Keep this window open while using the website.
echo To stop: close this window, then double-click stop-website.bat
start /b cmd /c "timeout /t 4 >nul & start http://localhost:%WEB_PORT%"
"%NODE_DIR%\node.exe" server.js
echo.
echo Website stopped. Remember to double-click stop-website.bat
echo before zipping this folder to take your data with you.
pause
exit /b 0

:web_already_running
echo The website port %WEB_PORT% is already in use.
echo The website may already be running. Opening the browser...
start http://localhost:%WEB_PORT%
echo If that page is not this website, close the other program using port %WEB_PORT% and try again.
pause
exit /b 0

:download_fail
echo.
echo Download or unzip failed. Please check your internet connection and try again.
echo Nothing was installed on this computer; everything stays in this folder.
goto fail

:port_fail
echo.
echo Ports 27017, 27018 and 27019 are all in use. Cannot start MongoDB.
goto fail

:fail
echo.
echo Something went wrong. The window stays open so you can read the message above.
pause
exit /b 1
