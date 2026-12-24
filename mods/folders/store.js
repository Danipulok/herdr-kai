// What the folders mod reads from Herdr and keeps: the read-once cache, each machine's folders file and its saves,
//  and the shared keys the sidebar and its overlays hand each other.

import * as herdr from "herdr";
import { checking, exec, home, run } from "herdr";
import { object } from "./agent-shape.js";
import { report } from "./agents.js";
import { currentVersion, message, migrate, versionOf, writeFile } from "./migrations.js";

/** @typedef {import("./types.js").Folders} Folders */
/** @typedef {import("./types.js").Folder} Folder */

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
// spaces shows the same folders: { list: [{ id, name, folded, parent }], of: { spaceId:
// folderId }, archive, at }, with space ids as that machine knows them; `parent` is
// the folder one sits in, left out at the top. While this runs,
// shared state holds them per machine ("" is this computer), so the sidebar, a
// folder's menu and its edit dialog see a change at once.
const FILE = "~/.config/herdr-space-folders.json";
/** @param {string | null | undefined} machine */
export const key = (machine) => machine ?? "";
/** @param {string | null} machine */
const where = (machine) => (machine ? `${FILE} on ${machine}` : FILE);
export const all = () => /** @type {Record<string, Folders>} */ (shared("space-folders") ?? {});
/** @param {string | null | undefined} machine */
export const folders = (machine) => all()[key(machine)] ?? { list: [], of: {}, archive: [], colors: {}, at: 0 };
// Folders in folders: three levels at most, so a 256px sidebar keeps room for the names.
export const DEPTH = 3;
/**
 * @param {Folder} x
 * @param {string | null | undefined} parent
 * @returns {Folder}
 */
export const withParent = (x, parent) => {
  const { parent: _, ...rest } = x;
  return parent ? { ...rest, parent } : rest;
};

// Each folder's place: the folder it sits in (`up`, null at the top), how deep, what is in it. A parent that is gone,
//  or a chain that loops back (written by hand, or by two screens at once), leaves it at the top.
/** @param {Folder[]} list */
export function nesting(list) {
  const byId = new Map(list.map((x) => [x.id, x]));
  /** @type {Map<string, string | null>} */
  const up = new Map();
  for (const f of list) {
    const visited = new Set([f.id]);
    let loops = false;
    for (let at = byId.get(f.parent ?? ""); at; at = byId.get(at.parent ?? "")) {
      if (visited.has(at.id)) { loops = true; break; }
      visited.add(at.id);
    }
    up.set(f.id, !loops && f.parent && byId.has(f.parent) ? f.parent : null);
  }
  /** @param {string} id */
  const depth = (id) => { let n = 0; for (let p = up.get(id); p; p = up.get(p)) n++; return n; };
  /** @param {string} id */
  const kids = (id) => list.filter((x) => up.get(x.id) === id);
  /** @type {(id: string) => number} */
  const height = (id) => 1 + Math.max(0, ...kids(id).map((x) => height(x.id)));
  /**
   * @param {string} id
   * @param {string} top
   */
  const within = (id, top) => {
    for (let p = /** @type {string | null | undefined} */ (id); p; p = up.get(p)) if (p === top) return true;
    return false;
  };
  // The folders `id` can go in: not itself nor one inside it, with room under the cap for the folders in it.
  /** @param {string} id */
  const homesFor = (id) => list.filter((x) => !within(x.id, id) && depth(x.id) + 1 + height(id) <= DEPTH);
  // Whether folder `from`, dragged onto `to`, may go next to it: into the folder `to` sits in, if any.
  /**
   * @param {string} from
   * @param {string} to
   */
  const fitsBeside = (from, to) => {
    const parent = up.get(to) ?? null;
    return from !== to && (!parent || homesFor(from).some((x) => x.id === parent));
  };
  // A folder's name after the names of the folders it sits in, so two folders of one name tell apart.
  /** @param {string} id */
  const path = (id) => {
    const names = [];
    for (let p = /** @type {string | null | undefined} */ (id); p; p = up.get(p)) names.unshift(byId.get(p)?.name ?? "");
    return names.join(" / ");
  };
  return { up, depth, kids, homesFor, fitsBeside, path };
}

