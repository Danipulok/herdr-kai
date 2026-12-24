// The bar above the sidebar: room for the macOS window buttons, a place to drag the window, and two buttons at its
//  right edge, one switching the sidebar between the lists and the inbox, one hiding the sidebar.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, layout, nextCommand } from "herdr";

/** @typedef {{ id?: string, active?: string, children?: LayoutNode[] }} LayoutNode */
// Herdr's `theme()` names every color as a plain string; each one is a `#rrggbb` or `#rrggbbaa` value.
/** @typedef {Record<string, import("gpui-kit").Color>} Theme */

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

// The sidebar shows either the lists (spaces and agents) or the inbox: a stack in the layout.
const inboxShown = () => find(/** @type {LayoutNode} */ (layout()), "sidebar-lists")?.active === "inbox";
const switchSidebar = () => run("layout.select", { stack: "sidebar-lists", child: inboxShown() ? "lists" : "inbox" });

export default class SidebarHead extends View {
  /**
   * @param {unknown} _props
   * @param {import("gpui-kit").Context} cx
   */
  init(_props, cx) {
    cx.spawn(async (/** @type {import("gpui-kit").Context} */ cx) => {
      for (;;) {
        if (await nextCommand() === "sidebar") switchSidebar();
        cx.notify();
      }
    });
  }

  render() {
    const t = /** @type {Theme} */ (theme());
    const inbox = inboxShown();
    return h_flex().id("brand").size_full().bg(t.chrome).pr(10).gap(2).items_center().justify_end()
      .child(div().id("sidebar-mode").size(26).flex_none().flex().items_center().justify_center().rounded(6)
        .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .role("button").accessibility_label(inbox ? "Show lists" : "Show inbox")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(switchSidebar)
        .child(svg(`mods/workspace-chrome/${inbox ? "layers" : "circle-check"}.svg`).size(14)))
      .child(div().id("sidebar-toggle").size(26).flex_none().flex().items_center().justify_center().rounded(6)
        .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .role("button").accessibility_label("Hide sidebar")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => run("layout.toggle", { id: "sidebar" }))
        .child(svg("mods/workspace-chrome/sidebar.svg").size(14)));
  }
}
