// Brings an agent's chat back after herdr-core recovered its terminal (a reboot, a crashed core).
//  The core relaunches only a program that reports its resume command over OSC 7577; any other
//  comes back as a bare shell with a new pid, an empty title and every label kept.
//  https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/kept.rs#L103-L126
//  Each agent terminal of this computer carries its chat in the label `folders.chat`:
//  { agent, session, folder, shell, started, env }, `started` being when its shell started, so a pid reused after a
//  reboot is not taken for that shell, and `env` the agent's values of its `env` names. `session` is null for an agent
//  whose entry gives no lookup, which is not brought back: its folder's latest chat could be another terminal's.

import { exec, hc, notify, setShared, shared } from "herdr";
import { SHELLS, UNSAFE, agentTable, chatArgv, envArgs, shellLine } from "./agents.js";
import { agentIn, agentSession } from "./sessions.js";
import { CUT_OFF, busyAgents, cutOff, setting } from "./handoff.js";

/** @typedef {import("./types.js").Terminal} Terminal */
/**
 * @typedef {{ agent: string, session: string | null, folder: string | null, shell: number, started: string | null,
 *   env?: Record<string, string | null> }} Chat
 */

export const LABEL = "folders.chat";
// What each agent of this computer was at when last seen, by address, kept over a restart; none for one at rest.
const AT_WORK = "folders.at_work";
const atWork = () => /** @type {Record<string, string>} */ (shared(AT_WORK) ?? {});
// A recovered shell may still be reading its rc files, which can start the chat themselves.
const SETTLE = 3000;
// A new shell busy this long after the mod first saw it is the user's now, and its chat is dropped instead of typed:
//  the `recovery_wait` setting.
const wait = () => Number(setting("recovery_wait")) * 1000;
// The line typed into a recovered `shell` to resume its chat.
/**
 * @param {string} shell
 * @param {string} folder
 * @param {Record<string, string | null> | undefined} env
 * @param {string[]} names
 * @param {string[]} argv
 */
export const typedLine = (shell, folder, env, names, argv) => `cd -- '${folder}' && ${shellLine(shell, argv, env, names)}`;

// Module state, so two sidebars of one Herdr never work on one terminal at once.
/** @type {Set<string>} */
const busy = new Set();
/** @type {Map<string, string>} */
const recorded = new Map();
/** @type {Map<string, number>} */
const bareSince = new Map();
/** @type {Map<string, number>} */
const typedAt = new Map();
/** @type {Map<string, { pid: number, at: number }>} */
const shellSeen = new Map();
// The shell each terminal last ran a chat its lookup was sure of in.
/** @type {Map<string, number>} */
const sureShell = new Map();
// The shell each terminal's agent was last looked at in for a cut-off mark, so one relaunch is marked once.
/** @type {Map<string, number>} */
const markedShell = new Map();
// Terminals already warned that their agent has no command, so the warning is not repeated every pass.
/** @type {Set<string>} */
const warned = new Set();
// The clear of a chat id a terminal's last pass asked for; it is done only when the next pass asks the same, since a chat file
//  read while its agent rewrites it in place (Claude Code's `sessions/<pid>.json`) can come back empty.
/** @type {Map<string, string>} */
const doubted = new Map();

// The chat a terminal's label holds, or null.
/**
 * @param {string | null | undefined} text
 * @returns {(Chat & { folder: string }) | null}
 */
export const keptChat = (text) => {
  try {
    const chat = JSON.parse(text ?? "");
    return typeof chat?.agent === "string" && chat.folder ? chat : null;
  } catch {
    return null;
  }
};

/**
 * @param {string} address
 * @param {Chat | null} chat
 */
const label = (address, chat) => hc(["label", address, `${LABEL}=${chat ? JSON.stringify(chat) : ""}`]);

/**
 * @param {string} address
 * @returns {Promise<Terminal | null>}
 */
async function get(address) {
  const reply = await hc(["get", address]).catch(() => null);
  if (reply?.code !== 0) return null;

  try {
    return JSON.parse(reply.stdout);
  } catch {
    return null;
  }
}

