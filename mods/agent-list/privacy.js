// Privacy mode: the eye of the privacy mod sets the shared state `privacy` ({ on, at, peek }), and every mod that
// draws names runs them through mask(): while on, a name reads as dots, a run of them as long as a hash of the name
// says (4 to 10), so neither its letters nor its length give it away. Statuses, colors, counts and times stay.
// Turning it on takes ANIMATE_MS in two halves: a sweep covers the name with cipher glyphs at its full length, then
// the glyphs are retyped as the shorter run of dots. Turning it off plays the same backwards: the dots grow into
// glyphs as long as the name, then a sweep uncovers its letters.
// The same file is in every mod that masks; `just lint` fails when the copies differ.
import { shared } from "herdr";

export const PRIVACY = "privacy";
export const ANIMATE_MS = 900;
const FRAME_MS = 40;
const GLYPHS = "▖▗▘▙▚▛▜▝▞▟░▒▓";

const state = () => shared(PRIVACY) ?? {};
const hash = (text) => {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
};
const dots = (text) => "•".repeat(4 + (hash(text) % 7));

// True while names are hidden: on, and not peeked at (the eye held down).
export function hidden() {
  const s = state();
  return Boolean(s.on) && !s.peek;
}

// How far into the scramble a toggle is, 0 to 1, or null when it is over.
function scramble() {
  const s = state();
  if (s.peek || !s.at) return null;
  const since = Date.now() - s.at;
  return since >= 0 && since < ANIMATE_MS ? since / ANIMATE_MS : null;
}

const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

// A name as privacy mode shows it. Anything not a non-empty string passes through.
export function mask(text) {
  if (typeof text !== "string" || !text) return text;
  const p = scramble();
  if (p === null) return hidden() ? dots(text) : text;
  const s = state(), seed = hash(text), frame = Math.floor((Date.now() - s.at) / FRAME_MS);
  const glyph = (i) => GLYPHS[(seed + i * 7 + frame) % GLYPHS.length];
  const letters = [...text], short = dots(text).length;
  // On runs forwards through the two halves; off runs the same frames backwards.
  const q = s.on ? p : 1 - p;
  if (q < 0.5) {
    // The sweep, at the name's full length: on, glyphs cover the letters from the left; off, the letters come back
    // from the left.
    if (s.on) {
      const covered = ease(q / 0.5) * letters.length;
      return letters.map((c, i) => (c === " " || i >= covered ? c : glyph(i))).join("");
    }
    const shown = ease((0.5 - q) / 0.5) * letters.length;
    return letters.map((c, i) => (c === " " || i < shown ? c : glyph(i))).join("");
  }
  // The retyping: the glyphs shrink to the run of dots, turning into dots from the left.
  const k = ease((q - 0.5) / 0.5);
  const length = Math.round(letters.length + (short - letters.length) * k);
  const typed = Math.round(short * k);
  return Array.from({ length }, (_, i) => (i < typed ? "•" : glyph(i))).join("");
}

export { ease };

// A name's first letter for an avatar tile; hidden, a dot.
export const maskInitial = (letter) => (hidden() || scramble() !== null ? "•" : letter);

// Called from a view's render: while a scramble runs, render again in a frame.
export function animatePrivacy(view, cx) {
  if (scramble() === null || view.privacyFrame || !cx?.timer) return;
  view.privacyFrame = true;
  cx.timer.after(FRAME_MS, (cx) => { view.privacyFrame = false; cx.notify(); });
}
