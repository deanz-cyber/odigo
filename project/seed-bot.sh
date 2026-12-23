#!/usr/bin/env bash
set -euo pipefail
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$script_dir/.env" ]]; then
    exec node --env-file="$script_dir/.env" "$script_dir/operations/seed-bot.mjs" "$@"
fi
exec node "$script_dir/operations/seed-bot.mjs" "$@"