// When process `pid` started, as `ps` prints it in the C locale and UTC, so a changed time zone changes nothing; or null.
/** @param {number} pid */
async function startOf(pid) {
  const reply = await exec("env", ["LC_ALL=C", "TZ=UTC0", "ps", "-o", "lstart=", "-p", String(pid)]).catch(() => null);
  return reply?.code === 0 ? reply.stdout.trim() || null : null;
}

// Whether `pid` is the shell the label's chat ran in; a label from before `started` was kept goes by the pid alone.
/**
 * @param {Chat} chat
 * @param {number} pid
 */
const sameShell = async (chat, pid) => chat.shell === pid && (!chat.started || chat.started === (await startOf(pid)));

/**
 * @param {string} address
 * @param {() => Promise<void>} work
 */
function once(address, work) {
  if (busy.has(address)) return;

  busy.add(address);
  work().finally(() => busy.delete(address));
}

// The chat a live agent runs, written when the terminal is first seen and when its turn, title or shell moves.
//  A chat its lookup is not sure of leaves the label as it was, unless the label is another agent's, or the same
//  shell ran a sure chat before, so the chat changed under it (`/new`): then the label keeps no chat id. A terminal
//  `shared`, beside another of its program in its folder, keeps the label, since that one's new chat looks the same.
//  An unsure chat in a shell other than the label's is one the user started after a recovery: the label takes that
//  shell and no chat id, so quitting it is seen as a quit.
/**
 * @param {Terminal} terminal
 * @param {{ title: string | null }} agent
 * @param {boolean} shared
 */
function record(terminal, agent, shared) {
  typedAt.delete(terminal.address);
  const mark = `${terminal.turn}|${agent.title}|${terminal.pid}`;
  if (recorded.get(terminal.address) === mark) return;

  once(terminal.address, async () => {
    const found = await agentSession(null, terminal.address);
    if (found === undefined) return;

    recorded.set(terminal.address, mark);
    if (!found) return;

    const kept = keptChat(terminal.labels?.[LABEL]);
    if (found.guessed) {
      if (kept && kept.agent !== found.agent) await label(terminal.address, null);
      else if (kept && kept.shell !== found.shell) await clear(terminal.address, { ...kept, session: null, shell: found.shell, started: await startOf(found.shell) });
      else if (kept?.session && !shared && sureShell.get(terminal.address) === found.shell) await clear(terminal.address, { ...kept, session: null });
      return;
    }

    doubted.delete(terminal.address);
    sureShell.set(terminal.address, found.shell);

    const started = await startOf(found.shell);
    const chat = { agent: found.agent, session: found.session, folder: found.cwd, shell: found.shell, started, ...(found.env ? { env: found.env } : {}) };
    if (terminal.labels?.[LABEL] !== JSON.stringify(chat)) await label(terminal.address, chat);
  });
}

// Writes `chat`, a label with no chat id, on the second pass in a row that asks for it.
/**
 * @param {string} address
 * @param {Chat} chat
 */
async function clear(address, chat) {
  const key = JSON.stringify([chat.agent, chat.shell]);
  if (doubted.get(address) !== key) {
    doubted.set(address, key);
    recorded.delete(address);
    return;
  }

  doubted.delete(address);
  await label(address, chat);
}

/**
 * @template T
 * @param {string} name
 * @param {Record<string, T>} kept
 * @param {string} address
 */
function without(name, kept, address) {
  if (!(address in kept)) return;

  const { [address]: _, ...rest } = kept;
  setShared(name, rest);
}

// Marks a recovered agent that was last seen mid-turn.
/** @param {string} address */
function markCutOff(address) {
  const why = atWork()[address];
  if (why) setShared(CUT_OFF, { ...cutOff(), [address]: { why, at: Date.now() } });
}

// What `agent` would leave unfinished if its terminal ended now, or null.
/** @param {import("herdr").AgentInfo} agent */
function unfinished(agent) {
  if (agent.status === "working") return "was working";
  if (agent.status === "blocked") return "needed you";
  return busyAgents().includes(agent.address) ? "ran something in the background" : null;
}

