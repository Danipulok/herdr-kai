// Looks for a newer herdr-kai release than the one installed, as often as the `update_check` setting says, and posts
//  a toast once a day while there is one; its click opens the update dialog. With `update_install` at `start`, a release
//  found when the mod starts installs without a click.

import { checking, exec, notify, setShared, shared } from "herdr";
import { record, setting } from "./handoff.js";
import { VERSION } from "./version.js";

export const REPO = "https://github.com/Danipulok/herdr-kai";
export const UPDATE = "folders.update";
const LATEST = "https://api.github.com/repos/Danipulok/herdr-kai/releases/latest";
const HOUR = 60 * 60 * 1000;
const NOTIFY_MS = 24 * 60 * 60 * 1000;
// Shared, not `localStorage`, which Herdr keeps per mod copy: the dialog stops and installs, the sidebar checks.
export const STATE = "folders.update.state";

/** @param {string} version */
const parts = (version) => version.split(".").map(Number);

/**
 * @param {string} latest
 * @param {string} installed
 */
function newer(latest, installed) {
  const latestParts = parts(latest), installedParts = parts(installed);
  const index = latestParts.findIndex((part, at) => part !== installedParts[at]);
  return index >= 0 && latestParts[index] > (installedParts[index] ?? 0);
}

const memo = () => /** @type {Record<string, any>} */ (shared(STATE) ?? {});
/** @param {Record<string, unknown>} patch */
const remember = (patch) => setShared(STATE, { ...memo(), ...patch });
/** @param {string} key */
const since = (key) => Date.now() - (memo()[key] ?? 0);

// A check as often as `update_check` says, or with `now`, as `herdr-app do folders.check-updates` asks, one right away
//  whatever it says, whose release toasts again. With `start`, the mod has just loaded (Herdr started, or the mods were
//  deployed): with `update_install` at `start`, that check skips the wait and installs what it finds in the same major.
export async function checkUpdate({ now = false, start = false } = {}) {
  const every = Number(setting("update_check"));
  const auto = start && every !== 0 && setting("update_install") === "start";
  if (checking()) return;
  if (now) remember({ notified: 0 });
  else if (!auto && (every === 0 || since("checked") < every * HOUR)) return;

  remember({ checked: Date.now() });
  // Herdr's `fetch` sends no `User-Agent`, which GitHub answers with 403.
  //  https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#user-agent-required
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "herdr-kai" };
  const response = await fetch(LATEST, { headers }).catch((error) => ({ ok: /** @type {const} */ (false), status: String(error) }));
  const release = /** @type {any} */ (response.ok ? await response.json().catch(() => null) : null);
  const latest = release?.tag_name?.replace(/^v/, "") ?? null;

  record({ kind: "update-check", installed: VERSION, latest, status: response.status });
  if (!latest) return;

  if (!newer(latest, VERSION)) {
    setShared(UPDATE, null);
    return;
  }

  setShared(UPDATE, { latest, url: release.html_url ?? REPO });
  // A new major release may drop something people rely on, so it waits for a click. So does one still marked
  //  `installing`: its install runs in another copy of this mod, was cut short, or ended without bringing it, and
  //  starting it again would race the first or reload forever.
  const installable = parts(latest)[0] === parts(VERSION)[0] && memo().failed !== latest && memo().installing !== latest;
  if (auto && installable) return autoInstall(latest);
  if (since("notified") < NOTIFY_MS) return;

  remember({ notified: Date.now() });
  notify({ title: `herdr-kai ${latest} is out`, body: `This is ${VERSION}. Click to update.`, level: "info", action: { name: "folders.update" } });
}

/** @param {{ latest: string, url: string }} release */
export const updatePrompt = ({ latest, url }) =>
  `Read ${REPO} and update my installed herdr-kai from ${VERSION} to ${latest}, as its README installs it. What changed: ${url}`;

// The release's own install: its tarball unpacked into the cache, then its `just deploy`, as the README installs a clone.
const INSTALL = `set -eu
dir="\${XDG_CACHE_HOME:-$HOME/.cache}/herdr-kai/$1"
rm -rf "$dir"
mkdir -p "$dir"
curl -fsSL "https://codeload.github.com/Danipulok/herdr-kai/tar.gz/refs/tags/v$1" | tar -xz -C "$dir" --strip-components=1
cd "$dir"
just deploy`;

// Resolves with the output of a failed install; a finished one replaces this mod, whose next copy says so (`announceInstalled`).
/** @param {string} latest */
export async function install(latest) {
  remember({ installing: latest });
  const result = await exec("sh", ["-c", INSTALL, "sh", latest]).catch((error) => ({ code: -1, stdout: "", stderr: String(error) }));
  if (result.code === 0) return null;

  remember({ installing: null });
  record({ kind: "update-install", latest, code: result.code, stderr: result.stderr });
  return `${result.stdout}${result.stderr}`.trim().split("\n").slice(-6).join("\n") || `the install exited with ${result.code}`;
}

// A release that fails to install is not tried again at every start: its toast opens the update dialog, which can still
//  try it or hand it to an agent, and the next release is tried again.
/** @param {string} latest */
async function autoInstall(latest) {
  notify({ title: `Updating herdr-kai to ${latest}`, body: `From ${VERSION}, as Update install says.`, level: "info" });
  const failure = await install(latest);
  if (!failure) return;

  remember({ failed: latest, notified: Date.now() });
  notify({ title: `herdr-kai ${latest} did not install`, body: failure, level: "error", action: { name: "folders.update" } });
}

export function announceInstalled() {
  if (checking() || memo().installing !== VERSION) return;

  remember({ installing: null, checked: 0 });
  setShared(UPDATE, null);
  record({ kind: "update-install", latest: VERSION, code: 0 });
  notify({ title: `herdr-kai ${VERSION} installed`, level: "success" });
}