// A new folder is only made when its dialog is saved; cancelled, nothing's left.
/**
 * @param {string | null} machine
 * @param {string | null} [parent]
 */
export const newFolder = (machine, parent = null) =>
  herdr.openOverlay({ mod: "folders", kind: "dialog", width: 460, props: { edit: `f${Date.now().toString(36)}`, machine, fresh: true, parent } });

// Whether a folder may take a folder in: it sits less than `DEPTH` levels deep.
/**
 * @param {string | null} machine
 * @param {string} id
 */
export const roomInside = (machine, id) => nesting(folders(machine).list).depth(id) + 1 < DEPTH;

/** @param {{ id: string, machine?: string | null }} s */
export const localId = (s) => (s.machine ? s.id.slice(s.machine.length + 1) : s.id);

// Each machine's file text as last read, the `expected` of the next write, so a file changed in between is not
//  written over.
/** @type {Record<string, string | null>} */
const seen = {};

// The read exits with MISSING when there is no file, so any other failure is a file that could not be read.
const MISSING = 3;
const READ = `[ -e ${FILE} ] || exit ${MISSING}; cat ${FILE}`;

// A file that does not parse or holds the wrong shape; `readFolders` has raised its toast.
class Broken extends Error {}
// The keys of a folders file that hold a list, and those that hold an object.
const LISTS = ["list", "archive"];
const OBJECTS = ["of", "colors", "pins", "restores", "path_vars"];

// What is of the wrong shape in a parsed folders file, or `null`: checked before `migrate`, whose steps read it.
/** @param {unknown} data */
function wrongShape(data) {
  if (!object(data)) return "it holds no folders object";

  const wrong = [...LISTS.filter((name) => name in data && !Array.isArray(data[name])), ...OBJECTS.filter((name) => name in data && !object(data[name]))][0];
  if (wrong) return `its "${wrong}" is not ${LISTS.includes(wrong) ? "a list" : "an object"}`;

  const entry = LISTS.find((name) => (data[name] ?? []).some((/** @type {unknown} */ each) => !object(each)));
  if (entry) return `its "${entry}" holds an entry that is not an object`;

  const tabs = (data.archive ?? []).some((/** @type {Record<string, unknown>} */ each) => "tabs" in each && !Array.isArray(each.tabs));
  return tabs ? `an entry of its "archive" has "tabs" that is not a list` : null;
}

// A machine's file, upgraded when an older version of the mods wrote it (see `migrations.js`); the next save stores it.
//  `null` when there is none yet, or it is empty, unless the last read found one: then it was deleted, which starts
//  over with no folders. A file that does not parse throws, with a toast, so no save replaces what its owner can still
//  fix; so does one of the wrong shape, or one that cannot be read.
/**
 * @param {string | null} machine
 * @returns {Promise<Folders | null>}
 */
export async function readFolders(machine) {
  const r = await exec("sh", ["-c", READ], { on: machine }).catch((error) => ({ code: -1, stdout: "", stderr: message(error) }));
  if (r.code !== 0 && r.code !== MISSING) throw new Error(`it could not be read: ${r.stderr.trim() || `sh exited with ${r.code}`}`);

  const text = r.code === MISSING ? null : r.stdout;
  if (!text?.trim()) {
    const deleted = Boolean(seen[key(machine)]?.trim());
    seen[key(machine)] = text;
    report(`folders ${key(machine)}`, "Folders not saved", null);
    return deleted ? { version: currentVersion("folders"), list: [], of: {}, archive: [], at: 0 } : null;
  }

  let d = null;
  let why = null;
  try {
    d = JSON.parse(text);
  } catch (error) {
    why = message(error);
  }

  why ??= wrongShape(d);
  report(`folders ${key(machine)}`, "Folders not saved", why && `${where(machine)}: ${why}. Until it is fixed, changes made here are not saved.`);
  if (why) throw new Broken(`${where(machine)}: ${why}`);

  const upgraded = /** @type {Partial<Folders>} */ (await migrate("folders", d, machine));
  seen[key(machine)] = text;
  return { ...upgraded, version: versionOf(upgraded), list: upgraded.list ?? [], of: upgraded.of ?? {}, archive: upgraded.archive ?? [], at: upgraded.at ?? 0 };
}