// Clears a terminal's label and everything kept about it.
/** @param {string} address */
async function drop(address) {
  without(AT_WORK, atWork(), address);
  without(CUT_OFF, cutOff(), address);
  for (const kept of [bareSince, doubted, recorded, shellSeen, sureShell, warned]) kept.delete(address);
  await label(address, null);
}

// A recovery in progress, or a chat typed less than SETTLE ms ago and not yet named an agent by Herdr.
/** @param {string} address */
const settling = (address) => busy.has(address) || Date.now() - (typedAt.get(address) ?? 0) < SETTLE;

// Whether the agent of a labelled terminal that runs none quit by itself: its own shell is still there. A recovery
//  that is settling says no, so an archive taken meanwhile keeps the chat.
/**
 * @param {Chat} chat
 * @param {Terminal} terminal
 */
export const quitIn = async (chat, terminal) => !settling(terminal.address) && (await sameShell(chat, terminal.pid));

// A labelled terminal with no agent. Its own shell, or anything it started, in front means the agent quit by itself,
//  so the label goes. A new shell, bare for SETTLE ms, means the core recovered it, so its chat is typed in; a new
//  shell busy with something else is waited for up to `wait()` ms, then the label goes. An agent Herdr has not named yet
//  is left to `record`.
/** @param {Terminal} terminal */
function recover(terminal) {
  once(terminal.address, async () => {
    const info = await get(terminal.address);
    if (info?.state !== "live") return;

    const chat = keptChat(info.labels?.[LABEL]);
    if (!chat) return;

    const front = info.foreground;
    if (!front || agentIn(await agentTable(), info)) return;

    if (await sameShell(chat, info.pid)) {
      const typed = typedAt.get(terminal.address);
      if (Date.now() - (typed ?? 0) < SETTLE) return;

      // Herdr never named an agent since the typing, so the typed command failed (`cd` or the agent's own start).
      if (typed !== undefined) notify({ title: "Chat not brought back", body: `${chat.agent} chat ${chat.session} in ${chat.folder}: the typed command exited.`, level: "warning" });
      typedAt.delete(terminal.address);
      await drop(terminal.address);
      return;
    }

    let seen = shellSeen.get(terminal.address);
    if (!seen || seen.pid !== info.pid) {
      seen = { pid: info.pid, at: Date.now() };
      shellSeen.set(terminal.address, seen);
    }

    const shell = front.pid === info.pid ? front.name?.replace(/^-/, "") : null;
    const waited = Date.now() - seen.at;
    if (warned.has(terminal.address) && waited > wait()) {
      await drop(terminal.address);
      return;
    }

    if (shell && !SHELLS.has(shell) && waited > SETTLE) {
      if (chat.session) notify({ title: "Chat not brought back", body: `${chat.agent} chat ${chat.session} in ${chat.folder}: ${shell} is not a shell it can be typed into (${[...SHELLS].join(", ")}).`, level: "warning" });
      await drop(terminal.address);
      return;
    }

    if (!SHELLS.has(shell)) {
      bareSince.delete(terminal.address);
      if (waited > wait()) await drop(terminal.address);
      return;
    }

    const since = bareSince.get(terminal.address) ?? Date.now();
    bareSince.set(terminal.address, since);
    if (Date.now() - since < SETTLE) return;

    bareSince.delete(terminal.address);
    if (!chat.session) {
      await drop(terminal.address);
      return;
    }

    const agent = (await agentTable())[chat.agent];
    const argv = chatArgv(agent, chat.session);
    // The label stays on the old shell, so the chat is typed once `agents.json` has its agent again, for `wait()` ms; later
    //  the shell is the user's.
    if (!argv) {
      if (!warned.has(terminal.address)) notify({ title: "Chat not brought back", body: `${chat.agent} chat ${chat.session} in ${chat.folder}: agents.json has no ${chat.agent} command.`, level: "warning" });
      warned.add(terminal.address);
      return;
    }

    shellSeen.delete(terminal.address);
    warned.delete(terminal.address);
    await label(terminal.address, { ...chat, shell: info.pid, started: await startOf(info.pid) });

    const unsafe = [chat.folder, ...argv, ...envArgs(chat.env, agent.env ?? [])].find((part) => UNSAFE.test(part));
    if (unsafe) {
      notify({ title: "Chat not brought back", body: `${JSON.stringify(unsafe)} holds a quote, a backslash or a control character.`, level: "warning" });
      return;
    }

    const sent = await hc(["send", terminal.address, typedLine(shell, chat.folder, chat.env, agent.env ?? [], argv)]).catch(() => null);
    if (sent?.code !== 0) {
      notify({ title: "Chat not brought back", body: `${chat.agent} chat ${chat.session} in ${chat.folder}: ${argv.join(" ")}`, level: "warning" });
      await drop(terminal.address);
      return;
    }

    typedAt.set(terminal.address, Date.now());
    markCutOff(terminal.address);
  });
}

