// A stand-in for Herdr's `herdr` module, for `check-migrations.mjs` and `check-mods.mjs`: files and shared state are maps
//  in memory, and `exec` answers only what reading and saving a folders file and appending to the notification log run,
//  and what `hooks.exec` answers when a case sets it. Another
//  machine's scripts run through the real `sh`, with that machine's home under `node_modules/.cache/` holding its
//  `remoteFiles` entry, so the gate tests the scripts the mods send.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const HOME = "/home/user";
export const FOLDERS_FILE = `${HOME}/.config/herdr-kai/folders.json`;

/** @type {Map<string, string>} */
export const files = new Map();
// Another machine's folders file, by machine name.
/** @type {Map<string, string>} */
export const remoteFiles = new Map();
// Each machine's folders file at the path the mods used before, which the read moves.
/** @type {Map<string, string>} */
export const oldRemoteFiles = new Map();
// `afterRead` runs after a folders file read has taken its text and before it returns, so a case can write in
//  between; `beforeSh` gets a machine's scratch home before its script runs, so a case can lay out what files alone
//  cannot; `exec` and `hc` answer first when a case sets them, and a null answer leaves the command to the stand-in.
/** @typedef {{ code: number, stdout: string, stderr: string }} Reply */
/**
 * @type {{
 *   afterRead: (() => Promise<void> | void) | null,
 *   beforeSh: ((home: string) => void) | null,
 *   exec: ((command: string, args: string[]) => Reply | Promise<Reply> | null) | null,
 *   hc: ((args: string[]) => Reply | null) | null,
 * }}
 */
export const hooks = { afterRead: null, beforeSh: null, exec: null, hc: null };
/** @type {Map<string, unknown>} */
export const sharedState = new Map();
/** @type {string[]} */
export const logged = [];

/** @param {string} path */
const full = (path) => path.replace(/^~/, HOME);

let checkingNow = false;
export const checking = () => checkingNow;
/** @param {boolean} value */
export const setChecking = (value) => { checkingNow = value; };
export const home = () => HOME;
export const appHome = () => `${HOME}/.config/herdr-app`;
/** @type {unknown[]} */
export const notified = [];
/** @param {unknown} toast */
export const notify = (toast) => { notified.push(toast); return null; };
/** @type {[string, unknown][]} */
export const actions = [];
/**
 * @param {string} name
 * @param {unknown} args
 */
export const run = (name, args) => { actions.push([name, args]); return null; };
/** @type {string[][]} */
export const asked = [];
/** @param {string[]} args */
export const hc = async (args) => { asked.push(args); return hooks.hc?.(args) ?? { code: 1, stdout: "", stderr: "" }; };
export const spaces = () => host.spaces;
/** @param {string} key */
export const shared = (key) => sharedState.get(key);
/**
 * @param {string} key
 * @param {unknown} value
 */
export const setShared = (key, value) => { sharedState.set(key, value); };
/** @param {string} path */
export const readTextFile = async (path) => files.get(full(path)) ?? null;
/**
 * @param {string} path
 * @param {string} text
 * @param {string | null} expected
 */
export async function writeTextFile(path, text, expected) {
  // Herdr's limit: https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/src/mod_files.rs#L8
  if (text.length > 1024 * 1024) throw new Error("Text file exceeds 1 MiB");
  if ((files.get(full(path)) ?? null) !== expected) throw new Error("The file changed outside Herdr. Reload before saving; your draft is still here.");
  files.set(full(path), text);
}
/**
 * @param {string} command
 * @param {string[]} args
 * @param {{ on?: string | null }} [options]
 */
export async function exec(command, args, options = {}) {
  const done = { code: 0, stdout: "", stderr: "" };
  const answer = hooks.exec?.(command, args, options);
  if (answer) return answer;
  if (command !== "sh") throw new Error(`the stand-in herdr cannot run ${command} ${args.join(" ")}`);

  const script = args[1], machine = options.on ?? null;
  const reading = /cat \S+folders\.json$/.test(script);
  if (reading && !machine) {
    const text = files.get(FOLDERS_FILE);
    await hooks.afterRead?.();
    return text === undefined ? { ...done, code: 3 } : { ...done, stdout: text };
  }

  // Linux refuses one argument over 128 KiB, `MAX_ARG_STRLEN`: https://man7.org/linux/man-pages/man2/execve.2.html#ERRORS
  if (args.some((arg) => arg.length > 128 * 1024)) throw new Error("spawn sh E2BIG");
  if (machine) {
    const ran = onMachine(machine, args);
    if (reading) await hooks.afterRead?.();
    return ran;
  }

  if (!script.includes("notifications.jsonl")) throw new Error(`the stand-in herdr cannot run sh -c ${script}`);
  logged.push(args[3]);
  return done;
}

