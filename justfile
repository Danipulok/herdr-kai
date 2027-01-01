set shell := ["bash", "-uc"]

export HERDR_DEMO := justfile_directory() / ".demo"

herdr := env("XDG_CONFIG_HOME", env("HOME") / ".config") / "herdr-app"
# The oldest Herdr the mods support. `on_window_mouse_move`, which lets a hovered row go (`shared/hover.js`), ships from it.
#  https://github.com/herdrdev/herdr-app/blob/9a9ae13d998e6ed74c76e8eb13bdeb2e1420f50c/vendor/gpui-kit/crates/shell/src/materialize.rs#L2814
herdr_from := "0.1.18"
mkdocs := "uvx --from mkdocs==1.6.1 --with mkdocs-material==9.8.2 mkdocs"
chrome := env("CHROME", "google-chrome")

[doc("Show the recipes")]
default:
    @just --list

[group("setup")]
[doc("Install the type checker and the git hook that runs `just lint` before every commit")]
install:
    npm ci --silent --no-audit --no-fund
    pre-commit install --install-hooks

[group("check")]
[doc("Load every mod once in a hidden window, check the file the mods share is the same in each, type check the mods, and check the providers, the stored data migrations and how the dialogs, menus, finish alerts, chat lookup and inbox behave with Node, and that the layout's mods, keys and icons exist and a my-t3 install moves over, and that preview.png is a copy of the banner")]
lint: _load typecheck
    node scripts/check-agents.mjs
    node scripts/check-migrations.mjs
    node scripts/check-mods.mjs
    node scripts/check-inbox.cjs
    node scripts/check-layout.mjs
    cmp docs/banner.png preview.png
    grep -qF "Supported: \`herdr-app {{ herdr_from }}\` and newer" README.md || { echo "README.md: Requirements must say Supported: herdr-app {{ herdr_from }} and newer, as herdr_from in the justfile" >&2; exit 1; }
    grep -qF "Tested with \`herdr-app $(sed -n 's/^ *HERDR_VERSION: //p' .github/workflows/ci.yml)\`" README.md || { echo "README.md: Requirements must say Tested with the HERDR_VERSION that .github/workflows/ci.yml checks against" >&2; exit 1; }

[group("check")]
[doc("Type check every mod against the `herdr` and `gpui-kit` declarations of the installed Herdr")]
typecheck: _providers
    mkdir -p .herdr
    cp "{{ herdr }}/herdr.d.ts" "{{ herdr }}/gpui-kit.d.ts" .herdr/
    npm ci --silent --no-audit --no-fund
    node_modules/.bin/tsc -p tsconfig.json

