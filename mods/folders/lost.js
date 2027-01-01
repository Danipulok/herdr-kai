// Spaces the core lost: a space of this computer with an agent's chat that was open when the core holding its terminals
//  ended, and is gone after the next start, is made again. Chats in terminals the core kept are `recovery.js`'s.

import { hc, notify, setShared, shared, terminals } from "herdr";
import { LABEL, keptChat } from "./recovery.js";
import { restore } from "./restore.js";
import { folderOf } from "./rules.js";
import { folders, localId, panes, saveFolders, spaces } from "./store.js";

/** @typedef {import("./types.js").Archived} Archived */
/** @typedef {import("./types.js").ArchivedTab} ArchivedTab */
/** @typedef {Omit<Archived, "archived_at">} OpenSpace */

const OPEN = "folders.open";
// Herdr lists the spaces and terminals a little after its core starts.
const SETTLE = 20000;
const EVERY = 10000;
const NEXT = 500;

/**
 * @param {string | null | undefined} agent
 * @param {string | null | undefined} session
 */
const chatKey = (agent, session) => JSON.stringify([agent, session]);

// The spaces of this computer holding a chat, as an archive records them, each tab's chat read from its terminal's label.
/** @returns {OpenSpace[]} */
function openSpaces() {
  const data = folders(null), shown = panes();
  const chats = new Map(terminals().map((t) => [t.address, keptChat(t.labels?.[LABEL])]));
  return spaces().filter((s) => !s.machine).map((s) => {
    const id = localId(s);
    /** @type {ArchivedTab[]} */
    const tabs = s.tabs.map((tab) => {
      const mine = shown.filter((p) => p.tab === tab.id);
      const chat = mine.map((p) => chats.get(p.terminal ?? "")).find((c) => c?.session);
      const live = mine.find((p) => p.cwd)?.cwd ?? s.folder;
      return { name: tab.named ? tab.name : null, cwd: chat?.folder ?? live, live, agent: chat?.agent ?? null, session: chat?.session ?? null, ...(chat?.env ? { env: chat.env } : {}) };
    });
    return { id: s.id, name: s.named ? s.name : null, label: s.name, folder: folderOf(s, data, shown),
      restore: data.restores?.[id] ?? null, color: data.colors?.[id] ?? null, pin: data.pins?.[id] ?? null, tabs };
  }).filter((s) => s.tabs.some((c) => c.session));
}

// The processes holding the core's terminals, the current one first; null when the core does not say. A core update
//  leaves the old one running beside the new, and its terminals with it.
/** @returns {Promise<string[] | null>} */
async function holders() {
  const reply = await hc(["server", "status", "--json"]).catch(() => null);
  try {
    const status = reply?.code === 0 ? JSON.parse(reply.stdout) : null;
    const all = [status?.holder, ...(status?.holders ?? [])].map((h) => h?.instance).filter((id) => typeof id === "string");
    return all.length ? all : null;
  } catch {
    return null;
  }
}

// The recorded spaces not open now. A chat some terminal still carries is left out, so it is not opened twice.
/** @param {OpenSpace[]} kept */
function lostOf(kept) {
  const open = new Set(spaces().map((s) => s.id));
  const carried = new Set(terminals().map((t) => keptChat(t.labels?.[LABEL])).filter((c) => c?.session).map((c) => chatKey(c?.agent, c?.session)));
  return kept.filter((s) => !open.has(s.id))
    .map((s) => ({ ...s, tabs: s.tabs.map((c) => (carried.has(chatKey(c.agent, c.session)) ? { ...c, agent: null, session: null } : c)) }))
    .filter((s) => s.tabs.some((c) => c.session));
}

// Each goes through its folder's archive, so one that cannot be made again stays there to restore by hand. One at a time:
//  the sidebar adopts a single new space.
/**
 * @param {import("gpui-kit").Context} cx
 * @param {OpenSpace[]} lost
 */
function bringBack(cx, lost) {
  if (!lost.length) return;

  const at = Date.now(), entries = lost.map((s, i) => ({ ...s, id: `a${at.toString(36)}-${i}`, archived_at: at }));
  saveFolders(null, (f) => ({ ...f, archive: [...(f.archive ?? []), ...entries] }));
  // A copy: the save above may read `entries` again later.
  const queue = [...entries];
  /** @param {import("gpui-kit").Context} cx */
  const next = (cx) => {
    if (shared("space-folders.new")) return void cx.timer.after(NEXT, next);

    const entry = queue.shift();
    if (entry) cx.spawn(async (cx) => { await restore(null, entry, "resume", { focus: false }); cx.timer.after(NEXT, next); });
  };
  next(cx);
  notify({ title: `Making ${lost.length} lost ${lost.length === 1 ? "space" : "spaces"} again`, body: lost.map((s) => s.label).join(", "), level: "info" });
}

// Module state, so two sidebars of one Herdr never bring one space back twice.
/** @type {number | null} */
let changedAt = null;
let looking = false;

// With the recorded holder still up, a missing space was closed by someone. With it gone, the missing ones were lost.
//  Nothing is recorded while the core does not answer or lists nothing, as during a shutdown.
/** @param {import("gpui-kit").Context} cx */
export async function look(cx) {
  if (looking) return;

  looking = true;
  try {
    const held = await holders();
    if (!held || !spaces().length || !terminals().length) return;

    const kept = /** @type {{ holder: string, spaces: OpenSpace[] } | null} */ (shared(OPEN) ?? null);
    if (kept && !held.includes(kept.holder)) {
      changedAt ??= Date.now();
      if (Date.now() - changedAt < SETTLE) return;

      bringBack(cx, lostOf(kept.spaces));
    }
    changedAt = null;
    const now = { holder: held[0], spaces: openSpaces() };
    if (JSON.stringify(now) !== JSON.stringify(kept)) setShared(OPEN, now);
  } finally {
    looking = false;
  }
}

/** @param {import("gpui-kit").Context} cx */
export const watchLost = (cx) => cx.timer.every(EVERY, (cx) => cx.spawn(async (cx) => look(cx)));
