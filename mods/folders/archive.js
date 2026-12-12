// Archiving a space: each tab's name, folder and agent session recorded in its folders file, then the space closed.

import { run } from "herdr";
import { agentSession } from "./sessions.js";
import { agents, folders, localId, panes, saveFolders } from "./store.js";

export async function archive(s, folder) {
  const machine = s.machine ?? null, ps = panes(), mine = agents().filter((a) => a.space === s.id);
  const tabs = [];
  for (const c of s.tabs) {
    const agent = mine.find((a) => a.tab === c.id);
    const terminal = agent?.address ?? ps.find((p) => p.tab === c.id && p.terminal)?.terminal ?? null;
    const found = terminal ? await agentSession(machine, terminal) : null;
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
