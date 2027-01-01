// Agents in priority, grouped or recent-activity views; a parent reads with its sub-agents (tree.js).
// An agent marked as waiting on a reply from someone else sits in a Waiting group at the bottom until it works again.

import { View, div, image, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, spaces, focused, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, layout, hc } from "herdr";
import { FinishAlerts } from "./finish.js";
import { providerOf } from "./providers/index.js";
import { namer } from "./name.js";
import { descendants, kidStatus, kidTree, ownStatus, subAgents, treeStatus } from "./tree.js";
import { BUSY, busyAgents, recordFailures, setting, spaceFolders } from "./handoff.js";
import { alpha } from "./color.js";
import { inside } from "./hover.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {Record<string, import("gpui-kit").Color>} Theme */
/** @typedef {import("herdr").AgentInfo} Agent */
/** @typedef {import("./tree.js").Terminal} Terminal */
/** @typedef {ReturnType<typeof kidTree>[number]} Sub */
/** @typedef {{ id?: string, active?: string, children?: LayoutNode[] }} LayoutNode */
/** @typedef {{ id: string, label: string, status: string | null, members: Agent[] }} Group */

/** @type {Record<string, number>} */
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "folder", label: "Grouped by folder", icon: "folder" },
  { id: "recent", label: "Recent activity", icon: "mods/agent-list/history.svg" },
];
// How long a terminal marked Waiting may run no agent before its mark goes (see prune).
const QUIT_GRACE = 2000;
/** @param {Terminal} k */
const isAgent = (k) => k.status != null || Boolean(k.program?.agent);
// The addresses with an agent in them now: listed, or a terminal Herdr knows runs one.
/**
 * @param {Agent[]} list
 * @param {Terminal[]} all
 */
const running = (list, all) => new Set([...list.map((a) => a.address), ...all.filter(isAgent).map((k) => k.address)]);
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
// A sort's icon: Herdr's own by name, or a path to one of this mod's.
/** @param {{ icon: string }} s */
const iconOf = (s) => (s.icon.includes("/") ? s.icon : `mods/workspace-chrome/${s.icon}.svg`);
// Recent activity's sections, by when an agent was last active.
const RECENT = [
  { id: "rec-now", label: "Active now", status: "working" },
  { id: "rec-hour", label: "Last hour", status: null },
  { id: "rec-today", label: "Today", status: null },
  { id: "rec-older", label: "Earlier", status: null },
];
// Agents marked from their right-click menu as waiting on someone else (a client's answer):
// { address: when it was marked (ms) }. Kept in shared state, so it lasts across restarts.
const WAITING = "agents.waiting";
// Groups that start folded: Idle, Earlier, and Waiting, which is there to be out of the way.
/** @param {string} id */
const foldedAtFirst = (id) => id === "sec-1" || id === "rec-older" || id === "waiting";
// Grouped views keep the agents' own order inside a group unless this is on; then a group reads by priority too.
const innerPriority = () => shared("agents.sort.inner") === "priority";
// Off the whole numbers, so each stored `sec-<rank>` fold stays on its section.
const BACKGROUND = 1.5;
// Agents marked Waiting count apart in the ring and its popup, as the list parks them apart.
const PARKED = 0.5;
/** @type {Record<number, string>} */
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", [BACKGROUND]: "Background", 1: "Idle", [PARKED]: "Waiting" };
/** @type {Record<number, string>} */
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working", [BACKGROUND]: "working" };
// The heading's ring and its popup count agents by the same sections, in this order; the list publishes the
// counts as the shared state `agents.stats` ({ total, sections: { rank: n }, spaces: [[name, n]] }) for the popup.
const STATS = "agents.stats";
/** @typedef {{ total: number, sections: Record<number, number>, spaces: [string, number][] }} Stats */
const RING = [4, 3, 2, BACKGROUND, 1, PARKED];
const MIN_ARC = 36;
// The stats popup lists this many spaces, the busiest first, and folds the rest into one row.
const SPACES_SHOWN = 8;
// Background shares Working's color in the list, where the section names tell them apart; in the ring, which has no
//  names, it is Working's color at half strength. Waiting is the muted grey, since Idle at half strength fades into the background.
/**
 * @param {Theme} t
 * @param {number} rank
 */
const ringColor = (t, rank) => {
  if (rank === 1) return t.idle ?? t.dim;
  if (rank === BACKGROUND) return alpha(t.working, "80");
  if (rank === PARKED) return t.muted;
  return t[SECTION_STATUS[rank]] ?? t.dim;
};

// A ring of arcs, one per section with agents, clockwise from the top, a small gap between them.
//  Drawn with GPUI paths in percent of a square box, so it scales with `size`.
/**
 * @param {Theme} t
 * @param {Record<number, number>} sections
 * @param {number} size
 * @param {number} width
 */
