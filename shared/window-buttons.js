// Minimize, Maximize and Close, drawn by the mod at the window's right edge when Herdr asks the mods to draw them.

import { div, svg } from "gpui-kit";
import { run } from "herdr";

/**
 * @param {Record<string, import("gpui-kit").Color>} t
 * @param {NonNullable<ReturnType<typeof import("herdr").window>>} win
 * @returns {import("gpui-kit").NativeElement[]}
 */
export function windowButtons(t, win) {
  /** @param {string} id @param {string | import("gpui-kit").NativeElement} label @param {string} action */
  const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run(action)).child(label);
  const windows = win.platform === "windows";
  return [
    button("minimize", windows ? svg("mods/tab-bar/win-min.svg").size(16) : "−", "window.minimize"),
    button("maximize", windows ? svg(`mods/tab-bar/${win.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", "window.maximize"),
    button("close-window", windows ? svg("mods/tab-bar/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), "window.close"),
  ];
}

// The width the buttons take: three 26px buttons, 4px apart and 4px after what is left of them.
export const WINDOW_BUTTONS_PX = 3 * 26 + 3 * 4;
