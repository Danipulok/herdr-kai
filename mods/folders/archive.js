// Archiving a space: each tab's name, folder and agent session recorded in its folders file, then the space closed.

import { exec, hc, run } from "herdr";
import { agents, folders, localId, panes, saveFolders } from "./store.js";

// The record `hc-resume.py` keeps per terminal: the session on its first line, the folder it started in on the second.
async function claudeSession(machine, terminal) {
  const script = 'cat -- "${XDG_STATE_HOME:-$HOME/.local/state}/claude-hc-resume/${HC_SESSION:-default}/$1" 2>/dev/null';
  const r = await exec("sh", ["-c", script, "sh", terminal], { on: machine }).catch(() => null);
  const [session, cwd] = (r?.stdout ?? "").split("\n");
  return session ? { agent: "claude", session, cwd: cwd || null } : null;
}

// Ovis lists the OpenCode sessions a terminal showed in its `ovis.opencode` label, the newest last.
async function opencodeSession(machine, terminal) {
  const r = await hc(["get", terminal]).catch(() => null);
  try {
    const session = JSON.parse(r?.stdout ?? "").labels?.["ovis.opencode"]?.split(" ").filter(Boolean).at(-1);
    return session ? { agent: "opencode", session, cwd: null } : null;
  } catch {
    return null;
  }
}

// With no agent left in the tab, only Claude's record can still name a session: Claude drops it when the user closes the chat.
async function sessionOf(machine, terminal, app) {
  if (!terminal) return null;
  if (app === "opencode") return opencodeSession(machine, terminal);
  if (app === "claude-code" || !app) return claudeSession(machine, terminal);
  return null;
}

export async function archive(s, folder) {
  const machine = s.machine ?? null, ps = panes(), mine = agents().filter((a) => a.space === s.id);
  const tabs = [];
  for (const c of s.tabs) {
    const agent = mine.find((a) => a.tab === c.id);
    const terminal = agent?.address ?? ps.find((p) => p.tab === c.id && p.terminal)?.terminal ?? null;
    const found = await sessionOf(machine, terminal, agent?.app ?? null);
    const live = ps.find((p) => p.tab === c.id && p.cwd)?.cwd ?? s.folder;
    tabs.push({ name: c.named ? c.name : null, cwd: found?.cwd || live, live, terminal, agent: found?.agent ?? null, session: found?.session ?? null });
  }

  const spaceId = localId(s), kept = folders(machine);
  const entry = {
    id: `a${Date.now().toString(36)}`, name: s.named ? s.name : null, label: s.name, folder, at: Date.now(),
    restore: kept.restores?.[spaceId] ?? null, color: kept.colors?.[spaceId] ?? null, pin: kept.pins?.[spaceId] ?? null, tabs,
  };
  saveFolders(machine, (f) => {
    const { [spaceId]: _, ...of } = f.of, { [spaceId]: _mode, ...restores } = f.restores ?? {};
    const { [spaceId]: _color, ...colors } = f.colors ?? {}, { [spaceId]: _pin, ...pins } = f.pins ?? {};
    return { ...f, of, restores, colors, pins, archive: [...(f.archive ?? []), entry] };
  });
  run("space.close", { id: s.id, confirmed: true });
}

export function forget(machine, id) {
  saveFolders(machine, (f) => ({ ...f, archive: (f.archive ?? []).filter((e) => e.id !== id) }));
}
