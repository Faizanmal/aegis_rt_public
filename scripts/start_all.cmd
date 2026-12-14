@echo off
setlocal
start "AEGIS RT API" cmd /c ""%~dp0start_backend.cmd""
call "%~dp0start_studio.cmd"
