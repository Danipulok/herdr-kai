// The agents the mod knows: their names, the commands that start, resume or continue a chat, and how to find the chat a
//  terminal runs. The files of `providers/` beside this one are the stock agents; the user's file adds agents or changes
//  them field by field (and `find` key by key), and `null` removes an agent or a field. The user's file is read again at
//  most every few seconds, so an edit needs no restart.

import { appHome, exec, home, notify, readTextFile } from "herdr";
import { object, valid } from "./agent-shape.js";
import { STOCK } from "./providers/index.js";
import { moved } from "./handoff.js";

/** @typedef {import("./types.js").Agent} Agent */
/** @typedef {Record<string, Agent>} Agents */

export const PROVIDERS_DIR = `${appHome()}/mods/folders/providers`;
export const CUSTOM = `${home()}/.config/herdr-kai/agents.json`;
const KEPT_FOR = 5000;

/** @type {Agents | null} */
let table = null;
let readAt = 0;
/** @type {Map<string, string>} */
const reported = new Map();

// Posts `body` once while it stays the same, and forgets it once it is gone.
/**
 * @param {string} key
 * @param {string} title
 * @param {string | null} body
 */
export function report(key, title, body) {
  if (body && reported.get(key) !== body) notify({ title, body, level: "error" });
  if (body) reported.set(key, body);
  else reported.delete(key);
}

// The agents of the user's file at `path`, or none, with a toast when it is unreadable.
/**
 * @param {string} path
 * @returns {Promise<Record<string, any>>}
 */
async function read(path) {
  const shown = path.replace(home(), "~");
  const text = await readTextFile(path).catch(() => null);
  if (text === null) {
    report(path, "Agents file not used", null);
    return {};
  }

  let parsed = null;
  let why = null;
  try {
    parsed = JSON.parse(text.trim() || "{}");
  } catch (er) {
    why = `it is not valid JSON: ${er instanceof Error ? er.message : String(er)}`;
  }

  if (!why && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))) why = "it is not an object of agents";
  report(path, "Agents file not used", why && `${shown}: ${why}. Until it is fixed, only the built-in agents are used.`);
  return why ? {} : parsed;
}

// `over` merged into `agent`, `find` one level down, a `null` dropping its field.
/**
 * @param {Record<string, any> | undefined} agent
 * @param {Record<string, any>} over
 */
export function mergeAgent(agent, over) {
  const find = object(over.find) && object(agent?.find) ? { ...agent.find, ...over.find } : over.find;
  const merged = { ...agent, ...over, ...(over.find === undefined ? {} : { find }) };
  return JSON.parse(JSON.stringify(merged, (key, value) => (value === null ? undefined : value)));
}

// Every agent by its Herdr program id, the user's file merged over the stock one. An agent the merge leaves broken is
//  skipped, with a toast naming it, and every other agent still works.
export async function agentTable() {
  if (table && Date.now() - readAt < KEPT_FOR) return table;

  await moved;
  const { version: _, ...custom } = await read(CUSTOM);
  /** @type {Record<string, any>} */
  const merged = JSON.parse(JSON.stringify(STOCK));
  for (const [id, agent] of Object.entries(custom)) {
    if (agent === null) delete merged[id];
    else merged[id] = object(agent) ? mergeAgent(merged[id], agent) : agent;
  }

  for (const [id, agent] of Object.entries(merged)) {
    const base = object(agent) && typeof agent.type === "string" ? merged[agent.type] : null;
    if (base && !base.type) merged[id] = aliasWith(base, id, custom[id]);
  }

  const broken = Object.keys(merged).filter((id) => !valid(merged[id]));
  for (const id of broken) delete merged[id];

  const names = broken.map((id) => `"${id}" in ${Object.hasOwn(custom, id) ? CUSTOM : `${PROVIDERS_DIR}/${id}.js`}`).join(", ");
  const why = "each needs a fresh command, or a type naming an agent it works like; match, resume, continue and env, where given, are non-empty lists of strings, resume holding {session} and env variable names; a find needs run and session, and title where pick is title, as Agent commands in the README says";
  report("broken", "Agents skipped", broken.length ? `${names}: ${why}` : null);

  table = merged;
  readAt = Date.now();
  return table;
}

