// Privacy: an eye beside the tab bar that hides names in the other mods, for a screen others can see (a coworking
//  space, a call, a talk). Click: names turn into dots, statuses stay. Hold it: names show while held. The shared
//  state `privacy` ({ on, at, peek }) carries it; every mod drawing names masks through `privacy.js`, copied in
//  from `shared/`. `privacy.toggle` (cmd-shift-h in keys.json) flips it from the keyboard.
//
// The terminal shows what it shows, so while on, the stack holding the layout's `privacy-cover` block shows that block
//  (this mod with `cover`: what is hidden, and the agents' statuses) in place of the terminal. That stack wraps the
//  terminal's own: Herdr brings the focused terminal's block back in its nearest stack, so a cover beside it would
//  last a moment. Nothing stops: the terminals and agents run on, and off brings the terminal back.
//  Herdr swaps a stack's child at once, so the terminal and the cover swap without a fade while the names scramble.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, layout, nextCommand, props, run, setShared, shared, theme, window } from "herdr";
import { PRIVACY, WORKTREE_DIALOG, privacy } from "./privacy.js";
import { inside } from "./hover.js";
import { shortcut } from "./keys.js";
import { WINDOW_BUTTONS_PX, windowButtons } from "./window-buttons.js";

/** @typedef {{ id?: string, type?: string, active?: string, size?: { px?: number }, children?: LayoutNode[] }} LayoutNode */
// Herdr's `theme()` names every color as a plain string; each one is a `#rrggbb` or `#rrggbbaa` value.
/** @typedef {Record<string, import("gpui-kit").Color>} Theme */
/** @typedef {import("gpui-kit").Context} Context */

// Held this long, a press peeks instead of toggling.
export const HOLD_MS = 350;
// The eye's block in the layout, and its width with the eye alone.
const EYE = "privacy";
const EYE_PX = 34;
// The terminal's stand-in.
export const COVER = "privacy-cover";
/** @type {[string, string][]} */
const COUNTED = [["blocked", "need you"], ["working", "working"], ["done", "done"], ["idle", "idle"]];

// The layout's stack that holds `child`, as the live layout has it: { id, active, first }, or null without one.
/**
 * @param {string} child
 * @returns {{ id: string, active: string | undefined, first: string | undefined } | null}
 */
export function stackOf(child) {
  /**
   * @param {LayoutNode | undefined} node
   * @returns {{ id: string, active: string | undefined, first: string | undefined } | null}
   */
  const walk = (node) => {
    if (!node || typeof node !== "object") return null;
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.type === "stack" && kids.some((c) => c?.id === child)) {
      return { id: node.id ?? "", active: node.active ?? kids[0]?.id, first: kids.find((c) => c?.id !== child)?.id };
    }
    for (const c of kids) {
      const found = walk(c);
      if (found) return found;
    }
    return null;
  };
  return walk(/** @type {LayoutNode | undefined} */ (layout()));
}

// The layout node `id`, as the live layout has it.
/**
 * @param {string} id
 * @param {LayoutNode | undefined} node
 * @returns {LayoutNode | null}
 */
function nodeOf(id, node = /** @type {LayoutNode | undefined} */ (layout())) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const c of Array.isArray(node.children) ? node.children : []) {
    const found = nodeOf(id, c);
    if (found) return found;
  }
  return null;
}

// Shows the cover (`hide`), or the terminal, the stack's one other child.
/** @param {boolean} hide */
function cover(hide) {
  const stack = stackOf(COVER);
  if (!stack) return;
  run("layout.select", { stack: stack.id, child: hide ? COVER : stack.first });
}

// One step either way: the names scramble (into dots, or back into letters) and the terminal swaps with the cover.
function toggle() {
  const on = !privacy().on;
  setShared(PRIVACY, { ...privacy(), on, at: Date.now(), peek: false });
  // A sub-agent's terminal peeked at from the agents list, and a worktree dialog opened before, are overlays above the cover, so they close too.
  if (on) {
    run("overlay.close", { id: "terminal-peek" });
    const dialog = /** @type {string | null} */ (shared(WORKTREE_DIALOG));
    if (dialog) run("overlay.close", { id: dialog });
    setShared(WORKTREE_DIALOG, null);
  }
  cover(on);
}

// A peek ends with the cover back only while privacy is still on: the key may have turned it off during the hold.
/** @param {boolean} on */
function peek(on) {
  setShared(PRIVACY, { ...privacy(), at: 0, peek: on });
  if (on || privacy().on) cover(!on);
}

export default class Privacy extends View {
  /**
   * @param {unknown} _props
   * @param {Context} cx
   */
  init(_props, cx) {
    this.pressed = 0;
    this.peeking = false;
    if (props()?.cover) return;
    // A quit during a peek leaves `peek` set, which would show the names on the next start.
    if (privacy().peek) setShared(PRIVACY, { ...privacy(), peek: false });
    // On after a restart: the layout may have come back without the cover.
    if (privacy().on && stackOf(COVER)?.active !== COVER) cover(true);
    cx.spawn(async (/** @type {Context} */ cx) => {
      for (;;) {
        if (await nextCommand() === "toggle") toggle();
        cx.notify();
      }
    });
  }

