// Brings a Claude Code or OpenCode chat back after herdr-core recovered its terminal (a reboot, a crashed core).
//  The core relaunches only a program that reports its resume command over OSC 7577; these two do not,
//  so their terminal comes back as a bare shell with a new pid, an empty title and every label kept.
//  https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/resume.rs#L109-L132
// Each agent terminal of this computer carries its chat in the label `folders.chat`: { agent, session, folder, shell }.

import { hc, notify } from "herdr";
import { RESUME } from "./restore.js";
import { agentSession } from "./sessions.js";

export const LABEL = "folders.chat";
const SHELLS = new Set(["bash", "zsh", "sh", "dash", "fish"]);
// A recovered shell may still be reading its rc files, which can start the chat themselves.
const SETTLE = 3000;
const UNSAFE = /['\u0000-\u001f\u007f]/;

// Module state, so two sidebars of one Herdr never work on one terminal at once.
const busy = new Set();
const recorded = new Map();
const bareSince = new Map();

// The chat a terminal's label holds, or null.
export const keptChat = (text) => {
  try {
    const chat = JSON.parse(text ?? "");
    return chat?.agent in RESUME && chat.session && chat.folder ? chat : null;
  } catch {
    return null;
  }
};

const label = (address, chat) => hc(["label", address, `${LABEL}=${chat ? JSON.stringify(chat) : ""}`]);

async function get(address) {
  const r = await hc(["get", address]).catch(() => null);
  if (r?.code !== 0) return null;

  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}

function once(address, work) {
  if (busy.has(address)) return;

  busy.add(address);
  work().finally(() => busy.delete(address));
}

// The chat a live agent runs, written when the terminal is first seen and when its turn or title moves.
//  An OpenCode chat found by no title match leaves the label as it was.
function record(terminal, agent) {
  const mark = `${terminal.turn}|${agent.title}`;
  if (recorded.get(terminal.address) === mark) return;

  once(terminal.address, async () => {
    const found = await agentSession(null, terminal.address);
    if (found === undefined) return;

    recorded.set(terminal.address, mark);
    if (!found?.session || found.guessed) return;

    const chat = { agent: found.agent, session: found.session, folder: found.cwd, shell: found.shell };
    if (terminal.labels?.[LABEL] !== JSON.stringify(chat)) await label(terminal.address, chat);
  });
}

// A labelled terminal with no agent: the same shell in front means the agent quit by itself; a new shell, bare for
//  SETTLE ms, means the core recovered it, so its chat is typed in. Anything else in front only moves the label on.
function recover(terminal) {
  once(terminal.address, async () => {
    const info = await get(terminal.address);
    const chat = keptChat(info?.labels?.[LABEL]);
    if (!chat || info.state !== "live") return;

    const front = info.foreground;
    const bare = front?.pid === info.pid && SHELLS.has(front?.name?.replace(/^-/, ""));
    if (!bare) {
      bareSince.delete(terminal.address);
      if (front && chat.shell !== info.pid) await label(terminal.address, { ...chat, shell: info.pid });
      return;
    }

    if (chat.shell === info.pid) {
      await label(terminal.address, null);
      return;
    }

    const since = bareSince.get(terminal.address) ?? Date.now();
    bareSince.set(terminal.address, since);
    if (Date.now() - since < SETTLE) return;

    bareSince.delete(terminal.address);
    await label(terminal.address, { ...chat, shell: info.pid });
    const argv = RESUME[chat.agent].resume(chat.session);
    if ([chat.folder, ...argv].some((part) => UNSAFE.test(part))) {
      notify({ title: "Chat not brought back", body: `${chat.folder} holds a quote or a control character.`, level: "warning" });
      return;
    }

    const line = [`cd -- '${chat.folder}' &&`, ...argv.map((part) => `'${part}'`)].join(" ");
    await hc(["send", terminal.address, line]).catch(() => null);
  });
}

// One pass over this computer's terminals: `all` is `terminals()`, `local` the agents of its own spaces.
export function keepChats(all, local) {
  const live = new Map(local.map((agent) => [agent.address, agent]));
  for (const terminal of all) {
    const agent = live.get(terminal.address);
    if (agent) record(terminal, agent);
    else if (terminal.labels?.[LABEL]) recover(terminal);
  }
}