function ring(t, sections, size, width) {
  const total = RING.reduce((n, r) => n + (sections[r] ?? 0), 0);
  const box = div().relative().size(size).flex_none();
  if (!total) return box.child(div().absolute().size_full().rounded_full().border(width).border_color(t.input));
  /** @type {(deg: number) => [`${number}%`, `${number}%`]} */
  const point = (deg) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [`${50 + 42 * Math.cos(rad)}%`, `${50 + 42 * Math.sin(rad)}%`];
  };
  const shown = RING.filter((r) => sections[r]);
  const gap = shown.length > 1 ? 10 : 0;
  // Each section takes its share by count, and one under `MIN_ARC` takes `MIN_ARC`, the others sharing the rest,
  //  so one agent that needs you stays a visible arc among twenty working ones.
  const lifted = new Set();
  let spare = 360, count = total;
  for (let under = shown; under.length; ) {
    under = shown.filter((r) => !lifted.has(r) && (spare * sections[r]) / count < MIN_ARC);
    for (const r of under) lifted.add(r);
    spare = 360 - MIN_ARC * lifted.size;
    count = shown.filter((r) => !lifted.has(r)).reduce((n, r) => n + sections[r], 0);
  }
  let at = 0;
  return box.children(shown.map((r) => {
    const sweep = lifted.has(r) ? MIN_ARC : (spare * sections[r]) / count, from = at + gap / 2, to = at + sweep - gap / 2;
    at += sweep;
    let path = PathBuilder.stroke(width).move_to(...point(from));
    // A whole ring is two half arcs: one arc can't end where it starts.
    if (to - from >= 359) path = path.arc_to("42%", "42%", 0, false, true, ...point(from + 180)).arc_to("42%", "42%", 0, false, true, ...point(from + 359.9));
    else path = path.arc_to("42%", "42%", 0, to - from > 180, true, ...point(to));
    return globalThis.window.paint_path(path.build(), ringColor(t, r)).absolute().top(0).left(0).size_full();
  }));
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
/**
 * @param {import("herdr").Program | null | undefined} p
 * @param {number} size
 * @param {import("gpui-kit").Color} color
 */
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// How long it's been in its state, as the shipped agents list says it.
/** @param {number} ms */
function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// Saved state that no longer parses, or has the wrong shape, starts as `empty` instead of failing the view, as Herdr's own mods.
/**
 * @template T
 * @param {string} key
 * @param {T} empty
 * @returns {T}
 */
function readLocal(key, empty) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return value != null && typeof value === "object" && Array.isArray(value) === Array.isArray(empty) ? value : empty;
  } catch {
    return empty;
  }
}

export default class Agents extends View {
  /**
   * @param {unknown} _props
   * @param {Context} cx
   */
  init(_props, cx) {
    /** @type {Map<string, string | null>} */
    this.listed = new Map();
    /** @type {string | null} */
    this.hot = null;
    /** @type {string | null} */
    this.hovered = null;
    /** @type {import("./handoff.js").SettingValue | null} */
    this.statsShown = null;
    // The pinned agent a drag started on, and the row it is over: a pinned one, else `null`.
    /** @type {string | null} */
    this.dragPin = null;
    /** @type {string | null} */
    this.overPin = null;
    // Where the last press on a row started, and whether it then moved more than 6px, as the inbox's drag counts it.
    /** @type {{ at: { x: number, y: number } | undefined, moved: boolean } | null} */
    this.press = null;
    if (props()?.sortMenu || props()?.statsMenu || props()?.agentMenu) return;
    /** @type {Record<string, string>} */
    this.background = {};
    /** @type {Record<string, string[][]>} */
    this.workflows = {};
    cx.timer.every(5000, (cx) => this.readBackground(cx));
    // The rows' times move with nothing else changing.
    cx.timer.every(30000, (cx) => cx.notify());
    // A changed `agent_stats` shows within the few seconds `setting` takes to read the file again.
    cx.timer.every(3000, (cx) => {
      if (setting("agent_stats") !== this.statsShown) cx.notify();
    });
    const finishes = new FinishAlerts();
    cx.timer.every(1000, (cx) => finishes.watch(cx));
    // Off screen too: the list is not drawn while the inbox shows, and an answered agent there, or one that quit, must
    //  still lose its Waiting mark, and one whose activity ended there must keep when it ended.
    cx.timer.every(1000, () => {
      const list = agents(), all = terminals(), now = Date.now();
      this.track(list, now);
      this.stampActive(list, this.activeOf(list, all), now);
      this.prune(all, running(list, all), now);
    });
    /** @type {Record<string, boolean>} */
    this.folded = readLocal("folded", {});
    // Each agent's last state, its `since`, when it changed (ms) and when its activity last ended (`active`), kept across restarts.
    /** @type {Record<string, { s: string | null, since?: number | null, at: number, active?: number }>} */
    this.changed = readLocal("changed", {});
    // The agents active at the last look, by a draw or the 1s check.
    /** @type {Set<string>} */
    this.active = new Set();
    this.backgroundRead = false;
    // The agents seen working, on their own or through a sub-agent, before the first read: their activity is of this run.
    /** @type {Set<string>} */
    this.confirmed = new Set();
    // Terminals marked Waiting that run no agent, and since when (ms): see prune.
    /** @type {Record<string, number>} */
    this.agentless = {};
    // Terminals seen running an agent since the list started: see prune.
    /** @type {Set<string>} */
    this.ran = new Set();
  }

  // What runs behind each agent whose provider reads it from the screen.
  /** @param {Context} cx */
  readBackground(cx) {
    cx.spawn(async (cx) => {
      /** @type {Record<string, string>} */
      const found = {};
      /** @type {Record<string, string[][]>} */
      const running = {};
      for (const agent of agents()) {
        const read = providerOf(agent.app)?.background;
        if (!read) continue;

        const reply = await hc(["read", agent.address]).catch(() => null);
        if (reply?.code !== 0) continue;

        const { background, workflows } = read(reply.stdout);
        found[agent.address] = background;
        running[agent.address] = workflows;
      }

      const busy = Object.keys(found).filter((address) => found[address] || running[address].length > 0);
      // What ended while Herdr was closed has no known end, so the first read does not date it as ending now.
      if (!this.backgroundRead) for (const address of busyAgents()) if (!busy.includes(address) && !this.confirmed.has(address)) this.active.delete(address);
      this.backgroundRead = true;
      if (JSON.stringify(busy) !== JSON.stringify(busyAgents())) setShared(BUSY, busy);
      if (JSON.stringify([found, running]) === JSON.stringify([this.background, this.workflows])) return;

      this.background = found;
      this.workflows = running;
      cx.notify();
    });
  }

