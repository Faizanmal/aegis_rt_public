@echo off
setlocal
pushd "%~dp0.."
if not defined QNX_TARGET (
  if not defined QNX_SDP_HOME (
    echo Set QNX_SDP_HOME to the QNX SDP 8.0 install directory, or load qnxsdp-env.bat before launch.
    popd
    exit /b 2
  )
  if not exist "%QNX_SDP_HOME%\qnxsdp-env.bat" (
    echo QNX environment script not found at "%QNX_SDP_HOME%\qnxsdp-env.bat".
    popd
    exit /b 2
  )
  call "%QNX_SDP_HOME%\qnxsdp-env.bat"
  if errorlevel 1 (popd & exit /b 2)
)
python -m uvicorn aegisrt.api:app --host 127.0.0.1 --port 8765 --no-access-log
set "AEGIS_EXIT=%ERRORLEVEL%"
popd
exit /b %AEGIS_EXIT%
