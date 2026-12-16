// The colors a space or a folder can take: the six presets, the automatic one, and hex to and from HSL for the sliders.

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
/** @typedef {import("gpui-kit").Color} Color */

/** @type {Record<string, Color>} */
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
// A stored color is one of those names or a "#rrggbb" of its own.
/**
 * @param {string} color
 * @returns {Color}
 */
export const fillOf = (color) => MARK[color] ?? /** @type {Color} */ (color);
// A space with no chosen color gets one from its id, so it keeps it whatever else is open.
/** @param {string} spaceId */
export const autoColor = (spaceId) => {
  const colors = Object.keys(MARK);
  return colors[[...spaceId].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % colors.length];
};
export const HEX = /^#?([0-9a-f]{6})$/i;

// Hue 0..360, saturation and lightness 0..100.
/**
 * @param {number} hue
 * @param {number} saturation
 * @param {number} lightness
 * @returns {Color}
 */
export function hslHex(hue, saturation, lightness) {
  const light = lightness / 100, reach = (saturation / 100) * Math.min(light, 1 - light);
  /** @param {number} n */
  const channel = (n) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (light - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/** @param {string} hex */
export function hexHsl(hex) {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue), light = (max + min) / 2, spread = max - min;
  if (!spread) return [0, 0, Math.round(light * 100)];

  const sector = max === red ? ((green - blue) / spread) % 6 : max === green ? (blue - red) / spread + 2 : (red - green) / spread + 4;
  return [Math.round((sector * 60 + 360) % 360), Math.round((spread / (1 - Math.abs(2 * light - 1))) * 100), Math.round(light * 100)];
}
