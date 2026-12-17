// How each file the mods write changes shape. A file's `version` is 1 plus the number of steps it has been through,
//  and a file with none is at 1, the shape it had before versions; a step takes the file's object one version on.
//  `readFolders` upgrades a machine's folders file as it reads it and the next save stores it, the sidebar upgrades
//  `settings.json` and the user's `agents.json` on start. A write stamps the version its data was upgraded to, so a step
//  that failed runs again on the next read, and one that ran runs again until its file is stored: either must leave
//  the same result when it does.

import { checking, readTextFile, setShared, shared, writeTextFile } from "herdr";
import { object } from "./agent-shape.js";
import { CUSTOM } from "./agents.js";
import { SETTINGS_FILE } from "./handoff.js";
import { STATE as UPDATE_STATE } from "./update.js";

/** @typedef {"folders" | "settings" | "agents"} Kind */
/** @typedef {(data: Record<string, any>, machine: string | null) => Promise<Record<string, any>>} Step */

/** @type {Record<Kind, Step[]>} */
export const MIGRATIONS = {
  folders: [
    // 2: an archived tab of a release that resumed only Claude Code kept its `session` with no `agent`.
    async (data) => ({
      ...data,
      archive: (data.archive ?? []).map((/** @type {Record<string, any>} */ entry) => ({
        ...entry,
        tabs: (entry.tabs ?? []).map((/** @type {Record<string, any>} */ tab) => (tab.session && !tab.agent ? { ...tab, agent: "claude" } : tab)),
      })),
    }),
    // 3: how every folder restores a chat left the folders file for the `restore_chat` setting. A remote machine's file
    //  waits at 2 for that machine's own mods, since 1.5.0 never read its choice from here and the setting is theirs.
    async (data, machine) => {
      const { restore, ...rest } = data;
      if (typeof restore !== "string") return rest;
      if (machine !== null) throw new Error(`${machine} moves its own restore choice`);

      const before = await readTextFile(SETTINGS_FILE).catch(() => null);
      if ("restore_chat" in parsed(before)) return rest;
      const failure = await writeJson("settings", before, (values) => ({ restore_chat: restore, ...values }));
      if (failure !== null) throw new Error(`${SETTINGS_FILE} could not be written: ${failure}`);
      return rest;
    },
  ],
  settings: [
    // 2: the "Stop checking" button of 1.5.0 kept its choice as `off` in shared state; it is now `update_check: 0`.
    async (data) => {
      const state = shared(UPDATE_STATE);
      return object(state) && state.off === true && !("update_check" in data) ? { ...data, update_check: 0 } : data;
    },
  ],
  agents: [],
};

/** @type {Record<Exclude<Kind, "folders">, string>} */
const FILES = { settings: SETTINGS_FILE, agents: CUSTOM };

/** @param {Kind} kind */
export const currentVersion = (kind) => MIGRATIONS[kind].length + 1;

/** @param {Record<string, any>} data */
export const versionOf = (data) => (typeof data.version === "number" ? data.version : 1);

/**
 * `data` taken as far towards the current version of `kind` as its steps go, or `data` itself when it is there
 *  already, or newer. A step that throws stops it there, at the version reached, so the steps before it are kept and
 *  it runs again on the next read.
 * @param {Kind} kind
 * @param {Record<string, any>} data
 * @param {string | null} [machine]
 */
export async function migrate(kind, data, machine = null) {
  let next = data;
  for (let version = versionOf(data); version < currentVersion(kind); version++) {
    try {
      next = { ...await MIGRATIONS[kind][version - 1](next, machine), version: version + 1 };
    } catch {
      break;
    }
  }

  return next;
}

/**
 * The JSON object in `text`, or `{}` for a missing or broken file.
 * @param {string | null} text
 * @returns {Record<string, any>}
 */
export function parsed(text) {
  try {
    const value = JSON.parse(text ?? "{}");
    return object(value) ? value : {};
  } catch {
    return {};
  }
}

// An empty file, made with `touch` or emptied by hand, counts as `{}`, as an empty folders file counts as none.
/** @param {string} text */
const parsedOrNull = (text) => {
  try {
    return JSON.parse(text.trim() || "{}");
  } catch {
    return null;
  }
};

// Why the stored file `text` cannot be used, or `null` when it is missing, empty or an object.
/** @param {string | null} text */
export function unusable(text) {
  if (text === null) return null;

  try {
    return object(JSON.parse(text.trim() || "{}")) ? null : "it holds no object";
  } catch (error) {
    return `it is not valid JSON: ${message(error)}`;
  }
}

/**
 * Writes `change(values)` of the file of `kind`, upgraded first, back to it at the version reached, unless the file
 *  changed since `before` was read. Returns why it was not written, or `null` once it was; never writes under
 *  `herdr-app check`.
 * @param {Exclude<Kind, "folders">} kind
 * @param {string | null} before
 * @param {(values: Record<string, any>) => Record<string, any>} change
 */
export async function writeJson(kind, before, change) {
  if (checking()) return "nothing is written under herdr-app check";

  // A hand-edited file that no longer parses is left for its owner to fix, never replaced by the one setting saved.
  const broken = unusable(before);
  if (broken) return broken;

  const path = FILES[kind];
  const values = await migrate(kind, parsed(before));
  const text = `${JSON.stringify({ ...change(values), version: versionOf(values) }, null, 2)}\n`;
  const failure = await writeFile(path, text, before);
  if (failure === null && kind === "settings") forgetStopChecking();
  return failure;
}

/** @param {unknown} error */
export const message = (error) => (error instanceof Error ? error.message : String(error));

// Writes `text` to `path` unless it changed since `before` was read; why it was not written, or `null`. Herdr refuses
//  a changed file in words meant for its editor ("Reload before saving; your draft is still here"), so a file found
//  changed after a failed write is said in the mods' own words.
//  https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/src/mod_files.rs#L53-L58
/**
 * @param {string} path
 * @param {string} text
 * @param {string | null} before
 */
export async function writeFile(path, text, before) {
  const failure = await writeTextFile(path, text, before).then(() => null, message);
  if (failure === null) return null;

  const now = await readTextFile(path).catch(() => null);
  return now === before ? failure : "it changed since it was read";
}

// Settings step 2 has stored what 1.5.0's `off` flag meant, so the flag goes: shared state outlives the file, and a
//  settings file deleted or written by hand with no `version` would turn update checks off again.
function forgetStopChecking() {
  const state = shared(UPDATE_STATE);
  if (!object(state) || !("off" in state)) return;

  const { off: _, ...rest } = state;
  setShared(UPDATE_STATE, rest);
}

/**
 * Upgrades the file of `kind` once, when it is an object behind the current version; a missing file counts as an
 *  empty one. A broken file stays as it is.
 * @param {Exclude<Kind, "folders">} kind
 */
async function upgrade(kind) {
  const before = await readTextFile(FILES[kind]).catch(() => null);
  const data = before === null ? {} : parsedOrNull(before);
  if (object(data) && versionOf(data) < currentVersion(kind)) await writeJson(kind, before, (values) => values);
}

export const upgradeFiles = () => Promise.all([upgrade("settings"), upgrade("agents")]);
