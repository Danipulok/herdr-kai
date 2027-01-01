// The bar above the work area: the active space's tabs with each one's most urgent agent, or, in the agent view, the
//  agent shown; then the view switch, a new tab button and, where Herdr draws no title bar, the window buttons.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, agents, terminals, focused, run, openOverlay, theme, window, layout, settings, nextCommand } from "herdr";
import { namer } from "./name.js";
import { ownStatus, subAgents, treeStatus } from "./tree.js";
import { animatePrivacy, mask } from "./privacy.js";
import { windowButtons } from "./window-buttons.js";

/** @typedef {{ id?: string, active?: string, hidden?: boolean, size?: { px?: number }, traffic_lights?: number[], children?: LayoutNode[] }} LayoutNode */
// Herdr's `theme()` names every color as a plain string; each one is a `#rrggbb` or `#rrggbbaa` value.
/** @typedef {Record<string, import("gpui-kit").Color>} Theme */
/** @typedef {"blocked" | "working" | "done"} Shown */
/** @typedef {(a: import("herdr").AgentInfo) => string | null | undefined} StatusOf */
/** @typedef {(_e: unknown, cx: import("gpui-kit").Context) => void} Stop */

/**
 * @param {LayoutNode | undefined} node
 * @param {string} id
 * @returns {LayoutNode | null}
 */
function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const root = () => /** @type {LayoutNode | undefined} */ (layout());

// With the inbox showing, an agent settled there isn't news: its done is left out.
// One that works or gets stuck is unsettled there, so only done needs leaving out.
function awake() {
  if (find(root(), "sidebar-lists")?.active !== "inbox") return agents();
  const put = new Set(terminals().filter((k) => k.labels?.settled).map((k) => k.address));
  return agents().filter((a) => !put.has(a.address));
}

// "Needs you", drawn as the agents list and pane headers draw it.
/** @param {Theme} t */
const blockedMark = (t) => div().size(14).flex_none().rounded(4).bg(/** @type {import("gpui-kit").Color} */ (t.blocked + "26")).text_size(11).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
/**
 * @param {Theme} t
 * @param {string} s
 */
const mark = (t, s) => s === "working" ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
  : s === "blocked" ? blockedMark(t)
  : div().size(7).flex_none().rounded_full().bg(t.done);

// The work area is a stack in the layout: the active tab ("main"), or one agent full size ("agent").
const agentView = () => find(root(), "view")?.active === "agent";
const switchView = () => run("layout.select", { stack: "view", child: agentView() ? "main" : "agent" });

/** @param {import("herdr").Program} p */
const programIcon = (p) => p.tint ? svg(/** @type {string} */ (p.icon)).size(14) : image(/** @type {string} */ (p.icon)).size(14);

export default class TabBar extends View {
  /**
   * @param {unknown} _props
   * @param {import("gpui-kit").Context} cx
   */
  init(_props, cx) {
    /** @type {number | null} */
    this.pressed = null;
    /** @type {Set<string> | null} */
    this.known = null;
    /** @type {string | null} */
    this.lastPane = null;
    // `tab-bar.view` (cmd-shift-a in keys.json) switches between the tabs and the agent view.
    cx.spawn(async (/** @type {import("gpui-kit").Context} */ cx) => {
      for (;;) {
        if (await nextCommand() === "view" && find(root(), "view")) switchView();
        cx.notify();
      }
    });
  }

  // With the sidebar hidden, its toggle also says how the agents are doing, with the sidebar's own marks.
  // Idle agents aren't counted: nothing to look at.
  /**
   * @param {Theme} t
   * @param {Stop} stop
   * @param {import("herdr").AgentInfo[]} live
   * @param {StatusOf} st
   */
  sidebarToggle(t, stop, live, st) {
    /** @type {Shown[]} */
    const shown = ["blocked", "working", "done"];
    const counts = shown.map((s) => /** @type {[Shown, number]} */ ([s, live.filter((a) => st(a) === s).length])).filter(([, n]) => n > 0);
    const words = { blocked: "need you", working: "working", done: "done" };
    const summary = counts.map(([s, n]) => `${n} ${words[s]}`).join(" · ");
    return h_flex().id("sidebar-toggle").h(26).px(6).gap(8).flex_none().items_center().rounded(6)
      .text_size(12).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .role("button").accessibility_label(summary ? `Show sidebar, ${summary}` : "Show sidebar")
      .on_mouse_down("left", stop).on_click(() => run("layout.toggle", { id: "sidebar" }))
      .child(svg("mods/workspace-chrome/sidebar.svg").size(14).flex_none())
      .children(counts.map(([s, n]) => h_flex().id(`agents-${s}`).gap(4).items_center().child(mark(t, s)).child(div().text_color(t.muted).child(String(n)))));
  }

