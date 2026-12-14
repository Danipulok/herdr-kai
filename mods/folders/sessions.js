// Which chat a terminal's agent runs, read from Herdr and the agent's own state, so the mod needs nothing else installed.

import { exec, hc } from "herdr";

// Claude Code keeps a file per running process: the session, and the folder it started in.
const CLAUDE = 'cat -- "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/sessions/$1.json"';
const OPENCODE = 'cd -- "$1" && exec opencode session list --format json';

async function json(machine, script, arg) {
  const r = await exec("sh", ["-c", script, "sh", arg], { on: machine }).catch(() => null);
  if (r?.code !== 0) return null;

  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}

async function claudeSession(machine, pid) {
  const own = await json(machine, CLAUDE, String(pid));
  return own?.sessionId ? { agent: "claude", session: own.sessionId, cwd: own.cwd ?? null } : null;
}

// OpenCode lists its chats in a folder newest first; the terminal's title, `OC | <chat title>`, says which one is open.
async function opencodeSession(machine, folder, title) {
  const list = await json(machine, OPENCODE, folder);
  if (!Array.isArray(list)) return null;

  const here = list.filter((s) => s.directory === folder);
  const shown = (title ?? "").replace(/^OC \| /, "");
  const named = here.find((s) => s.title === shown);
  const found = named ?? here[0];
  return found ? { agent: "opencode", session: found.id, cwd: found.directory, guessed: !named } : null;
}

// The agent running in front in `terminal` and its chat: { agent, session, cwd, shell, guessed }, null with none,
//  undefined when Herdr could not be asked (a machine gone). `shell` is the terminal's own process; `guessed` marks
//  an OpenCode chat taken as the folder's newest because no chat bears the terminal's title.
export async function agentSession(machine, terminal) {
  const r = await hc(["get", terminal]).catch(() => null);
  if (r?.code !== 0) return undefined;

  let info;
  try {
    info = JSON.parse(r?.stdout ?? "");
  } catch {
    return null;
  }

  const front = info.foreground;
  const found = front?.name === "claude" ? await claudeSession(machine, front.pid)
    : front?.name === "opencode" ? await opencodeSession(machine, front.cwd, info.title)
    : null;
  return found ? { ...found, shell: info.pid, guessed: found.guessed ?? false } : null;
}
