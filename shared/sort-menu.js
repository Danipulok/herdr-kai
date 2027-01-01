// The popup a list's sort button opens: a row per sort with its icon and name, the one in use on the selected colour
//  with a check mark. A click picks it and closes the popup.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

/** @typedef {{ id: string, label: string, icon: string }} Sort */

// How tall the popup is for `n` sorts: 30px rows inside 4px of padding, and the overlay's frame.
/** @param {number} n */
export const sortMenuHeight = (n) => n * 30 + 16;

/**
 * @param {Record<string, import("gpui-kit").Color>} t
 * @param {Sort[]} sorts
 * @param {string} on the id of the sort in use
 * @param {(id: string) => void} pick
 */
export function sortMenu(t, sorts, on, pick) {
  return v_flex()
    .w_full()
    .p(4)
    .bg(t.popover)
    .text_size(13)
    .children(sorts.map((s) => h_flex()
      .id(`sort-${s.id}`)
      .h(30)
      .px(8)
      .gap(8)
      .rounded(8)
      .items_center()
      .text_color(t.foreground)
      .when(s.id === on, (el) => el.bg(t.selected))
      .when(s.id !== on, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click(() => pick(s.id))
      .child(svg(s.icon).size(14).flex_none().text_color(t.muted))
      .child(div().flex_1().child(s.label))
      .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
}
