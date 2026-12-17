// The sidebar's footer, one row of two buttons: Settings, opening Herdr's own settings window, with a dot while a Herdr update is ready to
//  install, as `t3-chrome`'s footer drew it; and Mod settings, opening the mods' Settings dialog.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openOverlay, run, updates } from "herdr";

export const openSettings = () => openOverlay({ mod: "folders", kind: "dialog", width: 700, height: 0.7, props: { settings: true } });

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
    .child(button("settings-mods", "layers", "Mod settings", openSettings));
}
