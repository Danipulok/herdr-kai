#!/usr/bin/env bash
# Stops the screenshot sandbox in `$HERDR_DEMO` and deletes it. Linux only, like `up.sh`.
set -euo pipefail
demo="${HERDR_DEMO:?run it through just demo-down, which sets HERDR_DEMO}"
here="$(cd "$(dirname "$0")" && pwd)"
[ -d "$demo" ] || exit 0

"$here/env.sh" hc server stop >/dev/null 2>&1 || true
"$here/stop-app.sh"
rm -rf "$demo"
