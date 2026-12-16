// A stand-in for Herdr's `herdr` module, for `check-migrations.mjs`: files and shared state are maps in memory, and
//  `exec` answers only what reading and saving a folders file and appending to the notification log run.

export const HOME = "/home/user";
export const FOLDERS_FILE = `${HOME}/.config/herdr-space-folders.json`;

/** @type {Map<string, string>} */
export const files = new Map();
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
export const run = () => null;
/** @type {string[][]} */
export const asked = [];
/** @param {string[]} args */
export const hc = async (args) => { asked.push(args); return { code: 1, stdout: "", stderr: "" }; };
export const spaces = () => [];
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
  if ((files.get(full(path)) ?? null) !== expected) throw new Error(`${path} changed since it was read`);
  files.set(full(path), text);
}
/**
 * @param {string} command
 * @param {string[]} args
 */
export async function exec(command, args) {
  const done = { code: 0, stdout: "", stderr: "" };
  if (command === "mkdir") return done;
  if (command !== "sh") throw new Error(`the stand-in herdr cannot run ${command} ${args.join(" ")}`);

  const script = args[1];
  if (script.startsWith("cat ")) return files.has(FOLDERS_FILE) ? { ...done, stdout: files.get(FOLDERS_FILE) ?? "" } : { ...done, code: 1 };
  if (script.includes("herdr-space-folders.json.tmp")) files.set(FOLDERS_FILE, `${args[3]}\n`);
  else if (script.includes("notifications.jsonl")) logged.push(args[3]);
  else throw new Error(`the stand-in herdr cannot run sh -c ${script}`);
  return done;
}
