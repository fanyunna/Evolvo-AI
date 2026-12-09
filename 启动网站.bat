@echo off
cd /d "%~dp0"

rem 端口统一从这里读取，默认 8001；如需改端口，可先 set EVOLVE_PORT=xxxx
if not defined EVOLVE_PORT set "EVOLVE_PORT=8001"

set "PYEXE="
if exist "D:\anaconda1\python.exe" set "PYEXE=D:\anaconda1\python.exe"
if not defined PYEXE if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not defined PYEXE if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
if not defined PYEXE (where py >nul 2>nul && set "PYEXE=py")
if not defined PYEXE set "PYEXE=python"

echo Starting Evolve AI with: %PYEXE%

echo Checking backend dependencies...
"%PYEXE%" -c "import fastapi, uvicorn, sqlalchemy, jwt" >nul 2>nul
if errorlevel 1 (
  echo Dependencies missing, installing automatically...
  "%PYEXE%" -m pip install -r backend\requirements.txt
  if errorlevel 1 (
    echo.
    echo [ERROR] Failed to install dependencies.
    echo Please run manually: py -m pip install -r backend\requirements.txt
    pause
    exit /b 1
  )
)

echo Open http://127.0.0.1:%EVOLVE_PORT% in your browser.
echo.

start "" /b cmd /c "timeout /t 4 >nul & start http://127.0.0.1:%EVOLVE_PORT%"
"%PYEXE%" run.py

echo.
echo Server stopped. Press any key to close.
pause >nul
