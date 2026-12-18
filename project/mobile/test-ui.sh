#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if [[ -z "${ODIGO_CHROMIUM:-}" ]]; then npx --no-install playwright install chromium; fi
npm run test:ui
