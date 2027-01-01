// The sidebar's footer, one row of two buttons: Settings, opening Herdr's own settings window, with a dot while a Herdr update is ready to
//  install; and Mod settings, opening the mods' Settings dialog. It also makes a new space while the inbox hides the Spaces list.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { nextCommand, openOverlay, run, updates } from "herdr";
import { CHECKOUTS, folders, layout, panes, shared, spaces } from "./store.js";
import { adoptNew, folderOf, newSpaceIn } from "./rules.js";

/** @typedef {{ id?: string, active?: string, children?: LayoutNode[] }} LayoutNode */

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

// Herdr hands `folders.new` only to the copies of this mod on screen, and with the inbox shown the Spaces list is not one,
//  so the footer, always shown under both, makes the space in the front space's folder then, worked out at the press as
//  the list does: a worktree's is its checkout's, the checkout being the one the list orders it under.
/** @param {import("gpui-kit").AsyncContext} cx */
export function newSpaceWhileInbox(cx) {
  cx.spawn(async () => {
    for (;;) {
      const c = String(await nextCommand()).split(".").pop();
      if (c !== "new" || find(/** @type {LayoutNode} */ (layout()), "sidebar-lists")?.active !== "inbox") continue;
      adoptNew(spaces(), Date.now());
      const front = spaces().find((w) => w.active), machine = front?.machine ?? null;
      const checkout = /** @type {Record<string, string> | null} */ (shared(CHECKOUTS))?.[front?.id ?? ""];
      const home = spaces().find((w) => w.id === checkout) ?? front;
      newSpaceIn(machine, home ? folderOf(home, folders(machine), panes()) : null);
    }
  });
}

/** @param {import("./types.js").Theme} t */
export function footerView(t) {
  /**
   * @param {string} id
   * @param {string} icon
   * @param {string} label
   * @param {() => void} action
   */
  const button = (id, icon, label, action) => h_flex().id(id).relative().flex_1().min_w(0).h(30).px(8).gap(8).items_center().rounded(8)
    .role("button").accessibility_label(label)
    .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click(action)
    .child(h_flex().size(18).flex_none().items_center().justify_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(16)))
    .child(div().flex_1().min_w(0).truncate().child(label));

  return h_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).pt(4).pb(6).gap(4).text_size(13)
    .child(button("settings-open", "settings", "Settings", () => run("app.settings"))
      .when(Boolean(updates().app.ready), (el) => el.child(div().size(6).rounded_full().bg(t.accent))))
    .child(button("settings-mods", "layers", "Mod settings", () => openOverlay({ mod: "folders", kind: "dialog", width: 700, height: 0.7, props: { settings: true } })));
}
