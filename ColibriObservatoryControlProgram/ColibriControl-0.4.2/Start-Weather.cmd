@echo off
cd /d "%~dp0"
where py.exe >nul 2>&1
if errorlevel 1 (python weather.py) else (py -3 weather.py)
if errorlevel 1 pause
