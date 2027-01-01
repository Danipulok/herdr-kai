// A folder's agent: `agent` on its `list` entry names an agent of Agent commands (a provider, or one of the user's own
//  agents), and `agent_start` says when it starts by itself: unset, only from the folder's menu; "open", the first time
//  one of the folder's spaces comes in front after Herdr starts; "launch", when the sidebar has read this computer's
//  folders file. It runs the agent's `fresh` command, which Herdr starts through the shell, so an alias of its name
//  still runs, in a tab of its own labelled `folders.agent=<folder id>`: a live labelled terminal is the folder's
//  running agent, so it is never started twice, even after a reload. One agent starts at a time, `GAP_MS` after the
//  last one's terminal showed, and an agent once asked for is not started by itself again until Herdr starts next,
//  so one you stopped stays stopped.

import { hc, notify, run, terminals } from "herdr";
import { agentTable } from "./agents.js";
import { folders, isFolder, key, panes, spaces } from "./store.js";
import { folderOf, newSpaceIn, startFolder } from "./rules.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ machine: string | null, id: string, manual: boolean }} Asked */
/** @typedef {{ machine: string | null, id: string, before: string[], until: number }} Pending */

export const AGENT_LABEL = "folders.agent";
/** @type {Record<string, string>} */
export const AGENT_START = { open: "When I open the folder", launch: "When Herdr starts" };
const GAP_MS = 3000;
const WAIT_MS = 60000;

/** @param {string} address */
const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

// The folder's entry as its machine's folders file holds it, or undefined.
/**
 * @param {string | null} machine
 * @param {string} id
 */
const folderEntry = (machine, id) => folders(machine).list.find((x) => x.id === id);

// The agent id folder `id` names, or null.
/**
 * @param {string | null} machine
 * @param {string} id
 */
export const agentOf = (machine, id) => {
  const agent = folderEntry(machine, id)?.agent;
  return typeof agent === "string" && agent ? agent : null;
};

// The live terminal running folder `id`'s agent, or null.
/**
 * @param {string | null} machine
 * @param {string} id
 */
export const runningAgent = (machine, id) =>
  terminals().find((k) => k.state === "live" && k.labels?.[AGENT_LABEL] === id && machineOf(String(k.address)) === machine) ?? null;

// Starts folder `id`'s agent unless it runs: in a new tab of one of the folder's spaces (`front` if it is one), else in a
//  new space of the folder. Gives what is needed to label the terminal that comes up, or null when nothing started.
/**
 * @param {string | null} machine
 * @param {string} id
 * @param {string | null} front
 * @param {boolean} manual
 * @returns {Promise<Pending | null>}
 */
export async function startAgent(machine, id, front, manual) {
  const name = agentOf(machine, id), entry = folderEntry(machine, id);
  if (!name || !entry || runningAgent(machine, id)) return null;

  const agent = (await agentTable())[name];
  if (!agent) {
    notify({ title: `Can't start ${entry.name}'s agent`, body: `${name} is not in Agent commands of Mod settings any more. Pick another in Edit folder.`, level: "error" });
    return null;
  }

  const folder = await startFolder(machine, id);
  if (folder && !(await isFolder(machine, folder))) {
    notify({ title: `Can't start ${entry.name}'s agent`, body: `${folder} is not a folder. Fix it in Edit folder.`, level: "error" });
    return null;
  }

  const before = terminals().map((k) => String(k.address)), ps = panes(), data = folders(machine);
  const mine = spaces().filter((s) => (s.machine ?? null) === machine && folderOf(s, data, ps) === id);
  const space = mine.find((s) => s.id === front) ?? mine[0];
  const argv = agent.fresh;
  if (space) run("tab.new", { space: space.id, argv, focus: manual, ...(folder ? { folder } : {}) });
  else if (!(await newSpaceIn(machine, id, { argv }))) return null;

  return { machine, id, before, until: Date.now() + WAIT_MS };
}

// The sidebar's queue of folders' agents to start; `tick` runs every second.
export class AgentStarts {
  constructor() {
    /** @type {Asked[]} */
    this.queue = [];
    // The folders whose agent was asked for once since Herdr started.
    /** @type {Set<string>} */
    this.asked = new Set();
    /** @type {Pending | null} */
    this.pending = null;
    this.busy = false;
    this.next = 0;
    this.launched = false;
  }

  // `once`: only the first time since Herdr started, for an agent that starts by itself.
  /**
   * @param {string | null} machine
   * @param {string} id
   * @param {{ once?: boolean, manual?: boolean }} [how]
   */
  ask(machine, id, { once = false, manual = false } = {}) {
    const asked = `${key(machine)}\u0000${id}`;
    if (once && this.asked.has(asked)) return;

    this.asked.add(asked);
    if (!this.queue.some((q) => q.machine === machine && q.id === id)) this.queue.push({ machine, id, manual });
  }

  /**
   * @param {string | null} machine
   * @param {string} id
   */
  stop(machine, id) {
    const running = runningAgent(machine, id);
    if (running) run("terminal.kill", { terminal: running.address });
  }

  // Labels the terminal the last start brought up, queues the agents that start by themselves, and starts the next one.
  //  `loaded`: this computer's folders file was read. `front`: the space in front and the folder it shows in.
  /**
   * @param {Context} cx
   * @param {boolean} loaded
   * @param {{ id: string, machine: string | null, folder: string | null } | null} front
   */
  tick(cx, loaded, front) {
    const now = Date.now(), pending = this.pending;
    if (pending) {
      const before = new Set(pending.before);
      const fresh = terminals().find((k) => k.state === "live" && !before.has(String(k.address)) && machineOf(String(k.address)) === pending.machine);
      if (fresh) hc(["label", String(fresh.address), `${AGENT_LABEL}=${pending.id}`]).catch(() => null);
      if (fresh || now > pending.until) {
        this.pending = null;
        this.next = now + GAP_MS;
      }
    }

    if (!this.launched && loaded) {
      this.launched = true;
      for (const f of folders(null).list) if (agentOf(null, f.id) && f.agent_start === "launch") this.ask(null, f.id, { once: true });
    }

    if (front?.folder && agentOf(front.machine, front.folder) && folderEntry(front.machine, front.folder)?.agent_start === "open") {
      this.ask(front.machine, front.folder, { once: true });
    }

    if (this.pending || this.busy || now < this.next || !this.queue.length) return;

    const asked = /** @type {Asked} */ (this.queue.shift());
    this.busy = true;
    cx.spawn(async () => {
      this.pending = await startAgent(asked.machine, asked.id, front?.id ?? null, asked.manual).catch(() => null);
      this.busy = false;
    });
  }
}
