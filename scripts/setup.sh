#!/bin/bash
# Kept so older instructions still work. The real setup is setup.mjs (any OS).
exec node "$(dirname "$0")/setup.mjs" "$@"
