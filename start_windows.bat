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
echo [Hon Roi] Khoi dong ban %APP_VERSION% tai http://127.0.0.1:8000
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" "http://127.0.0.1:8000"
) else if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "http://127.0.0.1:8000"
) else if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" (
  start "" "%LocalAppData%\Google\Chrome\Application\chrome.exe" "http://127.0.0.1:8000"
) else (
  echo [Hon Roi] Khong tim thay Chrome; mo bang trinh duyet mac dinh.
  start "" "http://127.0.0.1:8000"
)
".venv\Scripts\python.exe" -m ev3_control_web
goto :eof

:error
echo.
echo Khong the khoi dong website. Hay kiem tra Python 3.12 va ket noi Internet trong lan cai dau.
pause
exit /b 1
