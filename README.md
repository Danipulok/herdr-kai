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
- **Chat bridges that group by project**: each agent terminal carries its folder's name as a Herdr label, for a bridge naming its topics. See Spaces.
- **Staying up to date**: a toast says when a release is out, and one button installs it. See Updates.
- **Surviving a reboot**: Herdr brings tabs back as bare shells after a reboot, a logout or a crash; the agents in them come back from a snapshot, offered in a window at the next start, the ones cut off mid-turn marked to continue. See Snapshots.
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
- A space dropped into a folder by hand stays there, whatever the rules say.
- Right-click a space: color swatches with an automatic one, Edit space… (name, a pinned folder, empty to follow its terminals, its color with the same editor as Edit folder, and how its Claude Code chat restores), Git pull, New worktree, Open worktree, Remove worktree (linked ones), Archive, Close.
- A space made from the front one (keys, palette) lands right under it in the same folder; one made from a folder's `+` joins that folder. Closing the front space selects the one above it.
- Spaces of another machine get their own header, or sit inside the first folder whose rules match. The header folds on a click, carries New folder here and New space here while the machine is connected, and shows its state (`asleep`) while it is not.
- Every agent's terminal gets the label `herdr.folder=<folder name>` (`hc label`), kept in step with its space's folder, so a tool reading Herdr labels, such as a Telegram bridge naming its topics, can group agents by folder.
- Narrower than 160px, the list draws a compact rail of avatars.

</details>

<details>
<summary><b>Archive</b>: put a space away with its tabs, restore it later</summary>

<img src="docs/features/archive.png" width="300" alt="An open Archive row listing two archived spaces with their age, the hovered one showing its restore button">
<img src="docs/features/archive-menu.png" width="425" alt="The right-click menu of an archived space: Restore, resume the chat; Restore with a new chat; Delete">