  // Shared with the inbox (`inbox`): one set of pins.
  get pins() {
    return /** @type {string[]} */ (shared("agents.pins") ?? []);
  }

  /** @param {string} id */
  isFolded(id, initial = true) {
    return this.folded[id] ?? initial;
  }

  /**
   * @param {string} id
   * @param {Context} cx
   */
  toggleFold(id, cx, initial = true) {
    this.folded[id] = !this.isFolded(id, initial);
    localStorage.setItem("folded", JSON.stringify(this.folded));
    cx.notify();
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  // A marked agent that worked since it was last seen was answered: it turned working, or, missed by the 1s check
  //  or while the app was closed, its `since` moved on and it now asks or has finished. A dismissed question (idle) keeps the mark.
  /**
   * @param {Agent[]} list
   * @param {number} now
   */
  track(list, now) {
    let dirty = false;
    // As the tab has it: a list that is not drawn (its sidebar hidden) would take the time it came back.
    const changedAt = new Map(spaces().flatMap((s) => s.tabs ?? []).map((c) => [c.id, c.changed_at]));
    /** @type {string[]} */
    const answered = [];
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      const last = this.changed[a.address];
      if (last?.s === s && last.since === a.since) continue;
      const moved = !!last?.since && !!a.since && a.since > last.since && a.status !== "idle";
      if (last && last.s !== "working" && (s === "working" || moved) && a.address in this.waiting) answered.push(a.address);
      this.changed[a.address] = { s, since: a.since, at: last?.s === s && !moved ? last.at : changedAt.get(a.tab) ?? now, active: last?.active };
      dirty = true;
    }
    if (answered.length) this.setWaiting(answered, false);
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Active for Recent activity: its own work, a working sub-agent's or what runs behind it, whatever another sub-agent asks.
  /**
   * @param {Agent[]} list
   * @param {Terminal[]} all
   */
  activeOf(list, all) {
    const under = subAgents(list, all);
    const busy = busyAgents();
    /** @param {Agent} a */
    const working = (a) => ownStatus(a.status, a.address, all) === "working" || under(a.address).includes("working");
    if (!this.backgroundRead) for (const a of list) if (working(a)) this.confirmed.add(a.address);
    return (/** @type {Agent} */ a) => working(a) || busy.includes(a.address);
  }

  // Stamps agents whose activity ended since the last look.
  /**
   * @param {Agent[]} list
   * @param {(a: Agent) => boolean} activeNow
   * @param {number} now
   */
  stampActive(list, activeNow, now) {
    const was = this.active;
    this.active = new Set(list.filter(activeNow).map((a) => a.address));
    const ended = [...was].filter((k) => !this.active.has(k) && this.changed[k]);
    for (const k of ended) this.changed[k].active = now;
    if (ended.length) localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  /** @param {string[]} pins */
  setPins(pins) {
    setShared("agents.pins", pins);
  }

  get waiting() {
    return /** @type {Record<string, number>} */ (shared(WAITING) ?? {});
  }

  // Marks agents as waiting on a reply (`on`), or clears the mark.
  /**
   * @param {string[]} addresses
   * @param {boolean} on
   */
  setWaiting(addresses, on) {
    const next = { ...this.waiting };
    for (const a of addresses) {
      if (on) next[a] = Date.now();
      else delete next[a];
    }
    setShared(WAITING, next);
  }

  // A pinned agent dragged onto another takes its place: after it when moved down,
  // before it when moved up. The order is the pins' own, so the inbox shows it too.
  /**
   * @param {string} from
   * @param {string} to
   */
  movePin(from, to) {
    const pins = this.pins, i = pins.indexOf(from), j = pins.indexOf(to);
    if (i < 0 || j < 0 || i === j) return;
    const next = pins.filter((p) => p !== from);
    next.splice(next.indexOf(to) + (i < j ? 1 : 0), 0, from);
    this.setPins(next);
  }

  // Ends a pin drag: on a release over the list, or on the next move anywhere in the window after a release elsewhere.
  endPinDrag() {
    this.dragPin = null;
    this.overPin = null;
  }

  // Drops pins and fold choices of agents that ended. Only for machines the list has heard from:
  // right after a start, or while a machine connects, its agents aren't listed yet.
  // A Waiting mark is the agent's, not its terminal's: once its terminal has run no agent for QUIT_GRACE (the agent quit
  //  to its shell), the mark goes, so the next agent started in that terminal is not waiting. Herdr tells no chat id, so
  //  this goes by an agent running there, whichever agent it is; the grace rides out a moment when one isn't listed yet.
  //  The grace starts only in a terminal seen running an agent since the list started: after a reboot a kept chat comes
  //  back into its terminal's bare shell some seconds later, and keeps its mark.
  /**
   * @param {Terminal[]} all
   * @param {Set<string>} running the addresses with an agent in them now
   * @param {number} now
   */
  prune(all, running, now) {
    /** @param {string} addr */
    const machine = (addr) => (addr.includes("/") ? addr.split("/")[0] : "");
    const heard = new Set(all.map((k) => machine(k.address)));
    const live = new Set(all.filter((k) => k.state === "live").map((k) => k.address));
    const kept = this.pins.filter((p) => !heard.has(machine(p)) || live.has(p));
    if (kept.length !== this.pins.length) this.setPins(kept);
    const marked = Object.keys(this.waiting);
    // Taken before a new agent's start can clear it: an agent started there after the grace still finds the mark gone.
    const quit = new Set(marked.filter((p) => now - (this.agentless[p] ?? now) >= QUIT_GRACE));
    for (const p of Object.keys(this.agentless)) if (running.has(p) || quit.has(p) || !marked.includes(p)) delete this.agentless[p];
    for (const p of running) this.ran.add(p);
    for (const p of marked) if (live.has(p) && !running.has(p) && !quit.has(p) && this.ran.has(p)) this.agentless[p] ??= now;
    const over = marked.filter((p) => heard.has(machine(p)) && (!live.has(p) || quit.has(p)));
    if (over.length) this.setWaiting(over, false);
    // Group headers (sp-…, fo-…, sec-…, rec-…, pinned, waiting) fold under the same store; only agents' entries end.
    const ended = Object.keys(this.folded).filter((k) => !/^(sp-|fo-|sec-|rec-|pinned$|waiting$)/.test(k) && heard.has(machine(k)) && !live.has(k));
    for (const k of ended) delete this.folded[k];
    if (ended.length) localStorage.setItem("folded", JSON.stringify(this.folded));
  }

  /** @param {Agent} a */
  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  /** @param {Theme} t */
  sortMenu(t) {
    const on = sortOf().id;
    const flat = on === "priority" || on === "recent";
    return v_flex()
      .w_full()
      .p(4)
      .bg(t.popover)
      .text_size(13)
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(30)
        .px(8)
        .gap(8)
        .rounded(8)
        .items_center()
        .text_color(t.foreground)
        .when(s.id === on, el => el.bg(t.selected))
        .when(s.id !== on, el => el.hover(s => s.bg(t.hover)))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(iconOf(s)).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))))
      // A switch, not a sort: it stays open, and the priority and recent views have no groups to order inside.
      .child(div().mx(8).my(4).h(1).bg(t.border))
      .child(h_flex()
        .id("sort-inner")
        .h(30)
        .px(8)
        .gap(8)
        .rounded(8)
        .items_center()
        .role("check_box").accessibility_label(`Priority inside groups: ${innerPriority() ? "on" : "off"}${flat ? `, unavailable while sorting by ${sortOf().label}` : ""}`)
        .text_color(flat ? t.dim : t.foreground)
        .when(!flat, el => el.hover(s => s.bg(t.hover)).on_click(() => setShared("agents.sort.inner", innerPriority() ? null : "priority")))
        .child(svg("mods/workspace-chrome/clock.svg").size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child("Priority inside groups"))
        .when(innerPriority(), (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(flat ? t.dim : t.foreground))));
  }

  // One group per folder, the one the Spaces list draws each agent's space in. A folder's agents sit in several
  // spaces, so they're gathered by name, not by neighbours. Folders come in the Spaces list's order, and agents
  // with no folder, or none shared yet, last.
  /** @param {Agent[]} list */
  byFolder(list) {
    const { order, of } = spaceFolders();
    /** @type {Map<string, Group>} */
    const groups = new Map();
    for (const a of list) {
      const name = of[a.space] ?? "";
      /** @type {Group} */
      const group = groups.get(name) ?? { id: `fo-${name}`, label: name || "No folder", status: null, members: [] };
      groups.set(name, group);
      group.members.push(a);
    }
    /** @param {string} name */
    const place = (name) => (name === "" ? Infinity : order.indexOf(name));
    return [...groups.entries()].sort(([x], [y]) => place(x) - place(y)).map(([, g]) => g);
  }

  // The ring's popup: every agent counted by section, with its share, then by space.
  /** @param {Theme} t */
  statsMenu(t) {
    const stats = /** @type {Stats} */ (shared(STATS));
    /** @type {(key: string, color: import("gpui-kit").Color, label: string, n: number) => ReturnType<typeof h_flex>} */
    const line = (key, color, label, n) => h_flex().id(key).h(26).px(8).gap(8).items_center()
      .child(div().size(8).flex_none().rounded_full().bg(color))
      .child(div().flex_1().min_w(0).truncate().child(label))
      .child(div().text_color(t.foreground).child(String(n)))
      .child(div().w(36).flex_none().text_right().text_color(t.dim).child(`${Math.round((100 * n) / stats.total)}%`));
    return v_flex()
      .w_full()
      .p(4)
      .bg(t.popover)
      .text_size(12.5)
      .text_color(t.muted)
      .child(h_flex().px(8).pt(6).pb(8).gap(10).items_center()
        .child(ring(t, stats.sections, 40, 5))
        .child(v_flex()
          .child(div().text_size(20).font_semibold().text_color(t.foreground).child(String(stats.total)))
          .child(div().text_size(11).text_color(t.dim).child(stats.total === 1 ? "agent" : "agents"))))
      .children(RING.filter((r) => stats.sections[r]).map((r) => line(`stats-${r}`, ringColor(t, r), SECTION[r], stats.sections[r])))
      .when(stats.spaces.length > 0, (el) => el
        .child(div().px(8).pt(10).pb(4).text_size(11).text_color(t.dim).child("By space"))
        .children(stats.spaces.slice(0, SPACES_SHOWN).map(([name, n], i) => line(`stats-space-${i}`, t.input, name || "No name", n)))
        .when(stats.spaces.length > SPACES_SHOWN, (el) => {
          const more = stats.spaces.slice(SPACES_SHOWN);
          const label = `${more.length} more ${more.length === 1 ? "space" : "spaces"}`;
          return el.child(line("stats-space-more", t.input, label, more.reduce((n, [, count]) => n + count, 0)));
        }));
  }

  // An agent's right-click menu: mark it as waiting on a reply, or pin it.
  /** @param {Theme} t */
  agentMenu(t) {
    const { agentMenu: address, overlay } = props();
    const pinned = this.pins.includes(address), waiting = address in this.waiting;
    /**
     * @param {string} key
     * @param {string} label
     * @param {string} icon
     * @param {boolean} checked
     * @param {() => void} action
     */
    const item = (key, label, icon, checked, action) => h_flex()
      .id(key)
      .h(30)
      .px(8)
      .gap(8)
      .rounded(8)
      .items_center()
      .text_color(t.foreground)
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        action();
        closeOverlay(overlay);
      })
      .child(svg(icon).size(14).flex_none().text_color(t.muted))
      .child(div().flex_1().child(label))
      .when(checked, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)));
    return v_flex()
      .w_full()
      .p(4)
      .bg(t.popover)
      .text_size(13)
      .child(item("agent-waiting", "Waiting for a reply", "mods/agent-list/hourglass.svg", waiting, () => this.setWaiting([address], !waiting)))
      .child(item("agent-pin", pinned ? "Unpin" : "Pin", `mods/workspace-chrome/${pinned ? "pin-off" : "pin"}.svg`, false,
        () => this.setPins(pinned ? this.pins.filter((p) => p !== address) : [...this.pins, address])));
  }

  /** @param {string} addr */
  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // A sub-agent's word as its mark shows it: a failed turn needs the person as a question does.
  /** @param {Terminal} k */
  kidWord(k) {
    const s = kidStatus(k, this.listed);
    return s === "error" ? "blocked" : s;
  }

  /**
   * @param {Theme} t
   * @param {Sub} s
   * @param {string | null | undefined} shown
   */
  subRow(t, s, shown) {
    const k = s.k;
    const st = this.kidWord(k);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    const name = k.name || k.template || k.program?.name || k.address;
    return h_flex()
      .id(`sub-${k.address}`)
      .relative()
      .pl(8 + (s.depth + 1) * 20)
      .pr(8)
      .rounded(8)
      .h(30)
      .flex_none()
      .items_center()
      .gap(8)
      .text_size(13)
      .role("button").accessibility_label(name)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, el => el.hover(s => s.bg(t.hover)))
      .on_click(() => (this.listed.has(k.address) ? run("agent.focus", { terminal: k.address }) : this.peek(k.address)))
      // Upstream's 9px turn, hung from each ancestor's icon center (17px, then every 20px), ending 4px short of this icon.
      .children(s.lines.flatMap((l, j) => [
        l === "│" || l === "├" ? div().absolute().left(16.25 + 20 * j).top(0).bottom(0).w(1.5).bg(t.input) : null,
        l === "├" || l === "└" ? div().absolute().left(16.25 + 20 * j).top(-4).h(19).w(9.75).border_l(1.5).border_b(1.5).rounded_bl(6).border_color(t.input) : null,
      ].filter((line) => line !== null)))
      .child(h_flex().size(18).flex_none().items_center().justify_center()
        .children(pic ? [pic] : []))
      .child(h_flex().flex_1().min_w(0).overflow_hidden()
        .child(div().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(name)))
      .child(this.status(t, { status: st }).id(`sub-status-${k.address}`));
  }

  /**
   * @param {Theme} t
   * @param {{ status: string | null | undefined }} a
   */
  status(t, a, note = "") {
    const color = t[a.status ?? ""] ?? t.dim;
    let mark;
    if (a.status === "working") mark = svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    else if (a.status === "blocked") mark = div().size(14).flex_none().rounded(4).bg(alpha(t.blocked, "26")).text_size(11).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    // Idle: a ring; done: a dot. Every mark is 14 wide, flush right, so the column ends where Spaces' git info does.
    else if (a.status === "idle") mark = div().size(7).mx(3.5).flex_none().rounded_full().border(1.5).border_color(t.idle ?? t.dim);
    else mark = div().size(7).mx(3.5).flex_none().rounded_full().bg(a.status === "done" ? color : alpha(t.dim, "00"));
    const label = (SECTION[RANK[a.status ?? ""]] ?? "Unknown") + note;
    return h_flex().size(20).flex_none().items_center().justify_end()
      .role("status").accessibility_label(label).child(mark);
  }

  /** @param {Context} cx */
  render(cx) {
    return recordFailures("agent-list", () => this.draw(cx));
  }

  /** @param {Context} cx */
  draw(cx) {
    const t = /** @type {Theme} */ (theme());
    if (props()?.sortMenu) return this.sortMenu(t);
    if (props()?.statsMenu) return this.statsMenu(t);
    if (props()?.agentMenu) return this.agentMenu(t);
    const sort = sortOf();
    this.statsShown = setting("agent_stats");
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: under its parent it gets no row of its own, unless pinned or marked waiting.
    const nested = new Set(list.flatMap((a) => descendants(all, a.address).map((k) => k.address)));
    const every = list;
    list = list.filter((a) => this.pins.includes(a.address) || a.address in this.waiting || !nested.has(a.address));
    const byPriority = sort.id === "priority", bySpace = sort.id === "grouped", byRecent = sort.id === "recent";
    // Sections in place of space headers: the row then names its space.
    const sectioned = byPriority || byRecent;
    const under = subAgents(every, all);
    const kidsOf = new Map(list.map((a) => [a.address, under(a.address)]));
    // As shown: its own word with its sub-agents'.
    /** @param {Agent} a */
    const own = (a) => ownStatus(a.status, a.address, all);
    /** @param {Agent} a */
    const shownStatus = (a) => treeStatus(own(a), kidsOf.get(a.address) ?? []);
    /** @param {Agent} a */
    const busy = (a) => busyAgents().includes(a.address);
    /**
     * @param {Agent} a
     * @param {number} rank
     */
    const rankWithBackground = (a, rank) => ((rank === RANK.idle || rank === RANK.done) && busy(a) ? BACKGROUND : rank);
    const urgency = new Map(list.map((a) => [a.address, rankWithBackground(a, RANK[shownStatus(a) ?? ""] ?? 0)]));
    /** @param {Agent} a */
    const rankOf = (a) => urgency.get(a.address) ?? 0;
    /**
     * @param {Agent} x
     * @param {Agent} y
     */
    const urgent = (x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq;
    if (byPriority) list = [...list].sort(urgent);
    // Last activity: now while active, else when that activity ended or its own last change of state, whichever is later.
    const activeNow = this.activeOf(every, all);
    this.stampActive(every, activeNow, now);
    /** @param {Agent} a */
    const activeAt = (a) => (activeNow(a) ? now : Math.max(this.since(a), this.changed[a.address]?.active ?? 0));
    const midnight = new Date(now).setHours(0, 0, 0, 0);
    /** @param {Agent} a */
    const recentOf = (a) => (activeNow(a) ? 0 : now - activeAt(a) < 3600000 ? 1 : activeAt(a) >= midnight ? 2 : 3);
    // By section first, so a stamp ahead of this clock (another machine's) cannot split one.
    if (byRecent) list = [...list].sort((x, y) => recentOf(x) - recentOf(y) || activeAt(y) - activeAt(x) || y.seq - x.seq);
    this.prune(all, running(list, all), now);
    // Waiting wins over a pin: a mark set to put the agent out of the way.
    const waits = this.waiting;
    /** @param {Agent} a */
    const parked = (a) => a.address in waits;
    // Counted once per render, published only when it changed.
    /** @type {Stats} */
    const stats = { total: list.length, sections: {}, spaces: [] };
    // By the space's id, as the list groups them: two spaces of one folder often share a name.
    /** @type {Map<string, [string, number]>} */
    const perSpace = new Map();
    for (const a of list) {
      const r = parked(a) ? PARKED : rankOf(a) || RANK.idle;
      stats.sections[r] = (stats.sections[r] ?? 0) + 1;
      perSpace.set(a.space, [a.space_name, (perSpace.get(a.space)?.[1] ?? 0) + 1]);
    }
    stats.spaces = [...perSpace.values()].sort((x, y) => y[1] - x[1]);
    if (JSON.stringify(stats) !== JSON.stringify(shared(STATS))) setShared(STATS, stats);
    const pinned = this.pins.map((p) => list.find((a) => a.address === p)).filter((a) => a !== undefined).filter((a) => !parked(a));
    let rest = list.filter((a) => !this.pins.includes(a.address) && !parked(a));
    // By folder the groups reorder the agents, so the order next and prev walk is taken after them.
    const folderGroups = sort.id === "folder" ? this.byFolder(rest) : null;
    if (folderGroups && innerPriority()) for (const g of folderGroups) g.members.sort(urgent);
    if (folderGroups) rest = folderGroups.flatMap((g) => g.members);
    // By space the groups are neighbours, so the spaces keep their first place and only their agents reorder.
    if (bySpace && innerPriority()) {
      const places = rest.map((a) => a.space);
      rest.sort((x, y) => places.indexOf(x.space) - places.indexOf(y.space) || urgent(x, y));
    }
    const waiting = list.filter(parked);
    list = [...pinned, ...rest, ...waiting];
    // Only while this list shows: the inbox (`inbox`) sets its own.
    /** @type {(n: LayoutNode | undefined) => LayoutNode | undefined} */
    const find = (n) => n?.id === "sidebar-lists" ? n : (n?.children ?? []).map(find).find(Boolean);
    if (find(/** @type {LayoutNode} */ (layout()))?.active !== "inbox") setAgentOrder(list.map((a) => a.address));

    /**
     * @param {Agent} a
     * @param {number} i
     */
    const withKids = (a, i) => {
      const subs = kidTree(all, a.address);
      const r = row(a, i, subs);
      if (!this.isFolded(a.address)) return [r, ...subs.map((s) => this.subRow(t, s, shown))];
      // Folded, a sub-agent that needs the person still shows, hung straight from its parent.
      const stuck = subs.filter((s) => this.kidWord(s.k) === "blocked");
      return [r, ...stuck.map((s, j) => this.subRow(t, { k: s.k, depth: 0, lines: [j === stuck.length - 1 ? "└" : "├"] }, shown))];
    };

    // A button's icon and text brighten together: a hover style reaches the text but not the svg, so it's state,
    // as in the inbox. Inside a hovered row a button's own hover fill doesn't show, so this is the cue.
    /** @type {(id: string) => (on: boolean, cx: Context) => void} */
    const glow = (id) => (on, cx) => {
      if (on) this.hot = id;
      else if (this.hot === id) this.hot = null;
      cx.notify();
    };
    // A lit button lets go as a hovered row does (hover.js).
    /** @type {(id: string) => <E extends import("gpui-kit").Element>(el: E) => E} */
    const unlit = (id) => (el) => el.on_window_mouse_move((e, cx) => { if (!inside(e)) glow(id)(false, cx); });
    /** @param {string} id */
    const lit = (id) => (this.hot === id ? t.foreground : t.dim);
    // As the shipped agents list: a parent's fold arrow, and folded, the count. Dim: the row's status
    // carries any hidden child's urgency.
    /**
     * @param {Agent} a
     * @param {Sub[]} subs
     */
    const fold = (a, subs) => {
      const open = !this.isFolded(a.address), id = `fold-${a.address}`;
      return div()
        .id(id)
        .h(20).min_w(20).flex_none()
        .px(4)
        .gap(3)
        .flex()
        .items_center()
        .justify_center()
        .rounded(4)
        .text_size(11)
        .role("button").accessibility_label(open ? "Collapse sub-agents" : "Expand sub-agents")
        .text_color(lit(id))
        .on_hover(glow(id)).when(this.hot === id, unlit(id))
        // A press on a button inside the row starts no pin drag.
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.toggleFold(a.address, cx);
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(lit(id)))
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row's detail is what the agent is on, as the inbox, tabs and pane headers name it.
    const label = namer();
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    /** @type {Record<string, number>} */
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    /**
     * @param {Agent} a
     * @param {number} i
     * @param {Sub[]} [subs]
     */
    const row = (a, i, subs = []) => {
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : "";
      const st = shownStatus(a);
      const idle = st === "idle" && !a.focused;
      const isPinned = this.pins.includes(a.address);
      // A pinned agent being dragged over this pinned row: a line where it would go, as for spaces and folders.
      const dragging = this.dragPin, aimed = dragging && dragging !== a.address && this.overPin === a.address;
      const down = aimed && this.pins.indexOf(dragging) < this.pins.indexOf(a.address);
      // Shown on hover in the time's slot, as in the shipped list; the status stays.
      const pin = div().id(`pin-${a.address}`).role("button")
        .size(20).flex_none().flex().items_center().justify_center()
        .rounded(4)
        .accessibility_label(isPinned ? "Unpin" : "Pin")
        .on_hover(glow(`pin-${a.address}`)).when(this.hot === `pin-${a.address}`, unlit(`pin-${a.address}`))
        // A press on a button inside the row starts no pin drag.
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          // A press keeps Herdr from reporting the pointer leaving (hover.js).
          this.hovered = this.hot = null;
          this.setPins(isPinned ? this.pins.filter((p) => p !== a.address) : [...this.pins, a.address]);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(14).flex_none().text_color(lit(`pin-${a.address}`)));
      // A row leads with what the agent is on; an automatic tab number says nothing.
      // Without a space header above (priority, folder, recent activity, pinned, waiting) the space follows, dim, and gives way first.
      const full = !bySpace || isPinned || parked(a);
      const name = full ? more ?? (a.space_name || label(a)) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const where = full && more && a.space_name && a.space_name !== more ? a.space_name : "";
      // Its sub-agents' word, when it isn't its own, is marked as theirs.
      const fromKid = st !== own(a);
      // Waiting, the time says how long since it was marked; in Recent activity, past Active now, since it was last active.
      const when = parked(a) ? waits[a.address] : byRecent && !activeNow(a) ? activeAt(a) : this.since(a);
      return h_flex()
        .id(`ag-${a.address}`)
        .relative()
        .w_full().min_w(0)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(8)
        .when(a.focused, (el) => el.bg(t.selected))
        .role("button").accessibility_label(label(a) || a.program?.name || a.address)
        .when(!a.focused, el => el.hover(s => s.bg(t.hover)))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          // Headers and sub-agent rows have no move handler, so leaving a row is what takes its line away.
          if (!on && this.overPin === a.address) this.overPin = null;
          cx.notify();
        })
        .when(this.hovered === a.address, (el) => el.on_window_mouse_move((e, cx) => {
          if (inside(e) || this.hovered !== a.address) return;
          this.hovered = null;
          if (this.overPin === a.address) this.overPin = null;
          cx.notify();
        }))
        .when(dragging === a.address && this.overPin !== a.address, (el) => el.opacity(0.5))
        .when(Boolean(aimed), (el) => el.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(down, (line) => line.bottom(0)).when(!down, (line) => line.top(0))))
        // Pinned rows drag to reorder the Pinned group; any other row is no place to drop one.
        .on_mouse_down("left", (e) => {
          this.press = { at: e.position, moved: false };
          if (!isPinned) return;
          this.dragPin = a.address;
          this.overPin = a.address;
        })
        .on_mouse_move((_e, cx) => {
          const over = isPinned ? a.address : null;
          if (this.dragPin && this.overPin !== over) {
            this.overPin = over;
            cx.notify();
          }
        })
        .on_mouse_up("left", (_e, cx) => {
          const from = this.dragPin;
          this.endPinDrag();
          if (from) this.movePin(from, a.address);
          cx.notify();
        })
        // agent.focus, not pane.focus: in tabs it focuses the pane, and it picks what the agent view shows.
        // A press that moved, as in a drag dropped back on its own row, is no click; the click ends the press,
        //  so a later activation with no press, as from a screen reader, still focuses.
        .on_click(() => {
          const moved = this.press?.moved;
          this.press = null;
          if (!moved) run("agent.focus", { terminal: a.address });
        })
        .on_mouse_down("right", (_e, cx) => {
          // Its pick can move the row without a pointer-leave event, as the pin button's click does.
          this.hovered = this.hot = null;
          cx.notify();
          openOverlay({ mod: "agent-list", kind: "popup", width: 220, height: 76, props: { agentMenu: a.address } });
        })
        .child(h_flex().id(`agent-fold-${a.address}`).size(18).flex_none().items_center().justify_center()
          .when(subs.length > 0, el => el.accessibility_label(this.isFolded(a.address) ? "Expand sub-agents" : "Collapse sub-agents").on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
            cx.stop_propagation();
            this.toggleFold(a.address, cx);
          })).children(pic ? [pic] : []))
        .child(h_flex().flex_1().min_w(0).gap(8).items_center()
          .child(div().min_w(0).truncate().text_color(idle ? t.muted : t.foreground).child(name))
          .when(Boolean(where), el => el.child(div().flex_1().flex_shrink(1000).min_w(0).truncate().text_size(12).text_color(t.dim).child(where))))
        .when(Boolean(machine), el => el.child(div().text_size(11).text_color(t.dim).child(machine)))
        .child(h_flex().id(`controls-${a.address}`).flex_none().items_center().gap(4)
          .when(subs.length > 0, el => el.child(fold(a, subs)))
          .when(Boolean(this.background[a.address]), el => el.child(div().id(`bg-${a.address}`).text_size(11).text_color(t.working).child(this.background[a.address])))
          // The name gives way first, so the row's own name and the steps done stay readable.
          .children((this.workflows[a.address] ?? []).map(([flow, done], index) => h_flex().id(`wf-${a.address}-${index}`).min_w(0).gap(4).text_size(11).text_color(t.working)
            .child(div().min_w(0).max_w(90).truncate().child(flow))
            .child(div().flex_none().child(done))))
          // The time and the pin share one slot at least the pin's width, so hovering moves nothing else.
          .child(this.hovered === a.address ? pin
            : h_flex().id(`when-${a.address}`).min_w(20).flex_none().justify_end().text_size(11).text_color(t.dim).when(Boolean(when), el => el.child(duration(now - when))))
          .child(this.status(t, { status: st }, fromKid ? " (sub-agent)" : "").id(`status-${a.address}`)));
    };

    // Groups in list order: spaces (grouped), folders (byFolder), priority sections or recent-activity
    // sections. Agents of a space are next to each other in agents(), so neighbours make a group;
    // sorted lists keep each section's agents together.
    /** @type {Group[]} */
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    if (folderGroups) groups.push(...folderGroups);
    else for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const recent = byRecent ? RECENT[recentOf(a)] : null;
      const id = byPriority ? `sec-${r}` : recent ? recent.id : `sp-${a.space}`;
      const last = groups.at(-1);
      if (last?.id === id) last.members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : recent ? recent.label : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : recent ? recent.status : null, members: [a] });
    }
    if (waiting.length) groups.push({ id: "waiting", label: "Waiting", status: null, members: waiting });

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    // The first group sits right under the heading, as Spaces' first row does; later ones keep 8px above.
    /**
     * @param {typeof groups[number]} g
     * @param {number} i
     */
    const header = (g, i) => {
      const initial = foldedAtFirst(g.id);
      const open = !this.isFolded(g.id, initial);
      // Waiting sets an agent's own state aside, never a sub-agent's question, which still marks the folded header.
      const top = g.id === "waiting" ? (g.members.some((a) => (kidsOf.get(a.address) ?? []).includes("blocked")) ? "blocked" : null)
        : g.members.map(shownStatus).reduce((m, s) => ((RANK[s ?? ""] ?? 0) > (RANK[m ?? ""] ?? 0) ? s : m), /** @type {string | null | undefined} */ (null));
      return h_flex()
        .id(g.id)
        .px(8)
        .when(i > 0, (el) => el.pt(8))
        .h(i > 0 ? 30 : 22)
        .flex_none()
        .gap(4)
        .items_center()
        .text_size(11)
        .font_medium()
        .on_click((_e, cx) => this.toggleFold(g.id, cx, initial))
        .child(div().min_w(0).truncate().text_color(g.status ? t[g.status] : t.dim).child(g.label))
        .when(sectioned || !open || g.id === "waiting", (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when((!byPriority || g.id === "waiting") && top && top !== "idle", (el) => el.child(this.status(t, { status: top })))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(12).flex_none().text_color(t.dim)));
    };
    const rows = groups.flatMap((g, i) => [header(g, i), ...(this.isFolded(g.id, foldedAtFirst(g.id)) ? [] : g.members.flatMap(withKids))]);

    return v_flex()
      .id("agent-list-root")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .child(
          h_flex()
            .id("agents-heading")
            .pl(16).pr(10)
            .h(31)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(12).font_medium().text_color(t.muted).child("Agents"))
            .child(h_flex().gap(2).items_center()
              // How many agents, and a ring of their sections; a click opens the counts.
              .when(list.length > 0 && this.statsShown !== "hide", (el) => el.child(h_flex()
                .id("ag-stats")
                .h(26).px(6).gap(6).flex_none().items_center().rounded(6)
                .role("button").accessibility_label(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
                .text_size(11.5)
                .text_color(t.dim)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "agent-list", kind: "popup", width: 240, props: { statsMenu: true } }))
                .child(ring(t, stats.sections, 14, 2.5))
                .child(String(list.length))))
              .child(
                div()
                  .id("ag-sort")
                  .size(26).flex_none().flex().items_center().justify_center().rounded(6)
                  .role("button").accessibility_label("Sort agents")
                  .text_size(11)
                  .text_color(t.dim)
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click(() => openOverlay({ mod: "agent-list", kind: "popup", width: 200, height: 175, props: { sortMenu: true } }))
                  .child(svg(iconOf(sort)).size(14)),
              )),
      )
      .when(list.length === 0, (el) =>
        el.child(div().px(16).text_size(12).text_color(t.dim).child("No agents yet.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(8).overflow_y_scroll()
        // Released anywhere but on a pinned row: the drag ends where it started.
        .on_mouse_up("left", (_e, cx) => {
          if (!this.dragPin) return;
          this.endPinDrag();
          cx.notify();
        })
        // A release outside the list reaches no handler here, so the next move without the button ends the drag,
        //  as Herdr's own tab strip does.
        .on_window_mouse_move((e, cx) => {
          const press = this.press;
          // A move without the button means a press released off its row is over.
          if (e.pressed_button !== "left") this.press = null;
          else if (press && !press.moved && e.position && press.at) press.moved = Math.hypot(e.position.x - press.at.x, e.position.y - press.at.y) > 6;
          if (!this.dragPin || e.pressed_button === "left") return;

          this.endPinDrag();
          cx.notify();
        })
        // A press anywhere else ends a drag whose release fell outside, before any move could.
        .on_mouse_down_out((_e, cx) => {
          if (!this.dragPin) return;
          this.endPinDrag();
          cx.notify();
        })
        .children(rows));
  }
}
