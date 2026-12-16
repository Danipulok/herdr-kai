// What the folders mod reads from Herdr and keeps: the read-once cache, each machine's folders file and its saves,
//  and the shared keys the sidebar and its overlays hand each other.

import * as herdr from "herdr";
import { checking, exec, run } from "herdr";
import { report } from "./agents.js";
import { migrate, versionOf } from "./migrations.js";

/** @typedef {import("./types.js").Folders} Folders */

// Each host read copies its value out of Herdr, and a render read the folders 61 times, spaces and
//  panes once per section and the colors once per row: on a loaded machine that took a render past
//  the shell's 50 ms budget, which interrupts it and shows the error banner over the sidebar.
//  https://github.com/herdrdev/herdr-app/blob/034f8b85f7e6bb71f8ff55cb4a80c548b2578c0f/vendor/gpui-kit/crates/shell/src/engine/quickjs/sandbox.rs#L436-L441
//  So within one render, or one pass of a timer, every value is read once.
/** @type {Map<string, unknown> | null} */
let frame = null;
/**
 * @template T
 * @param {string} name
 * @param {() => T} read
 * @returns {T}
 */
const once = (name, read) => {
  if (!frame) return read();
  if (!frame.has(name)) frame.set(name, read());
  return /** @type {T} */ (frame.get(name));
};
/**
 * @template T
 * @param {() => T} work
 */
export const readingOnce = (work) => {
  frame = new Map();
  try {
    return work();
  } finally {
    frame = null;
  }
};
export const spaces = () => once("spaces", herdr.spaces);
export const agents = () => once("agents", herdr.agents);
export const panes = () => once("panes", herdr.panes);
export const machines = () => once("machines", herdr.machines);
export const layout = () => once("layout", herdr.layout);
/** @param {string} name */
export const shared = (name) => once(`shared ${name}`, () => herdr.shared(name));
/**
 * @param {string} name
 * @param {unknown} value
 */
export const setShared = (name, value) => {
  frame?.delete(`shared ${name}`);
  herdr.setShared(name, value);
};

// A machine's folders live in a file in its home, so every screen showing its
// spaces shows the same folders: { list: [{ id, name, folded }], of: { spaceId:
// folderId }, archive, at }, with space ids as that machine knows them. While this runs,
// shared state holds them per machine ("" is this computer), so the sidebar, a
// folder's menu and its edit dialog see a change at once.
const FILE = "~/.config/herdr-space-folders.json";
/** @param {string | null | undefined} machine */
export const key = (machine) => machine ?? "";
export const all = () => /** @type {Record<string, Folders>} */ (shared("space-folders") ?? {});
/** @param {string | null | undefined} machine */
export const folders = (machine) => all()[key(machine)] ?? { list: [], of: {}, archive: [], colors: {}, at: 0 };
/** @param {{ id: string, machine?: string | null }} s */
export const localId = (s) => (s.machine ? s.id.slice(s.machine.length + 1) : s.id);

// Whether `read` from the file replaces the shared copy `now`: it was saved later, or upgraded further, as when the
//  copy is one an older release of the mods left in shared state.
/**
 * @param {Partial<Folders>} read
 * @param {Partial<Folders> | undefined} now
 */
export const newer = (read, now) => !now || (read.at ?? 0) > (now.at ?? 0) || versionOf(read) > versionOf(now);

// A machine's file, upgraded when an older version of the mods wrote it (see `migrations.js`); the next save stores it.
//  `null` when there is none yet, or it is empty. A file that does not parse throws, with a toast, so no save replaces
//  what its owner can still fix.
/**
 * @param {string | null} machine
 * @returns {Promise<Folders | null>}
 */
export async function readFolders(machine) {
  const r = await exec("sh", ["-c", `cat ${FILE} 2>/dev/null`], { on: machine });
  const where = machine ? `${FILE} on ${machine}` : FILE;
  if (r.code !== 0 || !r.stdout.trim()) {
    report(`folders ${key(machine)}`, "Folders not saved", null);
    return null;
  }

  let d = null;
  let why = null;
  try {
    d = JSON.parse(r.stdout);
  } catch (error) {
    why = error instanceof Error ? error.message : String(error);
  }

  if (!why && (!d || typeof d !== "object" || Array.isArray(d))) why = "it holds no folders object";
  report(`folders ${key(machine)}`, "Folders not saved", why && `${where}: ${why}. Changes show here and are saved once it is fixed.`);
  if (why) throw new Error(`${where}: ${why}`);

  const upgraded = /** @type {Partial<Folders>} */ (await migrate("folders", d, machine));
  return { ...upgraded, version: versionOf(upgraded), list: upgraded.list ?? [], of: upgraded.of ?? {}, archive: upgraded.archive ?? [], at: upgraded.at ?? 0 };
}

