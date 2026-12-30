#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")/.."

node --input-type=module -e 'import { assessNodeRuntime } from "./packages/core/runtime-support.mjs"; const result = assessNodeRuntime(process.versions.node); console.log((result.supported ? "PASS " : "FAIL ") + result.message); if (!result.supported) process.exit(1); if (!result.securityCurrent) console.error("WARN: " + result.message);'

key=${TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY-}

if [ "${#key}" -lt 24 ]; then
  if [ ! -t 0 ]; then
    echo "Set TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY before starting the API." >&2
    exit 1
  fi

  printf "Administrator secret (at least 24 characters): "
  stty -echo
  trap 'stty echo' 0
  trap 'stty echo; exit 1' HUP INT TERM
  IFS= read -r key
  stty echo
  trap - 0 HUP INT TERM
  printf "\n"
fi

TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY=$key
export TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY

if ! node -e 'process.exit(/^[\x21-\x7e]{24,256}$/.test(process.env.TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY || "") ? 0 : 1)'; then
  echo "Administrator key must contain 24-256 printable ASCII characters with no whitespace." >&2
  exit 1
fi

npm run api
