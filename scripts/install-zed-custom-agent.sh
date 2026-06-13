#!/bin/sh
set -eu

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
SETTINGS_FILE="${HOME}/.config/zed/settings.json"
COMMAND_PATH="${ROOT}/bin/run-codefree-acp.sh"

if [ ! -f "${SETTINGS_FILE}" ]; then
  echo "Zed settings file not found: ${SETTINGS_FILE}" >&2
  exit 1
fi

if grep -q '"codefree-o"[[:space:]]*:' "${SETTINGS_FILE}"; then
  echo "codefree-o is already present in ${SETTINGS_FILE}"
  exit 0
fi

export SETTINGS_FILE COMMAND_PATH
perl -0pi -e '
  my $command = $ENV{"COMMAND_PATH"};
  my $insert = qq{    "codefree-o": {\n      "type": "custom",\n      "command": "$command",\n      "args": [],\n      "env": {}\n    },\n};
  s/"agent_servers": \{\n/"agent_servers": {\n$insert/s or die "agent_servers block not found\n";
' "${SETTINGS_FILE}"

echo "Installed codefree-o custom agent into ${SETTINGS_FILE}"