// A machine's home, asked once, for a start folder written with "~".
/** @type {Record<string, string>} */
export const homes = {};
/**
 * @param {string | null} machine
 * @param {string | null | undefined} path
 */
export async function expand(machine, path) {
  if (!path?.startsWith("~")) return path;
  homes[key(machine)] ??= (await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine })).stdout.trim();
  return homes[key(machine)] + path.slice(1);
}

/**
 * @param {string | null} machine
 * @param {string | null | undefined} folder
 */
export async function isFolder(machine, folder) {
  if (!folder || /[*?[]/.test(folder)) return false;
  const r = await exec("test", ["-d", folder], { on: machine }).catch(() => null);
  return r?.code === 0;
}

export const JOB = "folders.job";

// Hands a menu's action to the sidebar (see `job` in `sidebar.js`).
/** @param {Record<string, unknown>} job */
export function sidebarJob(job) {
  setShared(JOB, job);
  run("folders.job");
}

// `change` maps a machine's folders to the next ones. It is shown at once and
//  written one save at a time per machine; a file written since the copy it was
//  made from (another program may write it too) gets `change` instead, or the save would undo that.
// A reload of this mod leaves an `exec` in flight unsettled for good (`herdr-app check`:
//  "a reload stranded script tasks that will never settle"), which held every later save
//  until the next deploy. Each `exec` settles within its 30 s default timeout,
//  so a queue that has not moved for STUCK ms is stranded and starts over.
const STUCK = 45000;
/** @type {Record<string, { tail: Promise<unknown>, pending: number, moved: number }>} */
const saving = {};
/**
 * @param {string | null} machine
 * @param {(data: Folders) => Folders} change
 */
export function saveFolders(machine, change) {
  /** @param {Folders} data */
  const next = (data) => ({ ...change(data), version: versionOf(data), at: Date.now() });
  const base = folders(machine), shown = next(base);
  setShared("space-folders", { ...all(), [key(machine)]: shown });

  let queue = saving[key(machine)];
  if (!queue || (queue.pending > 0 && Date.now() - queue.moved > STUCK)) {
    queue = saving[key(machine)] = { tail: Promise.resolve(), pending: 0, moved: Date.now() };
  }

  if (queue.pending === 0) queue.moved = Date.now();
  queue.pending++;
  return queue.tail = queue.tail.then(async () => {
    queue.moved = Date.now();
    const read = await readFolders(machine);
    const data = read && newer(read, base) ? next(read) : shown;
    if (data !== shown) setShared("space-folders", { ...all(), [key(machine)]: data });

    if (checking()) return;

    queue.moved = Date.now();
    await exec("sh", ["-c", `mkdir -p ~/.config && printf '%s\\n' "$1" > ${FILE}.tmp && mv ${FILE}.tmp ${FILE}`, "sh", JSON.stringify(data)], { on: machine });
  }).catch(() => null).finally(() => {
    queue.pending--;
    queue.moved = Date.now();
  });
}

// A space's folder set by hand, or `null` to follow its terminals until an agent runs in it (see `pinAgentSpaces` in `sidebar.js`).
/**
 * @param {{ id: string, machine?: string | null }} s
 * @param {string | null} folder
 */
export function pin(s, folder) {
  const spaceId = localId(s);
  saveFolders(s.machine ?? null, (data) => {
    const { [spaceId]: _, ...pins } = data.pins ?? {};
    return { ...data, pins: folder ? { ...pins, [spaceId]: folder } : pins };
  });
}

// A space's own color, or null to let its id pick one again.
/**
 * @param {{ id: string, machine?: string | null }} space
 * @param {string | null} machine
 * @param {string | null} color
 */
export function paintSpace(space, machine, color) {
  const colorId = localId(space);
  saveFolders(machine, (data) => {
    const { [colorId]: _, ...colors } = data.colors ?? {};
    return { ...data, colors: color ? { ...colors, [colorId]: color } : colors };
  });
  if (color) return;

  const { [space.id]: _gone, ...rest } = /** @type {Record<string, string>} */ (shared("space.colors") ?? {});
  setShared("space.colors", rest);
}

// One of the spaces' avatar colors, or null for grey.
/**
 * @param {string | null} machine
 * @param {string} id
 * @param {string | null} color
 */
export function paintFolder(machine, id, color) {
  saveFolders(machine, (f) => ({ ...f, list: f.list.map((x) => x.id === id ? { ...x, color } : x) }));
}