// Path variables, as IDEs have them: "{NAME}" in a start folder, a space's folder or a rule stands for a directory
//  named once under `path_vars` in the machine's folders file ({ "PROJECTS_DIR": "~/Projects" }), so a path is typed from
//  there and not from the root each time. {HOME_DIR} is always home. A variable may use another; an unknown one, or
//  one that loops, is left as written and named by `unknownVar`.
// A name is letters, digits and "_", not starting with a digit; a key of `path_vars` that is no such name, or whose value
//  is no string, is left out, so the dialogs never offer a variable that is not filled in.
const NAME = "[A-Za-z_][A-Za-z0-9_]*";
const VAR = new RegExp(`\\{(${NAME})\\}`, "g");
// A value's trailing "/" is dropped, so "{PROJECTS_DIR}/web" never holds the "//" that no rule matches.
/** @param {Partial<Folders>} data */
export const pathVars = (data) => ({
  ...Object.fromEntries(Object.entries(data.path_vars ?? {})
    .filter(([name, value]) => new RegExp(`^${NAME}$`).test(name) && typeof value === "string")
    .map(([name, value]) => [name, value.replace(/(.)\/+$/, "$1")])),
  HOME_DIR: "~",
});
/**
 * @param {string} path
 * @param {Record<string, unknown>} vars
 */
