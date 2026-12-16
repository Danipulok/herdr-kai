// Which chat a terminal's agent runs, read from Herdr and the agent's own state as its entry in `agents.json` says, so
//  the mod needs nothing else installed.

import { exec, hc } from "herdr";
import { agentNamed, agentTable } from "./agents.js";

/** @typedef {import("./types.js").AgentFind} AgentFind */
/** @typedef {import("./types.js").Terminal} Terminal */
/** @typedef {{ pid?: number, shell?: number, folder?: string | null, title?: string | null }} Where */

// A program these run, as `node .../gemini`, is named by its script.
const INTERPRETERS = new Set(["node", "bun", "deno", "python", "python3"]);

/**
 * @param {unknown} item
 * @param {string | undefined} path
 * @returns {unknown}
 */
const field = (item, path) => path?.split(".").reduce((/** @type {unknown} */ value, key) => (value && typeof value === "object" ? /** @type {Record<string, unknown>} */ (value)[key] : undefined), item);
/** @param {string | undefined} path */
const base = (path) => path?.split("/").pop()?.replace(/^-/, "");

// What a lookup printed: one JSON value (an object or a list of them), or one JSON object a line.
/**
 * @param {string} text
 * @returns {unknown[]}
 */
function items(text) {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : [value];
  } catch {
    return text.split("\n").flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  }
}

// The chats `find.run` prints that match its `where`, in the order printed; none when the script failed.
/**
 * @param {string | null} machine
 * @param {AgentFind} find
 * @param {Where} where
 */
async function chats(machine, find, { pid, shell, folder, title }) {
  const text = `export PID=$1 SHELL_PID=$2 FOLDER=$3 TITLE=$4\n${[find.run].flat().join("\n")}`;
  const args = [String(pid ?? ""), String(shell ?? ""), folder ?? "", title ?? ""];
  const reply = await exec("sh", ["-c", text, "sh", ...args], { on: machine }).catch(() => null);
  if (reply?.code !== 0) return [];

  const wanted = Object.entries(find.where ?? {});
  return items(reply.stdout).filter((item) => item && wanted.every(([path, value]) => field(item, path) === value));
}

// The chat `find` is sure of: the first one `run` prints, or with `pick` "title" the only one of the terminal's folder
//  whose title the terminal shows after `titlePrefix`; null with none.
/**
 * @param {string | null} machine
 * @param {AgentFind} find
 * @param {Where} where
 */
async function lookup(machine, find, where) {
  const found = await chats(machine, find, where);

  const prefix = find.titlePrefix ?? "";
  const shown = where.title?.startsWith(prefix) ? where.title.slice(prefix.length) : where.title;
  /** @param {unknown} item */
  const here = (item) => !find.folder || field(item, find.folder) === where.folder;
  // An agent may cut a long title to its start plus `…`: OpenCode 2.5.1's bundle holds
  //  `OC | ${m.length>40?m.slice(0,37)+"…":m}`, so a 51 character title shows as 37 characters and `…`.
  const cut = shown?.endsWith("…") ? shown.slice(0, -1) : null;
  /** @param {unknown} title */
  const titled = (title) => cut !== null && typeof title === "string" && title.length > cut.length && title.startsWith(cut);

  const exact = found.filter((item) => here(item) && field(item, find.title) === shown);
  const named = find.pick !== "title" ? found.slice(0, 1) : exact.length ? exact : found.filter((item) => here(item) && titled(field(item, find.title)));
  const sure = named.length === 1 ? named[0] : null;
  if (!sure || !field(sure, find.session)) return null;

  const cwd = field(sure, find.folder) ?? where.folder;
  return { session: String(field(sure, find.session)), cwd: typeof cwd === "string" ? cwd : null, guessed: false };
}

// The agent `info` (what `hc get` gives) runs in front, or null. Herdr names no foreground for a program that hides its
//  process, as Codex does; its own report still names it. `terminals()` in `herdr.d.ts` types a terminal's fields `any`.
/**
 * @param {Record<string, import("./types.js").Agent>} agents
 * @param {Record<string, any>} info
 */
export function agentIn(agents, info) {
  const front = info.foreground;
  const script = INTERPRETERS.has(base(front?.argv?.[0]) ?? "") ? base(front.argv[1]) : null;
  const programs = [front?.name, base(front?.argv?.[0]), script, base(info.argv?.[0])];
  // An alias reports as the agent it wraps, so the program's own name tells it apart first.
  const alias = Object.keys(agents).find((id) => agents[id].type && programs.includes(id));
  return alias ?? agentNamed(agents, [info.status?.app, ...programs.slice(0, 3)]);
}

// The agent running in front in `terminal` (its address as Herdr gives it, `box/t7` on another machine) and its chat:
//  { agent, session, cwd, shell, guessed }, null with none, undefined when Herdr could not be asked (a machine gone).
//  `shell` is the terminal's own process. `session` is null for an agent with no lookup, and for one whose lookup was
//  not sure, which is also marked `guessed`: only an unguessed chat is recorded, pins a space or is archived as it stands.
/**
 * @param {string | null} machine
 * @param {string} terminal
 * @returns {Promise<import("./types.js").Session | null | undefined>}
 */
export async function agentSession(machine, terminal) {
  const reply = await hc(["get", terminal]).catch(() => null);
  if (reply?.code !== 0) return undefined;

  /** @type {Terminal} */
  let info;
  try {
    info = JSON.parse(reply.stdout ?? "");
  } catch {
    return null;
  }

  const agents = await agentTable();
  const agent = agentIn(agents, info);
  if (!agent) return null;

  // A hidden program runs where its shell last was.
  const folder = info.foreground?.cwd ?? info.cwd;
  const find = agents[agent].find;
  const where = { pid: info.foreground?.pid, shell: info.pid, folder, title: info.title };

  const found = find ? await lookup(machine, find, where) : { session: null, cwd: folder, guessed: false };
  return { agent, ...(found ?? { session: null, cwd: folder, guessed: true }), shell: info.pid };
}
