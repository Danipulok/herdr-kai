# herdr-mods

The [Herdr T3](https://github.com/JinJieBeWater/herdr-t3) window with two lists changed. Spaces sit in named, colored folders that collect spaces by the directory they work in, and a space can be archived with its tabs and restored later. Agents are sorted by what needs you first, and a Claude Code agent that reads as idle still shows what runs behind it (`1 shell, 2 monitors`) and each running workflow with its steps done (`review-round 2/5`).

![herdr-mods](preview.png)

# Short instructions for your AI agent

```text
Read https://github.com/Danipulok/herdr-mods and install it into my Herdr app, with the requirements its README lists
```

<!-- --8<-- [start:recipe] -->
## What you see

The window is herdr-t3's, as its [recipe](https://github.com/JinJieBeWater/herdr-t3/blob/8b8506341a3aa285041f32e757bd48ef67c916bb/RECIPE.md) describes: brand bar, sidebar, tabs, panes, agent view. Only the two lists in the sidebar's Lists half differ, split 1:1, each at least 90px.

- **Spaces** (`folders` mod), top to bottom:
  - A heading `Spaces` (12px medium, `muted`) with two buttons at the right: New folder (`folder-plus`) and New space (`plus`).
  - Each folder as a 30px head: an 18px rounded tile in the folder's color with a white folder glyph, the name, then a `+` (new space in this folder), the count of its spaces and a chevron. Colors: `#22a99a`, `#e3814f`, `#5b8def`, `#8b7cf6`, `#3fae6a`, `#d9649a`, or grey for none. Folded, the head also shows the most urgent agent state of its spaces (a spinner or a dot).
  - Under an open folder, its spaces as 30px rows indented 26px: an 18px colored square avatar with the space's initial, the name (at most 150px), and only unusual git info at the right (`repo · branch`, `↑2` in green, `↓1` in red, with `main` and `master` left out). A linked worktree sits under its checkout with tree lines and a branch glyph in place of the avatar.
  - At a folder's end, an `Archive N` row (archive glyph, dim) when it holds archived spaces. Open, it lists them newest first with their age (`3d`).
  - Spaces in no folder come after the folders, then their own archived spaces. Another machine gets its own header (a `server` glyph, its name, a green dot when connected, else its state; New folder here and New space here buttons; a click folds it), or sits inside the first folder whose rules match its name or one of its spaces' folders.
  - Narrower than 160px, the list draws the compact rail of avatars instead.
- **Agents** (`agent-list` mod):
  - A heading `Agents` with a 26px sort button (clock icon for Priority, layers for Grouped by space).
  - By priority: sections `Needs you` (`blocked` color), `Done` (`done`), `Working` (`working`), `Background` (`working`, idle and done agents whose footer still counts a shell, monitor or workflow) and `Idle` (dim), each with its count. Idle starts folded. Grouped: one section per space, named after it.
  - A 30px row per agent: the program icon, what it is on (its named tab, a telling title, else the program), its space dim when the section does not say it, the machine for a remote agent, then the background counts and workflows in the `working` color, the time in its state (`<1m`, `5m`, `3h`, `2d`), and a 14px state mark flush right.
  - Sub-agents indented 20px per level under their parent, with tree lines.

## How it behaves

- **Agent statuses**: working is a spinner in `working`, blocked a 14px `!` badge on `blocked` at 15%, done a 7px `done` dot, idle a 1.5px ring. A parent reads with its live sub-agents: blocked if any of them is, then its own done, then working if any is. Folded parents still show a blocked sub-agent under them. A done agent you look at stays in Done until you leave it.
- **Background work**: every 5s the list reads each agent's screen (`hc read`) and takes the lines under the last `─` rule. For an idle or done agent the counts there (`1 shell`, `2 monitors`) show in its row. For any agent, each line like `◯ name ░░▓▓ 2/5` shows as the workflow name and `2/5`.
- **Finish alerts**: Herdr posts `<agent> finished` and plays its done sound the moment an agent stops working unseen. `toast-filter` closes that toast at once and appends it to the shared state `agents.finishes` (entries younger than 60s are kept). Every 1s `agent-list` picks up new entries; 3s after each finish it posts the same notification again with `held: true` and plays `mods/agent-list/done.mp3` (when `sounds.enabled`), unless the agent is no longer `done`, a later finish of the same agent arrived, or its footer counts a shell, monitor or workflow. Each finish leaves its verdict in the notifications log (`kind: "finish"`, `verdict` `rung` or `dropped`, `reason` `a later finish`, `agent <status>`, `background` or `workflow`). Herdr's own done sound is `mods/agent-list/silent.mp3`, set in `settings.json`.
- **Agent rows**: click runs `agent.focus`. Hover swaps the time for a pin button. Pinned agents go into a `Pinned` group on top. Pins are the shared state `agents.pins`, the same list herdr-t3's inbox uses. A parent's fold arrow folds its sub-agents and shows their count.
- **Folders**:
  - Click a head to fold it. Drag a head to reorder folders.
  - Right-click a head: color swatches, New space here, Edit folder…, Delete folder. After a delete, its spaces go where the other folders' rules put them, and its archived spaces stay in no folder.
  - Edit folder (dialog 460 wide): Name, "Start new spaces in" (one folder, with Choose… and completion hints), "Collect spaces from" (comma-separated rules, it follows the start folder until edited), Color (the swatches, a `#rrggbb` field and hue, saturation and lightness sliders whose tracks show the colors they give; stored as a preset name or the hex). Tab and Shift+Tab move between fields. Up, Down and Tab work the hints. A path that is not a folder shows an error in red.
  - A rule matches the directory a space works in: `~` is any home, `*` is one folder name, and a bare name (`web`) matches at any depth. The deepest match wins. A space dropped into a folder by hand stays there.
- **Spaces**:
  - Click selects. Drag onto another space to move it there and into that folder. While dragging, a zone "Drop here to take it out of its folder" shows.
  - Hover shows an archive button. On a checkout, the avatar turns into the fold arrow for its worktrees. A red `↓N` pulls on click.
  - Right-click: color swatches with an automatic one, Edit space… (name and a pinned folder, empty means follow its terminals, filled from where its last Claude Code session started; Color as in Edit folder, with Automatic in place of grey), Git pull, New worktree, Open worktree, Remove worktree (linked ones only), Archive, Close (red).
  - A space made from the front one (keys, palette) lands right under it in the same folder. A space made from a folder's `+` joins that folder. Closing the front space selects the one above it.
- **Archive and restore**: Archive records each tab's name, folder and Claude Code session, then closes the space. On hover an archived row's age turns into a restore button. Restore checks each folder still exists, opens the space and its tabs, and where a session was recorded runs `claude --resume <session>`, or a new `claude` in the folder the tab was in. Which one goes by the space (`restores` by space id in the folders file, copied into its archive entry as `restore`), else its folder (`restore` on its `list` entry), else every folder (top-level `restore` in this computer's folders file, `resume` by default); Edit space and Edit folder set them, as does the `Archive` row's right-click menu; Shift on the restore button and a second item in an archived row's right-click menu restore the other way. Delete is in that menu. Archiving a space or restoring one folds that archive.
- **Privacy**: `mods/privacy`, shared state `privacy` (`{ on, at, peek, back, backTabs }`).
  - **The eye**: a 26px button in a 36px block right of the tab bar, with `eye.svg`, or `eye-off.svg` on `selected` in `accent` while on, and role `switch`. A click, or the command `privacy.toggle` (`cmd-shift-h`), flips `on` and sets `at`. A press held 350ms while on sets `peek` until it lets go.
  - **Masking**: `privacy.js`, the same file in `folders`, `agent-list`, `toast-filter` and `privacy`, has `mask(name)`. While on and not peeking it gives `•` repeated 4 + (FNV-1a hash of the name mod 7) times. It masks:
    - in `folders`: folder and space names, their initials, branches, archived spaces and machine headers;
    - in `agent-list`: agent names and their spaces, group headers, workflow names and machines;
    - in `toast-filter`: toast titles and bodies.
  - **Animation**: for 900ms after `at` the name scrambles in two halves, eased (cubic in-out), with glyphs from `▖▗▘▙▚▛▜▝▞▟░▒▓` changing every 40ms. On: a sweep from the left covers the letters at full length, then the glyphs shrink to the dots, turning into dots from the left. Off: the dots grow into glyphs as long as the name, then a sweep from the left uncovers the letters. Each mod's render asks for another frame while it runs.
  - **Stand-ins**: the layout has two stacks for the mod.
    - `tabs-view` holds `tabs` (t3-tabs) and `privacy-tabs`: this mod with `tabs`, the shown space's unsettled tabs drawn as t3-tabs draws them in Lists, so the swap does not show: 24px chips 96 to 144px wide (240 for the active one), the program's 12px icon, the name masked, and t3-tabs' status mark (`circle-dashed` working, the `!` badge, the done dot). A tab's name is as t3-tabs gives it: its own name if named, else `namer()` of the agent in it or its first pane. A click runs `tab.select`.
    - `privacy-view` wraps the terminal's own stack and holds `privacy-cover`: this mod with `cover`. It shows a 64px eye-off disc, `Privacy mode`, a line on what is hidden, the agents' counts by status, `Show everything` and a hint. The swap itself can't fade, since Herdr draws the terminal and a stack swaps at once, so each swap happens under a crossfade: `herdr-app shot` takes the window into a new hidden file in the mod's own folder (Herdr loads images only from its folder), made with umask 077, a frameless overlay window shows that shot over everything, the stacks swap beneath it after 80ms, and the shot fades out over 480ms, then the overlay closes and the file is removed. Shots left by a quit mid-fade are removed on the next start. Either way it is one step: the shot is taken at the click, and the names scramble into dots, or back into letters, while the crossfade runs. A click during a switch is ignored. Without the CLI the swap just happens. It wraps that stack rather than sitting in it because Herdr selects the focused terminal's block in its nearest stack.
  - **Switching**: on runs `layout.select` to each stand-in at once, remembering what each stack showed (`back`, `backTabs`). Off selects the terminal back under the crossfade, and the tab bar once the 900ms are over, so the names there finish uncovering first. A start while on selects the stand-ins again.
- **Updates**: on load and every hour the folders mod checks, at most every 6h, `https://api.github.com/repos/Danipulok/herdr-mods/releases/latest` against `VERSION` in `mods/folders/version.js`, which release-please rewrites on each release. A newer `tag_name` sets the shared state `folders.update` and, at most once a day, posts an `info` toast whose action `folders.update` opens the update dialog (540 wide). Update runs `sh -c` that downloads the tag's tarball from `codeload.github.com` into `${XDG_CACHE_HOME:-~/.cache}/herdr-mods/<version>` and runs its `just deploy`; the new copy of the mod posts a `success` toast. A failed install shows its last 6 output lines, and Use an agent or a failure shows the prompt for an agent in a new space. Stop checking sets `off` in the shared state `folders.update.state`; `herdr-app do folders.check-updates` clears it and checks. Each check and failed install adds a line to the notifications log (`kind` `update-check`, `update-install`).
- **Keys** (`keys.json`, section `layout:my-t3`): `alt-down`, `ctrl-shift-pagedown`, `ctrl-space shift-n` step to the next space in list order, skipping folded folders. `alt-up`, `ctrl-shift-pageup`, `ctrl-space shift-p` step back. `cmd-shift-w`, `ctrl-shift-w` archive the front space. `alt-shift-s` makes a space in the front space's folder, as its `+` does. herdr-t3's `cmd-shift-b`, `cmd-shift-a` and `cmd-shift-s` work as there. `ctrl-v` pastes into the terminal and `ctrl-shift-t` opens a new tab.

## Built from

- `layouts/my-t3.json`: herdr-t3's `layouts/herdr-t3.json` at `8b85063` with two blocks changed: `spaces` holds `{ "mod": "folders" }` and `agents` holds `{ "mod": "agent-list" }`, and the root names `"toast": "toast-filter"`. Node ids stay the same.
- `mods/folders`: a clone of Herdr's shipped `spaces` mod (`0.1.10`) with folders from [herdr-space-folders](https://github.com/jankeesvw/herdr-space-folders) and herdr-t3's `t3-spaces` changes. Own icons `trash.svg`, `archive-restore.svg` and `auto.svg` (the automatic color swatch). Commands it runs: `space.new`, `space.select`, `space.move`, `space.rename`, `space.close`, `tab.new`, `agent.focus`, `layout.select`. Shared state `space-folders`, `space-folders.new`, `space.colors`, `folders.job` and `folders.update`. `update.js` checks for and installs releases, `version.js` holds the installed version. Worktree dialogs come from the shipped `worktree` mod.
- `mods/agent-list`: a clone of Herdr's shipped `agents` mod (`0.1.10`) through herdr-t3's `t3-agents`, with `name.js` and `tree.js` copied from it. Commands: `agent.focus`, `terminal.peek`. Shared state `agents.sort`, `agents.pins`, `agents.finishes`. `done.mp3` is Herdr's `assets/sounds/done.mp3` at `v0.1.16`, `silent.mp3` 0.1s of silence.
- `mods/privacy`: written for this repository, with `name.js` copied from `mods/agent-list` (herdr-t3's naming rule) and its own `eye.svg` and `eye-off.svg`.
- `mods/toast-filter`: Herdr's shipped `toast` mod at `v0.1.16`, plus closing and handing over Herdr's own finish toast (`level: "info"`, action `agent.focus`, title ending ` finished`, no `held`), and appending every toast it is given, that one included (`handedOver: true`), as a JSON line (`kind: "toast"`, `at` in local time, the toast's props) to `${XDG_STATE_HOME:-~/.local/state}/herdr-mods/notifications.jsonl`. Shared state `agents.finishes`. `handoff.js`, the same file in `mods/agent-list`, `mods/folders` and `mods/privacy`, holds that key and the log writer, and `just lint` fails when the copies differ. Each of the three mods renders through it, so a render that throws (shown by Herdr as an error banner over the view until the next render passes) adds a `kind: "render-error"` line with the mod, the message and the stack, once per repeat within 2 s.
- Shipped mods used: `worktree`, `picker`, `menu`, and icons from `mods/workspace-chrome/`.
- Files: folders live in `~/.config/herdr-space-folders.json` (`list`, `of`, `archive`, `colors`, `pins`, `at`), the file herdr-space-folders uses.

## Watch out

- The layout needs herdr-t3's `t3-chrome`, `t3-tabs`, `t3-inbox`, `t3-pane` and `t3-new-menu` mods, which this repository does not ship. Install [herdr-t3](https://github.com/JinJieBeWater/herdr-t3) first. Its `layouts/herdr-t3.svg` is also this layout's preview.
- Programs run, on the space's machine where it has one: `git status` (with `--no-optional-locks -c core.fsmonitor=false`, so reading does not wake the folder watch again), `git rev-parse`, `git pull --ff-only` on request, `hc read` every 5s per agent, `hc label <agent> herdr.folder=<name>`, `hc machine ls --json`, `test -d`, `grep`, `ls -d` for path hints, `sh -c` to read and write the folders file, `sh -c` to append to the notifications log, and on Update `sh -c` with `curl`, `tar` and `just deploy`. The folders mod fetches `api.github.com` for the newest release. The worktree dialogs run whatever the shipped `worktree` mod runs.
- Files read outside the mods: `~/.config/herdr-space-folders.json`, ccgram's `~/.ccgram/session_map.json` and the transcripts it names (for Restore), and `${XDG_STATE_HOME:-~/.local/state}/claude-hc-resume/` (for Edit space). Without ccgram, Restore opens a plain terminal in the same folder.
- The folders file is written through a `.tmp` file and `mv`. A newer file on disk wins, so another writer of it (herdr-space-folders) does not lose its changes. It is re-read every 15s and on change.
- The background counts and workflows are parsed from Claude Code's footer text. A Claude Code release that changes that footer leaves them empty.
- A layout names its toast mod only from Herdr `0.1.16`; `just deploy` merges `settings.json` only from that version, and not over a done sound of your own, since a silent done sound without `toast-filter` would mute every finish.
- The core turns a stand-in agent's `done` into `idle` within seconds, so a fake agent tests Done poorly. Use a real agent.

## Done when

- `herdr-app check` passes for `mods/folders`, `mods/agent-list`, `mods/toast-filter` and `mods/privacy`, and `layout.switch {"name": "my-t3"}` shows the window above.
- New folder, then Edit folder with a start folder: `+` on its head opens a space there, and an existing space working under a matching rule moves into it.
- `alt-down` and `alt-up` walk the spaces in list order and skip a folded folder.
- `ctrl-shift-w` archives the front space, and its `Archive 1` row restores it with the same tabs.
- An agent asking a question shows under `Needs you` with the `!` badge. A Claude Code agent with a background shell shows `1 shell` once idle.
- The eye beside the tab bar turns every name in the sidebar and the tabs into dots, statuses kept, and shows the Privacy mode screen in the terminal's place; again, and everything comes back.
- A Claude Code agent that finishes unseen and stays done rings 3s later with one toast and one sound; one that starts its next turn within 3s, or finishes with `sleep 30 &` running, rings nothing.
<!-- --8<-- [end:recipe] -->