- Archive a space from its right-click menu, the hover button, or `ctrl-shift-w` / `cmd-shift-w`. Each tab's name, directory and Claude Code session are recorded, then the space closes.
- A folder ends with an `Archive N` row. Open, it lists the archived spaces newest first with their age (`5h`, `3d`). Archiving or restoring a space folds it.
- Hover an archived row for its restore button, Shift-click it to restore the other way; right-click it for both restores and Delete.
- Restore checks each directory still exists, opens the space and its tabs, and where a session was recorded runs `claude --resume <session>`, or a new `claude` in the folder the tab was in. Which one is set per space, per folder or for every folder, as [Configuration](#configuration) shows. Sessions come from ccgram, see [Requirements](#requirements).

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
- A done agent you look at stays in Done until you leave it.
- Hover a row to pin it. Pinned agents go into a Pinned group on top, the same pins herdr-t3's inbox uses.
- Click a row to focus the agent.
- A finish alert (toast and sound) waits 3 seconds and is dropped if by then the agent works again, you looked at it, or its footer shows a shell, a monitor or a workflow still running: Claude Code often finishes a turn and starts the next at once. Needs the Herdr version under Requirements.
- Every notification, gone in a few seconds on screen, stays in a log file, one JSON line each (its path is under [Configuration](#configuration)), while the layout draws them with `toast-filter` (`my-t3` does). Each held finish alert adds a line saying whether it rang, and if not, why, and an error banner a mod of this repo flashes adds its message and stack.

</details>

<details>
<summary><b>Snapshots</b>: what is open and each agent's chat, to bring them back after a reboot</summary>

- Herdr keeps spaces, tabs and their terminals when its window closes, but a reboot (a macOS update), a logout or a crash of herdr-core ends every program: the tabs come back as shells in their last folder and every agent is gone, since Herdr never runs a terminal's program again.
- So the folders mod keeps snapshots: every space and tab, and for each agent the Claude Code chat it is on (from the `sessions/<pid>.json` Claude Code writes in each `~/.claude*` config folder), its state, and what still ran behind an idle one (a shell, a monitor, a workflow). One small JSON file each; written only when something changed.
- When Herdr starts and not one agent of a snapshot is running, the Snapshots dialog opens by itself, led by how many they are and the snapshot's counts (`8 spaces · 12 agents`), with Restore and Not now. It waits for the answer: a toast would hide itself in seconds, and the look happens once, so one taken while you were away from the screen left the agents gone with nothing said. That snapshot is kept aside so later ones can't push it out.
- The one it offers is the newest that holds an agent at all, the copies kept aside included, and not the newest file: a start takes a snapshot of what the reboot left, tabs as bare shells with every agent gone, and such a snapshot says nothing was lost. Not now answers for that snapshot and it is not offered again; Escape or the close box leave it unanswered, so it comes back at the next start while its agents are still not running.
- A start offers nothing while any agent of that snapshot still runs: a chat closed while Herdr was up is your own decision, and the ones still running say the window was not lost. Only a reboot, a logout or a crash of herdr-core takes every one of them at once, and only that is offered.
- Restore resumes each of those agents (`claude --resume`, in its own config folder): in its own tab while that tab is there with a bare shell, else in a new tab of its space, else in its space made again.
- Agents that were working, waiting on you, or running something in the background get the agents list's needs-you mark after the restore, so you know which to set going again. It goes once the agent works again.
- The dialog sets how often a snapshot is taken (5, 15 or 30 minutes) and how much to keep (1 hour, 6 hours, a day), lists them with how many of their agents are not running, and takes one now. The clock button in the sidebar's `Spaces` heading opens it, as do `alt-shift-r` and `herdr-app do folders.snapshots`.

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
| `alt-shift-r` | Open the Snapshots dialog, as the clock button in the `Spaces` heading does |
| `cmd-shift-b` | Show or hide the sidebar (herdr-t3) |
| `cmd-shift-a` | Switch between the tab and the agent view (herdr-t3) |
| `cmd-shift-s` | Settle an agent in the inbox (herdr-t3) |
| `ctrl-v` | Paste into the terminal |
| `ctrl-shift-t` | New tab |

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

A restored tab that had a Claude Code session either resumes it (`claude --resume <session>`, with ccgram, see [Requirements](#requirements)) or starts a new `claude` in the directory the tab was in. The most specific choice set wins:

| Choice of | Set it in |
| --- | --- |
| The space | Edit space… in the space's right-click menu; taken when the space is archived |
| Its folder | Edit folder…, or the right-click menu of the folder's `Archive` row |
| Every folder | Either dialog, or the right-click menu of any `Archive` row; resume unless set |

Shift-click a restore button, or pick from an archived space's right-click menu, to restore the other way once.

### Keys

The layout's keys sit in the `layout:my-t3` section of the app's `keys.json` (path under [Files](#files)); the table under Keys lists them. The mods' commands are `folders.next`, `folders.prev`, `folders.archive`, `folders.new`, `folders.snapshots` (the Snapshots dialog) and `folders.snapshot` (take one now). To add a key of your own:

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

### Snapshots

Taken every 5 minutes when something changed, and the last hour of them kept, unless set otherwise in the Snapshots dialog; both are counted in snapshots, so an idle evening or a night with the computer off doesn't wear the history away. A snapshot with no agents in it, the kind a start right after a reboot takes, is kept like any other but never offered: the offer looks past it for the newest one that can bring an agent back. They hold spaces, tabs, folders, chat ids and their config folders, not what is on any screen. A chat started with a config folder outside `~/.claude*` is not found.

### Update checks

Switched off in the update dialog and on again from the command line. See Updates.

### Files

| Path | Holds |
| --- | --- |
| `~/.config/herdr-space-folders.json` | Folders, rules, colors, restore choices and archived spaces; re-read every 15 seconds and on change, and a newer file on disk wins |
| `~/.config/herdr-app/` (or `$XDG_CONFIG_HOME/herdr-app`) | The deployed mods and layout, `keys.json`, `settings.json` |
| `~/.local/state/herdr-mods/notifications.jsonl` (or `$XDG_STATE_HOME/herdr-mods`) | The notification log, one JSON line each. See Agents. |
| `~/.cache/herdr-mods/<version>` (or `$XDG_CACHE_HOME/herdr-mods`) | Releases Update downloaded |
| `~/.local/state/herdr-mods/snapshots/` (or `$XDG_STATE_HOME/herdr-mods`) | Snapshots, and in `lost/` the last 5 whose agents were found not running |
| `~/.ccgram/session_map.json` | ccgram's Claude Code sessions, read when a space is archived |
<!-- --8<-- [end:configuration] -->

<!-- --8<-- [start:install] -->
## Requirements

- The Herdr desktop app with its `herdr-app` CLI. Tested with `herdr-app 0.1.18`; held finish alerts need `herdr-app 0.1.16`, whose layouts name their toast mod; on older versions alerts stay immediate.
- The `t3-*` mods of [herdr-t3](https://github.com/JinJieBeWater/herdr-t3), installed as its README says: the layout uses its `t3-chrome`, `t3-tabs` and `t3-inbox` mods.
- [`just`](https://github.com/casey/just) and [`jq`](https://jqlang.org).

Optional: with [ccgram](https://github.com/alexei-led/ccgram) installed, an archived Claude Code tab is resumed in its session on Restore. Without it, Restore opens a plain terminal in the same folder.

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
| `mods/folders` base | [jankeesvw/herdr-space-folders](https://github.com/jankeesvw/herdr-space-folders) `mods/space-folders` | `d630695db04d852ec89d86dd284f603d133dbba5` |
| T3 changes in `mods/folders` | [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `mods/t3-spaces` | `8b8506341a3aa285041f32e757bd48ef67c916bb` |
| `mods/agent-list` base | [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `mods/t3-agents` | `8b8506341a3aa285041f32e757bd48ef67c916bb` |
| `layouts/my-t3.json` | [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `layouts/herdr-t3.json` | `8b8506341a3aa285041f32e757bd48ef67c916bb` |
| Both of the above | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/mods/spaces` and `defaults/layouts/main.json` | tag `v0.1.10` |
| `mods/toast-filter` and `mods/agent-list/done.mp3` | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/mods/toast` and `assets/sounds/done.mp3` | tag `v0.1.16` (`034f8b85f7e6bb71f8ff55cb4a80c548b2578c0f`) |

Herdr's code and `herdr-t3` are under the Apache License 2.0 (`licenses/Apache-2.0`). The folders code of `herdr-space-folders` is MIT (`licenses/space-folders-MIT`).

To bring in an upstream change, diff the upstream file from the commit in the table to its new head and apply the hunks, then update the table.
<!-- --8<-- [end:install] -->
