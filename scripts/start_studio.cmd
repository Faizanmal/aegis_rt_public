@echo off
setlocal
pushd "%~dp0..\studio"
if not exist node_modules (
  echo Frontend dependencies are missing. Run npm ci in the studio directory first.
  popd
  exit /b 2
)
npm run dev
set "AEGIS_EXIT=%ERRORLEVEL%"
popd
exit /b %AEGIS_EXIT%
