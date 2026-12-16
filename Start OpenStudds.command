#!/bin/sh
cd "$(dirname "$0")" || exit 1
PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! command -v node >/dev/null 2>&1; then
  echo "OpenStudds needs Node.js 20 or newer. Install it from https://nodejs.org, then open this file again."
  exit 1
fi
node server.js