// `base`'s commands run as `id`: an alias such as `"claudew": { "type": "claude" }` starts, resumes and finds its chats as
//  `claude` does, under its own name.
/**
 * @param {Record<string, any>} base
 * @param {string} id
 */
export function aliasOf(base, id) {
  const { match: _, ...rest } = base;
  const renamed = Object.fromEntries((/** @type {const} */ (["fresh", "resume", "continue"])).flatMap((key) => (base[key] ? [[key, [id, ...base[key].slice(1)]]] : [])));
  return { ...rest, ...renamed };
}

// The alias `id` of `base` with its own entry `own` over it. Its own lookup replaces the base's whole, so a lookup written
//  for one alias never picks up the base's `where` or `pick`.
/**
 * @param {Record<string, any>} base
 * @param {string} id
 * @param {Record<string, any>} own
 */
export function aliasWith(base, id, own) {
  const alias = aliasOf(base, id);
  if (own.find !== undefined) delete alias.find;
  return mergeAgent(alias, own);
}

// Makes the next `agentTable` read both files again, after the Agents dialog wrote the user's.
export const rereadAgents = () => { readAt = 0; };

// The id of the agent known by any of `names` (its id, or a name in its `match`), or null.
/**
 * @param {Agents} agents
 * @param {(string | null | undefined)[]} names
 */
export const agentNamed = (agents, names) =>
  Object.keys(agents).find((id) => names.some((name) => name && (name === id || agents[id].match?.includes(name)))) ?? null;

// How to bring a chat back: by its id with `resume`, or with no id the folder's latest chat with `continue`; else null,
//  so a known chat never opens as the folder's latest one.
/**
 * @param {Agent | undefined} agent
 * @param {string | null | undefined} session
 */
export function chatArgv(agent, session) {
  if (session) return agent?.resume?.map((part) => part.replaceAll("{session}", () => session)) ?? null;

  return agent?.continue ?? null;
}

// A chat's stored `env` holds each of its agent's `env` names with the value the agent had, null for one it lacked;
//  none when the values are unknown, as off Linux. Only the agent's own names are read from it, so a key a hand edit
//  added is never run. Gives the names to unset and the `[name, value]` pairs.
/**
 * @param {Record<string, string | null> | null | undefined} env
 * @param {string[]} names
 * @returns {[string[], [string, string][]]}
 */
function split(env, names) {
  const known = env && typeof env === "object" ? names.filter((name) => Object.hasOwn(env, name)) : [];
  return [known.filter((name) => env?.[name] === null), known.filter((name) => env?.[name] !== null).map((name) => [name, String(env?.[name])])];
}

// The arguments of `env` that give a command the values an agent had of its `env` names and unset the names it lacked.
/**
 * @param {Record<string, string | null> | null | undefined} env
 * @param {string[]} names
 */
export function envArgs(env, names) {
  const [unset, pairs] = split(env, names);
  return [...unset.flatMap((name) => ["-u", name]), ...pairs.map(([name, value]) => `${name}=${value}`)];
}

