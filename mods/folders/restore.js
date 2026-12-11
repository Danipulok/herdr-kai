// Bringing an archived space back: which command resumes each agent, which restore mode applies, and the restore itself.

import { exec, notify, run } from "herdr";
import { folders, saveFolders, setShared, spaces } from "./store.js";

// Archived spaces stay in their folder's file: { id, name, label, folder, at, restore, color, pin, tabs:
// [{ name, cwd, live, terminal, agent, session }] }. A session is resumed in the folder it started in (`cwd`):
// Claude looks a session up by that folder only. A new chat starts where the tab was (`live`). An entry
// archived before OpenCode was resumed has no `agent`, and its sessions are all Claude's.
const RESUME = {
  claude: { fresh: ["claude"], resume: (session) => ["claude", "--resume", session] },
  opencode: { fresh: ["opencode"], resume: (session) => ["opencode", "--session", session] },
};

// How a restore starts a tab that had a Claude Code session, the most specific setting first: the one of the archived
//  space (`restore` of its entry, copied from `restores` when it was archived), of its folder, then of every folder
//  (`restore` in the file of this computer).
export const everyMode = () => folders(null).restore ?? "resume";
export const restoreMode = (machine, entry) => entry.restore ?? folders(machine).list.find((f) => f.id === entry.folder)?.restore ?? everyMode();
export const setEvery = (mode) => saveFolders(null, (f) => ({ ...f, restore: mode }));
export const MODE_NAME = { resume: "Resume the chat", new: "Start a new chat" };
export const otherMode = (mode) => (mode === "new" ? "resume" : "new");
export const RESTORE_LABEL = { resume: "Restore, resume the chat", new: "Restore with a new chat" };

// Back in its folder, each tab in its folder and its agent resumed, or started
// anew (`mode` "new"). A folder that's gone (a removed worktree) stops it, and the entry stays.
export async function restore(machine, entry, mode) {
  const fresh = (c) => mode === "new" && Boolean(c.session);
  const startIn = (c) => (fresh(c) ? c.live ?? c.cwd : c.cwd);
  for (const c of entry.tabs) {
    const r = startIn(c) ? await exec("test", ["-d", startIn(c)], { on: machine }).catch(() => null) : { code: 0 };
    if (r?.code !== 0) {
      notify({ title: `Can't restore ${entry.label}`, body: `${startIn(c)} is gone.`, level: "error" });
      return false;
    }
  }

  // `run` names no result, so the entry leaves the archive, and the other tabs open, only once its space shows up
  //  (see `adopt` in `sidebar.js`): a `space.new` that fails (`cannot start a terminal`) keeps it, and opens no tab in another space.
  const client = (c) => RESUME[c.agent ?? "claude"];
  const argv = (c) => (fresh(c) ? client(c).fresh : client(c).resume(c.session));
  const start = (c) => ({ ...(startIn(c) ? { folder: startIn(c) } : {}), ...(c.session ? { argv: argv(c) } : {}) });
  const [first, ...rest] = entry.tabs;
  const tabs = rest.map((c) => ({ ...(c.name ? { name: c.name } : {}), ...start(c) }));
  const own = { restores: entry.restore, colors: entry.color, pins: entry.pin };
  setShared("space-folders.new", { machine, id: entry.folder, before: spaces().map((s) => s.id), until: Date.now() + 60000, restored: entry.id, tabs, own });
  run("space.new", { machine: machine ?? "", ...(entry.name ? { name: entry.name } : {}), ...(first.name ? { tab: first.name } : {}), ...start(first) });
  return true;
}

// A folder's own restore mode, or null to go by the one for every folder.
export function setRestore(machine, id, mode) {
  saveFolders(machine, (f) => ({
    ...f,
    list: f.list.map((x) => {
      if (x.id !== id) return x;

      const { restore: _, ...rest } = x;
      return mode ? { ...rest, restore: mode } : rest;
    }),
  }));
}
