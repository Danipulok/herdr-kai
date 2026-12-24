// Agents in grouped or priority views; a parent reads with its sub-agents (tree.js).

import { View, div, image, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, spaces, focused, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, layout, hc } from "herdr";
import { FinishAlerts } from "./finish.js";
import { providerOf } from "./providers/index.js";
import { namer } from "./name.js";
import { descendants, kidStatus, kidTree, ownStatus, subAgents, treeStatus } from "./tree.js";
import { BUSY, busyAgents, recordFailures, setting } from "./handoff.js";
import { alpha } from "./color.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {Record<string, import("gpui-kit").Color>} Theme */
/** @typedef {import("herdr").AgentInfo} Agent */
/** @typedef {import("./tree.js").Terminal} Terminal */
/** @typedef {ReturnType<typeof kidTree>[number]} Sub */
/** @typedef {{ id?: string, active?: string, children?: LayoutNode[] }} LayoutNode */

/** @type {Record<string, number>} */
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
// Off the whole numbers, so each stored `sec-<rank>` fold stays on its section.
const BACKGROUND = 1.5;
/** @type {Record<number, string>} */
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", [BACKGROUND]: "Background", 1: "Idle" };
/** @type {Record<number, string>} */
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working", [BACKGROUND]: "working" };
// The heading's ring and its popup count agents by the same sections, in this order; the list publishes the
// counts as the shared state `agents.stats` ({ total, sections: { rank: n }, spaces: [[name, n]] }) for the popup.
const STATS = "agents.stats";
/** @typedef {{ total: number, sections: Record<number, number>, spaces: [string, number][] }} Stats */
const RING = [4, 3, 2, BACKGROUND, 1];
const MIN_ARC = 36;
// The stats popup lists this many spaces, the busiest first, and folds the rest into one row.
const SPACES_SHOWN = 8;
// Background shares Working's color in the list, where the section names tell them apart; in the ring, which has no
//  names, it is Working's color at half strength.
/**
 * @param {Theme} t
 * @param {number} rank
 */
