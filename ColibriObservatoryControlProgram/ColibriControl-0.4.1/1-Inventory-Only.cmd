@echo off
cd /d "%~dp0"
where py.exe >nul 2>&1
if errorlevel 1 (python inventory.py) else (py -3 inventory.py)
pause
