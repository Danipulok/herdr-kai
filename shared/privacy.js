// Privacy mode: the eye of the privacy mod sets the shared state `privacy` ({ on, at, peek }), and every mod that
//  draws names runs them through mask(): while on, a name reads as dots, a run of them as long as a hash of the name
//  says (4 to 10), so neither its letters nor its length give it away. Statuses, colors, counts and times stay.
// Turning it on takes ANIMATE_MS in two halves: a sweep covers the name with cipher glyphs at its full length, then
//  the glyphs are retyped as the shorter run of dots. Turning it off plays the same backwards: the dots grow into
//  glyphs as long as the name, then a sweep uncovers its letters.
import { shared } from "herdr";

/** @typedef {{ on?: boolean, at?: number, peek?: boolean }} Privacy */

export const PRIVACY = "privacy";
// The overlay id of the worktree dialog the space menu opened last, which turning privacy on closes.
export const WORKTREE_DIALOG = "privacy.worktree-dialog";
export const ANIMATE_MS = 900;
export const FRAME_MS = 40;
const GLYPHS = "▖▗▘▙▚▛▜▝▞▟░▒▓";

// Herdr's shared state, which no declaration types.
/** @returns {Privacy} */
export const privacy = () => /** @type {Privacy | null} */ (shared(PRIVACY)) ?? {};

/** @param {string} text */
const hash = (text) => {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ /** @type {number} */ (c.codePointAt(0)), 16777619);
  return h >>> 0;
};
/** @param {string} text */
const dots = (text) => "•".repeat(4 + (hash(text) % 7));

// True while names are hidden: on, and not peeked at (the eye held down).
export function hidden() {
  const s = privacy();
  return Boolean(s.on) && !s.peek;
}

// How far into the scramble a toggle is, 0 to 1, or null when it is over.
/** @returns {number | null} */
function scramble() {
  const s = privacy();
  if (s.peek || !s.at) return null;
  const since = Date.now() - s.at;
  return since >= 0 && since < ANIMATE_MS ? since / ANIMATE_MS : null;
}

/** @param {number} x */
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

// A name as privacy mode shows it. Anything not a non-empty string passes through.
/**
 * @template {string | null | undefined} T
 * @param {T} text
 * @returns {T}
 */
export function mask(text) {
  if (typeof text !== "string" || !text) return text;
  const p = scramble();
  if (p === null) return /** @type {T} */ (hidden() ? dots(text) : text);
  const s = privacy(), seed = hash(text), frame = Math.floor((Date.now() - (s.at ?? 0)) / FRAME_MS);
  /** @param {number} i */
  const glyph = (i) => GLYPHS[(seed + i * 7 + frame) % GLYPHS.length];
  const letters = [...text], short = dots(text).length;
  // On runs forwards through the two halves; off runs the same frames backwards.
  const q = s.on ? p : 1 - p;
  if (q < 0.5) {
    // The sweep, at the name's full length: on, glyphs cover the letters from the left; off, the letters come back
    //  from the left.
    if (s.on) {
      const covered = ease(q / 0.5) * letters.length;
      return /** @type {T} */ (letters.map((c, i) => (c === " " || i >= covered ? c : glyph(i))).join(""));
    }
    const shown = ease((0.5 - q) / 0.5) * letters.length;
    return /** @type {T} */ (letters.map((c, i) => (c === " " || i < shown ? c : glyph(i))).join(""));
  }
  // The retyping: the glyphs shrink to the run of dots, turning into dots from the left.
  const k = ease((q - 0.5) / 0.5);
  const length = Math.round(letters.length + (short - letters.length) * k);
  const typed = Math.round(short * k);
  return /** @type {T} */ (Array.from({ length }, (_, i) => (i < typed ? "•" : glyph(i))).join(""));
}

// A name's first letter for an avatar tile; hidden or scrambling, a dot.
/** @param {string} letter */
export const maskInitial = (letter) => (hidden() || scramble() !== null ? "•" : letter);

/** @type {WeakSet<object>} */
const waiting = new WeakSet();

// Called from a view's render: while a scramble runs, render again in a frame.
/**
 * @param {object} view
 * @param {import("gpui-kit").Context | undefined} cx
 */
export function animatePrivacy(view, cx) {
  if (scramble() === null || waiting.has(view) || !cx?.timer) return;
  waiting.add(view);
  cx.timer.after(FRAME_MS, (/** @type {import("gpui-kit").Context} */ cx) => { waiting.delete(view); cx.notify(); });
}