const ringColor = (t, rank) => {
  if (rank === 1) return t.idle ?? t.dim;
  if (rank === BACKGROUND) return alpha(t.working, "80");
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
  // Each section takes `MIN_ARC` first and shares the rest by count, so one agent that needs you stays a visible arc
  //  among twenty working ones.
  const spare = 360 - MIN_ARC * shown.length;
  let at = 0;
  return box.children(shown.map((r) => {
    const sweep = MIN_ARC + (spare * sections[r]) / total, from = at + gap / 2, to = at + sweep - gap / 2;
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
    if (props()?.sortMenu || props()?.statsMenu) return;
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
    /** @type {Record<string, boolean>} */
    this.folded = readLocal("folded", {});
    // Each agent's last state and when it changed (ms), kept across restarts.
    /** @type {Record<string, { s: string | null, at: number }>} */
    this.changed = readLocal("changed", {});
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
      if (JSON.stringify(busy) !== JSON.stringify(busyAgents())) setShared(BUSY, busy);
      if (JSON.stringify([found, running]) === JSON.stringify([this.background, this.workflows])) return;

      this.background = found;
      this.workflows = running;
      cx.notify();
    });
  }

  // Shared with the inbox (t3-inbox): one set of pins.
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
  /**
   * @param {Agent[]} list
   * @param {number} now
   */
  track(list, now) {
    let dirty = false;
    // As the tab has it: a list that is not drawn (its sidebar hidden) would take the time it came back.
    const changedAt = new Map(spaces().flatMap((s) => s.tabs ?? []).map((c) => [c.id, c.changed_at]));
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: changedAt.get(a.tab) ?? now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  /** @param {string[]} pins */
  setPins(pins) {
    setShared("agents.pins", pins);
  }

  // Drops pins and fold choices of agents that ended. Only for machines the list has heard from:
  // right after a start, or while a machine connects, its agents aren't listed yet.
  /** @param {Terminal[]} all */
  prune(all) {
    /** @param {string} addr */
    const machine = (addr) => (addr.includes("/") ? addr.split("/")[0] : "");
    const heard = new Set(all.map((k) => machine(k.address)));
    const live = new Set(all.filter((k) => k.state === "live").map((k) => k.address));
    const kept = this.pins.filter((p) => !heard.has(machine(p)) || live.has(p));
    if (kept.length !== this.pins.length) this.setPins(kept);
    // Group headers (sp-…, sec-…, pinned) fold under the same store; only agents' entries end.
    const ended = Object.keys(this.folded).filter((k) => !/^(sp-|sec-|pinned$)/.test(k) && heard.has(machine(k)) && !live.has(k));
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
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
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
    const sort = sortOf();
    this.statsShown = setting("agent_stats");
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: under its parent it gets no row of its own, unless pinned.
    const nested = new Set(list.flatMap((a) => descendants(all, a.address).map((k) => k.address)));
    const every = list;
    list = list.filter((a) => this.pins.includes(a.address) || !nested.has(a.address));
    const byPriority = sort.id === "priority";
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
    // Counted once per render, published only when it changed.
    /** @type {Stats} */
    const stats = { total: list.length, sections: {}, spaces: [] };
    // By the space's id, as the list groups them: two spaces of one folder often share a name.
    /** @type {Map<string, [string, number]>} */
    const perSpace = new Map();
    for (const a of list) {
      const r = rankOf(a) || RANK.idle;
      stats.sections[r] = (stats.sections[r] ?? 0) + 1;
      perSpace.set(a.space, [a.space_name, (perSpace.get(a.space)?.[1] ?? 0) + 1]);
    }
    stats.spaces = [...perSpace.values()].sort((x, y) => y[1] - x[1]);
    if (JSON.stringify(stats) !== JSON.stringify(shared(STATS))) setShared(STATS, stats);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    this.prune(all);
    const pinned = this.pins.map((p) => list.find((a) => a.address === p)).filter((a) => a !== undefined);
    const rest = list.filter((a) => !this.pins.includes(a.address));
    list = [...pinned, ...rest];
    // Only while this list shows: the inbox (t3-inbox) sets its own.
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
        .on_hover(glow(id))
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
      // Shown on hover in the time's slot, as in the shipped list; the status stays.
      const pin = div().id(`pin-${a.address}`).role("button")
        .size(20).flex_none().flex().items_center().justify_center()
        .rounded(4)
        .accessibility_label(isPinned ? "Unpin" : "Pin")
        .on_hover(glow(`pin-${a.address}`))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          // Reordering can move the row without a pointer-leave event.
          this.hovered = this.hot = null;
          this.setPins(isPinned ? this.pins.filter((p) => p !== a.address) : [...this.pins, a.address]);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(14).flex_none().text_color(lit(`pin-${a.address}`)));
      // A row leads with what the agent is on; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the space follows, dim, and gives way first.
      const full = byPriority || isPinned;
      const name = full ? more ?? (a.space_name || label(a)) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const where = full && more && a.space_name && a.space_name !== more ? a.space_name : "";
      // Its sub-agents' word, when it isn't its own, is marked as theirs.
      const fromKid = st !== own(a);
      const when = this.since(a);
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
          cx.notify();
        })
        // agent.focus, not pane.focus: in tabs it focuses the pane, and it picks what the agent view shows.
        .on_click(() => run("agent.focus", { terminal: a.address }))
        .child(h_flex().id(`agent-fold-${a.address}`).size(18).flex_none().items_center().justify_center()
          .when(subs.length > 0, el => el.accessibility_label(this.isFolded(a.address) ? "Expand sub-agents" : "Collapse sub-agents").on_click((_e, cx) => {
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

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    /** @type {{ id: string, label: string, status: string | null, members: Agent[] }[]} */
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      const last = groups.at(-1);
      if (last?.id === id) last.members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    // The first group sits right under the heading, as Spaces' first row does; later ones keep 8px above.
    /**
     * @param {typeof groups[number]} g
     * @param {number} i
     */
    const header = (g, i) => {
      const initial = g.id === "sec-1";
      const open = !this.isFolded(g.id, initial);
      const top = g.members.map(shownStatus).reduce((m, s) => ((RANK[s ?? ""] ?? 0) > (RANK[m ?? ""] ?? 0) ? s : m), /** @type {string | null | undefined} */ (null));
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
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top })))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(12).flex_none().text_color(t.dim)));
    };
    const rows = groups.flatMap((g, i) => [header(g, i), ...(this.isFolded(g.id, g.id === "sec-1") ? [] : g.members.flatMap(withKids))]);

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
                  .on_click(() => openOverlay({ mod: "agent-list", kind: "popup", width: 200, height: 76, props: { sortMenu: true } }))
                  .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
              )),
      )
      .when(list.length === 0, (el) =>
        el.child(div().px(16).text_size(12).text_color(t.dim).child("No agents yet.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(8).overflow_y_scroll().children(rows));
  }
}
