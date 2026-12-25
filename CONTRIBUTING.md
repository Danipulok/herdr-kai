# Contributing

## Trying a change

```sh
just install         # once: the type checker and the git hook that runs `just lint` before every commit
just deploy          # loads each mod with `herdr-app check`, then copies them into Herdr
```

Herdr picks the copied mods up at once. A view that throws shows an error banner, and the mods log it to `~/.local/state/herdr-kai/notifications.jsonl` (`kind: "render-error"`, with the stack).

What `just lint` checks, and the rules every change follows, are in [AGENTS.md](AGENTS.md) and [DESIGN.md](DESIGN.md).

## CI

On every pull request:

- **Mod checks** (`ci.yml`): `just lint`, against the Herdr version pinned in `ci.yml`.
- **Docs build** (`ci.yml`): `just docs-build`, so a page that would break the site fails here and not after the merge.
- **Conventional commits** (`commits.yml`): the title and every commit. The run's summary says what each would release.

On `main`, `ci.yml` runs the mod checks again, `docs.yml` publishes the site and `release.yml` keeps the release pull request up to date. Dependabot bumps the pinned actions once a month, in one pull request.

## Commits and releases

[release-please](https://github.com/googleapis/release-please) cuts the releases from the commits on `main`, so each commit, and a pull request's title, is a [conventional commit](https://www.conventionalcommits.org) with a scope: `type(scope): summary`, the scope a mod (`folders`, `agent-list`, `toast-filter`) or what else it changes (`readme`, `site`, `ci`).

| Type | Release | Changelog |
|---|---|---|
| `feat` | minor | Features |
| `fix` | patch | Bug Fixes |
| `perf`, `revert` | patch | Performance Improvements, Reverts |
| `type(scope)!:` with a `BREAKING CHANGE:` footer | major | ⚠ BREAKING CHANGES |
| `docs`, `chore`, `refactor`, `test`, `build`, `ci`, `style` | none | left out |

Merging the release pull request tags the release, and the folders mod's update check offers it to everyone.

## Branch protection

For the checks to hold a merge back, the repository's settings need a rule on `main` (Settings → Rules → Rulesets) that requires the status checks **Mod checks**, **Docs build** and **Conventional commits** to pass. The maintainer can still bypass it. The release pull request's checks wait for a click: release-please opens it with the workflow's own token, so GitHub holds its runs until someone with write access selects **Approve workflows to run** on it.
