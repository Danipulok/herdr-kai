#!/usr/bin/env bash
# Builds the screenshot sandbox in `$HERDR_DEMO`: a second Herdr with its own home and core on Xvfb, this repository's mods
#  deployed over herdr-t3's, two folders, four spaces in made-up git repositories and two archived spaces.
#  Usage: up.sh <herdr-t3 checkout>. Linux only, since the sandbox draws on Xvfb.
set -euo pipefail
demo="${HERDR_DEMO:?run it through just demo-up, which sets HERDR_DEMO}"
t3="${1:?usage: up.sh <herdr-t3 checkout>}"
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
sandbox() { "$here/env.sh" "$@"; }

for tool in xvfb-run herdr-app hc jq git just; do
    command -v "$tool" >/dev/null || { echo "up.sh: $tool is not on PATH" >&2; exit 1; }
done
[ -d "$t3/mods" ] && [ -d "$t3/layouts" ] || { echo "up.sh: $t3 has no mods/ and layouts/, give a herdr-t3 checkout" >&2; exit 1; }
[ -e "$demo" ] && { echo "up.sh: $demo already exists, run just demo-down first" >&2; exit 1; }

mkdir -p "$demo/run" "$demo/home/.config" "$demo/remotes"
chmod 700 "$demo/run"
code="$demo/home/code"
for repository in acme-api acme-web blog dotfiles; do
    git init -q --bare -b main "$demo/remotes/$repository.git"
    git clone -q "$demo/remotes/$repository.git" "$code/$repository" 2>/dev/null
    git -C "$code/$repository" -c user.name=demo -c user.email=demo@example.com commit -q --allow-empty -m init
    git -C "$code/$repository" push -q origin main
done

now=$(date +%s%3N)
jq -n --arg code "$code" --argjson now "$now" '{
    list: [
        {id: "f1", name: "acme", folded: false, path: "~/code", match: "~/code/acme-*", color: "ansi4"},
        {id: "f2", name: "personal", folded: false, path: "~/code", match: "~/code/blog, ~/code/dotfiles", color: "ansi3"}
    ],
    of: {},
    archive: [
        {id: "a1", name: "acme-billing", label: "acme-billing", folder: "f1", at: ($now - 3 * 86400000), color: "ansi5",
         tabs: [{name: null, cwd: "\($code)/acme-api", terminal: null, session: null}]},
        {id: "a2", name: "acme-onboarding", label: "acme-onboarding", folder: "f1", at: ($now - 5 * 3600000),
         tabs: [{name: null, cwd: "\($code)/acme-web", terminal: null, session: null}]}
    ],
    colors: {}, pins: {}, at: 1
}' > "$demo/home/.config/herdr-space-folders.json"
printf '%s\n' "PS1='\\w \\$ '" > "$demo/home/.bashrc"

app="$demo/home/.config/herdr-app"
launch() {
    rm -f "$app/herdr-app.sock" "$demo/display"
    # shellcheck disable=SC2016  # `$DISPLAY` is xvfb-run's, so the inner shell expands it.
    setsid "$here/env.sh" xvfb-run -a -f "$demo/Xauthority" -s "-screen 0 2800x1800x24" \
        sh -c 'echo "$DISPLAY" > "$1/display"; exec env VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json GPUI_X11_SCALE_FACTOR=2 herdr-app' \
        sh "$demo" > "$demo/app.log" 2>&1 < /dev/null &
    timeout 60 bash -c "until [ -S '$app/herdr-app.sock' ] && [ -s '$demo/display' ]; do sleep 1; done" \
        || { echo "up.sh: the sandbox Herdr did not start, see $demo/app.log" >&2; exit 1; }
}

launch
live_core=$(hc server status | jq -r .core.id)
sandbox_core=$(sandbox hc server status | jq -r .core.id)
if [ "$live_core" = "$sandbox_core" ]; then
    echo "up.sh: the sandbox reached the live core $live_core, stopping before it writes anything" >&2
    "$here/stop-app.sh"
    exit 1
fi

cp -r "$t3"/mods/t3-* "$app/mods/"
cp "$t3"/layouts/* "$app/layouts/"
(cd "$repo" && sandbox just deploy > /dev/null)
"$here/stop-app.sh"
jq '.appearance = "dark"' "$app/settings.json" > "$app/settings.json.tmp" && mv "$app/settings.json.tmp" "$app/settings.json"
jq '."frame.welcomed" = "finished"' "$app/shared.json" > "$app/shared.json.tmp" && mv "$app/shared.json.tmp" "$app/shared.json"

launch
sleep 4
sandbox herdr-app "do" overlay.close > /dev/null
sandbox herdr-app "do" layout.switch --name my-t3 > /dev/null
for repository in acme-api acme-web blog dotfiles; do
    sandbox herdr-app "do" space.new --name "$repository" --folder "$code/$repository" > /dev/null
done

folders="$demo/home/.config/herdr-space-folders.json"
spaces=$(sandbox herdr-app ls | jq -c '[.spaces[] | select(.name | IN("acme-api", "acme-web", "blog", "dotfiles"))
    | {key: .id, value: (if .name | startswith("acme-") then "f1" else "f2" end)}] | from_entries')
jq --argjson of "$spaces" --argjson at "$(date +%s%3N)" '.of = $of | .at = $at' "$folders" > "$folders.tmp" && mv "$folders.tmp" "$folders"

echo "sandbox up on display $(cat "$demo/display"); the folders mod rereads its file within 20 s"
