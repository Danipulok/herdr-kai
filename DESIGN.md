# Design rules

How the mods look and behave for the person using them. Every change to a mod, a dialog or the layout follows these. Engineering rules are in [AGENTS.md](AGENTS.md).

## Settings

- **One way into each settings window.** The sidebar's footer is one row of two buttons: Settings opens Herdr's own settings window, and Mod settings opens the mods' dialog, which holds every setting of the mods and nothing of Herdr's. No other button, menu item or shortcut leads to either.
- **Everything worth changing can be changed.** A number, a delay, a choice of what to show or what a click does: if a person could reasonably want it different, it is a setting.
- **Every stored key has a place in the UI.** A key a person sets in the folders file, `settings.json` or `agents.json` is changed in a dialog or in Mod settings; none is hand-edit only. Not there yet: an agent's `match`, `env` and `find` in `agents.json`.
- **A bad option is not added.** An option nobody would change, one that only exists because a decision was not made, or one that makes the mods worse whichever way it is set, stays out. A new option says in its description what it changes, in one plain sentence.
- **A field takes your own value when the setting can.** A number setting shows its presets and a field where any value can be typed; a choice setting shows its choices only. A value the setting cannot take is refused with a note under the field, and nothing is saved.
- **Settings are grouped.** Each setting sits in the section of the thing it changes (Agents, Spaces, Updates), in the order a person would look for it.
- **A change shows at once.** A saved setting takes effect within a few seconds, with no restart.

## Look

- **Colours stay.** State colours of section heads and marks, the orange lines, the green `↑N`, the machine dot and every toast dot are read at a glance; one is removed only when the user asks for that colour to go.
- **Status takes no room.** A space's agent state is a thin bar at its left edge by default, so the name and git info keep their width.
- **Icons are never dropped.** Menus keep their icons; a cleanup never removes an icon, button or piece of information people rely on.
- **Destroying asks first.** Deleting something that cannot be brought back (a folder) is red and asks first; the question names the thing and says what happens to what is inside. A setting can turn the question off.

## Docs

- **Every setting is described with a picture.** The README's Settings section has a row for each setting (its name, key, values and default) and a screenshot of what it changes.
- **Screenshots follow the change.** A change to how something looks retakes its screenshot in the same commit, from the demo sandbox, never from a real machine with real names.
