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

// A theme color at a share of its own opacity.
/**
 * `color` (`#rgb`, `#rrggbb` or `#rrggbbaa`, as Herdr's themes write them) at `share`, two hex digits as the layout writes its
 * shares ("12" is 7%). An 8-digit color's own alpha is scaled, not followed by two more digits: the host reads 3, 6 or 8
 * (gpui-kit's as_color), so `#abcdef80` + "12" would be refused. Anything else comes back as it was.
 * @param {string} color @param {string} share @returns {`#${string}`}
 */
export function alpha(color, share) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color ?? "");
  if (!m) return /** @type {`#${string}`} */ (color);
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const own = hex.length === 8 ? parseInt(hex.slice(6), 16) : 255;
  return `#${hex.slice(0, 6)}${Math.round(own * parseInt(share, 16) / 255).toString(16).padStart(2, "0")}`;
}