// What the dialogs, menus and finish alerts read of Herdr and the window, set by a case.
/**
 * @type {{
 *   platform: string, active: boolean, window: Record<string, any>, commands: string[], props: Record<string, any>, agents: Record<string, any>[], terminals: Record<string, any>[],
 *   known: { key: string, name: string, installed: boolean }[], updates: { app: { ready: boolean } }, spaces: Record<string, any>[],
 *   order: string[], panes: Record<string, any>[], layout: Record<string, any>,
 * }}
 */
export const host = { platform: "linux", active: true, window: {}, commands: [], props: {}, agents: [], terminals: [], known: [], updates: { app: { ready: false } }, machines: [], pick: null, spaces: [], order: [], panes: [], layout: {} };
/** @type {unknown[]} */
export const opened = [];
/** @type {string[]} */
export const closed = [];

export const window = () => ({ platform: host.platform, active: host.active, visible: true, ...host.window });
export const props = () => host.props;
export const agents = () => host.agents;
/** @param {unknown} spec */
export const openOverlay = (spec) => { opened.push(spec); return null; };
/** @param {string} id */
export const closeOverlay = (id) => { closed.push(id); return null; };
export const knownAgents = async () => host.known;
export const panes = () => host.panes;
export const machines = () => host.machines;
export const terminals = () => host.terminals;
export const layout = () => host.layout;
export const focused = () => null;
export const settings = () => ({});
export const keys = () => [];
export const updates = () => host.updates;
export const pickFolder = async () => (host.pick ? host.pick() : null);
export const playSound = () => null;
// The agents next and prev step through, as the agents list last set them.
/** @param {string[]} order */
export const setAgentOrder = (order) => { host.order = order; return null; };
// Herdr's watchers never fire in a case.
export const watchFolder = () => new Promise(() => {});
// A command a case queued in `host.commands`, as a key bound to the mod sends it; none waits forever.
export const nextCommand = () => host.commands.length ? Promise.resolve(host.commands.shift()) : new Promise(() => {});
// Each colour Herdr's `theme()` names is its own name, so a case reads `theme.ansi1` where the view used `t.ansi1`.
const THEME_NAMES = ["background", "surface", "canvas", "chrome", "popover", "raised", "hover", "selected", "border", "input", "foreground", "muted", "dim", "accent", "accent_foreground", "solid", "solid_foreground", "selection", "working", "blocked", "done", "idle", "unknown", ...Array.from({ length: 16 }, (_, index) => `ansi${index}`)];
export const theme = () => Object.fromEntries(THEME_NAMES.map((name) => [name, `theme.${name}`]));

const HOMES = fileURLToPath(new URL("../node_modules/.cache/herdr-stub/", import.meta.url));
/** @param {string} machine */
export const machineHome = (machine) => `${HOMES}${machine}`;

// Runs `sh args` with HOME at `machine`'s scratch home, its folders files written from `remoteFiles` and
//  `oldRemoteFiles` first and read back after.
/**
 * @param {string} machine
 * @param {string[]} args
 */
function onMachine(machine, args) {
  const at = machineHome(machine);
  const file = `${at}/.config/herdr-kai/folders.json`, old = `${at}/.config/herdr-space-folders.json`;
  rmSync(at, { recursive: true, force: true });
  mkdirSync(`${at}/.config`, { recursive: true });
  const text = remoteFiles.get(machine);
  if (text !== undefined) {
    mkdirSync(`${at}/.config/herdr-kai`);
    writeFileSync(file, text);
  }

  const oldText = oldRemoteFiles.get(machine);
  if (oldText !== undefined) writeFileSync(old, oldText);

  hooks.beforeSh?.(at);
  const ran = spawnSync("sh", args, { env: { HOME: at, PATH: process.env.PATH }, encoding: "utf8" });
  if (existsSync(file)) remoteFiles.set(machine, readFileSync(file, "utf8"));
  else remoteFiles.delete(machine);
  if (existsSync(old)) oldRemoteFiles.set(machine, readFileSync(old, "utf8"));
  else oldRemoteFiles.delete(machine);
  return { code: ran.status ?? -1, stdout: ran.stdout, stderr: ran.stderr };
}
