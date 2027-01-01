// Where a space belongs: the folder whose rules take it, the folder it works in, and where a new one starts.

import { notify, run } from "herdr";
import { agentSession } from "./sessions.js";
import { expand, fillVars, folders, isFolder, localId, panes, pathVars, setShared, spaces } from "./store.js";

/** @typedef {import("./types.js").Folder} Folder */
/** @typedef {import("herdr").SpaceInfo} Space */
/** @typedef {import("herdr").PaneInfo} Pane */

// A rule of "Collect spaces from" takes a folder and everything in it. "~" is
// any home, "*" any one folder name, "{NAME}" a path variable of `path_vars`, and a
// rule starting with neither "/" nor "~" once its variables are filled is a
// folder name at any depth ("web").
/**
 * @param {string} pattern
 * @param {Record<string, unknown>} vars
 */
export function rule(pattern, vars) {
  const p = fillVars(pattern, vars).trim().replace(/\/+$/, "");
  if (!p) return null;
  const body = p.replace(/^~/, "\u0000").split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")
    .replace("\u0000", "(?:/home/[^/]+|/Users/[^/]+|/root)");
  return new RegExp(`${/^[/~]/.test(p) ? "^" : "(?:^|/)"}${body}(?:/|$)`);
}

/**
 * @param {Folder} f
 * @param {string | null} path
 * @param {Record<string, unknown>} vars
 */
const collects = (f, path, vars) => Boolean(path) && (f.match ?? "").split(",").some((p) => rule(p, vars)?.test(path ?? ""));

// How deep into the path a folder's rules reach: 0 when none match. A rule
// that takes ~/code/client wins over one that takes ~/code; a bare "*" reaches
// least (it matches the first slash) but still counts.
/**
 * @param {Folder} f
 * @param {string | null} path
 * @param {Record<string, unknown>} vars
 */
const reach = (f, path, vars) => !path ? 0 : Math.max(0, ...(f.match ?? "").split(",").map((p) => {
  const m = rule(p, vars)?.exec(path);
  return m ? 1 + m.index + m[0].replace(/\/$/, "").length : 0;
}));

// The folder whose rules reach deepest; the first one on a tie.
/**
 * @param {Folder[]} list
 * @param {(f: Folder) => number} score
 */
function deepest(list, score) {
  /** @type {Folder | null} */
  let best = null;
  let most = 0;
  for (const f of list) { const n = score(f); if (n > most) { best = f; most = n; } }
  return best?.id ?? null;
}

// Where a space goes: where it was dragged (or "" for out of every folder), else
// the folder whose rules reach deepest into the folder it works in.
/**
 * @param {Space} s
 * @param {{ list: Folder[], folder_by_space: Record<string, string>, path_vars?: Record<string, string> }} data
 * @param {Pane[]} ps
 */
export function folderOf(s, data, ps) {
  const { list, folder_by_space: folderBySpace } = data, id = folderBySpace[localId(s)];
  if (id !== undefined) return list.some((f) => f.id === id) ? id : null;
  const vars = pathVars(data);
  return deepest(list, (f) => reach(f, place(s, ps), vars));
}

// The folder on this computer that takes in another machine: the first whose
// rules match its name ("vm-*") or the folder one of its spaces works in. Not
// the deepest: a machine's name is no path, so its depth says nothing.
/**
 * @param {string} m
 * @param {{ w: Space }[]} rows
 * @param {Pane[]} ps
 */
export function machineFolder(m, rows, ps) {
  const data = folders(null), vars = pathVars(data);
  return data.list.find((f) => collects(f, m, vars) || rows.some((r) => collects(f, place(r.w, ps), vars)))?.id ?? null;
}

// Where a space is now: the folder pinned from its menu, else its first terminal's
//  live folder, else where it was made. A pane's live folder drops back to where its
//  terminal was made whenever herdr-app reads neither the program in front nor the
//  shell, which sent a space working in `~/code/app/sub` to `~/code/app`; so
//  a space last seen inside that folder stays there until it is somewhere else.
//  `ps`: `panes()`, read once by the caller (each read copies every pane).
/** @type {Map<string, string>} */
const lastPlace = new Map();
/**
 * @param {Space} s
 * @param {Pane[]} ps
 */
export function place(s, ps) {
  const pinned = folders(s.machine).pins?.[localId(s)];
  if (pinned) return pinned;

  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  const live = ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
  const last = lastPlace.get(s.id);
  if (last && live === s.folder && last.startsWith(`${s.folder.replace(/\/+$/, "")}/`)) return last;

  lastPlace.set(s.id, live);
  return live;
}

// The folder the first of the space's agents with a chat surely found started it in: "" when none has one yet, null
//  when Herdr could not be asked.
/**
 * @param {string | null} machine
 * @param {string[]} terminals
 */
export async function agentStartFolder(machine, terminals) {
  for (const terminal of terminals) {
    const found = await agentSession(machine, terminal);
    if (found === undefined) return null;
    if (found?.cwd && !found.guessed) return found.cwd;
  }

  return "";
}

/**
 * @param {Space} s
 * @param {Pane[]} ps
 */
export const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);

// Herdr's `space.new` starts a space without `folder` in the focused terminal's folder, whatever project that is,
//  so a folder's space starts in its start folder, else where a space of that folder works, else in home.
/**
 * @param {string | null} machine
 * @param {string | null} id
 */
export async function startFolder(machine, id) {
  const f = folders(machine), path = id && f.list.find((x) => x.id === id)?.path;
  if (path) return expand(machine, path).catch(() => null);

  const ps = panes(), member = id && spaces().find((s) => (s.machine ?? null) === machine && folderOf(s, f, ps) === id);
  if (member) return place(member, ps);

  return id || machine ? expand(machine, "~") : null;
}

// Herdr names no id back, so the sidebar gives the first space that appears on that machine its place (see `adopt` in `sidebar.js`).
//  `start` adds to `space.new`: a folder's agent passes its `argv` (see `startAgent` in `autostart.js`). Gives whether it ran.
/**
 * @param {string | null} machine
 * @param {string | null} id
 * @param {Record<string, unknown>} [start]
 */
export async function newSpaceIn(machine, id, start = {}) {
  const folder = await startFolder(machine, id);
  if (folder && !(await isFolder(machine, folder))) {
    notify({ title: "Can't make a space there", body: `${folder} is not a folder. Fix it in Edit folder.`, level: "error" });
    return false;
  }
  setShared("space-folders.new", { machine, id, before: spaces().map((s) => s.id), until: Date.now() + 60000 });
  run("space.new", { machine: machine ?? "", ...(folder ? { folder } : {}), ...start });
  return true;
}
