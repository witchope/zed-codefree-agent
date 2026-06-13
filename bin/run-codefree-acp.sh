#!/bin/sh
set -eu

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
export CODEFREE_ACP_DEBUG_FILE="/tmp/codefree-acp-debug.log"
exec node "${ROOT}/run-codefree-acp.js" "$@"
