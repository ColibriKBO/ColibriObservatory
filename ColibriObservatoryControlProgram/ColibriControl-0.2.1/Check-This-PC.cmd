@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
py -3 -c "import sys;sys.exit(sys.version_info < (3,9))" >nul 2>&1
if not errorlevel 1 (
  py -3 integrations.py inventory
  goto :finished
)
python -c "import sys;sys.exit(sys.version_info < (3,9))" >nul 2>&1
if errorlevel 1 (
  echo Python 3.9 or newer is required. Try your Python 3.11 environment.
  pause
  exit /b 1
)
python integrations.py inventory
:finished
if errorlevel 1 echo Command failed. Review the message above.
pause
endlocal
