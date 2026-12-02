#!/bin/bash
# Run this once after cloning. Checks and installs what webpage-restyle needs.
# Re-running is safe — it skips anything already installed.

set -e
PASS="✓" FAIL="✗"

echo "Checking webpage-restyle dependencies..."
echo ""

BLOCKED=0

# Node.js — can't auto-install
if node --version >/dev/null 2>&1; then
  echo "$PASS Node.js $(node --version)"
else
  echo "$FAIL Node.js not found."
  echo "   Install it from https://nodejs.org (LTS version)"
  BLOCKED=1
fi

# Chrome — can't auto-install
if [ -d "/Applications/Google Chrome.app" ]; then
  echo "$PASS Google Chrome found"
else
  echo "$FAIL Google Chrome not found."
  echo "   Download from https://google.com/chrome"
  BLOCKED=1
fi

[ "$BLOCKED" = "1" ] && echo "" && echo "Fix the above then re-run setup.sh" && exit 1

# Playwright — auto-install via npx cache
PW=$(ls -td ~/.npm/_npx/*/node_modules/playwright 2>/dev/null | head -1)
if [ -n "$PW" ]; then
  echo "$PASS Playwright found at $PW"
else
  echo "Installing Playwright..."
  npx playwright install chromium 2>&1 | tail -3
  PW=$(ls -td ~/.npm/_npx/*/node_modules/playwright 2>/dev/null | head -1)
  echo "$PASS Playwright installed"
fi

echo ""
if [ "$BLOCKED" = "1" ]; then
  echo "Fix the items above, then re-run setup.sh"
  exit 1
else
  echo "All dependencies ready."
  echo "Next: run scripts/chrome-launch.sh to start the study Chrome."
fi
