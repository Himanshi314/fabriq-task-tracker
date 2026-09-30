#!/bin/sh
# Use an installed Node 24 runtime, or the project-local runtime on this Mac.
set -eu
cd "$(dirname "$0")/.."
if command -v node >/dev/null 2>&1; then
  exec npm "$@"
fi
if [ -x .tools/node-v24.21.0-darwin-arm64/bin/node ]; then
  PATH="$PWD/.tools/node-v24.21.0-darwin-arm64/bin:$PATH"
  export PATH
  exec npm "$@"
fi
echo 'Install Node.js 24 LTS first: https://nodejs.org/' >&2
exit 1
