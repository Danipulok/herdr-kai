// Looks for a newer herdr-kai release than the one installed, as often as the `update_check` setting says, and posts
//  a toast once a day while there is one; its click opens the update dialog. With `update_install` at `start`, a release
//  found when the mod starts installs without a click.

import { checking, exec, notify, setShared, shared } from "herdr";
import { readSettings, record, setting } from "./handoff.js";
import { VERSION } from "./version.js";

export const REPO = "https://github.com/Danipulok/herdr-kai";
export const UPDATE = "folders.update";
const LATEST = "https://api.github.com/repos/Danipulok/herdr-kai/releases/latest";
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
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
//  whatever it says, whose release toasts again; with `toast` false, as Check now in Mod settings, which shows the answer itself.
//  With `start`, the mod has just loaded (Herdr started, or the mods were deployed): with `update_install` at `start`, that check skips the wait and installs what it finds in the same major.
export async function checkUpdate({ now = false, toast = true, start = false } = {}) {
  const every = Number(setting("update_check"));
  const auto = start && every !== 0 && setting("update_install") === "start";
  if (checking()) return;
  // Asked for while a check runs, it lets that check toast again rather than start a second.
  if (now && toast) remember({ notified: 0 });
  if (running() || (!now && !auto && (every === 0 || since("checked") < every * HOUR))) return;

  // `checked` lands only once the check ends, so one a reload cut short keeps the last real check's time and answer;
  //  it is the start time, so the hourly timer's `update_check` interval does not slip by the request's length.
  const started = Date.now();
  remember({ running: started });
  let release = null;
  try {
    release = await ask(toast, auto);
  } finally {
    remember({ checked: started, running: 0 });
  }
  // The install starts once the check is stamped: a finished one reloads this mod, and a reload leaves this copy's
  //  pending work unsettled for good (see `STUCK` in store.js), so a mark held across it would never clear.
  if (release) await autoInstall(release);
}

// A check still running, wherever it started; a mark older than a minute is one a reload of the mod cut short.
export const running = () => since("running") < MINUTE;

// The release an install is under way for, wherever it started, or null. `exec` stops it after 30 seconds
//  (`timeout` in .herdr/herdr.d.ts), so a mark older than a minute is one a reload of the mod cut short.
export const installing = () => (memo().installing && since("installStarted") < MINUTE ? /** @type {string} */ (memo().installing) : null);

// The release to install by itself, or null.
/**
 * @param {boolean} toast
 * @param {boolean} auto
 * @returns {Promise<string | null>}
 */
async function ask(toast, auto) {
  // Herdr's `fetch` sends no `User-Agent`, which GitHub answers with 403.
  //  https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#user-agent-required
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "herdr-kai" };
  const response = await fetch(LATEST, { headers }).catch((error) => ({ ok: /** @type {const} */ (false), status: String(error) }));
  const release = /** @type {any} */ (response.ok ? await response.json().catch(() => null) : null);
  const latest = typeof release?.tag_name === "string" ? release.tag_name.replace(/^v/, "") : null;

  record({ kind: "update-check", installed: VERSION, latest, status: response.status });
  remember({ failed: latest ? null : response.ok ? "GitHub named no release" : `GitHub did not answer (${response.status})` });
  if (!latest) return null;

  if (!newer(latest, VERSION)) {
    setShared(UPDATE, null);
    return null;
  }

  setShared(UPDATE, { latest, url: release.html_url ?? REPO });

  // Update check or Update install may have changed while GitHub answered.
  if (auto) {
    await readSettings();
    auto = Number(setting("update_check")) !== 0 && setting("update_install") === "start";
  }

  // A new major release may drop something people rely on, so it waits for a click. So does one still marked
  //  `installing`: its install runs in another copy of this mod, was cut short, or ended without bringing it, and
  //  starting it again would race the first or reload forever. An install of an older release under way holds it back too.
  const installable = parts(latest)[0] === parts(VERSION)[0] && memo().failedInstall !== latest && memo().installing !== latest && !installing();
  if (auto && installable) return latest;
  if (!toast || since("notified") < NOTIFY_MS || installing()) return null;

  remember({ notified: Date.now() });
  notify({ title: `herdr-kai ${latest} is out`, body: `This is ${VERSION}. Click to update.`, level: "info", action: { name: "folders.update" } });
  return null;
}

// What the last check found, for Mod settings: when it ran (0 for never) and, when it got no release, why.
export const lastCheck = () => ({ checked: Number(memo().checked ?? 0), failed: /** @type {string | null} */ (memo().failed ?? null) });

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
  remember({ installing: latest, installStarted: Date.now() });
  const result = await exec("sh", ["-c", INSTALL, "sh", latest]).catch((error) => ({ code: -1, stdout: "", stderr: String(error) }));
  if (result.code === 0) return null;

  remember({ installing: null, failedInstall: latest });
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

  remember({ notified: Date.now() });
  notify({ title: `herdr-kai ${latest} did not install`, body: failure, level: "error", action: { name: "folders.update" } });
}

export function announceInstalled() {
  if (checking()) return;
  // An update made by hand or by an agent leaves the release it found stored.
  const found = /** @type {{ latest: string } | null} */ (shared(UPDATE));
  if (found && !newer(found.latest, VERSION)) setShared(UPDATE, null);
  if (memo().installing !== VERSION) return;

  remember({ installing: null, checked: 0 });
  setShared(UPDATE, null);
  record({ kind: "update-install", latest: VERSION, code: 0 });
  notify({ title: `herdr-kai ${VERSION} installed`, level: "success" });
}
