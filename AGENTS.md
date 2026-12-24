# Engineering rules

Rules for changing the code in this repository. How the mods look and behave is in [DESIGN.md](DESIGN.md).

## Code

- **Every module is fully typed.** `just typecheck` runs `tsc` with `strict`, `noImplicitAny`, `strictNullChecks` and `noUnusedLocals` over every mod; a parameter, a field or a returned object whose type is not inferred carries a JSDoc type. A `@ts-ignore` or an `any` needs a comment saying which upstream declaration forces it, except an `any` on a value parsed from JSON or read from Herdr's shared state, which no declaration types.
- **The mods stand alone.** They read only Herdr (`hc`, its API) and each agent's own files and CLI (`~/.claude/sessions/<pid>.json`, `opencode session list`), never anything of one machine's setup: no shell config, no other tool's records. Anyone installing the mods has none of those.
- **Each agent is one file in `providers/`.** `providers/<id>.js` holds what the mods know of one agent: its commands, its chat lookup and, where it has them, its title rule and its background count; `providers/index.js` lists them. A mod loads only its own directory, so `just lint` and `just deploy` copy `providers/` into every mod the `_providers` recipe of the `justfile` lists, and git ignores the copies.
- **`shared/` holds the files several mods import.** `name.js` (the one name every list gives an agent), `tree.js` (its sub-agents and their statuses) and `colors.js` (the colours a space or folder can take); `just lint` and `just deploy` copy them into the same mods as `providers/`, and git ignores the copies.
- **`handoff.js` is one file in three places.** `mods/folders`, `mods/agent-list` and `mods/toast-filter` each carry an identical copy, since a mod loads only its own directory; `just lint` compares them.

## Stored data

- **Stored data changes only through a migration.** Every file the mods write (the folders file, `~/.config/herdr-kai/settings.json`, the user's `agents.json`) carries a `version`, 1 when missing. A change to what is stored (a renamed key, a changed value, a moved setting) adds a step to `MIGRATIONS` in `mods/folders/migrations.js`: the folders file is upgraded as it is read and stored by the next save, the other two on the sidebar's start, and a write stamps the version its data was upgraded to, so a step that failed runs again on the next read. A step runs again until its file is stored, so it must give the same result twice. A renamed folder is the one exception, since a step reads its file at a path: `moved` in `handoff.js` renames it before anything there is read, on every start, and never over a folder that already exists. Code never reads an old shape as a fallback.
- **The folders file, `settings.json` and `agents.json` are JSON, and every key in them is `snake_case`.** They are read with `JSON.parse`, which Herdr's script engine has built in, while YAML or TOML would need a parser copied into each mod, as `handoff.js` is. The mods write these files back on every save, which would drop the comments YAML is wanted for, and [DESIGN.md](DESIGN.md) puts every key a person sets in the UI, so nobody should need to edit them by hand. A key is `snake_case` (`finish_wait`, `path_vars`), as Herdr writes its own `settings.json` (`minimum_contrast`), so a person reading both sees one style; names inside the code stay camelCase. `titlePrefix` in `agents.json` is the one key left in camelCase until a migration renames it.
- **A stored file that does not parse is never written over.** Its save stops, the change is not stored, and the person is told which file and why (a toast for the folders file, a note under the field in Settings), so a hand edit with a typo loses nothing; `scripts/check-migrations.mjs` checks that a broken file stays as it was.
- **A space's folder is permanent from its first agent run.** No later `cd`, compact, `/clear` or resume moves it; `pinAgentSpaces` in `mods/folders/sidebar.js` pins it.

## Releases

- **Breaking changes only in a major release.** A change that drops a setting, a key binding, a file key or a behaviour people rely on, or that a migration cannot carry over, is a `feat!:` or `fix!:` commit with a `BREAKING CHANGE:` footer, so release-please makes a major version. Everything else stays compatible.
- **Docs and screenshots ship with the change.** A commit that changes a setting, a menu or how something looks updates `README.md`, `RECIPE.md` and the screenshots in `docs/features/` in the same commit.
- **The banner is rendered, never edited.** `docs/banner.png` comes from `scripts/banner/banner.html`, which lays the new left half over the 1.5.0 banner in `scripts/banner/base.png`; change the HTML and run `just docs-banner`.

## Checks

- `just lint` before every commit (the `pre-commit` hook runs it): every mod loads in a hidden Herdr window, the `handoff.js` copies match, the type check passes, every provider is valid, `scripts/check-migrations.mjs` carries the stored files of 1.5.0 over and runs every step twice, and `scripts/check-mods.mjs` drives the dialogs, menus, the new tab menu, pane headers, the buttons of the sidebar and tab bars, finish alerts and chat lookup through stand-ins of `herdr` and `gpui-kit`, and `scripts/check-inbox.cjs` drives the inbox's shelves, order, settle, drag and Clear, and `scripts/check-layout.mjs` checks that every mod, key and icon of the `herdr-kai` layout exists and that `scripts/move-from-my-t3.sh` carries a `my-t3` install over once. A new migration step adds its case to the first, a fixed behaviour of a dialog or menu to the second.
- `just demo-up` starts a sandboxed Herdr with demo data for click-throughs and screenshots; `just demo-down` stops it. The sandbox runs on Linux only: it drives an Xvfb display through XTEST.
