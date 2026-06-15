@echo off
setlocal

set "ROOT=%~dp0"
if defined TEMP (
  set "CODEFREE_ACP_DEBUG_FILE=%TEMP%\codefree-acp-debug.log"
) else (
  set "CODEFREE_ACP_DEBUG_FILE=%TMP%\codefree-acp-debug.log"
)

node "%ROOT%run-codefree-acp.js" %*