# What `deploy` checks: a release's `just deploy` also runs on a machine with no Node, through Update.
_load: _providers
    for mod in mods/*/; do herdr-app check "$mod" || exit 1; done
    cmp mods/toast-filter/handoff.js mods/agent-list/handoff.js
    cmp mods/toast-filter/handoff.js mods/folders/handoff.js

# A mod loads only files inside its own folder, so each mod that names agents, reads their sub-agents or draws space
#  colours gets its own copy of `shared/`, and of `providers/`, which `shared/name.js` imports. The toasts and the
#  eye name no agents, so they get only `shared/privacy.js`, which masks names in privacy mode, and the eye also
#  `shared/keys.js`, for the key its cover names, and `shared/hover.js`, for a hold let go outside it.
_providers:
    for mod in mods/folders mods/agent-list mods/tab-bar mods/pane-head mods/new-tab mods/inbox; do rm -rf "$mod/providers" && cp -r providers "$mod/providers" && cp shared/*.js "$mod/"; done
    cp shared/privacy.js mods/toast-filter/ && cp shared/privacy.js shared/keys.js shared/window-buttons.js shared/hover.js mods/privacy/

[group("docs")]
[doc("Build the docs site into site/, failing on any warning")]
docs-build:
    {{ mkdocs }} build --strict

[group("docs")]
[doc("Serve the docs site with live reload")]
docs-serve:
    {{ mkdocs }} serve

[group("docs")]
[doc("Render docs/banner.png and its copy preview.png, which the herdr.dev gallery shows, from scripts/banner/banner.html with headless Chrome (`CHROME` names another binary); its fonts load from Google Fonts")]
docs-banner:
    {{ chrome }} --headless=new --disable-gpu --hide-scrollbars --window-size=1280,640 --force-device-scale-factor=2 --virtual-time-budget=8000 --screenshot="{{ justfile_directory() }}/docs/banner.png" "file://{{ justfile_directory() }}/scripts/banner/banner.html"
    cp docs/banner.png preview.png

[group("deploy")]
[doc("Copy the mods and the layout into the herdr-app home, move an install off the old `my-t3` layout, merge the layout's keys and the sound settings, refusing a Herdr older than the mods need")]
deploy: _load
    #!/usr/bin/env bash
    set -euo pipefail
    version=$(herdr-app --version | awk '{ print $2 }')
    if [ "$(printf '%s\n' {{ herdr_from }} "$version" | sort -V | head -1)" != {{ herdr_from }} ]; then
        echo "herdr-app $version is too old: the mods need herdr-app {{ herdr_from }} or newer. Nothing was copied; update Herdr, then run this again." >&2
        exit 1
    fi
    for mod in mods/*/; do
        mkdir -p "{{ herdr }}/$mod"
        if [ -d "$mod"providers ]; then mkdir -p "{{ herdr }}/$mod"providers && cp "$mod"providers/*.js "{{ herdr }}/$mod"providers/; fi
        cp "$mod"*.js "$mod"mod.json "{{ herdr }}/$mod"
        find "$mod" -maxdepth 1 \( -name "*.svg" -o -name "*.mp3" \) -exec cp {} "{{ herdr }}/$mod" \;
    done
    cp layouts/*.json layouts/*.svg "{{ herdr }}/layouts/"
    bash scripts/move-from-my-t3.sh "{{ herdr }}"
    merge() {
        local target="{{ herdr }}/$1"
        [ -f "$target" ] || echo '{}' > "$target"
        jq -s '.[0] * .[1]' "$target" "$1" > "$target.tmp"
        mv "$target.tmp" "$target"
    }
    merge keys.json
    current=$(jq -r '.sounds.done // ""' "{{ herdr }}/settings.json" 2>/dev/null || true)
    ours=$(jq -r '.sounds.done' settings.json)
    if [ -n "$current" ] && [ "$current" != "$ours" ]; then
        echo "settings.json not merged: sounds.done is your own $current; clear it in Settings > Alerts to get held finish alerts" >&2
        exit 0
    fi
    merge settings.json

[group("demo")]
[doc("Build the screenshot sandbox in .demo/: a second Herdr on Xvfb with made-up folders, spaces and archive")]
demo-up:
    scripts/demo/up.sh

[group("demo")]
[doc("Move, click or type in the sandbox: click X Y [--button 3], move X Y, key KEYSYM, in window pixels")]
[positional-arguments]
demo-click *args:
    @DISPLAY="$(cat "$HERDR_DEMO/display")" XAUTHORITY="$HERDR_DEMO/Xauthority" scripts/demo/click.py "$@"

[group("demo")]
[doc("Save the sandbox window to a PNG, cropped when given W:H:X:Y in window pixels")]
demo-shot file crop="":
    #!/usr/bin/env bash
    set -euo pipefail
    file="$(realpath -m "{{ file }}")"
    scripts/demo/env.sh herdr-app shot "$file" > /dev/null
    [ -z "{{ crop }}" ] && exit 0
    ffmpeg -loglevel error -y -i "$file" -vf "crop={{ crop }}" "$file.crop.png"
    mv "$file.crop.png" "$file"

[group("demo")]
[doc("Stop the sandbox and delete .demo/, never the live Herdr")]
demo-down:
    scripts/demo/down.sh
