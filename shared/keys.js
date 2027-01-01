// A key binding as a menu shows it: `cmd-shift-h` reads `⇧⌘H` on macOS and `Shift+Super+H` elsewhere.
import { keys, window } from "herdr";

/** @param {string} name @param {string} section the `keys.json` section the binding sits in */
export function shortcut(name, section = "global") {
  const k = keys().find((b) => b.section === section && b.action === name);
  if (!k?.keys.trim()) return "";
  const mac = window()?.platform === "macos";
  /** @type {Record<string, string>} */
  const names = mac ? { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘", fn: "fn" } : { ctrl: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Super", fn: "Fn" };
  /** @type {Record<string, string>} */
  const alias = { secondary: mac ? "cmd" : "ctrl", super: "cmd", win: "cmd" };
  return k.keys.trim().split(/\s+/).map((stroke) => {
    const parts = stroke.split("-");
    let key = parts.pop() ?? "";
    if (key === "") { key = "-"; parts.pop(); }
    const held = new Set(parts.map((m) => alias[m.toLowerCase()] ?? m.toLowerCase()));
    if (/^[A-Z]$/.test(key)) held.add("shift");
    const label = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1).toLowerCase();
    return [...Object.keys(names).filter((m) => held.has(m)).map((m) => names[m]), label].join(mac ? "" : "+");
  }).join(" ");
}
