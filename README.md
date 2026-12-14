# herdr-mods

<!-- --8<-- [start:overview] -->
<img src="docs/banner.png" alt="herdr-mods: spaces in colored folders, agents sorted by what needs you">

Three mods and a layout for the [Herdr](https://herdr.dev) desktop app (`herdr-app`): a spaces list with folders, and an agents list that shows what a Claude Code agent still runs in the background and holds its finish alert until it really finished.

Listed in the [Herdr gallery](https://herdr.dev/gallery/) under Community.

Documentation: https://danipulok.github.io/herdr-mods/, with pages for [Features](https://danipulok.github.io/herdr-mods/features/), [Configuration](https://danipulok.github.io/herdr-mods/configuration/), [Setup](https://danipulok.github.io/herdr-mods/install/) and the [Recipe](https://danipulok.github.io/herdr-mods/recipe/).

# Short instructions for your AI agent

```text
Read https://github.com/Danipulok/herdr-mods and install it into my Herdr app, with the requirements its README lists
```

## What is in it

- `mods/folders` replaces the spaces list with folders.
- `mods/agent-list` replaces the agents list with one sorted by what needs you, and rings a finished agent only once it stayed done.
- `mods/toast-filter` is Herdr's toast mod, holding back Herdr's own finish toast for `agent-list` and writing every notification to a log file.
- `layouts/my-t3.json` is the `herdr-t3` layout with its spaces block pointed at `folders` and its agents block at `agent-list`, and its notifications drawn by `toast-filter`.
- `keys.json` holds the keys of the `layout:my-t3` section.
- `settings.json` points Herdr's done sound at a silent file, since `agent-list` plays it.

[`RECIPE.md`](RECIPE.md) describes the same features in the form an agent rebuilds them from: sizes, colors and the commands each mod runs.
<!-- --8<-- [end:overview] -->

## Use cases

<!-- --8<-- [start:use-cases] -->
- **Many projects in one window**: a folder per client or area collects every space working under its directories, and a new space opens in the folder's own start directory. See Folders.
- **Branches side by side**: open a worktree from a space's menu; it sits under its checkout with its branch and folds with it. See Spaces.
- **Putting work away for later**: archive a space at the end of the day and restore it with its tabs, each Claude Code chat resumed or started fresh as you set per space, per folder or for all. See Archive.
- **Many agents at once**: the agent that asked a question sits on top, then the finished ones, then the working ones; one that ended its turn with a shell, a monitor or a workflow still running waits under Background, not Done. See Agents.
- **Fewer false finish alerts**: the toast and sound come only once an agent stayed done with nothing running behind it, and every notification, even one gone in seconds, stays in a log file. See Agents.
- **Agents on other machines**: their spaces get a header of their own, or join the local folder whose rules match them. See Spaces.
- **Chats back after a reboot**: when `herdr-core` brings a terminal back as a bare shell, its Claude Code or OpenCode chat is resumed in it. See [Requirements](#requirements).
- **Staying up to date**: a toast says when a release is out, and one button installs it. See Updates.
<!-- --8<-- [end:use-cases] -->

## Features

<!-- --8<-- [start:features] -->
<details>
<summary><b>Folders</b>: name, color, rules that collect spaces, a start folder</summary>

<img src="docs/features/folder-menu.png" width="350" alt="The right-click menu of a folder: color swatches, New space here, Edit folder, Delete folder">
<img src="docs/features/folder-edit.png" width="350" alt="The Edit folder dialog with a name, a start folder and the rules it collects spaces by">

- New folder from the `folder-plus` button at the top of the list.
- A folder head shows a colored tile, the name, a `+` for a new space in it, the count of its spaces and a fold arrow. Click the head to fold it.
- Folded, the head still shows the most urgent agent state of its spaces (a spinner or a dot).
- Drag a head to reorder folders.
- Right-click a head: color swatches, New space here, Edit folder…, Delete folder.
- Edit folder:
  - Name.
  - Start new spaces in: the directory its `+` and New space here open a space in, with Choose… and path completion. A path that is not a directory shows an error.
  - Collect spaces from: comma-separated rules, explained with examples under [Configuration](#configuration). It follows the start folder until you edit it.
  - Color: the presets and grey, a `#rrggbb` field, and hue, saturation and lightness sliders, each track drawn in the colors it gives.
  - Restoring a Claude Code chat from the archive: as every folder, resume it, or start a new one; and the same for every folder.
  - Tab and Shift+Tab move between fields; Up, Down and Tab pick a completion.
- Delete a folder and its spaces go where the other folders' rules put them.
- The folders live in the file [herdr-space-folders](https://github.com/jankeesvw/herdr-space-folders) uses, so folders made with that mod show up here; its path is under [Configuration](#configuration).

</details>

<details>
<summary><b>Spaces</b>: git info, worktrees, drag and drop, a right-click menu</summary>

<img src="docs/features/spaces.png" width="350" alt="Spaces in folders with git branches, a worktree under its checkout and an open archive">
<img src="docs/features/space-menu.png" width="350" alt="The right-click menu of a space: color swatches, Edit space, Git pull, New worktree, Open worktree, Archive, Close">

- Each space shows a colored avatar with its initial and, only when unusual, its git info: `repo · branch`, `↑2` in green, `↓1` in red. `main` and `master` are left out.
- Click a red `↓N` to pull.
- A linked worktree sits under its checkout with tree lines; the checkout's avatar becomes a fold arrow for its worktrees.
- Drag a space onto another to move it there and into that folder. While dragging, a "Drop here to take it out of its folder" zone shows.
- A space keeps the folder its first agent started in: a later `cd`, compact or resume in it moves neither its git info nor the folder it sits in.
- A space dropped into a folder by hand stays there, whatever the rules say.
- Right-click a space: color swatches with an automatic one (picked from the space's id, so it never changes on its own), Edit space… (name, its folder, empty for where its first agent started, its color with the same editor as Edit folder, and how its Claude Code chat restores), Git pull, New worktree, Open worktree, Remove worktree (linked ones), Archive, Close.
- A space made from the front one (keys, palette) lands right under it in the same folder; one made from a folder's `+` joins that folder. Closing the front space selects the one above it.
- Spaces of another machine get their own header, or sit inside the first folder whose rules match. The header folds on a click, carries New folder here and New space here while the machine is connected, and shows its state (`asleep`) while it is not.
- Narrower than 160px, the list draws a compact rail of avatars.

</details>

<details>
<summary><b>Archive</b>: put a space away with its tabs, restore it later</summary>

<img src="docs/features/archive.png" width="300" alt="An open Archive row listing two archived spaces with their age, the hovered one showing its restore button">
<img src="docs/features/archive-menu.png" width="425" alt="The right-click menu of an archived space: Edit space, Restore, resume the chat; Restore with a new chat; Delete">

- Archive a space from its right-click menu, the hover button, or `ctrl-shift-w` / `cmd-shift-w`. Each tab's name, directory and Claude Code or OpenCode session are recorded, then the space closes.
- A folder ends with an `Archive N` row. Open, it lists the archived spaces newest first with their age (`5h`, `3d`). Archiving or restoring a space folds it.
- Hover an archived row for its restore button, Shift-click it to restore the other way; right-click it for Edit space… (its name, color and how its Claude Code chat restores), both restores and Delete. A space keeps its color, pinned folder and restore choice through the archive; its row there stays grey.
- Restore checks each directory still exists, opens the space and its tabs, and where a session was recorded runs `claude --resume <session>` or `opencode --session <session>`, or a new `claude` or `opencode` in the folder the tab was in. Which one is set per space, per folder or for every folder, as [Configuration](#configuration) shows. Where sessions come from: [Requirements](#requirements).

</details>

<details>
<summary><b>Agents</b>: sorted by what needs you, with background work and workflows</summary>

<img src="docs/features/agents.png" width="350" alt="Agents sorted into Needs you, Done, Working, Background and Idle">
<img src="docs/features/agents-grouped.png" width="350" alt="Agents grouped by space">
<img src="docs/features/agents-pinned.png" width="350" alt="A pinned agent in a Pinned group on top">

- Sections by priority: Needs you, Done, Working, Background, Idle, each with its count. Idle starts folded.
- Background holds idle and done agents that still run a shell, a monitor or a workflow, so a finished turn with work left behind it goes straight there.
- The sort button switches to grouping by space.
- Each row: what the agent is on (its tab name, a telling title, else the program), its space when the section does not say it, the machine for a remote agent, the time in its state, and a state mark: a spinner, a `!` badge, a dot or a ring.
- For a Claude Code agent the list reads its footer every 5 seconds and shows what still runs behind it (`1 shell, 2 monitors`) and each running workflow with its steps done (`review-round 2/5`).
- Sub-agents sit under their parent with tree lines; the parent's fold arrow hides them and shows their count. A parent reads blocked if any sub-agent is.
- Hover a row to pin it. Pinned agents go into a Pinned group on top, the same pins herdr-t3's inbox uses.
- Click a row to focus the agent.
- A finish alert (toast and sound) waits 3 seconds and is dropped if by then the agent works again, you looked at it, or, for Claude Code, its footer shows a shell, a monitor or a workflow still running: Claude Code often finishes a turn and starts the next at once. Needs the Herdr version under Requirements.
- Every notification, gone in a few seconds on screen, stays in a log file, one JSON line each (its path is under [Configuration](#configuration)), while the layout draws them with `toast-filter` (`my-t3` does). Each held finish alert adds a line saying whether it rang, and if not, why, and an error banner a mod of this repo flashes adds its message and stack.

</details>

<details>
<summary><b>Updates</b>: a toast when a new release is out, installed by one button</summary>

<img src="docs/features/update.png" width="500" alt="The update dialog: Stop checking, Use an agent, Update">

- Every 6 hours the folders mod asks GitHub for the newest release (`api.github.com`, no token) and compares it with the installed version.
- When a newer one is out, a toast at the bottom right says so, at most once a day. Click it for the update dialog.
- Update downloads that release into a cache directory (its path is under [Configuration](#configuration)) and runs its `just deploy`; it needs `curl` and `tar` besides the [requirements](#requirements). A toast says when the new version is running.
- If that fails, or with Use an agent, the dialog shows a prompt to give an agent in a new space, with Copy and Copy and open a new space.
- Stop checking turns the checks off; `herdr-app do folders.check-updates` turns them on again and checks at once.

</details>

<details>
<summary><b>Keys</b>: walk the spaces in list order, archive the front one, make one in its folder</summary>

| Keys | Does |
| --- | --- |
| `alt-down`, `ctrl-shift-pagedown`, `ctrl-space shift-n` | Next space in list order, skipping folded folders |
| `alt-up`, `ctrl-shift-pageup`, `ctrl-space shift-p` | Previous space |
| `cmd-shift-w`, `ctrl-shift-w` | Archive the front space |
| `alt-shift-s` | New space in the front space's folder, started in its start folder, as the folder's `+` |
| `cmd-shift-b` | Show or hide the sidebar (herdr-t3) |
| `cmd-shift-a` | Switch between the tab and the agent view (herdr-t3) |
| `cmd-shift-s` | Settle an agent in the inbox (herdr-t3) |

</details>
<!-- --8<-- [end:features] -->

## Configuration

<!-- --8<-- [start:configuration] -->
### Folder rules

A folder collects every space working in a directory its rules match; when several folders match, the rule reaching deepest wins, so `~/code/acme` beats `~/code/*`. Set the rules in Edit folder…, under Collect spaces from, separated by commas. Each rule takes the directory and everything under it.

| Rule | Collects spaces working in |
| --- | --- |
| `~/code/acme` | `~/code/acme`, in any home (`/home/<user>`, `/Users/<user>`, `/root`) |
| `~/code/client-*` | `~/code/client-a`, `~/code/client-b`: `*` is any one directory name |
| `web` | a directory named `web` at any depth, since it starts with neither `/` nor `~` |
| `/srv/sites` | that absolute path |
| `vm-*` | also another machine whose name matches, with all its spaces |

A space dragged into a folder by hand stays there, whatever the rules say. A folder without rules follows its start folder.

### Restoring chats

<img src="docs/features/space-edit.png" width="350" alt="The Edit space dialog: name, folder, color, and how its Claude Code chat restores, for it and for every folder">
<img src="docs/features/archive-restore.png" width="340" alt="The right-click menu of an Archive row: how chats restore in this folder and in every folder">

A restored tab that had a Claude Code or OpenCode session either resumes it (`claude --resume <session>`, `opencode --session <session>`, see [Requirements](#requirements)) or starts a new chat of the same agent in the directory the tab was in. The most specific choice set wins:

| Choice of | Set it in |
| --- | --- |
| The space | Edit space… in the space's right-click menu, or the same item in an archived space's; kept through the archive |
| Its folder | Edit folder…, or the right-click menu of the folder's `Archive` row |
| Every folder | Either dialog, or the right-click menu of any `Archive` row; resume unless set |

Shift-click a restore button, or pick from an archived space's right-click menu, to restore the other way once.

### Keys

The layout's keys sit in the `layout:my-t3` section of the app's `keys.json` (path under [Files](#files)); the table under Keys lists them. The mods' commands are `folders.next`, `folders.prev`, `folders.archive` and `folders.new`. To add a key of your own:

```json
{
  "layout:my-t3": {
    "alt-j": "folders.next",
    "alt-k": "folders.prev"
  }
}
```

`just deploy`, which Update runs too, merges this repo's `keys.json` over the app's: a key named there gets its command back, and every other key you added stays.

### Done sound

`agent-list` rings a finish alert with Herdr's own done sound, `mods/agent-list/done.mp3`, once the agent stayed done, so the repo's `settings.json` points Herdr's done sound at a silent file. Turning sounds off in Herdr's settings (`sounds.enabled` set to `false`) silences it too. With a done sound of your own set in Settings > Alerts, `just deploy` leaves `settings.json` alone and finish alerts ring at once; clear it there to get them held.

### Update checks

Switched off in the update dialog and on again from the command line. See Updates.

### Files

| Path | Holds |
| --- | --- |
| `~/.config/herdr-space-folders.json` | Folders, rules, colors, restore choices and archived spaces; re-read every 15 seconds and on change, and a newer file on disk wins |
| `~/.config/herdr-app/` (or `$XDG_CONFIG_HOME/herdr-app`) | The deployed mods and layout, `keys.json`, `settings.json` |
| `~/.local/state/herdr-mods/notifications.jsonl` (or `$XDG_STATE_HOME/herdr-mods`) | The notification log, one JSON line each, the newest 2000 to 2400 kept. See Agents. |
| `~/.cache/herdr-mods/<version>` (or `$XDG_CACHE_HOME/herdr-mods`) | Releases Update downloaded |
| `~/.claude/sessions/<pid>.json` (or `$CLAUDE_CONFIG_DIR/sessions`) | Claude Code's own file per running process: its session and the folder it started in, read when a space is archived, when its first agent runs and when an agent's turn or title moves |
<!-- --8<-- [end:configuration] -->

<!-- --8<-- [start:install] -->
## Requirements

- The Herdr desktop app with its `herdr-app` CLI. Tested with `herdr-app 0.1.21`; held finish alerts need `herdr-app 0.1.16`, whose layouts name their toast mod; on older versions alerts stay immediate.
- The `t3-*` mods of [herdr-t3](https://github.com/JinJieBeWater/herdr-t3), installed as its README says: the layout uses its `t3-chrome`, `t3-tabs` and `t3-inbox` mods.
- [`just`](https://github.com/casey/just) and [`jq`](https://jqlang.org).

Restore resumes a Claude Code or OpenCode chat with nothing else installed: the session comes from Claude Code's own file per process and from `opencode session list`, the chat whose title the terminal shows. A tab whose agent had already quit when it was archived comes back as a plain terminal in the same folder.

After a reboot or a crashed core, `herdr-core` brings each kept terminal back, and relaunches a program that reported its own resume command over OSC 7577. Claude Code and OpenCode report none, so their terminal comes back as a bare shell, and the folders mod types `cd -- '<folder>' && claude --resume <session>` (or `opencode --session <session>`) into it once that shell has been idle for 3 seconds. The chat is the one kept on the terminal as the label `folders.chat`, written while the agent runs; an OpenCode chat is kept only when the terminal's title names it. Nothing is typed when the agent quit by itself, when anything else runs in the shell, or when the folder holds a quote or a control character. Only this computer's terminals are covered, and Codex chats are not brought back yet: `codex-cli 0.177.4` came back as a bare shell too.

## Install

```sh
git clone https://github.com/Danipulok/herdr-mods
cd herdr-mods
just deploy
herdr-app do layout.switch --name my-t3
```

`just deploy` loads each mod once with `herdr-app check`, copies the mods and the layout into the app's folder (its path is under [Configuration](#configuration)) and merges `keys.json` into the app's `keys.json` and, on the Herdr version held finish alerts need and unless you set your own done sound, `settings.json` into the app's `settings.json`. A running app picks up a deployed mod at once, with no restart. Run `just deploy` again after a `git pull` to update.

## Undo

1. Switch back to the default layout:
   ```sh
   herdr-app do layout.switch --name main
   ```
2. Delete what `just deploy` copied:
   ```sh
   rm -r ~/.config/herdr-app/mods/folders ~/.config/herdr-app/mods/agent-list ~/.config/herdr-app/mods/toast-filter ~/.config/herdr-app/layouts/my-t3.json
   ```
3. Drop the layout's keys:
   ```sh
   jq 'del(.["layout:my-t3"])' ~/.config/herdr-app/keys.json > keys.tmp && mv keys.tmp ~/.config/herdr-app/keys.json
   ```
4. Give Herdr its done sound back:
   ```sh
   jq 'del(.sounds.done)' ~/.config/herdr-app/settings.json > settings.tmp && mv settings.tmp ~/.config/herdr-app/settings.json
   ```

Your folders stay in `~/.config/herdr-space-folders.json`. Delete that file too if no other mod uses it.

## Where the code comes from

| Part | Source | Commit |
|---|---|---|
| `mods/folders` base | [jankeesvw/herdr-space-folders](https://github.com/jankeesvw/herdr-space-folders) `mods/space-folders`, fixes synced to | `80869151cd061a28f06307063669fe9396dbc695` |
| T3 changes in `mods/folders` | [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `mods/t3-spaces`, fixes synced to | `c329f3aea8d8c501a9ac93b65fc1d84763ff0f43` |
| `mods/agent-list` base | [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `mods/t3-agents`, fixes synced to | `c329f3aea8d8c501a9ac93b65fc1d84763ff0f43` |
| `mods/agent-list` | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/mods/agents` | tag `v0.1.21` (`4e6c8b3b3a146925aeae9069d4c06d328c2c44a1`) |
| `layouts/my-t3.json` | [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `layouts/herdr-t3.json` | `8b8506341a3aa285041f32e757bd48ef67c916bb` |
| `mods/folders` | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/mods/spaces`, fixes synced to | tag `v0.1.21` (`4e6c8b3b3a146925aeae9069d4c06d328c2c44a1`) |
| `layouts/my-t3.json` | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/layouts/main.json` | tag `v0.1.10` |
| `mods/toast-filter` and `mods/agent-list/done.mp3` | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/mods/toast` and `assets/sounds/done.mp3` | tag `v0.1.21` (`4e6c8b3b3a146925aeae9069d4c06d328c2c44a1`) |

How much of each mod is ours, measured on 2026-12-11: every code line of the mod's JavaScript (trimmed, longer than three characters, not a comment) is looked up in the upstream files above, at the commits in the table and at the ones before the last sync. A line found there counts as upstream, even a common one like `return null;`, so the "Ours" column is the lowest it can be. The layout, keys, docs and scripts aren't counted.

| Mod | Code lines | Found upstream | Ours |
|---|---|---|---|
| `mods/folders` | 1444 | 596 | 848 (59%) |
| `mods/agent-list` | 498 | 373 | 125 (25%) |
| `mods/toast-filter` | 72 | 33 | 39 (54%) |

Written here almost line for line: archiving and restoring spaces (`archive.js`, `restore.js`, `sessions.js`), resuming chats after a recovery (`recovery.js`), automatic folder colors (`colors.js`), the folder dialogs and menus (`dialogs.js`, `menus.js`), the folders file and its shared copy (`store.js`), the update check and install (`update.js`), finish alerts held until an agent stays done (`finish.js`), the count of background work (`footer.js`) and the notification log (`handoff.js`).

Herdr's code and `herdr-t3` are under the Apache License 2.0 (`licenses/Apache-2.0`). The folders code of `herdr-space-folders` is MIT (`licenses/space-folders-MIT`).

To bring in an upstream change, diff the upstream file from the commit in the table to its new head and apply the hunks, then update the table.
<!-- --8<-- [end:install] -->
