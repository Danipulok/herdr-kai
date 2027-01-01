// Bringing an archived space back: which command resumes each agent, which restore mode applies, and the restore itself.

import { exec, notify, run } from "herdr";
import { CUSTOM, agentTable, chatArgv, shellOf, startArgv } from "./agents.js";
import { folders, saveFolders, setShared, spaces } from "./store.js";
import { setting } from "./handoff.js";
import { envFile } from "./rules.js";

/** @typedef {import("./types.js").Archived} Archived */
/** @typedef {import("./types.js").ArchivedTab} ArchivedTab */

// Archived spaces stay in their folder's file: `{ id, name, label, folder, archived_at, restore, color, pin, tabs:`
//  `[{ name, cwd, live, agent, session, env }] }`. A chat is resumed in the folder it started in (`cwd`): Claude looks a
//  session up by that folder only. A new chat starts where the tab was (`live`). How each agent starts or resumes is
//  its agent entry; the first tab of an agent with no session in a folder comes back as the folder's latest
//  chat of that agent, unless another tab of that agent resumes a chat there, and any other such tab as a new chat, so
//  two tabs of one restore never open one chat. A live terminal of that agent in the folder is not looked at.

// How a restore starts a tab that had an agent, the most specific setting first: the one of the archived
//  space (`restore` of its entry, copied from `restores` when it was archived), of its folder, then the `restore_chat`
//  setting.
export const everyMode = () => String(setting("restore_chat"));
/**
 * @param {string | null} machine
 * @param {Archived} entry
 */
export const restoreMode = (machine, entry) => entry.restore ?? folders(machine).list.find((f) => f.id === entry.folder)?.restore ?? everyMode();
/** @type {Record<string, string>} */
export const MODE_NAME = { resume: "Resume the chat", new: "Start a new chat" };
/** @param {unknown} mode */
export const otherMode = (mode) => (mode === "new" ? "resume" : "new");
/** @type {Record<string, string>} */
export const RESTORE_LABEL = { resume: "Restore, resume the chat", new: "Restore with a new chat" };

// Back in its folder, each tab in its folder and its agent resumed, or started
// anew (`mode` "new"), after its folder's environment file. A folder that's gone (a removed worktree), or an environment
//  file that can't be read, stops it, and the entry stays.
/**
 * @param {string | null} machine
 * @param {Archived} entry
 * @param {unknown} mode
 */
export async function restore(machine, entry, mode) {
  const agents = await agentTable();
  const shell = await shellOf(machine);
  /** @param {ArchivedTab} c */
  const agentOf = (c) => c.agent ?? "";
  const file = entry.tabs.some((c) => agents[agentOf(c)]) ? await envFile(machine, entry.folder) : null;
  if (file === false) return false;

  /** @param {ArchivedTab} c */
  const key = (c) => JSON.stringify([agentOf(c), c.cwd]);
  const taken = new Set(entry.tabs.filter((c) => c.session).map(key));
  /** @type {Set<ArchivedTab>} */
  const latest = new Set();
  for (const c of entry.tabs) {
    if (c.session || taken.has(key(c))) continue;

    taken.add(key(c));
    latest.add(c);
  }

  /** @param {ArchivedTab} c */
  const fresh = (c) => Boolean(agents[agentOf(c)]) && (mode === "new" || (!c.session && !latest.has(c)));
  /** @param {ArchivedTab} c */
  const argv = (c) => {
    const agent = agents[agentOf(c)];
    const chat = agent && !fresh(c) ? chatArgv(agent, c.session) : null;
    return agent && startArgv(shell, chat ?? agent.fresh, c.env, agent.env ?? [], { file, fresh: !chat });
  };
  /** @param {ArchivedTab} c */
  const startIn = (c) => (fresh(c) ? c.live ?? c.cwd : c.cwd);
  for (const c of entry.tabs) {
    const folder = startIn(c);
    const r = folder ? await exec("test", ["-d", folder], { on: machine }).catch(() => null) : { code: 0 };
    if (r?.code !== 0) {
      notify({ title: `Can't restore ${entry.label}`, body: `${folder} is gone.`, level: "error" });
      return false;
    }
  }

  const lost = [...new Set(entry.tabs.filter((c) => agentOf(c) && !argv(c)).map(agentOf))];
  if (lost.length) notify({ title: `${entry.label}: no command for ${lost.join(", ")}`, body: `Those tabs open as a shell. ${CUSTOM} can add one.`, level: "warning" });

  // `run` names no result, so the entry leaves the archive, and the other tabs open, only once its space shows up
  //  (see `adopt` in `sidebar.js`): a `space.new` that fails (`cannot start a terminal`) keeps it, and opens no tab in another space.
  /** @param {ArchivedTab} c */
  const start = (c) => ({ ...(startIn(c) ? { folder: startIn(c) } : {}), ...(argv(c) ? { argv: argv(c) } : {}) });
  const [first, ...rest] = entry.tabs;
  const tabs = rest.map((c) => ({ ...(c.name ? { name: c.name } : {}), ...start(c) }));
  const own = { restores: entry.restore, colors: entry.color, pins: entry.pin };
  setShared("space-folders.new", { machine, id: entry.folder, before: spaces().map((s) => s.id), until: Date.now() + 60000, restored: entry.id, tabs, own });
  run("space.new", { machine: machine ?? "", ...(entry.name ? { name: entry.name } : {}), ...(first.name ? { tab: first.name } : {}), ...start(first) });
  return true;
}

// A folder's own restore mode, or null to go by the `restore_chat` setting.
/**
 * @param {string | null} machine
 * @param {string} id
 * @param {string | null} mode
 */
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
