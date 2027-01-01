// The state colours a person set in Mod settings, laid over the theme's. The folders mod reads them from the
//  settings file and shares them under `STATE_COLORS`, so each mod that paints a state follows without a file of its own.

import { shared } from "herdr";

export const STATE_COLORS = "state.colors";

// The theme colour each Colors setting (`color_<state>`) paints.
export const STATE_SLOTS = { working: "working", waiting: "blocked", done: "done", idle: "idle", background: "background_work" };

/** @typedef {Record<string, import("gpui-kit").Color>} Theme */

// `t` with `working`, `blocked`, `done` and `idle` as set, and `background_work`, the colour of an agent's background
//  count, which follows `working` unless set. A stored value is `theme`, a theme colour's name or a `#rrggbb`. `base` names
//  the colour a slot left at `theme` takes where a mod paints it with another than the theme's own.
/**
 * @param {Theme} t
 * @param {Theme} [base]
 * @returns {Theme}
 */
export function stateTheme(t, base = {}) {
  const own = /** @type {Record<string, string>} */ (shared(STATE_COLORS) ?? {});
  /**
   * @param {string} key
   * @param {import("gpui-kit").Color} fallback
   * @returns {import("gpui-kit").Color}
   */
  const pick = (key, fallback) => {
    const value = own[key];
    if (!value || value === "theme") return fallback;
    return value.startsWith("#") ? /** @type {import("gpui-kit").Color} */ (value) : t[value] ?? fallback;
  };
  const working = pick("working", t.working);
  return { ...t, ...Object.fromEntries(Object.entries(STATE_SLOTS).map(([state, slot]) => [slot, pick(state, base[slot] ?? t[slot] ?? working)])) };
}
