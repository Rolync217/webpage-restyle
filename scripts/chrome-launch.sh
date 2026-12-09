#!/bin/bash
# Kept so older instructions still work. The real launcher is chrome-launch.mjs (any OS).
exec node "$(dirname "$0")/chrome-launch.mjs" "$@"