export function fillVars(path, vars) {
  let out = path;
  for (let i = 0; i < 8; i++) {
    const next = out.replace(VAR, (whole, name) => {
      const value = vars[name];
      return typeof value === "string" ? value : whole;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

// Why a path's variables cannot all be filled on a machine, or `null` when they can.
/**
 * @param {string} path
 * @param {string | null} machine
 */
export function unknownVar(path, machine) {
  const vars = pathVars(folders(machine)), left = fillVars(path, vars).match(new RegExp(`\\{(${NAME})\\}`));
  if (!left) return null;
  return left[1] in vars
    ? `${left[0]} uses itself in "path_vars" of ${where(machine)}, so it has no folder.`
    : `${left[0]} is not a path variable: name its folder under "path_vars" in ${where(machine)}.`;
}

// A machine's home, asked once, for a start folder written with "~" or a path variable.
/** @type {Record<string, string>} */
export const homes = {};
/**
 * @param {string | null} machine
 * @param {string | null | undefined} path
 */
export async function expand(machine, path) {
  path = path && fillVars(path, pathVars(folders(machine)));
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

// `change` maps a machine's folders to the next ones. It is shown at once and waits in its machine's queue; one run
//  per machine takes every change waiting, applies them in order to the file as it is read just before the write, so
//  whatever another program or a hand edit put there stays, and writes; a file changed between that read and the
//  write is read again once.
// A reload of this mod leaves an `exec` in flight unsettled for good (`herdr-app check`:
//  "a reload stranded script tasks that will never settle"), which held every later save
//  until the next deploy. Each `exec` settles within its 30 s default timeout,
//  so a run that has not moved for STUCK ms is stranded: a new one takes the changes still waiting.
const STUCK = 45000;
/**
 * @typedef {{ change: (data: Folders) => Folders, shown: Folders }} Waiting
 * @typedef {{ waiting: Waiting[], running: Promise<void> | null, moved: number, started: number }} Queue
 */
/** @type {Record<string, Queue>} */
const saving = {};
/** @param {string | null} machine */
const queueOf = (machine) => (saving[key(machine)] ??= { waiting: [], running: null, moved: 0, started: 0 });
/** @param {string | null} machine */
const busy = (machine) => {
  const queue = saving[key(machine)];
  return queue?.running != null && Date.now() - queue.moved <= STUCK;
};
// Reads started per machine, so a read that a newer one started after is not shown over it.
/** @type {Record<string, number>} */
const reads = {};

/**
 * @param {Folders} data
 * @param {Waiting[]} changes
 */
const apply = (data, changes) => changes.reduce((done, { change }) => ({ ...change(done), version: versionOf(done), at: Date.now() }), data);

// A machine's file, shown here, when no save of it ran during the read and no newer read started; `undefined` when
//  one did, since the read may predate its write, or the file could not be read.
/** @param {string | null} machine */
export async function readSettled(machine) {
  if (busy(machine)) return undefined;

  const before = queueOf(machine).started;
  const read = (reads[key(machine)] ?? 0) + 1;
  reads[key(machine)] = read;
  const data = await readFolders(machine).catch(() => undefined);
  if (queueOf(machine).started !== before || reads[key(machine)] !== read) return undefined;

  if (data && JSON.stringify(data) !== JSON.stringify(all()[key(machine)])) setShared("space-folders", { ...all(), [key(machine)]: data });
  return data;
}

/**
 * @param {string | null} machine
 * @param {(data: Folders) => Folders} change
 */
export function saveFolders(machine, change) {
  const shown = apply(folders(machine), [{ change, shown: folders(machine) }]);
  setShared("space-folders", { ...all(), [key(machine)]: shown });

  let queue = queueOf(machine);
  if (queue.running && Date.now() - queue.moved > STUCK) {
    report(`folders write ${key(machine)}`, "Folders not saved", `A save of ${where(machine)} did not finish, so the change before it may not be stored.`);
    queue = saving[key(machine)] = { waiting: queue.waiting.splice(0), running: null, moved: 0, started: queue.started };
  }

  queue.waiting.push({ change, shown });
  queue.started++;
  queue.running ??= drain(machine, queue);
  return queue.running;
}

/**
 * @param {string | null} machine
 * @param {Queue} queue
 */
async function drain(machine, queue) {
  queue.moved = Date.now();
  try {
    while (queue.waiting.length) {
      const failure = await store(machine, queue, queue.waiting.splice(0)).catch((error) => (error instanceof Broken ? null : `${where(machine)}: ${message(error)}`));
      report(`folders write ${key(machine)}`, "Folders not saved", failure);
    }
  } finally {
    queue.running = null;
  }
}

// Writes `batch` applied to the file as read, and shows that with the changes still waiting on top; the problem, if
//  the write failed twice.
/**
 * @param {string | null} machine
 * @param {Queue} queue
 * @param {Waiting[]} batch
 */
async function store(machine, queue, batch) {
  let failure = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    queue.moved = Date.now();
    const read = await readFolders(machine);
    const data = read ? apply(read, batch) : batch[batch.length - 1].shown;
    setShared("space-folders", { ...all(), [key(machine)]: apply(data, queue.waiting) });

    if (checking()) return null;

    queue.moved = Date.now();
    failure = await write(machine, `${JSON.stringify(data)}\n`, seen[key(machine)] ?? null);
    if (failure === null) return null;
  }

  return `${where(machine)} could not be written: ${failure}`;
}

// This computer's file goes through `writeTextFile`, which takes up to 1 MiB (about 5000 archived spaces) and refuses
//  a file changed since `before` was read. Herdr writes no file on another machine, so there a script does the same
//  check with `cmp` and writes through a `.tmp` file; one `sh` argument carries the text, which fails past 128 KiB.
const CHANGED = 75;
const WRITE = `f="$HOME${FILE.slice(1)}"
if [ "$3" = 1 ]; then printf '%s' "$2" | cmp -s - "$f" || exit ${CHANGED}; elif [ -e "$f" ]; then exit ${CHANGED}; fi
mkdir -p "$HOME/.config" && printf '%s' "$1" > "$f.tmp" && mv "$f.tmp" "$f"`;
/**
 * @param {string | null} machine
 * @param {string} text
 * @param {string | null} before
 */
async function write(machine, text, before) {
  if (!machine) return writeFile(`${home()}${FILE.slice(1)}`, text, before);

  const r = await exec("sh", ["-c", WRITE, "sh", text, before ?? "", before === null ? "0" : "1"], { on: machine }).catch((error) => ({ code: -1, stderr: message(error) }));
  if (r.code === CHANGED) return "it changed since it was read";
  return r.code === 0 ? null : r.stderr.trim() || `sh exited with ${r.code}`;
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
