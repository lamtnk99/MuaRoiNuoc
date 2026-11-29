@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo [Hon Roi] Lan dau tien: dang tao moi truong Python...
  py -3.12 -m venv .venv
  if errorlevel 1 goto :error
)

".venv\Scripts\python.exe" -c "import ev3_control_web, fastapi, jinja2, multipart, uvicorn" >nul 2>&1
if errorlevel 1 (
  echo [Hon Roi] Lan dau tien: dang cai cac thu vien can thiet...
  ".venv\Scripts\python.exe" -m pip install -e .
  if errorlevel 1 goto :error
)

for /f "delims=" %%V in ('".venv\Scripts\python.exe" -c "import ev3_control_web; print(ev3_control_web.__version__)"') do set "APP_VERSION=%%V"
set "APP_PORT="
for /f "delims=" %%P in ('".venv\Scripts\python.exe" tools\select_local_port.py') do set "APP_PORT=%%P"
if not defined APP_PORT goto :error
set "APP_PATH=/"
rem SPIKE now runs from the main performance page; configure it in /admin/robots.
set "APP_URL=http://127.0.0.1:%APP_PORT%%APP_PATH%"
echo [Hon Roi] Khoi dong ban %APP_VERSION% tai %APP_URL%
".venv\Scripts\python.exe" -m ev3_control_web --port %APP_PORT% --page %APP_PATH% --open
goto :eof

:error
echo.
echo Khong the khoi dong website. Hay kiem tra Python 3.12 va ket noi Internet trong lan cai dau.
pause
exit /b 1
