// Which chat a terminal's agent runs, read from Herdr and the agent's own state as its agent entry says, so
//  the mod needs nothing else installed.

import { exec, hc } from "herdr";
import { SHELLS, agentNamed, agentTable, envArgs } from "./agents.js";

/** @typedef {import("./types.js").AgentFind} AgentFind */
/** @typedef {import("./types.js").Terminal} Terminal */
/** @typedef {{ shell?: number, folder?: string | null, title?: string | null }} Where */
/** @typedef {{ pid: number | null, names: string[], env: Record<string, string | null> | null }} Process */

// A program these run, as `node .../gemini`, is named by its script.
const INTERPRETERS = new Set(["node", "bun", "deno", "python", "python3"]);

// The agent's own process and its values of the names after the first two arguments. A shell function such as
//  `claudec() ( CLAUDE_CONFIG_DIR=~/.claude-c claude "$@" )` puts a subshell in front, whose only child is the agent, so
//  the walk goes down while a shell other than the terminal's own has one child. With no foreground named, as Herdr
//  does for Codex, it starts at the terminal shell's only child. Prints the pid, then `-` and each `name=value` the
//  agent has, read from `/proc` on Linux. macOS has none, and its `ps eww` prints the values after the arguments, split by
//  spaces, so a value ends where the next ` NAME=` starts; `ps` prints a non-ASCII path as it is only in a UTF-8 locale.
//  The values of a process that shows none, such as another user's, are unknown.
const PROCESS = [
  'pid=$1 shell=$2; shift 2',
  'only() { ps -A -o pid=,ppid= | awk -v p="$1" \'$2 == p { n++; c = $1 } END { if (n == 1) print c }\'; }',
  '[ -n "$pid" ] || pid=$(only "$shell")',
  'while [ -n "$pid" ] && [ "$pid" != "$shell" ]; do',
  `  case $(ps -o args= -p "$pid" | awk '{ sub(/.*\\//, "", $1); sub(/^-/, "", $1); print $1 }') in ${[...SHELLS].join("|")}) ;; *) break ;; esac`,
  '  child=$(only "$pid")',
  '  [ -n "$child" ] || break',
  '  pid=$child',
  'done',
  'echo "$pid"',
  '[ -n "$pid" ] || exit 0',
  'if [ -r "/proc/$pid/environ" ]; then',
  '  echo -',
  '  for name; do grep -z -m 1 "^$name=" "/proc/$pid/environ" | tr "\\0" "\\n"; done',
  '  exit 0',
  'fi',
  'export LC_ALL=en_US.UTF-8',
  'args=$(ps -ww -o command= -p "$pid") && all=$(ps eww -o command= -p "$pid") || exit 0',
  'values=${all#"$args"}',
  '[ -n "$values" ] && [ "$values" != "$all" ] || exit 0',
  'echo -',
  'for name; do',
  `  printf '%s\\n' "$values" | awk -v key=" $name=" '{ at = index($0, key); if (!at) exit; value = substr($0, at + length(key)); if (match(value, / [A-Za-z_][A-Za-z0-9_]*=/)) value = substr(value, 1, RSTART - 1); print substr(key, 2) value; exit }'`,
  'done',
  'true',
].join("\n");

// The process of the agent Herdr names in front, and its values of `names`.
/**
 * @param {string | null} machine
 * @param {number | undefined} front
 * @param {number} shell
 * @param {string[]} names
 * @returns {Promise<Process>}
 */
async function agentProcess(machine, front, shell, names) {
  const reply = await exec("sh", ["-c", PROCESS, "sh", String(front ?? ""), String(shell), ...names], { on: machine }).catch(() => null);
  const [pid, known, ...lines] = reply?.code === 0 ? reply.stdout.split("\n") : [];
  const found = Object.fromEntries(lines.filter(Boolean).map((line) => line.split(/=(.*)/s, 2)));
  const env = known === "-" ? Object.fromEntries(names.map((name) => [name, found[name] ?? null])) : null;
  return { pid: Number(pid) || front || null, names, env };
}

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

// The chats `find.run` prints that match its `where`, in the order printed; none when the script failed. It runs with
//  the agent's own values of its `env` names where those were read, the rest of them unset.
/**
 * @param {string | null} machine
 * @param {AgentFind} find
 * @param {Where} where
 * @param {Process} agent
 */
async function chats(machine, find, { shell, folder, title }, { pid, names, env }) {
  const text = `export PID=$1 SHELL_PID=$2 FOLDER=$3 TITLE=$4\n${[find.run].flat().join("\n")}`;
  const args = [String(pid ?? ""), String(shell ?? ""), folder ?? "", title ?? ""];
  const reply = await exec("env", [...envArgs(env, names), "sh", "-c", text, "sh", ...args], { on: machine }).catch(() => null);
  if (reply?.code !== 0) return [];

  const wanted = Object.entries(find.where ?? {});
  return items(reply.stdout).filter((item) => item && wanted.every(([path, value]) => field(item, path) === value));
}

// The chat `find` is sure of: the first one `run` prints, or with `pick` "title" the only one of the terminal's folder
//  whose title the terminal shows after `title_prefix`; null with none.
/**
 * @param {string | null} machine
 * @param {AgentFind} find
 * @param {Where} where
 * @param {Process} agent
 */
async function lookup(machine, find, where, agent) {
  const found = await chats(machine, find, where, agent);

  const prefix = find.title_prefix ?? "";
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
  const { find, env: names = [] } = agents[agent];
  const own = find || names.length ? await agentProcess(machine, info.foreground?.pid, info.pid, names) : null;
  const env = own?.env && names.length ? { env: own.env } : {};
  const where = { shell: info.pid, folder, title: info.title };

  const found = find && own ? await lookup(machine, find, where, own) : { session: null, cwd: folder, guessed: false };
  return { agent, ...(found ?? { session: null, cwd: folder, guessed: true }), shell: info.pid, ...env };
}
