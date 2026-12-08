@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0run_r201_validation.ps1"
exit /b %errorlevel%
