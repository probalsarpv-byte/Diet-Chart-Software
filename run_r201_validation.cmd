@echo off`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0run_r201_validation.ps1"`r`nexit /b %errorlevel%`r`n
