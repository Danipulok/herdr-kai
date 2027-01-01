// What toast-filter, agent-list and folders share. A mod cannot import another mod's files, so this
//  file is copied into each, and `just lint` fails when the copies differ.

import { checking, exec, home, readTextFile, shared } from "herdr";

// Herdr's finish toasts, closed by toast-filter and rung again by agent-list once the agent stayed done.
//  `wait` is the `finish_wait` in force when it was listed, in ms.
export const FINISHES = "agents.finishes";
export const finishes = () => /** @type {{ id: string, at: number, wait: number, note: any }[]} */ (shared(FINISHES) ?? []);

// Agents that ended their turn with a shell, monitor or workflow still running, by address, as agent-list reads them
//  from each Claude Code footer. Herdr counts them idle or done; the agent list and their spaces show them working.
export const BUSY = "agents.busy";
export const busyAgents = () => /** @type {string[]} */ (shared(BUSY) ?? []);

// The folders as the Spaces list draws them: their names in its order, and by space id the name of the one it is
//  drawn in, empty for none. The agent list groups its agents by them.
/** @typedef {{ order: string[], of: Record<string, string> }} SpaceFolders */
export const SPACE_FOLDERS = "space.folders";
export const spaceFolders = () => /** @type {SpaceFolders} */ (shared(SPACE_FOLDERS) ?? { order: [], of: {} });

// A color setting's presets: the theme's own, or one of its six colors.
/** @type {[string, string][]} */
const COLOR_CHOICES = [["theme", "Theme"], ["ansi1", "Red"], ["ansi3", "Yellow"], ["ansi2", "Green"], ["ansi6", "Cyan"], ["ansi4", "Blue"], ["ansi5", "Magenta"]];

// Every setting of the mods, as the folders mod's Settings dialog shows it under its `section` and `SETTINGS_FILE` keeps the user's values.
//  A setting with a `unit` takes any number from `min` up, and a `color` one any `#rrggbb`, its `choices` being presets;
//  without either, only one of its choices.
/**
 * @typedef {string | number} SettingValue
 * @typedef {{ key: string, section: string, label: string, description: string, default: SettingValue,
 *   unit?: string, min?: number, color?: boolean, choices: [SettingValue, string][] }} Setting
 */
/** @type {Setting[]} */
export const SETTINGS = [
  { key: "finish_toast", section: "Agents", label: "Finished agent toast", description: "When a finished agent shows a toast. The sound always plays.",
    default: "always", choices: [["always", "Always"], ["background", "In background"], ["never", "Never"]] },
  { key: "finish_wait", section: "Agents", label: "Finished agent wait", description: "How long a finished agent must stay done before its toast and sound. 0 rings at once.",
    default: 3, unit: "s", min: 0, choices: [[0, "Off"], [3, "3 s"], [10, "10 s"], [30, "30 s"]] },
  { key: "restore_chat", section: "Agents", label: "Restored agent tab", description: "What a restored tab that had an agent does, unless its space or folder says otherwise.",
    default: "resume", choices: [["resume", "Resume its chat"], ["new", "Start a new chat"]] },
  { key: "recovery_wait", section: "Agents", label: "Chat recovery wait", description: "How long a recovered terminal busy with something else is waited for before its chat is dropped.",
    default: 60, unit: "s", min: 1, choices: [[30, "30 s"], [60, "1 min"], [120, "2 min"], [300, "5 min"]] },
  { key: "space_status", section: "Spaces", label: "Agent state on spaces", description: "How a space shows that its agent works, waits for you or is done.",
    default: "bar", choices: [["bar", "Bar on the left"], ["mark", "Mark on the right"], ["hide", "Hide"]] },
  { key: "space_git", section: "Spaces", label: "Git on spaces", description: "What a space shows after its name: its repo, branch and commits to push or pull, only the counts, or nothing.",
    default: "all", choices: [["all", "Repo, branch and counts"], ["counts", "Only the counts"], ["hide", "Nothing"]] },
  { key: "folder_delete", section: "Spaces", label: "Deleting a folder, archived space, agent or path variable", description: "Whether deleting a folder, an archived space, an agent (Delete or Back to stock in Agent commands) or a path variable asks first. A folder's spaces go where the other folders' rules put them.",
    default: "ask", choices: [["ask", "Ask first"], ["now", "Delete at once"]] },
  { key: "git_refresh", section: "Spaces", label: "Git refresh", description: "How often the spaces' git status is read again when nothing in the folder changed.",
    default: 60, unit: "s", min: 5, choices: [[30, "30 s"], [60, "1 min"], [300, "5 min"]] },
  { key: "color_working", section: "Colors", label: "Working", description: "The color of an agent at work, in every list, tab and pane header.",
    default: "theme", color: true, choices: COLOR_CHOICES },
  { key: "color_waiting", section: "Colors", label: "Waiting for you", description: "The color of an agent that asks you something.",
    default: "theme", color: true, choices: COLOR_CHOICES },
  { key: "color_done", section: "Colors", label: "Done", description: "The color of an agent that finished its turn.",
    default: "theme", color: true, choices: COLOR_CHOICES },
  { key: "color_idle", section: "Colors", label: "Idle", description: "The color of an idle agent in the agent list and the narrow spaces rail.",
    default: "theme", color: true, choices: COLOR_CHOICES },
  { key: "color_background", section: "Colors", label: "Background work", description: "The color of the Background section and of the shells and workflows an agent still runs after its turn. Theme takes the Working color.",
    default: "theme", color: true, choices: COLOR_CHOICES },
  { key: "update_check", section: "Updates", label: "Update check", description: "How often herdr-kai looks for a new release. 0 turns it off.",
    default: 6, unit: "h", min: 0, choices: [[6, "6 hours"], [24, "Daily"], [0, "Off"]] },
];

