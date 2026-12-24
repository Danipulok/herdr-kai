// Archiving a space: each tab's name, folder and agent session recorded in its folders file, then the space closed.

import { run, terminals } from "herdr";
import { LABEL, keptChat, quitIn } from "./recovery.js";
import { agentSession } from "./sessions.js";
import { agents, folders, localId, panes, saveFolders } from "./store.js";

/**
 * @param {import("herdr").SpaceInfo} s
 * @param {string | null} folder
 */
export async function archive(s, folder) {
  const machine = s.machine ?? null, ps = panes(), mine = agents().filter((a) => a.space === s.id);
  /** @type {import("./types.js").ArchivedTab[]} */
  const tabs = [];
  for (const c of s.tabs) {
    const agent = mine.find((a) => a.tab === c.id);
    const terminal = agent?.address ?? ps.find((p) => p.tab === c.id && p.terminal)?.terminal ?? null;
    const running = terminal ? await agentSession(machine, terminal) : null;

    const held = machine ? null : terminals().find((t) => t.address === terminal);
    const kept = keptChat(held?.labels?.[LABEL]);
    const labelled = kept && held && (running ? kept.agent === running.agent : !(await quitIn(kept, held))) ? kept : null;
    // A sure chat first, then the label's, then a guessed agent with no chat, so no other terminal's chat is taken.
    const found = running && !running.guessed ? running
      : labelled ? { agent: labelled.agent, session: labelled.session, cwd: labelled.folder, env: labelled.env }
        : running && { agent: running.agent, session: null, cwd: null, env: running.env };
    const live = ps.find((p) => p.tab === c.id && p.cwd)?.cwd ?? s.folder;
    tabs.push({ name: c.named ? c.name : null, cwd: found?.cwd || live, live, agent: found?.agent ?? null, session: found?.session ?? null, ...(found?.env ? { env: found.env } : {}) });
  }

  const spaceId = localId(s), kept = folders(machine);
  const entry = {
    id: `a${Date.now().toString(36)}`, name: s.named ? s.name : null, label: s.name, folder, archived_at: Date.now(),
    restore: kept.restores?.[spaceId] ?? null, color: kept.colors?.[spaceId] ?? null, pin: kept.pins?.[spaceId] ?? null, tabs,
  };
  saveFolders(machine, (f) => {
    const { [spaceId]: _, ...folderBySpace } = f.folder_by_space, { [spaceId]: _mode, ...restores } = f.restores ?? {};
    const { [spaceId]: _color, ...colors } = f.colors ?? {}, { [spaceId]: _pin, ...pins } = f.pins ?? {};
    return { ...f, folder_by_space: folderBySpace, restores, colors, pins, archive: [...(f.archive ?? []), entry] };
  });
  run("space.close", { id: s.id, confirmed: true });
}

/**
 * @param {string | null} machine
 * @param {string} id
 */
export function forget(machine, id) {
  saveFolders(machine, (f) => ({ ...f, archive: (f.archive ?? []).filter((e) => e.id !== id) }));
}
