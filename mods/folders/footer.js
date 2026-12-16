// The sidebar's footer: the one Settings row, opening the mods' Settings dialog, with a dot while a Herdr update is
//  ready to install, as `t3-chrome`'s footer drew it.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay, updates } from "herdr";

export const openSettings = () => openOverlay({ mod: "folders", kind: "dialog", width: 780, height: 0.8, props: { settings: true } });

/** @param {import("./types.js").Theme} t */
export function footerView(t) {
  return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).pt(4).pb(6).text_size(13)
    .child(h_flex().id("settings-open").relative().h(30).px(8).gap(8).items_center().rounded(8)
      .role("button").accessibility_label("Settings")
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(openSettings)
      .child(h_flex().size(18).flex_none().items_center().justify_center().child(svg("mods/workspace-chrome/settings.svg").size(16)))
      .child(div().flex_1().min_w(0).truncate().child("Settings"))
      .when(Boolean(updates().app.ready), (el) => el.child(div().size(6).rounded_full().bg(t.accent))));
}
