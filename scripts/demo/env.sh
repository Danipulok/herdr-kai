#!/usr/bin/env bash
# Runs a command against the screenshot sandbox in `$HERDR_DEMO`: its own home, runtime directory, Herdr core and X display.
#  Linux only, since the sandbox draws on Xvfb.
set -euo pipefail
demo="${HERDR_DEMO:?run it through a just demo-* recipe, which sets HERDR_DEMO}"
display=""
[ -f "$demo/display" ] && display=$(cat "$demo/display")
exec env -u DBUS_SESSION_BUS_ADDRESS -u WAYLAND_DISPLAY -u HC_SESSION -u HC_TERMINAL_ID -u HC_SCOPE -u HC_TERMINAL_SOCKET \
    HOME="$demo/home" XDG_RUNTIME_DIR="$demo/run" XDG_CONFIG_HOME="$demo/home/.config" \
    XDG_STATE_HOME="$demo/home/.local/state" XDG_DATA_HOME="$demo/home/.local/share" XDG_CACHE_HOME="$demo/home/.cache" \
    DISPLAY="$display" XAUTHORITY="$demo/Xauthority" HERDR_TELEMETRY=0 HERDR_APP_NO_SOUND=1 "$@"