// Keeps what each agent is at. One back in a shell other than its label's was relaunched by the core or the shell's own
//  startup files, with nothing typed here, so it is marked before its new state replaces the old.
/**
 * @param {Terminal[]} all
 * @param {Map<string, string>} known
 * @param {Map<string, import("herdr").AgentInfo>} live
 */
function keepWork(all, known, live) {
  const was = atWork(), now = { ...was };
  for (const terminal of all) {
    const agent = known.has(terminal.address) ? live.get(terminal.address) : undefined;
    if (!agent) continue;

    const kept = keptChat(terminal.labels?.[LABEL]);
    if (kept && kept.shell !== terminal.pid && markedShell.get(terminal.address) !== terminal.pid) markCutOff(terminal.address);
    markedShell.set(terminal.address, terminal.pid);
    const why = unfinished(agent);
    if (why) now[terminal.address] = why;
    else delete now[terminal.address];
  }
  // No terminals at all is a start that has not listed them yet.
  const listed = new Set(all.map((terminal) => terminal.address));
  if (listed.size) for (const address of Object.keys(now)) if (!listed.has(address)) delete now[address];
  if (JSON.stringify(now) !== JSON.stringify(was)) setShared(AT_WORK, now);
}

// One pass over this computer's terminals: `all` is `terminals()`, `local` the agents of its own spaces. `agents()`
//  lists only a program that reported a status, which a chat started at boot may not have done yet, so a live terminal
//  with a known agent in front counts too. An agent `agents.json` does not know counts as no agent, so the chat that ran
//  before it is dropped as quit.
/**
 * @param {Terminal[]} all
 * @param {import("herdr").AgentInfo[]} local
 */
export async function keepChats(all, local) {
  const table = await agentTable();
  const live = new Map(local.map((agent) => [agent.address, agent]));
  /** @type {Map<string, string>} */
  const known = new Map();
  for (const terminal of all) {
    // A remote terminal (`<machine>/t<n>`) is its own computer's to bring back.
    if (terminal.address.includes("/")) continue;

    const id = agentIn(table, { status: terminal.report, foreground: terminal.foreground });
    if (id && (live.has(terminal.address) || terminal.state === "live")) known.set(terminal.address, id);
  }

  keepWork(all, known, live);

  /** @param {Terminal} terminal */
  const where = (terminal) => JSON.stringify([known.get(terminal.address), terminal.foreground?.cwd ?? terminal.cwd]);
  /** @type {Map<string, number>} */
  const count = new Map();
  for (const terminal of all.filter((one) => known.has(one.address))) count.set(where(terminal), (count.get(where(terminal)) ?? 0) + 1);

  for (const terminal of all) {
    if (terminal.address.includes("/")) continue;

    if (known.has(terminal.address)) record(terminal, live.get(terminal.address) ?? { title: terminal.title }, (count.get(where(terminal)) ?? 0) > 1);
    else if (terminal.labels?.[LABEL]) recover(terminal);
  }
}
