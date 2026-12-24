#!/usr/bin/env bash
# Moves a herdr-app home ($1) off the `my-t3` layout of 2.x onto `herdr-kai`, once: the sizes, theme and hidden parts
#  you set on the old layout, the inbox's saved state, the app switched, and last your keys of `layout:my-t3` copied
#  with the old commands renamed. It runs only while `keys.json` has no `layout:herdr-kai` yet, which this script or
#  `just deploy` right after it adds, so a run that failed halfway is finished by the next one, and a later deploy
#  never switches you again, also after you went back. The old layout, its keys and the `t3-*` mods stay, which is the way back.
set -euo pipefail
home=$1
keys="$home/keys.json"

if [ -f "$keys" ] && jq -e 'has("layout:herdr-kai")' "$keys" > /dev/null; then exit 0; fi

# Herdr keeps what you set on a layout (sizes, theme, hidden parts) in a file named after it, and both layouts share their node ids.
#  https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/src/window.rs#L207-L209
state="$home/layouts/.state"
if [ -f "$state/my-t3.json" ] && [ ! -e "$state/herdr-kai.json" ]; then
    cp "$state/my-t3.json" "$state/herdr-kai.tmp"
    mv "$state/herdr-kai.tmp" "$state/herdr-kai.json"
fi

store=$(ls -t "$home/data/t3-inbox"/store*.json 2> /dev/null | head -1 || true)
if [ -n "$store" ] && [ ! -e "$home/data/inbox/store.json" ]; then
    mkdir -p "$home/data/inbox"
    cp "$store" "$home/data/inbox/store.tmp"
    mv "$home/data/inbox/store.tmp" "$home/data/inbox/store.json"
fi

# A running app is switched through its CLI, a stopped one in the file it reads on start.
if jq -e '.layout == "my-t3"' "$home/shared.json" > /dev/null 2>&1; then
    if ! herdr-app do layout.switch --name herdr-kai > /dev/null 2>&1; then
        jq '.layout = "herdr-kai"' "$home/shared.json" > "$home/shared.tmp"
        mv "$home/shared.tmp" "$home/shared.json"
    fi
fi

if [ -f "$keys" ] && jq -e 'has("layout:my-t3")' "$keys" > /dev/null; then
    jq 'def renamed: sub("^t3-chrome[.]"; "sidebar-head.") | sub("^t3-tabs[.]"; "tab-bar.") | sub("^t3-inbox[.]"; "inbox.");
        .["layout:herdr-kai"] = (.["layout:my-t3"] | map_values(
            if type == "string" then renamed
            elif type == "object" and (.command | type) == "string" then .command |= renamed
            else . end))' "$keys" > "$keys.tmp"
    mv "$keys.tmp" "$keys"
fi
