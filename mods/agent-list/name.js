// What a terminal is on, one rule for Inbox cards, the agents list, tabs and pane headers:
// the name someone gave its pane; its Pi session while Pi runs; for a lone top-level agent, a named tab before a telling title; when top-level agents share a tab,
// each telling title before the named tab; else the program. Sub-agents never inherit a tab's name.
// A terminal with no title of its own reports its address (t9) as one: that tells nothing.
import { terminals, spaces, agents } from "herdr";

// Drops what an agent puts before its title, as Herdr's agents list (`defaults/mods/agents/main.js` at `v0.1.21`): a status glyph or
//  spinner and the separator after it, and Codex's blinking "[ ! ] " mark. Stops at an opening bracket or quote and at an emoji.
/** @param {string | null | undefined} s */
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();
// clean() would strip a path's leading ~ or /: a path is tested with only its status glyph gone.
/** @param {string | null | undefined} s */
const isPath = (s) => /^[~/]|^[A-Za-z]:\\/.test((s ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
// Agents' own title marks, by program (the key their status report names): Pi's "π - <session> - <folder>",
// OpenCode's "OC | <session>". A mark from another program is treated as left behind in the terminal.
/** @type {Record<string, RegExp>} */
const MARK = { pi: /^π - /u, opencode: /^OC \| / };
/** @type {Record<string, (title: string, folder: string | undefined) => string>} */
const OWN = {
  pi: (s, folder) => { s = s.replace(MARK.pi, ""); return folder && s.endsWith(` - ${folder}`) ? s.slice(0, -folder.length - 3) : s; },
  opencode: (s) => s.replace(MARK.opencode, ""),
};

// Whether `address` has a live agent ancestor (through any live intermediate shells), using a `Map<address, terminal>`.
//  A terminal is `Record<string, any>` because `terminals()` in `herdr.d.ts` returns it so.
/**
 * @param {string} address
 * @param {Map<string, Record<string, any>>} byAddress
 */
function isSubAgent(address, byAddress) {
  const visited = new Set([address]);
  let parent = byAddress.get(address)?.parent;
  while (parent && !visited.has(parent)) {
    const k = byAddress.get(parent);
    if (k?.state !== "live") return false;
    if (k.status != null || Boolean(k.program?.agent)) return true;
    visited.add(parent);
    parent = k.parent;
  }
  return false;
}

// Snapshot once per render; the returned function takes an agent or a pane (status set = an agent). `held`: the lists the
// caller's draw has read, as each read copies the whole list; one it leaves out is read here.
/** @param {{ terminals?: Record<string, any>[], spaces?: import("herdr").SpaceInfo[], agents?: import("herdr").AgentInfo[] }} [held] */
export function namer({ terminals: all = terminals(), spaces: sp = spaces(), agents: every = agents() } = {}) {
  const term = new Map(all.map((k) => [k.address, k]));
  const tabs = new Map(sp.flatMap((s) => s.tabs.map((/** @type {import("herdr").TabInfo} */ c) => [c.id, { ...c, space: s.name }])));
  /** @param {string} address */
  const sub = (address) => isSubAgent(address, term);
  const leads = new Map();
  for (const a of every) if (!sub(a.address)) leads.set(a.tab, (leads.get(a.tab) ?? 0) + 1);
  /** @param {Partial<import("herdr").AgentInfo & import("herdr").PaneInfo>} x An agent or a pane. */
  return (x) => {
    // A name someone gave the pane beats all: an agent carries it as pane_name, a pane (which has `terminal`) as name.
    const given = x.pane_name ?? ("terminal" in x ? x.name : null);
    if (given) return given;
    const address = x.address ?? x.terminal ?? "";
    const tab = tabs.get(x.tab ?? "");
    // A title that only names the folder (Codex's project, Pi with no session) says what the space already does.
    const folder = (term.get(address)?.cwd ?? x.cwd ?? "").split(/[\\/]/).pop();
    const own = OWN[x.program?.key ?? ""];
    // An agent's session and title outlive it: another program started in the same terminal without setting a title
    // would otherwise read as the previous agent's session.
    const left = Object.entries(MARK).some(([k, m]) => k !== x.program?.key && m.test(clean(x.title)));
    const live = left ? "" : own ? own(clean(x.title), folder) : clean(x.title);
    const telling = live && live !== x.program?.name && live.toLowerCase() !== x.program?.key
      && !isPath(x.title) && !live.includes("@") && live !== address
      && live !== folder && live !== (x.space_name ?? tab?.space);
    const tabName = x.status != null && tab?.named && !sub(address) && tab.name;
    const title = telling && live;
    return (x.program?.key === "pi" && term.get(address)?.labels?.["pi.session"])
      || (tabName && (leads.get(x.tab) ?? 0) < 2 ? tabName : (title || tabName))
      || x.program?.name || address || "shell";
  };
}
