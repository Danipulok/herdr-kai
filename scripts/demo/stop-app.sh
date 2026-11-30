#!/usr/bin/env bash
# Stops every process whose `HOME` is the sandbox's, which leaves the live Herdr alone. Linux only: reads `/proc`.
set -euo pipefail
home="${HERDR_DEMO:?run it through a just demo-* recipe, which sets HERDR_DEMO}/home"
ours() {
    for process in $(pgrep -u "$(id -u)"); do
        tr '\0' '\n' 2>/dev/null < "/proc/$process/environ" | grep -qx "HOME=$home" && echo "$process"
    done
    return 0
}

mapfile -t processes < <(ours)
[ "${#processes[@]}" -eq 0 ] && exit 0
kill "${processes[@]}" 2>/dev/null || true

for _ in $(seq 20); do
    [ -z "$(ours)" ] && exit 0
    sleep 0.5
done
echo "stop-app.sh: sandbox processes still running: $(ours | tr '\n' ' ')" >&2
exit 1