  // A press held past HOLD_MS while on shows the names and the terminal until it lets go.
  /** @param {Context} cx */
  press(cx) {
    const at = (this.pressed = Date.now());
    if (!privacy().on) return;
    cx.timer.after(HOLD_MS, () => {
      if (this.pressed !== at) return;
      this.peeking = true;
      peek(true);
    });
  }

  release() {
    if (!this.pressed) return;
    this.pressed = 0;
    if (this.peeking) {
      this.peeking = false;
      peek(false);
    } else toggle();
  }

  // Sliding off the eye cancels a press, as with any button; a running peek ends.
  leave() {
    this.pressed = 0;
    if (!this.peeking) return;
    this.peeking = false;
    peek(false);
  }

  render() {
    return props()?.cover ? this.cover() : this.eye();
  }

  eye() {
    const t = /** @type {Theme} */ (theme());
    const on = Boolean(privacy().on);
    const label = on ? "Show names (hold to peek)" : "Hide names";
    // When Herdr asks the mods to draw the window buttons, they go after the eye, so Close keeps the corner, and the block widens to hold them.
    const win = window();
    const px = EYE_PX + (win?.buttons ? WINDOW_BUTTONS_PX : 0);
    const block = nodeOf(EYE);
    if (block && block.size?.px !== px) run("layout.resize", { id: EYE, px });
    // Right of the tab bar's last button, 4px after it as its buttons are, and 8px from the window's edge.
    return h_flex()
      .size_full()
      .items_center()
      .gap(4)
      .pr(8)
      .bg(t.chrome)
      .child(div()
        .id("privacy-eye")
        .size(26)
        .flex()
        .items_center()
        .justify_center()
        .rounded(6)
        .cursor_pointer()
        .role("switch")
        .accessibility_label(label)
        .tooltip(label)
        .text_color(on ? t.accent : t.dim)
        .when(on, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover).text_color(on ? t.accent : t.foreground))
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.press(cx); })
        .on_mouse_up("left", () => this.release())
        .on_hover((over) => { if (!over) this.leave(); })
        // Herdr can drop the leave after a press, so a release outside the eye would keep the peek on (hover.js).
        .on_window_mouse_move((e) => { if (!inside(e) || e.pressed_button !== "left") this.leave(); })
        .child(svg(`mods/privacy/${on ? "eye-off" : "eye"}.svg`).size(15)))
      .when(Boolean(win?.buttons), (el) => el.children(windowButtons(t, /** @type {NonNullable<typeof win>} */ (win))));
  }

  // In the terminal's place: that it is hidden, how to bring it back, and how the agents are doing.
  cover() {
    const t = /** @type {Theme} */ (theme());
    const all = agents();
    // The key bound to the toggle now, so a changed binding, or none, reads right: the layout's own, as `keys.json` ships it, else a global one.
    const key = shortcut("privacy.toggle", "layout:herdr-kai") || shortcut("privacy.toggle");
    const counts = COUNTED.map(([status, word]) => /** @type {[string, string, number]} */ ([status, word, all.filter((a) => a.status === status).length])).filter(([, , n]) => n > 0);
    const card = v_flex()
      .size_full()
      .items_center()
      .justify_center()
      .gap(14)
      .text_color(t.muted)
      .child(h_flex().size(64).items_center().justify_center().rounded_full().bg(t.raised).text_color(t.accent)
        .child(svg("mods/privacy/eye-off.svg").size(28)))
      .child(div().text_size(17).font_semibold().text_color(t.foreground).child("Privacy mode"))
      .child(div().max_w(380).text_center().text_size(13).child("The terminal and the names are hidden. Agents keep working, and their statuses stay in the sidebar."))
      .when(counts.length > 0, (el) => el.child(h_flex().pt(6).gap(16).text_size(12.5)
        .children(counts.map(([status, word, n]) => h_flex().id(`privacy-count-${status}`).gap(6).items_center()
          .child(div().size(7).rounded_full().bg(t[status] ?? t.dim))
          .child(div().text_color(t.foreground).child(String(n)))
          .child(div().child(word))))))
      .child(h_flex().pt(10).gap(10).items_center()
        .child(div().id("privacy-show").px(12).py(6).rounded(6).bg(t.raised).text_size(12.5).text_color(t.foreground).cursor_pointer()
          .hover((s) => s.bg(t.hover)).role("button").accessibility_label("Show everything")
          .on_click(() => toggle()).child("Show everything"))
        .child(div().text_size(12).text_color(t.dim).child(key ? `or hold the eye to peek · ${key}` : "or hold the eye to peek")));
    return div().id("privacy-cover").relative().size_full().bg(t.background).text_color(t.muted).child(card);
  }
}