// `fish` reads `\\` and `\'` as escapes even inside single quotes: https://fishshell.com/docs/current/language.html#quotes
export const UNSAFE = /['\\\u0000-\u001f\u007f]/;
// A word every listed shell reads as itself, left unquoted so a shell alias of the agent's name still runs.
const PLAIN = /^[\w.\/:+-][\w.\/:+=-]*$/;
/** @param {string} part */
export const word = (part) => (PLAIN.test(part) ? part : `'${part}'`);

// The shells an agent is typed into or started through. Herdr runs an argv through `$SHELL -ic '"$@"; exec "$0" -i'`
//  for all but `fish`, so `eval` there keeps an alias or function of the agent's name; it runs one through `command`
//  in `fish` and through `/bin/sh` in any other shell, which see no function anyway:
//  https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/src/window.rs#L117-L142
export const SHELLS = new Set(["bash", "zsh", "sh", "dash", "ksh", "fish"]);
/** @param {string} shell */
const posix = (shell) => shell !== "fish" && SHELLS.has(shell);

// `argv` with an agent's values as shell text: in a POSIX shell as assignments in front, so an alias or function of the
//  agent's name still runs, and the names it lacked unset inside `( ... )`, so the shell keeps its own value once the
//  agent quits; elsewhere through `env`.
/**
 * @param {string} shell
 * @param {string[]} argv
 * @param {Record<string, string | null> | undefined} env
 * @param {string[]} names
 */
export function shellLine(shell, argv, env, names) {
  const args = envArgs(env, names);
  if (!posix(shell)) return [...(args.length ? ["env", ...args] : []), ...argv].map(word).join(" ");

  const [unset, pairs] = split(env, names);

  const line = [...pairs.map(([name, value]) => `${name}=${word(value)}`), ...argv.map(word)].join(" ");
  return unset.length ? `(unset ${unset.join(" ")}; ${line})` : line;
}

// What reads a folder's environment file in `sh`: each of its `KEY=value` lines is exported.
const SOURCE = 'set -a && . "$1" && set +a';

// The shell Herdr starts each argv through on `machine`.
/** @param {string | null} machine */
export const shellOf = async (machine) => (await exec("sh", ["-c", 'printf %s "${SHELL##*/}"'], { on: machine }).catch(() => null))?.stdout ?? "";

// `argv` run with the values a chat's agent had of its `env` names, under Herdr's `shell`, so a second account's chat
//  comes back on that account. A folder's environment `file` is read first: a resumed chat keeps its values on top of
//  the file's, since its chat lives only where they point, and a `fresh` chat takes the file's on top of them.
/**
 * @param {string} shell
 * @param {string[]} argv
 * @param {Record<string, string | null> | undefined} env
 * @param {string[]} names
 * @param {{ file?: string | null, fresh?: boolean }} [folder]
 */
export function startArgv(shell, argv, env, names, { file = null, fresh = false } = {}) {
  const args = envArgs(env, names);
  const typed = posix(shell) && ![...args, ...argv, file ?? ""].some((part) => UNSAFE.test(part));
  if (!file) {
    if (!args.length) return argv;

    return typed ? ["eval", shellLine(shell, argv, env, names)] : ["env", ...args, ...argv];
  }

  const sourced = `set -a && . ${word(file)} && set +a`;
  if (typed && !fresh) return ["eval", `(${sourced} && ${shellLine(shell, argv, env, names)})`];
  if (typed) {
    const [unset, pairs] = split(env, names);
    const before = [...(unset.length ? [`unset ${unset.join(" ")}`] : []), ...pairs.map(([name, value]) => `export ${name}=${word(value)}`)];
    return ["eval", `(${[...before, `${sourced} && ${argv.map(word).join(" ")}`].join("; ")})`];
  }

  const read = ["sh", "-c", `${SOURCE} && shift && exec "$@"`, "sh", file];
  const values = args.length ? ["env", ...args] : [];
  return fresh ? [...values, ...read, ...argv] : [...read, ...values, ...argv];
}

// The first shell of a new space with a folder's environment `file` read. In a POSIX shell the file is sourced by the
//  shell Herdr starts, whose own `exec "$0" -i` passes the values on to the one shell the tab shows; elsewhere the
//  shell starts again under `sh`. Either way that last shell reads its startup files after, so a name they set wins.
/**
 * @param {string} shell
 * @param {string} file
 */
export const shellArgv = (shell, file) => (posix(shell) && !UNSAFE.test(file)
  ? ["eval", `set -a && . ${word(file)} && set +a`]
  : ["sh", "-c", `${SOURCE} && exec "\${SHELL:-/bin/sh}" -i`, "sh", file]);