// The mods were named herdr-mods before 2.0.0. Their folders take the new name once, before anything there is read or
//  written, so nothing saved under the old name is left behind.
const MOVE = 'for dir in "$1/.config" "${XDG_STATE_HOME:-$1/.local/state}" "${XDG_CACHE_HOME:-$1/.cache}"; do'
  + ' if [ -d "$dir/herdr-mods" ] && [ ! -e "$dir/herdr-kai" ]; then mv "$dir/herdr-mods" "$dir/herdr-kai"; fi; done';
export const moved = checking() ? Promise.resolve() : exec("sh", ["-c", MOVE, "sh", home()]).catch(() => null);

export const SETTINGS_FILE = `${home()}/.config/herdr-kai/settings.json`;
const SETTINGS_READ_MS = 3000;

/** @type {Record<string, unknown>} */
let settingValues = {};
let settingsReadAt = 0;
let settingsLoaded = false;

/** @type {string | null} */
let settingsBroken = null;

// Reads the user's values again; a missing, empty or broken file leaves every setting at its default.
export async function readSettings() {
  settingsReadAt = Date.now();
  await moved;
  const text = await readTextFile(SETTINGS_FILE).catch(() => null);
  try {
    const parsed = JSON.parse(text?.trim() || "{}");
    const usable = parsed && typeof parsed === "object" && !Array.isArray(parsed);
    settingValues = usable ? parsed : {};
    settingsBroken = usable ? null : "it holds no object";
  } catch (error) {
    settingValues = {};
    settingsBroken = `it is not valid JSON: ${error instanceof Error ? error.message : String(error)}`;
  }
  settingsLoaded = true;
  return settingValues;
}

// Why the settings file was not used at the last read, so every setting is at its default; `null` when it was.
export const settingsProblem = () => settingsBroken;

// Whether the settings file has been read once, so a value shared before that is not the default standing in for it.
export const settingsKnown = () => settingsLoaded;

// Whether `value` is one `spec` takes.
/**
 * @param {Setting} spec
 * @param {unknown} value
 * @returns {value is SettingValue}
 */
export function settingTakes(spec, value) {
  if (spec.unit) return typeof value === "number" && Number.isFinite(value) && value >= (spec.min ?? 0);

  return (spec.color === true && typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) || spec.choices.some(([choice]) => choice === value);
}

// The setting `key`: the user's value, else its default. The file is read again in the background every few seconds,
//  so a change needs no restart.
/**
 * @param {string} key
 * @returns {SettingValue}
 */
export function setting(key) {
  if (Date.now() - settingsReadAt > SETTINGS_READ_MS) readSettings();

  const spec = SETTINGS.find((each) => each.key === key);
  if (!spec) throw new Error(`No setting ${key}`);

  return settingTakes(spec, settingValues[key]) ? settingValues[key] : spec.default;
}

readSettings();

// Keeps the newest 2000 lines, trimmed once past 2400 so most appends rewrite nothing.
const APPEND = 'dir="${XDG_STATE_HOME:-$HOME/.local/state}/herdr-kai" && mkdir -p "$dir" && f="$dir/notifications.jsonl"'
  + ' && printf "%s\\n" "$1" >> "$f" && if [ "$(wc -l < "$f")" -gt 2400 ]; then tail -n 2000 "$f" > "$f.$$" && mv "$f.$$" "$f"; fi';

/** @param {number} number */
const pad = (number) => String(number).padStart(2, "0");

/** @param {Date} date */
const localTime = (date) => {
  const offset = -date.getTimezoneOffset();
  const zone = `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${zone}`;
};

// Appends one JSON line per event, so a popup gone in a second can still be read afterwards.
/** @param {Record<string, unknown>} entry */
export const record = (entry) => {
  if (checking()) return;

  const line = JSON.stringify({ at: localTime(new Date()), ...entry });
  moved.then(() => exec("sh", ["-c", APPEND, "sh", line]));
};

const REPEAT_MS = 2000;

/** @type {{ message: string | null, at: number }} */
let lastFailure = { message: null, at: 0 };

// A throwing render shows gpui-shell's error banner over the last good frame until the next render
//  passes, and the shell logs it nowhere (`self.error` only), so the failure is recorded here.
//  https://github.com/herdrdev/herdr-app/blob/034f8b85f7e6bb71f8ff55cb4a80c548b2578c0f/vendor/gpui-kit/crates/shell/src/view.rs#L263
/**
 * @template T
 * @param {string} mod
 * @param {() => T} render
 */
export const recordFailures = (mod, render) => {
  try {
    return render();
  } catch (error) {
    const message = String(error), now = Date.now();
    if (message !== lastFailure.message || now - lastFailure.at > REPEAT_MS) record({ kind: "render-error", mod, message, stack: error?.stack ?? null });

    lastFailure = { message, at: now };
    throw error;
  }
};