  // In the agent view tabs mean nothing: the bar names the agent shown instead.
  /**
   * @param {Theme} t
   * @param {ReturnType<typeof namer>} title
   * @param {import("herdr").AgentInfo[]} live
   * @param {StatusOf} st
   */
  agentBar(t, title, live, st) {
    const shown = focused()?.agent;
    const a = agents().find((x) => x.address === shown);
    if (!a) return div().id("agent-bar").flex_1().px(8).text_size(13).text_color(t.dim).child("No agent");
    const p = a.program;
    const s = st(a) ?? "";
    const news = s !== "done" || live.some((x) => x.address === a.address);
    return h_flex().id("agent-bar").flex_1().min_w(0).h(28).px(8).gap(8).items_center().text_size(13)
      .when(Boolean(p?.icon), (el) => el.child(p.tint ? programIcon(p).text_color(t.muted) : programIcon(p)))
      .child(div().flex_none().max_w(320).truncate().text_color(t.foreground).child(mask(title(a))))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(mask(a.space_name) ?? ""))
      .when(["working", "blocked", "done"].includes(s) && news, (el) => el.child(mark(t, s)));
  }

  /** @param {import("gpui-kit").Context} cx */
  render(cx) {
    // The names scramble frame by frame while privacy mode turns on or off, in place.
    animatePrivacy(this, cx);
    const t = /** @type {Theme} */ (theme());
    const space = spaces().find((p) => p.active);
    const shown = space?.tabs ?? [];
    const live = awake();
    // Each agent with its sub-agents (tree.js).
    const every = agents(), all = terminals(), under = subAgents(every, all);
    /** @type {StatusOf} */
    const st = (a) => treeStatus(ownStatus(a.status, a.address, all), under(a.address));
    const ps = panes(), title = namer();
    // The agent view keeps the keyboard on its agent, so a split or new tab would land unseen.
    // A new shell or mod pane in this space brings the tabs back, focused; a new agent's (often an agent
    // spawning one) doesn't take the view, the lists show it. Focus moved by keys follows the same split.
    const f = focused();
    const known = this.known;
    const fresh = known ? ps.filter((p) => !known.has(p.pane)) : [];
    this.known = new Set(ps.map((p) => p.pane));
    /** @param {import("herdr").PaneInfo} p */
    const isAgent = (p) => p.status != null || Boolean(p.program?.agent);
    const here = new Set(spaces().find((s) => s.id === f?.space)?.tabs.map((c) => c.id) ?? []);
    const moved = f?.pane && this.lastPane && f.pane !== this.lastPane ? ps.find((p) => p.pane === f.pane) : null;
    if (f?.pane) this.lastPane = f.pane;
    if (agentView()) {
      const plain = fresh.find((p) => here.has(p.tab) && !isAgent(p)) ?? (moved && !isAgent(moved) ? moved : null);
      if (plain) {
        run("layout.select", { stack: "view", child: "main" });
        run("pane.focus", { pane: plain.pane });
      } else if (moved && f?.agent !== moved.terminal) run("agent.focus", { terminal: moved.terminal });
    }
    /** @type {Stop} */
    const stop = (_e, cx) => cx.stop_propagation();
    /**
     * @param {string} id
     * @param {import("gpui-kit").Element | string} label
     * @param {() => void} action
     */
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    /**
     * @param {import("herdr").TabInfo} c
     * @param {number} i
     */
    const item = (c, i) => {
      // A tab nobody named reads as its lead pane: the agent in it, else the focused one.
      const mine = ps.filter((p) => p.tab === c.id);
      const lead = mine.find((p) => p.status != null) ?? mine.find((p) => p.focused) ?? mine[0];
      const program = lead?.program;
      const name = mask(c.named ? c.name : lead ? title(lead) : "Terminal");
      // The tab's most urgent agent, ranked as the app ranks tabs; a done one only while it's still news.
      const words = every.filter((a) => a.tab === c.id).map(st);
      const status = words.includes("blocked") ? "blocked"
        : live.some((a) => a.tab === c.id && st(a) === "done") ? "done"
        : words.includes("working") ? "working" : null;
      return h_flex().id(`tab-${c.id}`).h(28).px(8).gap(8).rounded(6).items_center().flex_none().text_size(13)
        .bg(c.active ? t.selected : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .when(!c.active, (el) => el.hover((s) => s.bg(t.hover)))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: shown.findIndex((x) => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space?.id } } }); })
        .when(Boolean(program?.icon), (el) => el.child(program && program.tint ? programIcon(program).text_color(t.muted) : programIcon(/** @type {import("herdr").Program} */ (program))))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(status != null, (el) => el.child(mark(t, /** @type {string} */ (status))))
        .when(c.active, (el) => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const tree = root(), sidebar = find(tree, "sidebar"), w = window();
    // The privacy eye's block right of this one, unless hidden.
    const eyeBlock = find(tree, "privacy"), eye = Boolean(eyeBlock && !eyeBlock.hidden);
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && tree?.traffic_lights
      ? Math.max(8, (tree.traffic_lights[0] + 64) / Number(settings().zoom) - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 8;
    // The privacy eye's block right of this one goes on as one more button: 4px apart, as these are.
    return h_flex().size_full().min_w(0).px(8).pl(lightsPadding).when(eye, (el) => el.pr(4)).gap(4).items_center().bg(t.chrome)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel((e) => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? (agentView() ? "agent.prev" : "tab.prev") : (agentView() ? "agent.next" : "tab.next")); })
      .when(Boolean(sidebar?.hidden), (el) => el.child(this.sidebarToggle(t, stop, live, st)))
      .child(agentView() ? this.agentBar(t, title, live, st)
        : h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(4).overflow_x_scroll().children(shown.map(item)))
      .when(Boolean(find(tree, "view")), (el) => el.child(button("view-toggle", svg(`mods/workspace-chrome/${agentView() ? "layers" : "square"}.svg`).size(14), switchView)
        .role("button").accessibility_label(agentView() ? "Show tabs" : "Show one agent")))
      .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(14), () => run("tab.new")))
      // With the privacy eye right of this block, its mod draws the window buttons after the eye, so Close keeps the corner.
      .when(Boolean(w?.buttons) && !eye, (el) => el.children(windowButtons(t, /** @type {NonNullable<ReturnType<typeof window>>} */ (w))));
  }
}
