# herdr-kai

<!-- --8<-- [start:overview] -->
<img src="docs/banner.png" alt="herdr-kai: spaces in colored folders, agents sorted by what needs you, and the inbox with the agent that needs you">

Mods and a layout that make up a whole window of the [Herdr](https://herdr.dev) desktop app (`herdr-app`): a spaces list with folders, an inbox of the agents that need you, tabs and pane headers, and an agents list that shows what a Claude Code agent still runs in the background and holds its finish alert until it really finished.

Listed in the [Herdr gallery](https://herdr.dev/gallery/) under Community.

The name: `kai` (改) is Japanese for "remodelled", the mark a ship or a series gets once it is rebuilt. Up to 1.5.0 the mods were called herdr-mods; 2.0.0 moves your settings, agents, notification log and downloads from the `herdr-mods` folders to `herdr-kai` the first time it starts, so nothing needs redoing.

Documentation: https://danipulok.github.io/herdr-kai/, with pages for [Features](https://danipulok.github.io/herdr-kai/features/), [Configuration](https://danipulok.github.io/herdr-kai/configuration/), [Setup](https://danipulok.github.io/herdr-kai/install/) and the [Recipe](https://danipulok.github.io/herdr-kai/recipe/).

# Short instructions for your AI agent

```text
Read https://github.com/Danipulok/herdr-kai and install it into my Herdr app, with the requirements its README lists
```

## What is in it

- `mods/folders` replaces the spaces list with folders.
- `mods/agent-list` replaces the agents list with one sorted by what needs you, and rings a finished agent only once it stayed done.
- `mods/toast-filter` is Herdr's toast mod, holding back Herdr's own finish toast for `agent-list` and writing every notification to a log file.
- `mods/sidebar-head`, `mods/tab-bar`, `mods/pane-head`, `mods/new-tab` and `mods/inbox` draw the bar above the sidebar, the tab bar, each pane's header, the new tab menu and the inbox.
- `layouts/herdr-kai.json` is the window these mods make up, and `layouts/herdr-kai.svg` its preview in Herdr's layout picker.
- `keys.json` holds the keys of the `layout:herdr-kai` section.
- `settings.json` points Herdr's done sound at a silent file, since `agent-list` plays it.

[`RECIPE.md`](RECIPE.md) describes the same features in the form an agent rebuilds them from: sizes, colors and the commands each mod runs.
<!-- --8<-- [end:overview] -->

## Use cases

<!-- --8<-- [start:use-cases] -->
- **Many projects in one window**: a folder per client or area collects every space working under its directories, and a new space opens in the folder's own start directory. See Folders.
- **Branches side by side**: open a worktree from a space's menu; it sits under its checkout with its branch and folds with it. See Spaces.
- **Putting work away for later**: archive a space at the end of the day and restore it with its tabs, each agent's chat resumed or started fresh as you set per space, per folder or for all. See Archive.
- **Many agents at once**: the agent that asked a question sits on top, then the finished ones, then the working ones; one that ended its turn with a shell, a monitor or a workflow still running waits under Background, not Done. See Agents.
- **Fewer false finish alerts**: the toast and sound come only once an agent stayed done with nothing running behind it, and every notification, even one gone in seconds, stays in a log file. See Agents.
- **Agents on other machines**: their spaces get a header of their own, or join the local folder whose rules match them. See Spaces.
- **Chats back after a reboot**: when `herdr-core` brings a terminal back as a bare shell, its agent's chat is resumed in it. See [Requirements](#requirements).
- **Staying up to date**: a toast says when a release is out, and one button installs it. See Updates.
<!-- --8<-- [end:use-cases] -->

## Features

<!-- --8<-- [start:features] -->
<details>
<summary><b>Folders</b>: name, color, rules that collect spaces, a start folder</summary>

<img src="docs/features/folder-menu.png" width="350" alt="The right-click menu of a folder: color swatches, New space here, Edit folder, Delete folder">
<img src="docs/features/folder-edit.png" width="350" alt="The Edit folder dialog with a name, a start folder, the rules it collects spaces by and an environment file">

- New folder from the `folder-plus` button at the top of the list.
- A folder head shows a colored tile, the name, a `+` for a new space in it, the count of its spaces and a fold arrow. Click the head to fold it.
- Folded, the head still shows the most urgent agent state of its spaces (a spinner or a dot).
- Drag a head to reorder folders.
- Right-click a head: color swatches, New space here, Edit folder…, Delete folder… in red. Delete asks first (Deleting a folder, archived space or agent in [Mod settings](#settings) can turn that off).
- Edit folder:
  - Name.
  - Start new spaces in: the directory its `+` and New space here open a space in, with Choose… and path completion. It may start from a path variable such as `{PROJECTS_DIR}`; typing `{` lists them. A path that is not a directory shows an error.
  - Collect spaces from: comma-separated rules, explained with examples under [Configuration](#configuration). It follows the start folder until you edit it.
  - Environment file: the full path of a file of `KEY=value` lines, such as an `ANTHROPIC_API_KEY`, that the agents Restore starts in this folder and the first shell of a space its `+` or New space here opens read first. It may start from a path variable, as the start folder can. See [Environment files](#environment-files). A path that is not a readable file shows an error.
  - Color: the presets and grey, a `#rrggbb` field, and hue, saturation and lightness sliders, each track drawn in the colors it gives.
  - Restoring an agent's chat from the archive: as in Mod settings, resume it, or start a new one.
  - Tab and Shift+Tab move between fields; Up, Down and Tab pick a completion.
- Delete a folder and its spaces go where the other folders' rules put them.
- The folders live in `~/.config/herdr-kai/folders.json`, on each machine its own; a file at the old path `~/.config/herdr-space-folders.json` is moved there the first time the mods read it. If the old path is a link (to a dotfiles repo, say), its content is copied instead and the link is left alone, so point your link at the new path.

</details>

<details>
<summary><b>Spaces</b>: git info, worktrees, drag and drop, a right-click menu</summary>

<img src="docs/features/spaces.png" width="350" alt="Spaces in folders with git branches, a worktree under its checkout and an open archive">
<img src="docs/features/space-menu.png" width="350" alt="The right-click menu of a space: color swatches, Edit space, Git pull, New worktree, Open worktree, Archive, Close">

- Each space shows a colored avatar with its initial and, only when unusual, its git info: `repo · branch`, `↑2` in green, `↓1` in red. `main` and `master` are left out. Git on spaces in [Mod settings](#settings) can keep only the counts, or hide it.
- Click a red `↓N` to pull.
- A linked worktree sits under its checkout with tree lines; the checkout's avatar becomes a fold arrow for its worktrees.
- Drag a space onto another to move it there and into that folder. While dragging, a "Drop here to take it out of its folder" zone shows.
- A space keeps the folder its first agent started in: a later `cd`, compact or resume in it moves neither its git info nor the folder it sits in.
- A space dropped into a folder by hand stays there, whatever the rules say.
- Right-click a space: color swatches with an automatic one (picked from the space's id, so it never changes on its own), Edit space… (name, its folder, empty for where its first agent started, its color with the same editor as Edit folder, and how its agent chat restores), Git pull, New worktree, Open worktree, Remove worktree (linked ones), Archive, Close.
- A space made from the front one (keys, palette) lands right under it in the same folder; one made from a folder's `+` joins that folder. Closing the front space selects the one above it.
- Spaces of another machine get their own header, or sit inside the first folder whose rules match. The header folds on a click, carries New folder here and New space here while the machine is connected, and shows its state (`asleep`) while it is not.
- A thin bar at the left of a space shows its agent's state in the state's color: working, waiting for you, or done. A Claude Code agent that ended its turn with a shell, a monitor or a workflow still running counts as working. Agent state on spaces in [Mod settings](#settings) can show it as a spinner or dot at the right end instead, or hide it.
- Narrower than 160px, the list draws a compact rail of avatars.

</details>

<details>
<summary><b>Archive</b>: put a space away with its tabs, restore it later</summary>

<img src="docs/features/archive.png" width="300" alt="An open Archive row listing two archived spaces with their age, the hovered one showing its restore button">
<img src="docs/features/archive-menu.png" width="425" alt="The right-click menu of an archived space: Edit space, Restore, resume the chat; Restore with a new chat; Delete…">

- Archive a space from its right-click menu, the hover button, or `ctrl-shift-w` / `cmd-shift-w`. Each tab's name, directory, agent and chat are recorded, then the space closes.
- A folder ends with an `Archive N` row. Open, it lists the archived spaces newest first with their age (`5h`, `3d`). Archiving or restoring a space folds it.
- Hover an archived row for its restore button, Shift-click it to restore the other way; right-click it for Edit space… (its name, color and how its agent chat restores), both restores and Delete…, which asks first unless Deleting a folder, archived space or agent is set to `now`. A space keeps its color, pinned folder and restore choice through the archive; its row there stays grey.
- Restore checks each directory still exists, opens the space and its tabs, and where an agent was recorded resumes its chat (`claude --resume <session>`, `codex resume <session>`) or starts a new one of the same agent in the folder the tab was in. Which one is set per space, per folder or for every folder, as [Configuration](#configuration) shows. The commands of each agent: [Agent commands](#agent-commands).

</details>

<details>
<summary><b>Agents</b>: sorted by what needs you, with background work and workflows</summary>

<img src="docs/features/agents.png" width="350" alt="Agents sorted into Needs you, Done, Working, Background and Idle">
<img src="docs/features/agents-grouped.png" width="350" alt="Agents grouped by space">
<img src="docs/features/agents-recent.png" width="350" alt="Agents sorted by recent activity into Active now and Last hour">
<img src="docs/features/agents-sort.png" width="510" alt="The sort popup with Grouped by folder and Priority inside groups checked; in the acme folder the agent that needs you now comes before the working one">
<img src="docs/features/agents-pinned.png" width="350" alt="A pinned agent in a Pinned group on top">
<img src="docs/features/agents-menu.png" width="350" alt="The right-click menu of an agent: Waiting for a reply and Pin">
<img src="docs/features/agents-waiting.png" width="350" alt="An agent marked as waiting for a reply in the Waiting group at the bottom, its time counted from the mark">

- Sections by priority: Needs you, Done, Working, Background, Idle, each with its count. Idle starts folded.
- Background holds idle and done agents that still run a shell, a monitor or a workflow, so a finished turn with work left behind it goes straight there.
- The sort button switches to grouping by space or by folder, or to Recent activity. By folder, each folder of the Spaces list with agents in it gets a section in that list's order, holding the agents whose space sits in it, and agents in no folder end the list under No folder. Recent activity puts agents by when they were last active, most recent first, in sections Active now (working, or with a sub-agent, a shell, a monitor or a workflow still running), Last hour, Today and Earlier. Earlier starts folded.
- Priority inside groups, under the sorts in the same popup, orders the agents inside each space or folder section as the priority view does: what needs you first, then the most recent change. Off, they keep Herdr's order.
- Each row: what the agent is on (its tab name, a telling title, else the program), its space when the section does not say it, the machine for a remote agent, the time in its state (under Recent activity, past Active now, since it was last active), and a state mark: a spinner, a `!` badge, a dot or a ring.
- For a Claude Code agent the list reads its footer every 5 seconds and shows what still runs behind it (`1 shell, 2 monitors`) and each running workflow with its steps done (`review-round 2/5`).
- Sub-agents sit under their parent with tree lines; the parent's fold arrow hides them and shows their count. A parent reads blocked if any sub-agent is.
- Hover a row to pin it. Pinned agents go into a Pinned group on top, the same pins the inbox uses. Drag a pinned row onto another to change their order; the inbox follows it.
- Right-click a row for Waiting for a reply and Pin. An agent waiting on someone else, a client's answer say, goes into a Waiting group at the bottom, folded at first, whatever the sort, and its time counts from when you marked it. A sub-agent of a waiting agent that needs you still shows a `!` on the folded Waiting group. Waiting wins over a pin. Once the agent works again, after you pass it the answer, the mark goes by itself, and so it does when the agent quits and its terminal is left at the shell for 2 seconds, so the next agent started there is not waiting. After Herdr restarts, a chat brought back into its terminal keeps its mark. Pick Waiting for a reply again to clear it by hand.
- Click a row to focus the agent.
- A finish alert (toast and sound) waits 3 seconds (Finished agent wait in [Mod settings](#settings)) and is dropped if by then the agent works again, you looked at it, or, for Claude Code, its footer shows a shell, a monitor or a workflow still running: Claude Code often finishes a turn and starts the next at once. Finished agent toast in Mod settings can show the toast only while Herdr is in the background, or never; the sound always plays. Needs the Herdr version under Requirements.
- Every notification, gone in a few seconds on screen, stays in a log file, one JSON line each (its path is under [Configuration](#configuration)), while the layout draws them with `toast-filter` (`herdr-kai` does). Each held finish alert adds a line saying whether it rang, and if not, why, and an error banner `folders`, `agent-list` or `toast-filter` flashes adds its message and stack.

</details>

<details>
<summary><b>Inbox</b>: the agents that need you, with the ones you put away below</summary>

<img src="docs/features/inbox.png" width="260" alt="The inbox: a card for an agent that needs you, with its space, name and branch; below, the folded Working shelf and the open Settled shelf with one settled agent">

- The button at the right of the bar above the sidebar, or `cmd-shift-b`, switches the sidebar between the lists and the inbox.
- A card per agent that is not working and not settled, newest back on top, then a folded "Working" shelf and a folded "Settled" shelf.
- Hover a finished card for "Settle" to put it away; new work brings it back by itself. `cmd-shift-s` does the same for the agent in view. Press "Settle" and move over more cards to settle several.
- Drag a card to "Pinned", "Active" or "Settled". Pins are shared with the agents list.
- "Clear" on the "Settled" shelf asks first, then closes the settled agents' panes, all but those in the tab in view.
- The top row filters the spaces shown and has "Search", "New space" and "New tab".

</details>

<details>
<summary><b>Updates</b>: a toast when a new release is out, installed by one button</summary>

<img src="docs/features/update.png" width="500" alt="The update dialog: Use an agent, Update">

- Every 6 hours (Update check in [Mod settings](#settings): any number of hours, 0 for off) the folders mod asks GitHub for the newest release (`api.github.com`, no token) and compares it with the installed version.
- When a newer one is out, a toast at the bottom right says so, at most once a day. Click it for the update dialog.
- Update downloads that release into a cache directory (its path is under [Configuration](#configuration)) and runs its `just deploy`; it needs `curl` and `tar` besides the [requirements](#requirements). A toast says when the new version is running.
- If that fails, or with Use an agent, the dialog shows a prompt to give an agent in a new space, with Copy and open a new space.
- The Updates section of [Mod settings](#settings) shows the installed version and what the last check found: up to date, a newer release, or why the last check failed. Check now looks at once, with no toast, even when Update check is off, and Update to … opens the update dialog when a newer release is out.
- `herdr-app do folders.check-updates` checks at once, even when Update check is off, but starts no second check while one runs.

</details>

<details>
<summary><b>Keys</b>: walk the spaces in list order, archive the front one, make one in its folder</summary>

| Keys | Does |
| --- | --- |
| `alt-down`, `ctrl-shift-pagedown` / `cmd-shift-pagedown`, `ctrl-space shift-n` | Next space in list order, skipping folded folders |
| `alt-up`, `ctrl-shift-pageup` / `cmd-shift-pageup`, `ctrl-space shift-p` | Previous space |
| `ctrl-shift-w` / `cmd-shift-w` | Archive the front space |
| `alt-shift-s` | New space in the front space's folder, started in its start folder, as the folder's `+` |
| `cmd-shift-b` | Switch the sidebar between the lists and the inbox |
| `cmd-shift-a` | Switch between the tab and the agent view |
| `cmd-shift-s` | Settle an agent in the inbox |

</details>
<!-- --8<-- [end:features] -->

## Configuration

<!-- --8<-- [start:configuration] -->
### Settings

<img src="docs/features/settings.png" width="400" alt="Mod settings at its Agents section: Finished agent toast, Finished agent wait, Restored agent tab and Chat recovery wait, each with its presets and a field for any number">
<img src="docs/features/settings-spaces.png" width="400" alt="Mod settings at its Spaces section: Agent state on spaces, Git on spaces, Deleting a folder, archived space, agent or path variable and Git refresh">

The bottom of the sidebar has two buttons: Settings opens Herdr's own settings window, and Mod settings opens the mods' settings. Its list at the left has Agents, Spaces and Updates for the options below, Agent commands for the agents and their commands (see [Agent commands](#agent-commands)), and Path variables for the named directories a path can start from (see [Path variables](#path-variables)). A choice setting takes only its choices. A number setting takes a preset, or any number you type in its field, saved half a second after you stop typing; a number under its minimum is refused with a note under the field. The options are saved to `~/.config/herdr-kai/settings.json`, agent commands to `~/.config/herdr-kai/agents.json` and path variables to the folders file. The mods read them again within a few seconds (another machine's folders file within 15 seconds), so a change shows without a restart and you can also edit the files by hand.

| Section | Setting | Key in the file | Takes | Default | What it changes |
| --- | --- | --- | --- | --- | --- |
| Agents | Finished agent toast | `finish_toast` | `always`, `background`, `never` | `always` | When a finished agent shows a toast: always, only while Herdr is in the background, or never. The done sound plays either way. |
| Agents | Finished agent wait | `finish_wait` | seconds, 0 or more | 3 | How long an agent must stay done before its toast and sound; an agent that works again, or that you looked at, rings nothing. 0 rings at once. |
| Agents | Restored agent tab | `restore_chat` | `resume`, `new` | `resume` | What a restored tab that had an agent does: resume its chat or start a new one, unless its space or folder says otherwise ([Restoring chats](#restoring-chats)). |
| Agents | Chat recovery wait | `recovery_wait` | seconds, 1 or more | 60 | How long a recovered terminal busy with something else is waited for before its chat is dropped. |
| Spaces | Agent state on spaces | `space_status` | `bar`, `mark`, `hide` | `bar` | How a space shows that its agent works, waits for you or is done: a thin bar at its left edge, a spinner or dot at its right end, or nothing, not even on a folded folder. |
| Spaces | Git on spaces | `space_git` | `all`, `counts`, `hide` | `all` | What a space shows after its name: its repo, branch and commits to push or pull, only the counts, or nothing. |
| Spaces | Deleting a folder, archived space, agent or path variable | `folder_delete` | `ask`, `now` | `ask` | Whether deleting a folder, an archived space, an agent (Delete or Back to stock in Agent commands) or a path variable asks first. A folder's spaces go where the other folders' rules put them. |
| Spaces | Git refresh | `git_refresh` | seconds, 5 or more | 60 | How often the spaces' git info is read again when nothing in the folder changed. |
| Updates | Update check | `update_check` | hours, 0 for off | 6 | How often the mods look for a new release ([Update checks](#update-checks)). 0 turns it off. |

```json
{ "finish_wait": 7, "restore_chat": "new" }
```

A missing key, or a value the setting does not take, means the default.

Agent state on spaces (`acme-api` works, `acme-web` waits for you):

| `bar` | `mark` | `hide` |
| --- | --- | --- |
| <img src="docs/features/space-status-bar.png" width="250" alt="Spaces with a thin yellow bar left of acme-api and a red one left of acme-web"> | <img src="docs/features/space-status-mark.png" width="250" alt="Spaces with a yellow spinner right of acme-api and a red dot right of acme-web"> | <img src="docs/features/space-status-hide.png" width="250" alt="Spaces with no agent state shown"> |

Git on spaces (`acme-web` is on `login-page` with 2 commits to push, `blog` is 1 behind):

| `all` | `counts` | `hide` |
| --- | --- | --- |
| <img src="docs/features/space-status-bar.png" width="250" alt="acme-web showing its branch login-page and a green up arrow 2, blog a red down arrow 1"> | <img src="docs/features/space-git-counts.png" width="250" alt="acme-web showing only a green up arrow 2, blog a red down arrow 1"> | <img src="docs/features/space-git-hide.png" width="250" alt="Spaces showing no git info"> |

Deleting a folder, archived space or agent set to `ask`, and the Updates section:

<img src="docs/features/folder-delete.png" width="400" alt="The question Delete the folder personal?, saying its spaces go where the other folders' rules put them and its archived spaces stay, in no folder, with Keep the folder and a red Delete folder">
<img src="docs/features/settings-updates.png" width="400" alt="Mod settings at its Updates section: Update check with 6 hours, Daily, Off and a field for any number of hours, then the installed version, what the last check found and Check now">

### Folder rules

A folder collects every space working in a directory its rules match; when several folders match, the rule reaching deepest wins, so `~/code/acme` beats `~/code/*`. Set the rules in Edit folder…, under Collect spaces from, separated by commas. Each rule takes the directory and everything under it.

| Rule | Collects spaces working in |
| --- | --- |
| `~/code/acme` | `~/code/acme`, in any home (`/home/<user>`, `/Users/<user>`, `/root`) |
| `~/code/client-*` | `~/code/client-a`, `~/code/client-b`: `*` is any one directory name |
| `web` | a directory named `web` at any depth, since it starts with neither `/` nor `~` |
| `/srv/sites` | that absolute path |
| `{PROJECTS_DIR}/client-*` | the same as the rule with the variable's directory in its place; see [Path variables](#path-variables) |
| `vm-*` | also another machine whose name matches, with all its spaces |

A space dragged into a folder by hand stays there, whatever the rules say. A folder without rules follows its start folder.

### Path variables

As in an IDE, a path can start from a named directory instead of the root: `{PROJECTS_DIR}/acme` in Start new spaces in, in Collect spaces from, in Environment file, and in a space's Folder. `{HOME_DIR}` is always home; add your own in Mod settings, Path variables:

<img src="docs/features/settings-path-variables.png" width="400" alt="The Path variables section of Mod settings: CLIENTS_DIR and CODE_DIR with their folders, HOME_DIR last as always your home, and an Add variable button">

Click a variable to change its name or folder; Choose… picks the folder on this computer. Renaming one writes the new name wherever a folder's start folder, its rules, its environment file or another variable used the old one, and deleting one writes its folder there instead, after asking as `folder_delete` says. A folder must be `~` or start with `~/`, `/` or a whole variable such as `{CODE}/`, be more than `/`, hold no `*` or stray brace and use a variable only at its start; one that does not, names an unknown variable, leads back to its own variable, goes through more than 8 variables, grows past 4096 characters once filled in, or leaves another variable without its folder is refused with a note under the field, and nothing is saved. A doubled `/` and a trailing `/` are dropped as it saves. With another machine connected, Machine picks whose variables you edit; a machine that disconnects leaves the list, and the section goes back to this computer; a form or delete question still open for it saves and deletes nothing and says why. While a folders file does not parse, the section says so in red where it would say where it saves, and Save and Delete are refused. They are stored under `path_vars` in that machine's `~/.config/herdr-kai/folders.json`:

```json
{
  "path_vars": {
    "PROJECTS_DIR": "~/Projects",
    "CLIENTS_DIR": "{PROJECTS_DIR}/clients"
  },
  "list": []
}
```

A name is letters, digits and `_`, not starting with a digit. A variable may use another. Each machine has its own, in its own folders file, so the same folder setup can point at different directories on each. In the dialogs and in a variable's Folder, a path field starting with `{` lists the variables, never the one being edited; Tab takes one, and completion goes on after it. Once a machine names a variable, the help under its path fields says so. In a folder's dialog, Choose… writes the picked directory from the variable that holds it most closely, else from `~`; in a variable's form it writes it from `~`. Saving a path with a variable that is not defined, that loops, that goes through more than 8 variables, or that grows past 4096 characters once filled in shows an error. A start folder, a space's Folder or an environment file whose path holds braces, such as a template's `{{project_name}}`, still saves when that folder or file exists; a rule newly typed into Collect spaces from that names it is refused, since a rule is a pattern and not one folder; rules already stored keep saving until you edit that field. A new folder started in a variable is named after the directory it stands for. A space's Folder is read once, when you save it, so changing a variable later moves start folders, rules and environment files, not that space.

### Restoring chats

<img src="docs/features/space-edit.png" width="350" alt="The Edit space dialog: name, folder, color, and how its agent's chat restores">
<img src="docs/features/archive-restore.png" width="340" alt="The right-click menu of an Archive row: how chats restore in this folder">

A restored tab that had an agent either resumes its chat, with the agent's `resume` command or, where no chat was found, its `continue` one (see [Agent commands](#agent-commands)), or starts a new chat of the same agent with its `fresh` command in the directory the tab was in. The most specific choice set wins:

| Choice of | Set it in |
| --- | --- |
| The space | Edit space… in the space's right-click menu, or the same item in an archived space's; kept through the archive |
| Its folder | Edit folder…, or the right-click menu of the folder's `Archive` row |
| Every folder | Restored agent tab in [Mod settings](#settings); resume unless set |

Shift-click a restore button, or pick from an archived space's right-click menu, to restore the other way once.

### Environment files

A folder can give its agents an environment of their own, such as another API key, from a file named in Edit folder… under Environment file:

```sh
# ~/.config/herdr-kai/acme.env
ANTHROPIC_API_KEY=sk-ant-***
CLAUDE_CONFIG_DIR=$HOME/.claude-c
```

Your own shell reads it with `set -a` (`sh` does when that shell is not a POSIX one, such as `fish`, or when the file's path, or for a restore an argument or `env` value of its agent, holds a `'`, a `\` or a control character, so syntax only your shell knows can fail there), so each line is exported, and `$HOME` and quotes work as in a shell; a line setting a name your shell keeps read only, such as `UID` in `bash`, stops the agent from starting. Restore reads it before each agent it starts in the folder, and a new space its `+`, New space here or `alt-shift-s` opens reads it in its first shell. A resumed chat keeps the values of its agent's `env` names it ran with, since its chat lives only there, so a `CLAUDE_CONFIG_DIR` in the file moves only new chats. Those values are known only on Linux, for a space archived since 2.0.0; for any other chat the file's values apply to the resume too. In a restored tab the values last while the agent runs: the tab's shell does not keep them once it quits. A name your shell's startup files set, such as an `ANTHROPIC_API_KEY` exported in `~/.bashrc`, wins in a new space, since the shell reads them after the file. Tabs Herdr opens later, spaces made from Herdr's own keys or palette, New worktree and Open worktree, and chats typed back after a recovery, do not read it. A folder keeps only the path, never the values, since the folders file is plain JSON; archiving a space on Linux does store the values of its agents' Account variables, such as `CLAUDE_CONFIG_DIR`, which is how a resume keeps them. A file that is missing or cannot be read stops the restore or the new space with an error toast; a space with no agent restores without it.

### Agent commands

<img src="docs/features/settings-agents.png" width="400" alt="The Agent commands section of Mod settings: a search field, the installed agents, Not installed folded with its count, a link to the built-in list, and Open the folder, Add alias, Add agent"> <img src="docs/features/settings-agent-edit.png" width="400" alt="The form of the Claude Code agent, scrolled down: Other names, Account variables, Lookup script, Lookup fields as JSON, and Delete, Cancel, Save">

Which programs are agents, and how each starts, resumes and finds its chat, is data: `providers/` in this repo holds the stock agents, one file each, and `~/.config/herdr-kai/agents.json` holds your own. The Agent commands section of [Mod settings](#settings) shows them in three groups: the ones you changed or added, the installed ones, and the ones not installed, folded. Search finds any of them, and hovering one shows its commands. Click an agent to change any of its fields below: its commands, Other names (`match`), Account variables (`env`), and its `find` as Lookup script (`run`, several lines) and Lookup fields (the other keys, as JSON). Only what differs from the stock one is written (an alias's changed lookup whole), and a field left as it opened stays as your file has it, except a list in a shape no agent can use (text, an empty list), which Save stores as the field shows it. Right-click an agent for Edit, Back to stock (removes your entry) and Delete: a stock agent is then stored as `null`, so Restore no longer starts or resumes it (an archived space restored meanwhile opens its tabs as a shell, and their chats leave the archive), its aliases without a New chat command of their own stop with it, it shows as Deleted and Back to stock brings back the built-in one without your changes, while an agent or alias you added is removed, and the aliases of an added agent stop the same way. Both ask first unless `folder_delete` is `now`. Add agent makes a new one, Add alias another name of one, Open the folder shows the folder of your file in the file manager, and the built-in list link opens the folder of the stock agents. Your file is merged over the stock one field by field, and `find` key by key; an agent you name there is added, and `null` removes an agent or one of its fields. Your file is read again within 5 seconds of a change. A file that is not JSON is not used, an agent the merge leaves in the wrong shape is skipped while the others still work, and a toast says which and why.

```json
{
  "my-agent": {
    "fresh": ["my-agent"],
    "resume": ["my-agent", "--resume", "{session}"],
    "continue": ["my-agent", "--continue"]
  },
  "claude": { "fresh": ["claude", "--model", "opus"] },
  "claudew": { "type": "claude" },
  "hermes": null
}
```

An alias such as `claudew` names with `type` the agent it works like: it takes all of that agent's fields, with its own name in place of the program in each command (`claudew --resume {session}`), and any field it sets itself wins, its own `find` replacing the agent's whole. Herdr tells an alias apart by the program's name, so it works for a symlink (`ln -s claude claudew`) and for a script that runs the agent without `exec`; a script ending in `exec claude "$@"` and a shell `alias` show as the agent itself.

A second account of an agent needs no entry: a shell function such as `claudec() ( CLAUDE_CONFIG_DIR=~/.claude-c claude "$@" )`, or a script on the `PATH` doing the same, runs the agent itself under a shell, and the agent's `env` names the variables that pick its account. On Linux the mod reads their values from the agent's own process, finds its chat with them, and brings the chat back with them: Restore starts `CLAUDE_CONFIG_DIR=~/.claude-c claude --resume <id>` through `eval` in your shell, and after a recovery that line is typed, so a shell alias or function of the agent's name still runs; in `fish` and other shells, where Herdr itself starts a command past any function, both run `env CLAUDE_CONFIG_DIR=~/.claude-c claude --resume <id>`. So does Restore in any shell when the line or its folder's environment file path holds a `'`, a `\` or a control character. A recovery types nothing when the line or the tab's working directory holds one, and says why. Both unset, for the agent alone, those of them it did not have (`(unset CLAUDE_CONFIG_DIR; claude ...)`, or `env -u`), so the tab's shell keeps its own value once the chat ends. Other variables the function sets or unsets are not carried over. Elsewhere the values cannot be read: the chat is looked for with Herdr's own, and restored with them, or with those of its folder's [environment file](#environment-files) when it has one.

| Field | Holds |
| --- | --- |
| key | The agent's Herdr program id (`claude`, `codex`, `gemini`), or an alias's own name |
| `type` | For an alias, the agent it works like |
| `match` | Other names it runs or reports under (`cursor-agent`, `agy`) |
| `fresh` | The command for a new chat |
| `resume` | The command for one chat, its id in place of `{session}` |
| `continue` | The command for the folder's latest chat, used by Restore when no chat id was found |
| `env` | The variables that pick where the agent keeps its login and chats (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`): `find` runs with the agent's own values of them, and Restore starts its chat with them, the ones it lacked unset. Name only such paths here: each value is stored with the chat, in its terminal's label and in the folders file once archived |
| `find` | How to find the chat a terminal runs: `run` is a `sh` script (a string, or a list of its lines) given in its environment `$PID` (the agent's process, below any shell function wrapping it; when Herdr names no process in front, the terminal shell's only child, else empty), `$SHELL_PID`, `$FOLDER` and `$TITLE`, printing the JSON chats it is sure of, the first one taken; `session`, `folder` and `title` are dotted paths into each chat, `where` names fields a chat must match, and `pick` `title` takes instead the one chat of the terminal's folder whose title the terminal shows after `title_prefix` (when no title matches exactly, a shown title ending in `…` matches a longer title starting with what comes before it, as OpenCode cuts one over 40 characters), none when two match. A terminal whose chat is not found for sure is never recorded |

Claude Code, Codex (`codex-cli 0.177.4`) and OpenCode are tested here and find their own chat. Gemini CLI, Antigravity, GitHub Copilot, Amp, Grok, Kimi, Kiro, Qoder, Crush, Pi, Hermes and Aider come from each one's docs, and Cursor, Qwen Code, Droid, Devin, Kilo, Oh My Pi, Mastra Code and Letta from Herdr's own resume code, linked at the top of each one's file in `providers/`; they have no `find`, so Restore brings a tab back as the folder's latest chat (one tab per agent and folder, any other as a new chat), and one with no `continue` (Cursor, Amp, Hermes, Qwen Code, Droid, Devin, Kilo, Oh My Pi, Mastra Code and Letta) as a new one; after a recovery they come back only when the agent itself reported its resume command to `herdr-core`.

### Keys

The layout's keys sit in the `layout:herdr-kai` section of the app's `keys.json` (path under [Files](#files)); the table under Keys lists them. The mods' commands are `folders.next`, `folders.prev`, `folders.archive`, `folders.new`, `sidebar-head.sidebar`, `tab-bar.view` and `inbox.settle`. To add a key of your own:

```json
{
  "layout:herdr-kai": {
    "alt-j": "folders.next",
    "alt-k": "folders.prev"
  }
}
```

`just deploy`, which Update runs too, merges this repo's `keys.json` over the app's: a key named there gets its command back, and every other key you added stays.

### Done sound

`agent-list` rings a finish alert with Herdr's own done sound, `mods/agent-list/done.mp3`, once the agent stayed done, so the repo's `settings.json` points Herdr's done sound at a silent file. Turning sounds off in Herdr's settings (`sounds.enabled` set to `false`) silences it too. With a done sound of your own set in Settings > Alerts, `just deploy` leaves `settings.json` alone and finish alerts ring at once; clear it there to get them held.

### Update checks

How often, or 0 for never, is Update check in [Mod settings](#settings). See Updates.

### Files

| Path | Holds |
| --- | --- |
| `~/.config/herdr-kai/folders.json` | Folders, rules, colors, restore choices, archived spaces and path variables (`path_vars`); re-read every 15 seconds and on change; a change made by hand or by another program wins, and deleting it while Herdr runs, with no file left at the old path `~/.config/herdr-space-folders.json`, starts over with no folders; one that does not parse or holds the wrong shape is left as it is, with a toast that changes are not saved until it is fixed |
| A folder's environment file, wherever Edit folder names it | `KEY=value` lines its restored agents and new spaces read first. See [Environment files](#environment-files). |
| `~/.config/herdr-app/` (or `$XDG_CONFIG_HOME/herdr-app`) | The deployed mods and layout, `keys.json`, `settings.json` |
| `~/.local/state/herdr-kai/notifications.jsonl` (or `$XDG_STATE_HOME/herdr-kai`) | The notification log, one JSON line each, the newest 2000 to 2400 kept. See Agents. |
| `~/.cache/herdr-kai/<version>` (or `$XDG_CACHE_HOME/herdr-kai`) | Releases Update downloaded |
| `~/.claude/sessions/<pid>.json` (or `$CLAUDE_CONFIG_DIR/sessions`) | Claude Code's own file per running process: its session and the folder it started in, read when a space is archived, when its first agent runs and when an agent's turn or title moves |
| `~/.config/herdr-kai/settings.json` | Your settings. See [Settings](#settings). One that does not parse is left as it is: every setting stays at its default, a toast and a red line in Mod settings say why, and nothing is saved until it is fixed. |
| `~/.config/herdr-kai/agents.json` | Your own agents and aliases, merged over the stock ones. See [Agent commands](#agent-commands). One that does not parse is left as it is: only the stock agents are used, a toast and a red line in Agent commands say why, and nothing is saved until it is fixed. |
| `~/.codex/sessions/` and `~/.codex/thread-writer-locks/` (or `$CODEX_HOME`) | Codex's own chat files and the locks of its open chats, read at the same moments |

The folders file, `settings.json` and your `agents.json` carry a `version`. When an update changes what one of them holds, the mods upgrade the file once and raise its `version`, so leave that number as it is. A file without one is taken as the oldest shape. Upgrading from 1.5.0 moves the restore choice for every folder out of the folders file into Restored agent tab in [Mod settings](#settings), and Stop checking into Update check set to Off. A remote machine's own mods move its choice the same way. If another computer saves that machine's folders first, the choice is dropped, and that machine restores with the default until Restored agent tab is set in its own Mod settings.
<!-- --8<-- [end:configuration] -->

<!-- --8<-- [start:install] -->
## Requirements

- The Herdr desktop app with its `herdr-app` CLI. Supported: `herdr-app 0.1.18` and newer; `just deploy` and Update stop on an older one before copying anything. Tested with `herdr-app 0.1.21`.
- [`just`](https://github.com/casey/just) and [`jq`](https://jqlang.org).
- Only for `just lint`: Node with `npm`. It installs the `typescript` that `package.json` pins and type checks every mod against the `herdr` and `gpui-kit` declarations of the installed Herdr. `just install` sets up the type checker and, through [`pre-commit`](https://pre-commit.com), a git hook that runs it before every commit.

Restore resumes an agent's chat with nothing else installed: the chat comes from the agent's own files or CLI, as its `find` in [Agent commands](#agent-commands) says (Claude Code's file per process, Codex's chat files read with `ps`, `find`, `awk` and `stat`, `opencode session list`). A tab whose agent had already quit when it was archived comes back as a plain terminal in the same folder. When the chat can't be told for sure (a Codex started without `codex resume <id>`, one where a newer chat of its folder started since, after `/new` or in another terminal, or an agent whose lookup found nothing), the tab comes back with the agent's `continue` command, and any other such tab of that agent and folder as a new chat.

After a reboot or a crashed core, `herdr-core` brings each kept terminal back, and relaunches a program that reported its own resume command over OSC 7577, as Codex did in a test here. A terminal whose agent reported none comes back as a bare shell, and once that shell has been idle for 3 seconds the folders mod types `cd -- '<folder>' &&` and the agent's `resume` command into it, quoting each word that needs it. When the typed command exits before Herdr sees the agent, a warning toast names the chat. When Herdr refuses the typing, a warning toast names the chat and its command. The chat is the one kept on the terminal as the label `folders.chat`, written while the agent runs; an OpenCode chat is kept only when the terminal's title names it, and a chat that changes under the agent (`/new`) leaves the label with no chat id until the new one is told for sure, unless another terminal runs the same agent in that folder, whose new chat would look the same. When `agents.json` has no command for the kept chat's agent, a warning toast names the chat, and it is typed if the file has one again within a minute; after that the chat is dropped. The chat is typed only into `bash`, `zsh`, `sh`, `dash`, `ksh` or `fish`; another shell gets a warning toast naming the chat. A new shell busy with another program is waited for up to a minute (Chat recovery wait in [Mod settings](#settings)), then left alone and its chat dropped. Nothing is typed when the agent quit by itself (its own shell, or a program started after it, is in front), when no chat id was found (two chats of one folder would both come back as its latest), or when the folder or the command holds a quote, a backslash or a control character. Only this computer's terminals are covered.

## Install

```sh
git clone https://github.com/Danipulok/herdr-kai
cd herdr-kai
just deploy
herdr-app do layout.switch --name herdr-kai
```

`just deploy` loads each mod once with `herdr-app check`, copies the mods and the layout into the app's folder (its path is under [Configuration](#configuration)) and merges `keys.json` into the app's `keys.json` and, unless you set your own done sound, `settings.json` into the app's `settings.json`. A running app picks up a deployed mod at once, with no restart. Run `just deploy` again after a `git pull` to update.

Coming from 2.x, whose layout was `my-t3` on top of the herdr-t3 mods, `just deploy` (and so Update) moves you over once: the keys you added to `layout:my-t3` are copied into `layout:herdr-kai` with `t3-chrome.`, `t3-tabs.` and `t3-inbox.` commands renamed, the sizes, theme and hidden parts you set on the old layout come along, the inbox keeps its order, its space filter and which shelves you opened, and the app switches to `herdr-kai`. That happens on the first deploy only, so after `herdr-app do layout.switch --name my-t3` you stay on `my-t3`: the old layout, its keys and the `t3-*` mods stay where they were. Not carried over: a change you made by hand to `~/.config/herdr-app/layouts/my-t3.json`, and keys outside `layout:my-t3` that send a `t3-*` command. Tabs, pane headers and inbox cards now name an agent the way the agents list does, so a name can read differently than on `my-t3`.

## Undo

1. Switch back to the default layout:
   ```sh
   herdr-app do layout.switch --name main
   ```
2. Delete what `just deploy` copied:
   ```sh
   rm -r ~/.config/herdr-app/mods/{folders,agent-list,toast-filter,sidebar-head,tab-bar,pane-head,new-tab,inbox} ~/.config/herdr-app/layouts/herdr-kai.{json,svg}
   ```
3. Drop the layout's keys:
   ```sh
   jq 'del(.["layout:herdr-kai"])' ~/.config/herdr-app/keys.json > keys.tmp && mv keys.tmp ~/.config/herdr-app/keys.json
   ```
4. Give Herdr its done sound back:
   ```sh
   jq 'del(.sounds.done)' ~/.config/herdr-app/settings.json > settings.tmp && mv settings.tmp ~/.config/herdr-app/settings.json
   ```

What the mods kept stays: your folders, settings and agents in `~/.config/herdr-kai/`, the notification log in `~/.local/state/herdr-kai/`, downloaded releases in `~/.cache/herdr-kai/`, the inbox's saved state in `~/.config/herdr-app/data/inbox/` and the sizes and theme you set on the layout in `~/.config/herdr-app/layouts/.state/herdr-kai.json`. Delete them too if you want them gone. A move from `my-t3` also leaves `layouts/my-t3.json`, the `layout:my-t3` keys and the `t3-*` mods. Going back to 2.x shows no folders, since 2.x reads the folders file only at its old path `~/.config/herdr-space-folders.json`.

## Contributing

The checks, what CI runs on a pull request and how releases are cut are in [CONTRIBUTING.md](https://github.com/Danipulok/herdr-kai/blob/main/CONTRIBUTING.md).

## Where the code comes from

These mods started as copies of other people's Herdr mods and are kept here on their own; nothing is synced from those projects any more. What each part was first copied from:

| Part | Copied from | At |
|---|---|---|
| `mods/folders` | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/mods/spaces`, with folders from [jankeesvw/herdr-space-folders](https://github.com/jankeesvw/herdr-space-folders) `mods/space-folders` and changes from [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `mods/t3-spaces` | tag `v0.1.21` (`4e6c8b3b3a146925aeae9069d4c06d328c2c44a1`), `80869151cd061a28f06307063669fe9396dbc695`, `c329f3aea8d8c501a9ac93b65fc1d84763ff0f43` |
| `mods/agent-list` | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/mods/agents` through [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `mods/t3-agents` | tag `v0.1.21` (`4e6c8b3b3a146925aeae9069d4c06d328c2c44a1`), `c329f3aea8d8c501a9ac93b65fc1d84763ff0f43` |
| `mods/toast-filter` and `mods/agent-list/done.mp3` | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/mods/toast` and `assets/sounds/done.mp3` | tag `v0.1.21` (`4e6c8b3b3a146925aeae9069d4c06d328c2c44a1`) |
| `mods/sidebar-head`, `mods/tab-bar`, `mods/pane-head`, `mods/new-tab`, `mods/inbox` | [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `mods/t3-chrome` (without its footer), `t3-tabs`, `t3-pane`, `t3-new-menu`, `t3-inbox` | `8b8506341a3aa285041f32e757bd48ef67c916bb` |
| `layouts/herdr-kai.json` and `layouts/herdr-kai.svg` | [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) `layouts/herdr-t3.json` and `layouts/herdr-t3.svg`, itself from [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) `defaults/layouts/main.json` at tag `v0.1.10` | `8b8506341a3aa285041f32e757bd48ef67c916bb` |

Herdr's code and `herdr-t3` are under the Apache License 2.0 (`licenses/Apache-2.0`). The folders code of `herdr-space-folders` is MIT (`licenses/space-folders-MIT`).
<!-- --8<-- [end:install] -->
