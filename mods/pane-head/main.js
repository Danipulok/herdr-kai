// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "pane-head" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, terminals, agents, props, run, theme, home, layout } from "herdr";
import { namer } from "./name.js";
import { ownStatus, subAgents, treeStatus } from "./tree.js";
import { inside } from "./hover.js";
import { animatePrivacy, mask } from "./privacy.js";

/** @typedef {{ id?: string, active?: string, children?: LayoutNode[] }} LayoutNode */
// Herdr's `theme()` names every color as a plain string; each one is a `#rrggbb` or `#rrggbbaa` value.
/** @typedef {Record<string, import("gpui-kit").Color>} Theme */

/**
 * @param {import("herdr").Program | undefined} p
 * @param {number} size
 * @param {import("gpui-kit").Color} color
 */
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

/** @param {string | null} cwd */
function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

/**
 * @param {LayoutNode | undefined} node
 * @returns {LayoutNode | undefined}
 */
const sidebarLists = (node) => node?.id === "sidebar-lists" ? node : (node?.children ?? []).map(sidebarLists).find(Boolean);

// Settled in the inbox isn't news, so its done dot goes, as in the tabs.
/** @param {import("herdr").PaneInfo} p */
function settled(p) {
  return sidebarLists(/** @type {LayoutNode} */ (layout()))?.active === "inbox" && Boolean(terminals().find((k) => k.address === p.terminal)?.labels?.settled);
}

export default class PaneHead extends View {
  init() {
    this.hovered = false;
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  /**
   * @param {Theme} t
   * @param {string} id
   * @param {string} icon
   * @param {string} label
   * @param {() => void} action
   */
  button(t, id, icon, label, action) {
    return div()
      .id(id)
      .size(26).flex_none().flex().items_center().justify_center()
      .rounded(6)
      .text_color(t.muted)
      .role("button").accessibility_label(label)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        action();
      })
      .child(svg(icon).size(14));
  }

  /** @param {import("gpui-kit").Context} cx */
  render(cx) {
    // The name and the folder scramble frame by frame while privacy mode turns on or off.
    animatePrivacy(this, cx);
    const t = /** @type {Theme} */ (theme());
    const p = this.me();
    if (!p) return div();
    const name = mask(namer()(p));
    const pic = icon(p.program, 14, t.muted);
    // Its agent with the sub-agents it started (tree.js).
    const all = terminals();
    const address = p.terminal ?? "";
    const st = treeStatus(ownStatus(p.status, address, all), subAgents(agents(), all)(address));
    const pane = p.pane;
    // The rounded frame paints the background; rectangular child fills would cover its corners.
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(8)
      .gap(8)
      .items_center()
      .text_size(13)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .when(this.hovered, (el) => el.on_window_mouse_move((e, cx) => {
        if (inside(e)) return;
        this.hovered = false;
        cx.notify();
      }))
      .on_click(() => run("pane.focus", { pane }))
      .when(pic != null, (el) => el.child(/** @type {import("gpui-kit").Element} */ (pic)))
      .child(div().flex_none().truncate().max_w(260).text_size(13).font_medium().text_color(p.focused ? t.foreground : t.muted).child(name))
      .child(div().flex_1().truncate().text_color(t.dim).child(mask(folder(p.cwd))))
      .when(st === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      // The same marks as the agents list and tabs.
      .when(st === "blocked", (el) => el.child(div().size(14).flex_none().rounded(4).bg(/** @type {import("gpui-kit").Color} */ (t.blocked + "26")).text_size(11).font_bold().text_color(t.blocked).flex().items_center().justify_center().accessibility_label("Needs you").child("!")))
      .when(st === "done" && !settled(p), (el) => el.child(div().size(7).flex_none().rounded_full().bg(t.done)))
      .when(this.hovered, (el) => el.child(h_flex().flex_none().gap(4).items_center()
        .child(this.button(t, `ph-r-${pane}`, "mods/pane-head/split-right.svg", "Split right", () => run("pane.split", { direction: "right", pane })))
        .child(this.button(t, `ph-d-${pane}`, "mods/pane-head/split-down.svg", "Split down", () => run("pane.split", { direction: "down", pane })))
        .child(this.button(t, `ph-z-${pane}`, `mods/pane-head/${p.zoomed ? "unzoom" : "zoom"}.svg`, p.zoomed ? "Unzoom pane" : "Zoom pane", () => run("pane.zoom", { pane })))
        .child(this.button(t, `ph-x-${pane}`, "mods/pane-head/close.svg", "Close pane", () => run("pane.close", { pane })))));
  }
}
