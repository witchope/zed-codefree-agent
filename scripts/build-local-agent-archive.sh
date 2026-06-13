#!/bin/sh
set -eu

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
DIST_DIR="${ROOT}/dist"
STAGE_DIR="$(mktemp -d)"
ARCHIVE="${DIST_DIR}/codefree-o-acp-unix.tar.gz"
MANIFEST="${ROOT}/extension.toml"

cleanup() {
  rm -rf "${STAGE_DIR}"
}
trap cleanup EXIT INT TERM

mkdir -p "${DIST_DIR}" "${STAGE_DIR}/bin"
cp "${ROOT}/bin/run-codefree-acp.sh" "${STAGE_DIR}/bin/run-codefree-acp.sh"
cp "${ROOT}/bin/run-codefree-acp.js" "${STAGE_DIR}/bin/run-codefree-acp.js"
cp "${ROOT}/bin/acp-image-routing.js" "${STAGE_DIR}/bin/acp-image-routing.js"
chmod +x "${STAGE_DIR}/bin/run-codefree-acp.sh"

tar -C "${STAGE_DIR}" -czf "${ARCHIVE}" .

SHA256="$(shasum -a 256 "${ARCHIVE}" | awk '{print $1}')"

perl -0pi -e 's/sha256 = "[0-9a-f]{64}"/sha256 = "'"${SHA256}"'"/g' "${MANIFEST}"

cat <<EOF
Built archive:
  ${ARCHIVE}

SHA256:
  ${SHA256}

Manifest target value:
  file://${ARCHIVE}
Manifest sha256 updated in:
  ${MANIFEST}
EOF
