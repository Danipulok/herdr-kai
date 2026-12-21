// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.
//
// Folders (Herdr's own spaces mod, cloned): spaces dragged onto a folder's
// header go in it, dropped on a space they join its folder, dropped below the
// list they leave. A folder folds; right-click colors, edits or deletes it.
// A folder can start its new spaces in a folder, and collect the spaces
// working in folders matching its rules. A folder on this computer collects
// another machine too, with its header and spaces, when a rule matches the
// machine's name or the folder one of its spaces works in.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, SliderState, Slider, SliderTrack, SliderIndicator, SliderThumb } from "gpui-base";
import * as herdr from "herdr";
import { run, openOverlay, closeOverlay, props, exec, hc, theme, watchFolder, window, pickFolder, home, nextCommand, notify } from "herdr";
import { recordFailures } from "./handoff.js";
import { UPDATE, announceInstalled, checkUpdate, install, startChecking, stopChecking, updatePrompt } from "./update.js";
import { CONTINUE, EVERY, KEEP, counts, listSnapshots, needsContinuing, notRunning, resumeArgv, resumeLine, runningSessions, setSnapshotSettings, snapshotSettings, startSnapshots } from "./snapshots.js";

// Each host read copies its value out of Herdr, and a render read the folders 61 times, spaces and
//  panes once per section and the colors once per row: on a loaded machine that took a render past
//  the shell's 50 ms budget, which interrupts it and shows the error banner over the sidebar.
//  https://github.com/herdrdev/herdr-app/blob/034f8b85f7e6bb71f8ff55cb4a80c548b2578c0f/vendor/gpui-kit/crates/shell/src/engine/quickjs/sandbox.rs#L436-L441
//  So within one render, or one pass of a timer, every value is read once.
let frame = null;
const once = (name, read) => {
  if (!frame) return read();
  if (!frame.has(name)) frame.set(name, read());
  return frame.get(name);
};
const readingOnce = (work) => {
  frame = new Map();
  try {
    return work();
  } finally {
    frame = null;
  }
};
const spaces = () => once("spaces", herdr.spaces);
const agents = () => once("agents", herdr.agents);
const panes = () => once("panes", herdr.panes);
const machines = () => once("machines", herdr.machines);
const layout = () => once("layout", herdr.layout);
const shared = (name) => once(`shared ${name}`, () => herdr.shared(name));
const setShared = (name, value) => {
  frame?.delete(`shared ${name}`);
  herdr.setShared(name, value);
};

// A machine's folders live in a file in its home, so every screen showing its
// spaces shows the same folders: { list: [{ id, name, folded }], of: { spaceId:
// folderId }, archive, at }, with space ids as that machine knows them. While this runs,
// shared state holds them per machine ("" is this computer), so the sidebar, a
// folder's menu and its edit dialog see a change at once.
const FILE = "~/.config/herdr-space-folders.json";
const key = (machine) => machine ?? "";
const all = () => shared("space-folders") ?? {};
const folders = (machine) => all()[key(machine)] ?? { list: [], of: {}, archive: [], colors: {} };
const localId = (s) => (s.machine ? s.id.slice(s.machine.length + 1) : s.id);
const URGENT = ["blocked", "done", "working"];

async function readFolders(machine) {
  const r = await exec("sh", ["-c", `cat ${FILE} 2>/dev/null`], { on: machine });
  try {
    const d = JSON.parse(r.stdout);
    return { ...d, list: d.list ?? [], of: d.of ?? {}, archive: d.archive ?? [], at: d.at ?? 0 };
  } catch { return null; }
}

// A machine's home, asked once, for a start folder written with "~".
const homes = {};
async function expand(machine, path) {
  if (!path?.startsWith("~")) return path;
  homes[key(machine)] ??= (await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine })).stdout.trim();
  return homes[key(machine)] + path.slice(1);
}

// Herdr's `space.new` starts a space without `folder` in the focused terminal's folder, whatever project that is,
//  so a folder's space starts in its start folder, else where a space of that folder works, else in home.
async function startFolder(machine, id) {
  const f = folders(machine), path = id && f.list.find((x) => x.id === id)?.path;
  if (path) return expand(machine, path).catch(() => null);

  const ps = panes(), member = id && spaces().find((s) => (s.machine ?? null) === machine && folderOf(s, f, ps) === id);
  if (member) return place(member, ps);

  return id || machine ? expand(machine, "~") : null;
}

// Herdr names no id back, so the sidebar gives the first space that appears on that machine its place (see adopt).
async function newSpaceIn(machine, id) {
  const folder = await startFolder(machine, id);
  if (folder && !(await isFolder(machine, folder))) {
    notify({ title: "Can't make a space there", body: `${folder} is not a folder. Fix it in Edit folder.`, level: "error" });
    return;
  }
  setShared("space-folders.new", { machine, id, before: spaces().map((s) => s.id), until: Date.now() + 60000 });
  run("space.new", { machine: machine ?? "", ...(folder ? { folder } : {}) });
}

// Archived spaces stay in their folder's file: { id, name, label, folder, at, tabs:
// [{ name, cwd, live, terminal, session }] }. Herdr knows no agent's session, so it comes from
// ccgram's map, and is resumed in the folder its transcript started in (`cwd`): Claude
// looks a session up by that folder only. A new chat starts where the tab was (`live`).
const SESSIONS = "~/.ccgram/session_map.json";

// How a restore starts a tab that had a Claude Code session, the most specific setting first: the one of the archived
//  space (`restore` of its entry, copied from `restores` when it was archived), of its folder, then of every folder
//  (`restore` in the file of this computer).
const everyMode = () => folders(null).restore ?? "resume";
const restoreMode = (machine, entry) => entry.restore ?? folders(machine).list.find((f) => f.id === entry.folder)?.restore ?? everyMode();
const setEvery = (mode) => saveFolders(null, (f) => ({ ...f, restore: mode }));
const MODE_NAME = { resume: "Resume the chat", new: "Start a new chat" };
const otherMode = (mode) => (mode === "new" ? "resume" : "new");
const RESTORE_LABEL = { resume: "Restore, resume the chat", new: "Restore with a new chat" };

async function sessionsOn(machine) {
  const r = await exec("sh", ["-c", `cat ${SESSIONS} 2>/dev/null`], { on: machine }).catch(() => null);
  try { return JSON.parse(r?.stdout ?? ""); } catch { return {}; }
}

async function startedIn(machine, transcript) {
  const r = await exec("grep", ["-m1", "-o", '"cwd":"[^"]*"', transcript], { on: machine }).catch(() => null);
  return r?.code === 0 ? JSON.parse(`{${r.stdout.trim()}}`).cwd : null;
}

async function archive(s, folder) {
  const machine = s.machine ?? null, map = await sessionsOn(machine), ps = panes(), mine = agents().filter((a) => a.space === s.id);
  const tabs = [];
  for (const c of s.tabs) {
    const agent = mine.find((a) => a.tab === c.id);
    const terminal = agent?.address ?? ps.find((p) => p.tab === c.id && p.terminal)?.terminal ?? null;
    const known = terminal && map[`hc:${terminal}`];
    const session = known?.provider_name === "claude" ? known.session_id : null;
    const live = ps.find((p) => p.tab === c.id && p.cwd)?.cwd ?? s.folder;
    const cwd = (session && await startedIn(machine, known.transcript_path)) || live;
    tabs.push({ name: c.named ? c.name : null, cwd, live, terminal, session });
  }

  const restore = folders(machine).restores?.[localId(s)] ?? null;
  const entry = { id: `a${Date.now().toString(36)}`, name: s.named ? s.name : null, label: s.name, folder, at: Date.now(), restore, tabs };
  saveFolders(machine, (f) => {
    const { [localId(s)]: _, ...of } = f.of, { [localId(s)]: _mode, ...restores } = f.restores ?? {};
    return { ...f, of, restores, archive: [...(f.archive ?? []), entry] };
  });
  run("space.close", { id: s.id, confirmed: true });
}

async function isFolder(machine, folder) {
  if (!folder || /[*?[]/.test(folder)) return false;
  const r = await exec("test", ["-d", folder], { on: machine }).catch(() => null);
  return r?.code === 0;
}

// `--ff-only`: a branch that moved apart is left to a person, and git says why.
async function pull(s) {
  const r = await exec("git", ["pull", "--ff-only"], { cwd: place(s, panes()), on: s.machine ?? null }).catch((er) => ({ code: 1, stdout: "", stderr: String(er) }));
  const said = (r.code === 0 ? r.stdout : r.stderr || r.stdout).trim().split("\n").at(-1) ?? "";
  notify({ title: r.code === 0 ? `Pulled ${s.name}` : `Can't pull ${s.name}`, body: said, level: r.code === 0 ? "success" : "error" });
}

// Back in its folder, each tab in its folder and its agent resumed, or started
// anew (`mode` "new"). A folder that's gone (a removed worktree) stops it, and the entry stays.
async function restore(machine, entry, mode) {
  const fresh = (c) => mode === "new" && Boolean(c.session);
  const startIn = (c) => (fresh(c) ? c.live ?? c.cwd : c.cwd);
  for (const c of entry.tabs) {
    const r = startIn(c) ? await exec("test", ["-d", startIn(c)], { on: machine }).catch(() => null) : { code: 0 };
    if (r?.code !== 0) {
      notify({ title: `Can't restore ${entry.label}`, body: `${startIn(c)} is gone.`, level: "error" });
      return false;
    }
  }

  // `run` names no result, so the entry leaves the archive, and the other tabs open, only once its space shows up
  //  (see adopt): a `space.new` that fails (`cannot start a terminal`) keeps it, and opens no tab in another space.
  const argv = (c) => (fresh(c) ? ["claude"] : ["claude", "--resume", c.session]);
  const start = (c) => ({ ...(startIn(c) ? { folder: startIn(c) } : {}), ...(c.session ? { argv: argv(c) } : {}) });
  const [first, ...rest] = entry.tabs;
  const tabs = rest.map((c) => ({ ...(c.name ? { name: c.name } : {}), ...start(c) }));
  setShared("space-folders.new", { machine, id: entry.folder, before: spaces().map((s) => s.id), until: Date.now() + 60000, restored: entry.id, tabs });
  run("space.new", { machine: machine ?? "", ...(entry.name ? { name: entry.name } : {}), ...(first.name ? { tab: first.name } : {}), ...start(first) });
  return true;
}

const JOB = "folders.job";

// Hands a menu's action to the sidebar (see its `job`).
function sidebarJob(job) {
  setShared(JOB, job);
  run("folders.job");
}

function forget(machine, id) {
  saveFolders(machine, (f) => ({ ...f, archive: (f.archive ?? []).filter((e) => e.id !== id) }));
}

// An avatar's letter, nudged onto the tile's centre: centred as text, it sat about
//  1px left of it and 0.5px above (measured on `herdr-app shot` at 1.33 scale).
const initial = (name) => div().relative().left(0.75).top(0.375).child([...name][0]?.toUpperCase() ?? "?");

const ago = (at) => {
  const m = Math.floor((Date.now() - at) / 60000);
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
};

// A rule of "Collect spaces from" takes a folder and everything in it. "~" is
// any home, "*" any one folder name, and a rule starting with neither "/" nor
// "~" is a folder name at any depth ("web").
export function rule(pattern) {
  const p = pattern.trim().replace(/\/+$/, "");
  if (!p) return null;
  const body = p.replace(/^~/, "\u0000").split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")
    .replace("\u0000", "(?:/home/[^/]+|/Users/[^/]+|/root)");
  return new RegExp(`${/^[/~]/.test(p) ? "^" : "(?:^|/)"}${body}(?:/|$)`);
}

const collects = (f, path) => Boolean(path) && (f.match ?? "").split(",").some((p) => rule(p)?.test(path));

// How deep into the path a folder's rules reach: 0 when none match. A rule
// that takes ~/code/client wins over one that takes ~/code; a bare "*" reaches
// least (it matches the first slash) but still counts.
const reach = (f, path) => !path ? 0 : Math.max(0, ...(f.match ?? "").split(",").map((p) => {
  const m = rule(p)?.exec(path);
  return m ? 1 + m.index + m[0].replace(/\/$/, "").length : 0;
}));

// The folder whose rules reach deepest; the first one on a tie.
function deepest(list, score) {
  let best = null, most = 0;
  for (const f of list) { const n = score(f); if (n > most) { best = f; most = n; } }
  return best?.id ?? null;
}

// Where a space goes: where it was dragged (or "" for out of every folder), else
// the folder whose rules reach deepest into the folder it works in.
function folderOf(s, { list, of }, ps) {
  const id = of[localId(s)];
  if (id !== undefined) return list.some((f) => f.id === id) ? id : null;
  return deepest(list, (f) => reach(f, place(s, ps)));
}

// The folder on this computer that takes in another machine: the first whose
// rules match its name ("vm-*") or the folder one of its spaces works in. Not
// the deepest: a machine's name is no path, so its depth says nothing.
function machineFolder(m, rows, ps) {
  return folders(null).list.find((f) => collects(f, m) || rows.some((r) => collects(f, place(r.w, ps))))?.id ?? null;
}

// `change` maps a machine's folders to the next ones. It is shown at once and
//  written one save at a time per machine; a file written since the copy it was
//  made from (Ovis writes it too) gets `change` instead, or the save would undo that.
const saving = {};
function saveFolders(machine, change) {
  const next = (data) => ({ ...change(data), at: Date.now() });
  const base = folders(machine), shown = next(base);
  setShared("space-folders", { ...all(), [key(machine)]: shown });

  saving[key(machine)] = (saving[key(machine)] ?? Promise.resolve()).then(async () => {
    const read = await readFolders(machine).catch(() => null);
    const data = read && read.at > (base.at ?? 0) ? next(read) : shown;
    if (data !== shown) setShared("space-folders", { ...all(), [key(machine)]: data });

    await exec("sh", ["-c", `mkdir -p ~/.config && printf '%s\\n' "$1" > ${FILE}.tmp && mv ${FILE}.tmp ${FILE}`, "sh", JSON.stringify(data)], { on: machine });
  }).catch(() => null);
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The agent view keeps the space of the agent it shows, so space.select alone changes nothing there:
// show this space's agent (its active tab's first), or the tabs when it has none.
function select(s) {
  if (find(layout(), "view")?.active === "agent") {
    const tab = s.tabs.find((c) => c.active)?.id, mine = agents().filter((a) => a.space === s.id);
    const a = mine.find((a) => a.tab === tab) ?? mine[0];
    if (a) return run("agent.focus", { terminal: a.address });
    run("layout.select", { stack: "view", child: "main" });
  }
  run("space.select", { id: s.id });
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: the folder pinned from its menu, else its first terminal's
//  live folder, else where it was made. A pane's live folder drops back to where its
//  terminal was made whenever herdr-app reads neither the program in front nor the
//  shell, which sent a space working in `~/Empty/harness-improve` to `~/Empty`; so
//  a space last seen inside that folder stays there until it is somewhere else.
//  `ps`: `panes()`, read once by the caller (each read copies every pane).
const lastPlace = new Map();
function place(s, ps) {
  const pinned = folders(s.machine).pins?.[localId(s)];
  if (pinned) return pinned;

  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  const live = ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
  const last = lastPlace.get(s.id);
  if (last && live === s.folder && last.startsWith(`${s.folder.replace(/\/+$/, "")}/`)) return last;

  lastPlace.set(s.id, live);
  return live;
}

// A space's folder set by hand, or `null` to follow its terminals again.
function pin(s, folder) {
  const spaceId = localId(s);
  saveFolders(s.machine ?? null, (data) => {
    const { [spaceId]: _, ...pins } = data.pins ?? {};
    return { ...data, pins: folder ? { ...pins, [spaceId]: folder } : pins };
  });
}
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
// A stored color is one of those names or a "#rrggbb" of its own.
const fillOf = (color) => MARK[color] ?? color;
const HEX = /^#?([0-9a-f]{6})$/i;

// Hue 0..360, saturation and lightness 0..100.
function hslHex(hue, saturation, lightness) {
  const light = lightness / 100, reach = (saturation / 100) * Math.min(light, 1 - light);
  const channel = (n) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (light - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

function hexHsl(hex) {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue), light = (max + min) / 2, spread = max - min;
  if (!spread) return [0, 0, Math.round(light * 100)];

  const sector = max === red ? ((green - blue) / spread) % 6 : max === green ? (blue - red) / spread + 2 : (red - green) / spread + 4;
  return [Math.round((sector * 60 + 360) % 360), Math.round((spread / (1 - Math.abs(2 * light - 1))) * 100), Math.round(light * 100)];
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

const NEW_FOLDER = "New folder";
// The edit dialog's fields, in the order Tab walks them.
const FIELDS = ["name", "path", "match"];

// A path's last folder name: "~/Projects/herdr/" gives "herdr"; "~" or "/" give "".
const lastPart = (p) => {
  const part = p.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return part === "~" ? "" : part;
};

// The buttons and labelled fields of the folder and space dialogs.
function dialogParts(t) {
  const button = (key, label, primary, action) => h_flex().id(key).h(32).px(14).flex_none().items_center().rounded(8).border_1()
    .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
    .text_size(12.5).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action).child(label);
  const field = (label, input, hint, extra = null) => v_flex().gap(6)
    .child(div().text_size(12).font_medium().text_color(t.muted).child(label))
    .child(h_flex().gap(8)
      .child(div().flex_1().min_w(0).h(34).px(10).flex().items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
        .child(Input.new(input).w_full().text_size(13).text_color(t.foreground)))
      .when(Boolean(extra), (el) => el.child(extra)))
    .when(Boolean(hint), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(hint)));
  // One of a few answers, the chosen one outlined; `pick` holds it until the dialog is saved.
  const choice = (key, label, options, value, pick) => v_flex().gap(6)
    .child(div().text_size(12).font_medium().text_color(t.muted).child(label))
    .child(h_flex().gap(6).children(options.map(([option, text]) => h_flex().id(`${key}-${option ?? "inherit"}`).h(30).px(10).flex_none()
      .items_center().rounded(8).border_1().border_color(option === value ? t.accent : t.input).bg(option === value ? t.selected : t.raised)
      .text_size(12.5).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { pick(option); cx.notify(); }).child(text))));
  return { button, field, choice };
}

// A right-click menu's row, led by an icon, a check mark column or nothing; a click closes the menu first.
function menuItem(t, overlay, key, label, action, { icon = null, checked = null, tone = null } = {}) {
  return h_flex().id(key).h(30).px(10).gap(8).items_center().rounded(6).cursor_pointer()
    .when(Boolean(tone), (el) => el.text_color(tone))
    .hover((el) => el.bg(t.hover)).on_click(() => { closeOverlay(overlay); action(); })
    .when(Boolean(icon), (el) => el.child(svg(icon).size(13).flex_none().text_color(tone ?? t.muted)))
    .when(checked !== null, (el) => el.child(div().w(13).flex_none().text_color(t.muted).child(checked ? "✓" : "")))
    .child(label);
}

// A space's own color, or null to let the least used one be picked again.
function paintSpace(space, machine, color) {
  const colorId = localId(space);
  saveFolders(machine, (data) => {
    const { [colorId]: _, ...colors } = data.colors ?? {};
    return { ...data, colors: color ? { ...colors, [colorId]: color } : colors };
  });
  if (color) return;

  const { [space.id]: _gone, ...rest } = shared("space.colors") ?? {};
  setShared("space.colors", rest);
}

export default class Spaces extends View {
  init(_props, cx) {
    // As an overlay of the sidebar: a folder's menu, or the dialog editing one.
    const { update, snapshots, folderMenu, archivedMenu, archiveMenu, spaceMenu, editSpace, git = null, folder = null, edit, machine = null, fresh = false, lost = null, missing = 0, overlay } = props() ?? {};
    if (update) { this.update = { overlay }; return; }
    if (snapshots) { this.openSnapshots(overlay, cx, lost, missing); return; }
    if (folderMenu) { this.folderMenu = { id: folderMenu, machine, overlay }; return; }
    if (archivedMenu) { this.archivedMenu = { id: archivedMenu, machine, overlay }; return; }
    if (archiveMenu) { this.archiveMenu = { folder, machine, overlay }; return; }
    if (spaceMenu) { this.spaceMenu = { id: spaceMenu, machine, git, folder, overlay }; return; }
    if (editSpace) { this.editSpace(editSpace, machine, overlay, cx); return; }
    if (edit) {
      const f = folders(machine).list.find((x) => x.id === edit) ?? { name: NEW_FOLDER };
      this.editing = { id: edit, machine, fresh, overlay };
      this.fields = FIELDS;
      this.name = InputState.new({ value: f.name ?? "" });
      this.path = InputState.new({ value: f.path ?? "", placeholder: "e.g. ~/Documents/github.com/owner/repo" });
      this.match = InputState.new({ value: f.match ?? "", placeholder: "e.g. web, ~/code/client-*" });
      this.chosenMode = f.restore ?? null;
      this.chosenEvery = everyMode();
      this.colorState(f.color ?? null, theme().dim);
      // The rules follow the start folder until they're given rules of their own.
      this.mirror = !f.match || f.match === f.path;
      this.path.on("change", (_e, cx) => { if (this.mirror) { this.match.set_value(this.path.value()); cx.notify(); } });
      this.match.on("change", () => { this.mirror = this.match.value() === this.path.value(); });
      // The name follows the start folder's last part while it's still the default
      // (or already that part); typing a name of its own stops that.
      const named = (n) => !n || n === NEW_FOLDER || n === lastPart(this.path.value());
      this.nameMirror = named(this.name.value());
      this.path.on("change", (_e, cx) => { this.follow(); cx.notify(); });
      this.name.on("change", () => { this.nameMirror = named(this.name.value()); });
      this.name.set_selected_range({ start: 0, end: this.name.value().length });
      this.dialogFields("name", (cx) => this.saveFolder(cx), cx);
      return;
    }
    this.overFolder = null;
    this.moving = null; // a folder being dragged: { machine, id, index }
    this.overMove = null;
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Set(); // local repos' git folders
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    // The space in front at the last look and the folder it showed in, so a
    // space made from there (a key, the palette) can join it (see join).
    this.known = new Set(spaces().map((s) => s.id));
    this.front = null;
    this.coming = {}; // a new space -> { at, from: this.front then }
    this.pressed = null;
    this.over = null;
    this.machines = [];
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    this.foldedRepos = new Set(JSON.parse(localStorage.getItem("repos.folded") ?? "[]"));
    this.openArchives = new Set(JSON.parse(localStorage.getItem("archive.open") ?? "[]"));
    this.folderLabels = new Map();
    // Not in the render: reading every agent there took a render past the shell's budget.
    cx.timer.every(1000, () => readingOnce(() => this.labelFolders(spaces())));
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Another screen may have changed them: read every machine's file again now and then.
    this.loadFolders(cx);
    announceInstalled();
    cx.spawn(async () => checkUpdate());
    cx.timer.every(60 * 60 * 1000, (cx) => cx.spawn(async () => checkUpdate()));
    this.snapshotNow = startSnapshots(cx, { panes, place, folderOf: (s) => folderOf(s, folders(s.machine ?? null), panes()) });
    cx.timer.every(15000, cx => this.loadFolders(cx));
    this.watchFolders(cx);
    // `git status` walks the whole tree, on another machine a process there:
    // only when its answer could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
    // "space-folders.next" and ".prev" in keys.json: the next space down the
    // list as it shows, where Herdr's own space.next goes by its own order.
    this.seen = [];
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand()).split(".").pop();
        if (c === "next" || c === "prev") this.step(c === "next" ? 1 : -1);
        // "folders.archive" archives the space in front; "folders.new" makes one in its folder, as that folder's + does.
        const front = spaces().find((w) => w.active), folder = front ? this.seen.find((e) => e.id === front.id)?.folder ?? null : null;
        if (c === "archive" && front) this.archive(front, folder, cx);
        if (c === "new") newSpaceIn(front?.machine ?? null, folder);
        if (c === "job") this.job(cx);
        if (c === "update" && shared(UPDATE)) openOverlay({ mod: "folders", kind: "dialog", width: 540, props: { update: true } });
        if (c === "check-updates") { startChecking(); cx.spawn(async () => checkUpdate()); }
        // "folders.snapshots" opens the snapshots dialog (the lost-agents toast does too); "folders.snapshot" takes one now.
        if (c === "snapshots") openOverlay({ mod: "folders", kind: "dialog", width: 520, props: { snapshots: true } });
        if (c === "snapshot") cx.spawn(async () => this.snapshotNow?.());
        cx.notify();
      }
    });
  }

  // A menu's action runs here: Herdr cancels a closed popup's unfinished tasks,
  //  which stopped archive, restore and a new space at their first `exec` (its `AGENTS.md`, "Cleanup").
  job(cx) {
    const job = shared(JOB);
    setShared(JOB, null);
    if (job?.do === "archive") {
      const space = spaces().find((x) => x.id === job.id);
      if (space) this.archive(space, job.folder, cx);
    }

    if (job?.do === "restore") {
      const entry = (folders(job.machine).archive ?? []).find((x) => x.id === job.id);
      if (entry) this.restore(job.machine, entry, job.mode, cx);
    }

    if (job?.do === "new") newSpaceIn(job.machine, job.id);
    if (job?.do === "snapshot-restore") this.restoreSnapshot(job.at, cx);
  }

  // A snapshot's agents that run nowhere now come back: in their own tab while it is there with a bare shell
  //  (the reboot case: Herdr brings tabs back as shells in their last folder), else in a new tab of their space,
  //  else in their space made again, with its other tabs, one space at a time as Herdr adopts each (see adopt).
  //  Agents that were in the middle of something get marked to be continued (see markContinue).
  restoreSnapshot(at, cx) {
    cx.spawn(async (cx) => {
      const snapshot = (await listSnapshots()).find((x) => x.at === at);
      if (!snapshot) return notify({ title: "Can't restore", body: "That snapshot is gone.", level: "error" });
      const missing = notRunning(snapshot, await runningSessions());
      if (!missing.length) return notify({ title: "Nothing to restore", body: "Every agent of that snapshot is running.", level: "info" });

      const ps = panes(), live = agents(), gone = new Map();
      for (const { space, tab } of missing) {
        const s = spaces().find((x) => x.id === space.id);
        if (!s) { gone.set(space.id, space); continue; }
        const terminal = (s.tabs ?? []).some((c) => c.id === tab.id) ? ps.find((p) => p.tab === tab.id && p.terminal)?.terminal : null;
        if (terminal && !live.some((a) => a.address === terminal)) {
          const r = await hc(["send", terminal, resumeLine(tab)]).catch(() => null);
          if (r?.code === 0) continue;
        }
        const folder = await isFolder(s.machine ?? null, tab.cwd) ? tab.cwd : null;
        run("tab.new", { space: s.id, ...(tab.name ? { name: tab.name } : {}), ...(folder ? { folder } : {}), argv: resumeArgv(tab), focus: false });
      }

      // A space made again brings its other tabs as shells, and only the agents that were missing.
      const wanted = new Set(missing.map((m) => m.tab.session));
      const queue = [...gone.values()].map((space) => ({ ...space, tabs: space.tabs.map((c) => (c.session && !wanted.has(c.session) ? { ...c, session: null } : c)) }));
      const next = (cx) => {
        if (shared("space-folders.new")) return cx.timer.after(500, next);
        const space = queue.shift();
        if (space) cx.spawn(async (cx) => { await this.remake(space); cx.timer.after(500, next); });
      };
      next(cx);
      this.markContinue(missing.filter((m) => needsContinuing(m.tab)).map((m) => m.tab), cx);
      const made = gone.size ? `, ${gone.size} ${gone.size === 1 ? "space" : "spaces"} made again` : "";
      notify({ title: `Restoring ${missing.length} ${missing.length === 1 ? "agent" : "agents"}`, body: `Snapshot: ${counts(snapshot).text}${made}.`, level: "success" });
    });
  }

  // The resumed agents that were working, waiting on the person or running something in the background when the
  //  snapshot was taken: their turn was cut off, so they get the agents list's "needs you" mark until they work
  //  again (the shared state `agents.continue`, { address: { why, at } }). Their terminals are known only once each
  //  resumed Claude Code shows its session, so it is looked for every 2s for up to 2 minutes.
  markContinue(tabs, cx) {
    if (!tabs.length) return;
    const left = new Map(tabs.map((c) => [c.session, c]));
    const until = Date.now() + 120000;
    const look = (cx) => cx.spawn(async (cx) => {
      const running = await runningSessions(), marks = { ...(shared(CONTINUE) ?? {}) };
      for (const [address, r] of Object.entries(running)) {
        const c = left.get(r.session);
        if (!c) continue;
        marks[address] = { why: c.background ? `ran ${c.background}` : c.status === "working" ? "was working" : "needed you", at: Date.now() };
        left.delete(r.session);
      }
      setShared(CONTINUE, marks);
      if (left.size && Date.now() < until) cx.timer.after(2000, look);
    });
    cx.timer.after(2000, look);
  }

  // A space of a snapshot made again: its tabs in their folders (home where one is gone), its agents resumed.
  async remake(space) {
    const machine = space.machine ?? null;
    const tabs = [];
    for (const c of space.tabs) {
      const folder = await isFolder(machine, c.cwd) ? c.cwd : null;
      tabs.push({ ...(c.name ? { name: c.name } : {}), ...(folder ? { folder } : {}), ...(c.session ? { argv: resumeArgv(c) } : {}) });
    }
    const [first, ...rest] = tabs;
    if (!first) return;
    const { name: tab, ...start } = first;
    setShared("space-folders.new", { machine, id: space.folder, before: spaces().map((s) => s.id), until: Date.now() + 60000, tabs: rest });
    run("space.new", { machine: machine ?? "", ...(space.name ? { name: space.name } : {}), ...(tab ? { tab } : {}), ...start });
  }

  // The snapshots dialog: when they are taken, how many are kept, and each one with Restore.
  //  `lost` is the snapshot a start found agents missing from: the dialog leads with its offer to restore them.
  openSnapshots(overlay, cx, lost = null, missing = 0) {
    this.snapshots = { overlay, list: null, running: {}, lost, missing };
    cx.spawn(async (cx) => {
      const list = await listSnapshots(), running = await runningSessions();
      this.snapshots = { overlay, list, running, lost, missing };
      cx.notify();
    });
  }

  snapshotsView(t) {
    const { overlay, list, running, lost = null, missing = 0 } = this.snapshots;
    const { button, choice } = dialogParts(t);
    const set = snapshotSettings();
    const minutes = (m) => (m < 60 ? `${m} min` : m % 1440 === 0 ? `${m / 1440} day` : `${m / 60} h`);
    const when = (at) => {
      const d = new Date(at), today = new Date().toDateString() === d.toDateString();
      return `${today ? "Today" : d.toLocaleDateString([], { day: "numeric", month: "short" })} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    };
    const row = (x) => {
      const c = counts(x), off = notRunning(x, running).length;
      return h_flex().id(`snapshot-${x.at}${x.lost ? "-lost" : ""}`).h(34).px(10).gap(10).items_center().rounded(8).border_1().border_color(t.input).bg(t.raised)
        .child(div().w(110).flex_none().text_size(12.5).child(when(x.at)))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(c.text))
        .when(x.lost, (el) => el.child(div().text_size(11.5).text_color(t.ansi3).child("kept after a loss")))
        .child(div().text_size(11.5).text_color(off ? t.ansi1 : t.dim).child(off ? `${off} not running` : "all running"))
        .when(off > 0, (el) => el.child(button(`snapshot-restore-${x.at}`, "Restore", true, () => {
          sidebarJob({ do: "snapshot-restore", at: x.at });
          closeOverlay(overlay);
        })));
    };
    // The snapshot a start found agents missing from, led with so the offer cannot be missed: a count while the
    //  list is still being read, then the snapshot's own count of agents that run nowhere.
    const lostOne = lost === null ? null : (list ?? []).find((x) => x.at === lost) ?? null;
    const lostOff = lostOne ? notRunning(lostOne, running).length : missing;
    const showLost = lost !== null && lostOff > 0 && (list === null || Boolean(lostOne));
    const agentWord = (n) => `${n} ${n === 1 ? "agent" : "agents"}`;
    const lostBanner = () => v_flex().id("snapshots-lost").gap(8).p(12).rounded(8).border_1().border_color(t.ansi3).bg(t.raised)
      .child(div().text_size(13).font_semibold().child(`${agentWord(lostOff)} ${lostOff === 1 ? "is" : "are"} not running`))
      .child(div().text_size(12.5).text_color(t.muted)
        .child(`Snapshot of ${when(lost)}${lostOne ? `: ${counts(lostOne).text}` : ""}. Restore brings each of them back in its own tab, on the chat it was on.`))
      .child(h_flex().gap(8).justify_end()
        .child(button("snapshots-lost-later", "Not now", false, () => {
          // Answered: this snapshot is not offered again at a start. Escape and the close box leave it unanswered,
          //  so one closed in passing comes back at the next one, its agents still running nowhere.
          setSnapshotSettings({ declined: lost });
          closeOverlay(overlay);
        }))
        .child(button("snapshots-lost-restore", `Restore ${agentWord(lostOff)}`, true, () => {
          sidebarJob({ do: "snapshot-restore", at: lost });
          closeOverlay(overlay);
        })));
    const escape = (ev) => { if (ev.key === "escape") closeOverlay(overlay); };
    return v_flex().id("snapshots").w_full().p(20).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down(escape)
      .child(div().text_size(15).font_semibold().child("Snapshots"))
      .when(showLost, (el) => el.child(lostBanner()))
      .child(div().text_size(12.5).text_color(t.muted).child("What is open, and the Claude Code chat of each agent, kept on this computer. Restore resumes the agents of one that are not running: after a reboot, in their own tabs."))
      .child(choice("snapshots-every", "Take one every", EVERY.map((m) => [m, minutes(m)]), set.every, (every) => setSnapshotSettings({ every })))
      .child(choice("snapshots-keep", "Keep the last", KEEP.map((m) => [m, minutes(m)]), set.keep, (keep) => setSnapshotSettings({ keep })))
      .child(v_flex().id("snapshot-list").gap(6).max_h(300).overflow_y_scroll()
        .when(list === null, (el) => el.child(div().text_size(12.5).text_color(t.dim).child("Reading…")))
        .when(list !== null && list.length === 0, (el) => el.child(div().text_size(12.5).text_color(t.dim).child("None yet: the first is taken 20 seconds after Herdr starts.")))
        .children((list ?? []).map(row)))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("snapshots-now", "Take one now", false, () => run("folders.snapshot")))
        .child(button("snapshots-close", "Close", true, () => closeOverlay(overlay))));
  }

  // A space archived or taken back folds the archive it goes to or came from.
  archive(s, folder, cx) {
    archive(s, folder);
    this.foldArchive(s.machine ?? null, folder, cx);
  }

  restore(machine, entry, mode, cx) {
    cx.spawn(async (cx) => {
      if (await restore(machine, entry, mode)) this.foldArchive(machine, entry.folder, cx);
    });
  }

  // A folder's own restore mode, or null to go by the one for every folder.
  setRestore(machine, id, mode) {
    saveFolders(machine, (f) => ({
      ...f,
      list: f.list.map((x) => {
        if (x.id !== id) return x;

        const { restore: _, ...rest } = x;
        return mode ? { ...rest, restore: mode } : rest;
      }),
    }));
  }

  // A dialog's restore settings: its own space's or folder's (`inherit` names what leaving it unset means), and every folder's.
  restoreChoices(choice, inherit) {
    const modes = [["resume", MODE_NAME.resume], ["new", MODE_NAME.new]];
    return [
      choice("restore-own", "Restoring a Claude Code chat from the archive", [[null, inherit], ...modes], this.chosenMode, (mode) => { this.chosenMode = mode; }),
      choice("restore-every", "The same, in every folder", modes, this.chosenEvery, (mode) => { this.chosenEvery = mode; }),
    ];
  }

  // Saves the space's own choice through `change` (null: the folder's went with the folder), then every folder's.
  saveRestore(machine, change) {
    if (change) saveFolders(machine, change);
    if (this.chosenEvery !== everyMode()) setEvery(this.chosenEvery);
  }

  // A dialog's color: `color` is what is stored (a preset name, a "#rrggbb" or null), `shown` what null looks like now.
  //  The hex field and the sliders write each other; `syncing` keeps one from answering the other's write.
  colorState(color, shown) {
    this.color = color;
    this.colorShown = shown;
    this.hex = InputState.new({ value: color ? fillOf(color) : "", placeholder: "#rrggbb" });
    const [hue, saturation, lightness] = hexHsl(color ? fillOf(color) : shown);
    this.hue = SliderState.new({ max: 360, value: hue });
    this.saturation = SliderState.new({ value: saturation });
    this.lightness = SliderState.new({ value: lightness });
    for (const slider of [this.hue, this.saturation, this.lightness]) {
      slider.on("change", (_value, cx) => {
        if (this.syncing) return;

        this.color = hslHex(this.hue.value(), this.saturation.value(), this.lightness.value());
        this.syncing = true;
        this.hex.set_value(this.color);
        this.syncing = false;
        cx.notify();
      });
    }

    this.hex.on("change", (_e, cx) => {
      if (this.syncing) return;

      const typed = this.hex.value().trim(), hex = HEX.exec(typed);
      if (!typed) this.color = null;
      if (hex) {
        this.color = `#${hex[1].toLowerCase()}`;
        this.slideTo(this.color);
      }

      cx.notify();
    });
    this.hex.on("focus", (_e, cx) => { this.focused = "hex"; cx.notify(); });
    this.hex.on("submit", (_e, cx) => (this.editing.space ? this.saveSpace(cx) : this.saveFolder(cx)));
  }

  slideTo(fill) {
    this.syncing = true;
    hexHsl(fill).forEach((value, at) => [this.hue, this.saturation, this.lightness][at].set_value(value));
    this.syncing = false;
  }

  pickColor(color) {
    this.color = color;
    this.syncing = true;
    this.hex.set_value(color ? fillOf(color) : "");
    this.syncing = false;
    if (color) this.slideTo(fillOf(color));
  }

  // Presets (`none` first or last, with its look), the hex field and three sliders, each track drawn in what it would give.
  colorPart(t, none, noneFirst) {
    const presets = noneFirst ? [null, ...Object.keys(MARK)] : [...Object.keys(MARK), null];
    const swatch = (color) => div().id(`color-${color ?? "none"}`).size(22).flex_none().rounded(11).cursor_pointer()
      .bg(color ? MARK[color] : none.fill).border_2().border_color(color === this.color ? t.foreground : t.popover)
      .hover((el) => el.border_color(t.muted)).tooltip(color ? MARK[color] : none.label)
      .on_click((_e, cx) => { this.pickColor(color); cx.notify(); })
      .when(Boolean(none.mark) && !color, (el) => el.flex().items_center().justify_center().child(svg(none.mark).size(12).text_color(t.muted)));
    const [hue, saturation, lightness] = [this.hue, this.saturation, this.lightness].map((slider) => slider.value());
    const steps = [...Array(24).keys()].map((n) => n / 23);
    const slider = (key, label, state, paint) => h_flex().gap(10).items_center()
      .child(div().w(74).flex_none().text_size(12).text_color(t.muted).child(label))
      .child(Slider.new(state).flex_1().child(SliderTrack.new(state).flex().items_center().h(20).w_full().child(
        SliderIndicator.new(state).relative().w_full().h(8)
          .child(h_flex().absolute().left(0).top(0).size_full().rounded(4).overflow_hidden()
            .children(steps.map((step) => div().flex_1().h_full().bg(paint(step)))))
          .child(SliderThumb.new(state).id(`${key}-thumb`).size(16).rounded(8).bg(this.color ? fillOf(this.color) : this.colorShown)
            .border_2().border_color("#ffffff").ml(-8)))))
      .child(div().w(30).flex_none().text_size(11.5).text_color(t.dim).child(String(state.value())));
    return v_flex().gap(8)
      .child(div().text_size(12).font_medium().text_color(t.muted).child("Color"))
      .child(h_flex().gap(6).items_center().children(presets.map(swatch))
        .child(div().flex_1())
        .child(div().w(96).flex_none().h(30).px(8).flex().items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
          .child(Input.new(this.hex).w_full().text_size(12.5).text_color(t.foreground))))
      .child(slider("color-hue", "Hue", this.hue, (step) => hslHex(step * 360, 75, 55)))
      .child(slider("color-saturation", "Saturation", this.saturation, (step) => hslHex(hue, step * 100, lightness)))
      .child(slider("color-lightness", "Lightness", this.lightness, (step) => hslHex(hue, saturation, step * 100)));
  }

  foldArchive(machine, folder, cx) {
    const shown = folders(machine).list.some((x) => x.id === folder) ? folder : null;
    if (!this.openArchives.delete(`${machine ?? ""}/${shown ?? ""}`)) return;

    this.saveOpenArchives();
    cx.notify();
  }

  // One space down (1) or up (-1) from the one in front, past the spaces in
  // folded folders and machines, round from the end to the top.
  step(dir) {
    const seen = this.seen, len = seen.length;
    if (!len) return;
    const at = seen.findIndex((s) => s.id === spaces().find((w) => w.active)?.id);
    const from = at >= 0 ? at : dir > 0 ? -1 : len;
    for (let n = 1; n <= len; n++) {
      const s = seen[(((from + dir * n) % len) + len) % len];
      const w = s.shown && spaces().find((x) => x.id === s.id);
      if (w) { select(w); return; }
    }
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    this.closed(sp);
    this.join(sp, now, this.adopt(sp, now));
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // No optional locks: a status that touched the index would wake the watch again.
      // Writes nothing under .git (index lock, fsmonitor cookie): watch() would wake on it.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on });
      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, ahead: 0, behind: 0, repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
        else if (line.startsWith("# branch.ab ")) {
          const [a, b] = line.slice(12).split(" ");
          info.ahead = Math.abs(parseInt(a, 10)) || 0;
          info.behind = Math.abs(parseInt(b, 10)) || 0;
        }
      }
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  // ccgram names a space's Telegram topic `<folder> | <space>` from this label; `key=` removes it.
  labelFolders(sp) {
    const ps = panes(), all = agents();
    for (const s of sp) {
      const f = folders(s.machine ?? null), id = folderOf(s, f, ps), name = f.list.find((x) => x.id === id)?.name ?? "";
      for (const a of all.filter((a) => a.space === s.id)) {
        if (this.folderLabels.get(a.address) === name) continue;
        this.folderLabels.set(a.address, name);
        hc(["label", a.address, `herdr.folder=${name}`]).catch(() => this.folderLabels.delete(a.address));
      }
    }
  }

  menu(w, folder) {
    const g = this.git[where(w, panes())] ?? null;
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "folders", kind: "popup", width: 236, height: 300, props: { spaceMenu: w.id, machine: w.machine ?? null, git: g ? (g.linked ? "linked" : "main") : null, folder } });
  }

  // ---- folders ----

  // This computer's file at once when another writer (Ovis) changes it; a batch
  //  naming the folder itself means anything in it may have changed.
  watchFolders(cx) {
    const dir = `${home()}/.config`, file = `${dir}/herdr-space-folders.json`;
    cx.spawn(async (cx) => {
      for (;;) {
        const changed = await watchFolder(dir).catch(() => null);
        if (changed === null) return;
        if (changed.some((path) => path === file || path === dir)) this.loadFolders(cx);
      }
    });
  }

  // Each machine's file, read again; a newer copy here (a save on its way) wins.
  loadFolders(cx) {
    const names = [null, ...this.machines.filter((m) => m.state === "connected").map((m) => m.name)];
    cx.spawn(async (cx) => {
      for (const m of names) {
        const read = await readFolders(m).catch(() => null), now = all()[key(m)];
        if (read && (!now || read.at > now.at)) setShared("space-folders", { ...all(), [key(m)]: read });
      }
      cx.notify();
    });
  }

  // A new folder is only made when its dialog is saved; cancelled, nothing's left.
  newFolder(machine) {
    const id = `f${Date.now().toString(36)}`;
    openOverlay({ mod: "folders", kind: "dialog", width: 460, props: { edit: id, machine, fresh: true } });
  }

  reorder(machine, from, to) {
    const f = folders(machine);
    if (!f.list.some((x) => x.id === from) || !f.list.some((x) => x.id === to)) return;
    saveFolders(machine, (data) => {
      const list = [...data.list], i = list.findIndex((x) => x.id === from), j = list.findIndex((x) => x.id === to);
      if (i >= 0 && j >= 0) list.splice(j, 0, ...list.splice(i, 1));
      return { ...data, list };
    });
  }

  // One of the spaces' avatar colors, or null for grey.
  paint(machine, id, color) {
    saveFolders(machine, (f) => ({ ...f, list: f.list.map((x) => x.id === id ? { ...x, color } : x) }));
  }

  toggleFolder(machine, id) {
    saveFolders(machine, (f) => ({ ...f, list: f.list.map((x) => x.id === id ? { ...x, folded: !x.folded } : x) }));
  }

  // A space dropped into a folder (or out of one, with null): only one of its own
  // machine's. Out of a folder its rules would put it in, it stays out ("").
  drop(index, id) {
    const s = spaces()[index], machine = s?.machine ?? null, f = folders(machine);
    if (!s || (id && !f.list.some((x) => x.id === id))) return;
    saveFolders(machine, (data) => {
      const of = { ...data.of };
      if (id) of[localId(s)] = id;
      else if (folderOf(s, data, panes())) of[localId(s)] = "";
      else delete of[localId(s)];
      return { ...data, of };
    });
  }

  // A space made from a folder (its + or its menu) goes in it: the first new space
  // on that machine, once Herdr has made it. Returns that space's id, also for
  // one made in no folder (a machine's +), so join leaves it alone.
  adopt(sp, now) {
    const want = shared("space-folders.new");
    if (!want) return null;
    const before = new Set(want.before), fresh = sp.find((s) => !before.has(s.id) && (s.machine ?? null) === (want.machine ?? null));
    if (fresh || now > want.until) setShared("space-folders.new", null);
    if (!fresh) return null;

    if (want.restored) forget(want.machine, want.restored);
    for (const tab of want.tabs ?? []) run("tab.new", { ...tab, space: fresh.id, focus: false });

    const f = folders(want.machine);
    if (f.list.some((x) => x.id === want.id)) saveFolders(want.machine, (data) => ({ ...data, of: { ...data.of, [localId(fresh)]: want.id } }));
    return fresh.id;
  }

  // A space made from the one in front (Herdr's new-space keys, the palette)
  // goes right under it (see settle): a new space that comes up in front
  // within a few seconds, on the same machine, the only one that appeared then.
  // Not one a + made (`made`), nor the spaces of a machine coming in.
  join(sp, now, made) {
    const fresh = sp.filter((s) => !this.known.has(s.id));
    for (const s of fresh) {
      this.known.add(s.id);
      if (fresh.length === 1 && s.id !== made && this.front) this.coming[s.id] = { at: now, from: this.front };
    }
    for (const [id, c] of Object.entries(this.coming)) if (now - c.at > 3000) delete this.coming[id];
    const front = sp.find((s) => s.active), c = front && this.coming[front.id];
    if (c) {
      delete this.coming[front.id];
      if ((front.machine ?? null) === c.from.machine) this.settle(sp, front, c.from);
    }
    // A space just made isn't where the next one comes from until it shows.
    if (front && !fresh.some((s) => s.id === front.id)) {
      const machine = front.machine ?? null, shown = this.seen.find((e) => e.id === front.id);
      this.front = { id: front.id, machine, folder: shown ? shown.folder : folderOf(front, folders(machine), panes()), near: this.near(front.id) };
    }
  }

  // A new space `s` under the space it was made from: in that one's folder, and
  // after it in Herdr's order, which the list keeps inside a folder (a checkout's
  // worktrees stay between them). space.move's index is where it ends up, from 1.
  settle(sp, s, from) {
    const f = folders(from.machine);
    if (from.folder && f.of[localId(s)] === undefined && f.list.some((x) => x.id === from.folder)) {
      saveFolders(from.machine, (data) => ({ ...data, of: { ...data.of, [localId(s)]: from.folder } }));
    }
    const i = sp.findIndex((w) => w.id === from.id), j = sp.findIndex((w) => w.id === s.id);
    if (i >= 0 && j >= 0 && j !== i + 1) run("space.move", { id: s.id, index: j > i ? i + 2 : i + 1 });
  }

  // Where to go when this space closes: the space shown above it in the list,
  // else the one below. Spaces in folded folders don't count.
  near(id) {
    const list = this.seen.filter((e) => e.shown || e.id === id), i = list.findIndex((e) => e.id === id);
    return i < 0 ? null : (list[i - 1] ?? list[i + 1])?.id ?? null;
  }

  // The space in front is gone (closed): show the one above it in the list,
  // where Herdr picks by its own order, which folders don't change.
  closed(sp) {
    const was = this.front;
    if (!was?.id || sp.some((s) => s.id === was.id)) return;
    this.front = null;
    // A machine going away takes its spaces with it: nothing was closed.
    if (was.machine && !sp.some((s) => s.machine === was.machine)) return;
    if (was.near && sp.some((s) => s.id === was.near)) run("space.select", { id: was.near });
  }

  // The dialog editing a space: its name, and the folder it is pinned to, empty
  //  to follow its terminals; the folder field's hints and picker are the folder dialog's.
  editSpace(id, machine, overlay, cx) {
    const space = spaces().find((x) => x.id === id);
    this.editing = { space: id, machine, overlay };
    this.fields = ["name", "path"];
    this.name = InputState.new({ value: space?.name ?? "" });

    const pinned = space ? folders(machine).pins?.[localId(space)] ?? null : null;
    this.live = space ? place({ ...space, machine }, panes()) : "";
    this.path = InputState.new({ value: pinned ?? this.live, placeholder: "Empty: follow its terminals" });
    if (space && !pinned) this.fillSessionFolder(space, machine, cx);

    this.mirror = false;
    this.nameMirror = false;
    this.chosenMode = space ? folders(machine).restores?.[localId(space)] ?? null : null;
    this.chosenEvery = everyMode();
    this.colorState(space ? folders(machine).colors?.[localId(space)] ?? null : null, fillOf(shared("space.colors")?.[id] ?? "ansi6"));
    this.dialogFields("path", (cx) => this.saveSpace(cx), cx);
  }

  // Both dialogs' text fields: hints answer the field being typed in, except the name; Enter saves.
  dialogFields(focused, save, cx) {
    this.focused = focused;
    this.hints = [];
    this.hintFor = null;
    this.hintAt = 0;
    this.hintSeq = 0;
    this.problem = null;

    for (const field of this.fields) {
      this[field].on("focus", (_e, cx) => { this.focused = field; cx.notify(); });
      this[field].on("change", (_e, cx) => { this.problem = null; if (this.focused === field && field !== "name") this.suggest(field, cx); });
      this[field].on("submit", (_e, cx) => save(cx));
    }

    this[focused].focus();
    cx.timer.after(300, () => this[focused].focus());
  }

  // The folder the space's last Claude Code session started in, which `hc-resume.py`
  //  records per terminal; a terminal's own folder stays at the one it was made in.
  fillSessionFolder(space, machine, cx) {
    const terminals = agents().filter((a) => a.space === space.id).map((a) => a.address);
    if (terminals.length === 0) return;

    const script = 'cd "${XDG_STATE_HOME:-$HOME/.local/state}/claude-hc-resume/${HC_SESSION:-default}" 2>/dev/null && ls -t -- "$@" 2>/dev/null | head -1 | xargs -r sed -n 2p';
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", script, "sh", ...terminals], { on: machine }).catch(() => null);
      const folder = r?.code === 0 ? r.stdout.trim() : "";
      if (!folder || this.path.value() !== this.live) return;

      this.live = folder;
      this.path.set_value(folder);
      cx.notify();
    });
  }

  // A folder left as found pins nothing, so the space keeps following its terminals;
  //  a name left as shown renames nothing, so a space nobody named keeps following its folder.
  saveSpace(cx) {
    const { space: id, machine, overlay } = this.editing;
    const space = spaces().find((x) => x.id === id);
    if (!space) return closeOverlay(overlay);

    const name = this.name.value().trim(), folder = this.path.value().trim();
    const pinned = folders(machine).pins?.[localId(space)] ?? null;
    const save = (full) => {
      if (name && name !== space.name) run("space.rename", { id, name });
      if (full !== pinned) pin(space, full);
      if (this.color !== (folders(machine).colors?.[localId(space)] ?? null)) paintSpace(space, machine, this.color);
      this.saveRestore(machine, (data) => {
        const { [localId(space)]: _, ...restores } = data.restores ?? {};
        return { ...data, restores: this.chosenMode ? { ...restores, [localId(space)]: this.chosenMode } : restores };
      });
      closeOverlay(overlay);
    };
    if (!folder) return save(null);
    if (!pinned && folder === this.live && folder === place({ ...space, machine }, panes())) return save(null);

    cx.spawn(async (cx) => {
      const full = await expand(machine, folder).catch(() => null);
      if (await isFolder(machine, full)) return save(full.replace(/(.)\/+$/, "$1"));
      this.problem = `${folder} is not a folder${machine ? ` on ${machine}` : ""}.`;
      cx.notify();
    });
  }

  spaceEditView(t) {
    const { machine, overlay } = this.editing;
    const { button, field, choice } = dialogParts(t);
    return v_flex().id("space-edit").w_full().p(20).gap(16).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => this.editKey(e, cx))
      .child(div().text_size(15).font_semibold().child("Edit space"))
      .child(field("Name", this.name, null))
      .child(field("Folder", this.path, "Its folder, git status and folder rules go by this one. Filled with where its last Claude Code session started.",
        machine ? null : button("space-choose", "Choose…", false, (_e, cx) => this.choose(cx))))
      .when(this.hintFor === "path" && this.hints.length > 0, (el) => el.child(this.hintList("path", t)))
      .child(this.colorPart(t, { fill: t.input, label: "Automatic: the least used color", mark: "mods/folders/auto.svg" }, false))
      .children(this.restoreChoices(choice, "As its folder"))
      .when(Boolean(this.problem), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.problem)))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("space-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(button("space-save", "Save", true, (_e, cx) => this.saveSpace(cx))));
  }

  // A start folder is one folder that is there: `space.new` starts no terminal anywhere else.
  saveFolder(cx) {
    const { id, machine, fresh, overlay } = this.editing;
    const name = this.name.value().trim(), path = this.path.value().trim() || null, match = this.match.value().trim() || null;
    const save = () => {
      // A folder deleted while its dialog was open isn't made again; a new one is made now.
      saveFolders(machine, (f) => {
        const list = fresh && !f.list.some((x) => x.id === id) ? [...f.list, { id, name: NEW_FOLDER, folded: false }] : f.list;
        return { ...f, list: list.map((x) => x.id === id ? { ...x, name: name || x.name, path, match, color: this.color, restore: this.chosenMode } : x) };
      });
      this.saveRestore(machine, null);
      closeOverlay(overlay);
    };
    if (!path) return save();
    if (/[*?[]/.test(path)) {
      this.problem = "Start new spaces in takes one folder, not a pattern: patterns go in Collect spaces from.";
      cx.notify();
      return;
    }
    cx.spawn(async (cx) => {
      if (await isFolder(machine, await expand(machine, path).catch(() => null))) return save();
      this.problem = `${path} is not a folder${machine ? ` on ${machine}` : ""}.`;
      cx.notify();
    });
  }

  // The name, while it follows the start folder, set to that folder's last part.
  follow() {
    const part = lastPart(this.path.value());
    if (this.nameMirror && part && part !== this.name.value()) this.name.set_value(part);
  }

  // A field's text completed: the start folder from the folder's machine; the
  // rules' last part the same, or as a bare name from the folders the open
  // spaces there work in. A slower answer to an older value is dropped.
  suggest(field, cx) {
    const seq = ++this.hintSeq, { machine } = this.editing, value = this[field].value();
    const part = (field === "match" ? value.split(",").at(-1) : value).trim();
    const show = (hints, cx) => { this.hints = hints; this.hintFor = field; this.hintAt = 0; cx.notify(); };
    if (!part) return show([], cx);
    if (!/[\\/~]/.test(part)) {
      if (field !== "match") return show([], cx);
      const ps = panes(), mine = spaces().filter((s) => (s.machine ?? null) === machine);
      return show([...new Set(mine.map((s) => lastPart(place(s, ps) ?? "")))].filter((n) => n && n !== part && n.startsWith(part)).slice(0, 8), cx);
    }
    cx.spawn(async (cx) => {
      const full = await expand(machine, part);
      const r = await exec("sh", ["-c", 'ls -d -- "$1"*/ 2>/dev/null | head -8', "sh", full], { on: machine }).catch(() => null);
      if (seq !== this.hintSeq) return;
      const home = homes[key(machine)], tilde = (d) => part.startsWith("~") && home && d.startsWith(home) ? `~${d.slice(home.length)}` : d;
      show((r?.stdout ?? "").split("\n").filter(Boolean).map((d) => tilde(d.replace(/\/+$/, ""))).filter((d) => d !== part), cx);
    });
  }

  takeHint(hint, cx) {
    const field = this.hintFor, input = this[field];
    const parts = field === "match" ? input.value().split(",") : [""];
    parts[parts.length - 1] = (parts.length > 1 ? " " : "") + hint;
    const next = parts.join(",");
    input.set_value(next);
    input.set_selected_range({ start: next.length, end: next.length });
    input.focus();
    this.suggest(field, cx);
  }

  // Up and down walk the hints and Tab takes one; with none shown, Tab goes to
  // the next field and Shift+Tab to the one before.
  editKey(e, cx) {
    const shown = this.hintFor === this.focused ? this.hints : [];
    if (e.key === "escape" && shown.length) this.hints = [];
    else if (e.key === "escape") return closeOverlay(this.editing.overlay);
    else if ((e.key === "down" || e.key === "up") && shown.length) this.hintAt = (this.hintAt + (e.key === "down" ? 1 : shown.length - 1)) % shown.length;
    else if (e.key === "tab" && !e.modifiers.shift && shown.length) this.takeHint(shown[this.hintAt], cx);
    else if (e.key === "tab") {
      const fields = [...this.fields, "hex"], next = fields[(fields.indexOf(this.focused) + (e.modifiers.shift ? fields.length - 1 : 1)) % fields.length];
      this.hints = [];
      this.focused = next;
      this[next].focus();
    }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  hintList(field, t) {
    return v_flex().id(`folder-hints-${field}`).mt(-10).p(4).gap(1).rounded(8).border_1().border_color(t.input).bg(t.background)
      .children(this.hints.map((h, i) => div().id(`folder-hint-${field}-${i}`).h(24).px(8).flex().items_center().rounded(5).cursor_pointer()
        .text_size(12.5).when(i === this.hintAt, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.takeHint(h, cx)).child(h)));
  }

  // The system's folder picker, for this computer: home written as "~".
  choose(cx) {
    cx.spawn(async (cx) => {
      const picked = await pickFolder({ prompt: "Start new spaces in" });
      if (!picked) return;
      this.path.set_value(picked.startsWith(home()) ? `~${picked.slice(home().length)}` : picked);
      if (this.mirror) this.match.set_value(this.path.value());
      this.follow();
      cx.notify();
    });
  }

  // A machine's folders, each with its spaces and the machines it takes in,
  // then the spaces in none. A worktree goes where its checkout's space goes.
  // Every space goes in `seen` in this order, folded away (`hidden`) or not,
  // for the keys that step through the list.
  foldered(rows, machine, t, collapsed, { guests = [], nested = false, hidden = false, seen = [] } = {}) {
    const draw = (r, away) => {
      seen.push({ id: r.w.id, shown: !away, folder: r.folder });
      return away ? [] : [collapsed ? this.compact(r, t) : this.row(r, t)];
    };
    const f = folders(machine), { list } = f, ps = panes();
    let parent = null;
    const placed = rows.map((r) => {
      if (!r.tree) parent = folderOf(r.w, f, ps);
      return { ...r, folder: parent, nested };
    });
    return [
      ...list.flatMap((f, n) => {
        const inside = placed.filter((r) => r.folder === f.id);
        const visitors = guests.filter((g) => g.folder === f.id);
        const counted = [...inside, ...visitors.flatMap((g) => g.rows)];
        const away = hidden || f.folded;
        return [
          ...(hidden ? [] : [this.folderHead(f, n, machine, counted, t, collapsed)]),
          ...inside.flatMap((r) => draw(r, away)),
          ...visitors.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { nested: true, hidden: away, seen })),
          ...(away || collapsed ? [] : this.archived(machine, f.id, list, t, nested)),
        ];
      }),
      ...placed.filter((r) => !r.folder).flatMap((r) => draw(r, hidden)),
      ...(hidden || collapsed ? [] : this.archived(machine, null, list, t, nested)),
    ];
  }

  folderHead(f, n, machine, inside, t, collapsed) {
    const status = URGENT.find((s) => inside.some((r) => r.w.status === s));
    const target = this.pressed !== null && this.overFolder === f.id;
    // A folder dragged over this one: a line where it would go, as for spaces.
    const moving = this.moving, aimed = moving && moving.id !== f.id && this.overMove === f.id;
    // As tall as a space's row, with an 18px tile where a space has its avatar.
    const head = h_flex().relative().id(`folder-${f.id}`).h(30).flex_none().px(collapsed ? 2 : 8).gap(9).items_center().rounded(8)
      .text_color(t.foreground).cursor_pointer()
      .when(target, (el) => el.bg(t.selected).border_1().border_color(t.accent))
      .when(!target, (el) => el.hover((s) => s.bg(t.hover)))
      .when(Boolean(moving) && moving.id === f.id && this.overMove !== f.id, (el) => el.opacity(0.5))
      .when(Boolean(aimed), (el) => el.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(moving.index < n, (line) => line.bottom(0)).when(moving.index > n, (line) => line.top(0))))
      .on_mouse_down("left", () => { this.moving = { machine, id: f.id, index: n }; this.overMove = f.id; })
      .on_mouse_move((_e, cx) => {
        if (this.pressed !== null && this.overFolder !== f.id) { this.overFolder = f.id; this.over = null; cx.notify(); }
        const over = this.moving && (this.moving.machine ?? null) === (machine ?? null) ? f.id : null;
        if (this.moving && this.overMove !== over) { this.overMove = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.pressed !== null) this.drop(this.pressed, f.id);
        else if (this.moving && this.moving.id !== f.id && this.overMove === f.id) this.reorder(machine, this.moving.id, f.id);
        this.endDrag();
        cx.notify();
      })
      .on_click(() => this.toggleFolder(machine, f.id))
      .on_mouse_down("right", () => openOverlay({ mod: "folders", kind: "popup", width: 210, height: 160, props: { folderMenu: f.id, machine } }));
    // Built like a space's avatar: a filled 18px tile in the folder's color, its mark in white.
    const tile = h_flex().size(18).flex_none().rounded(5).items_center().justify_center().bg(f.color ? (MARK[f.color] ?? f.color) : t.dim)
      .child(svg("mods/workspace-chrome/folder.svg").size(13).text_color("#ffffff"));
    if (collapsed) return head.justify_center().child(tile);
    return head
      .child(tile)
      .child(div().flex_1().min_w(0).truncate().font_medium().child(f.name))
      // Folded, it still says when something in it is running or needs you.
      .when(f.folded && status === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)))
      .when(f.folded && Boolean(status) && status !== "working", (el) => el.child(div().flex_none().text_color(tone(t, status)).child(glyph(status))))
      .child(div().id(`folder-add-${f.id}`).flex_none().px(4).rounded(4).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); newSpaceIn(machine, f.id); }).child("+"))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(inside.length)))
      .child(svg(`mods/workspace-chrome/chevron-${f.folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim));
  }

  folderMenuView(t) {
    const { id, machine, overlay } = this.folderMenu;
    const item = (key, label, action) => menuItem(t, overlay, key, label, action);
    const current = folders(machine).list.find((x) => x.id === id)?.color ?? null;
    const swatch = (color) => div().id(`folder-color-${color ?? "grey"}`).size(20).flex_none().rounded(10).cursor_pointer()
      .bg(color ? MARK[color] : t.dim).border_2().border_color(color === current ? t.foreground : t.popover)
      .hover((s) => s.border_color(t.muted)).on_click(() => { this.paint(machine, id, color); closeOverlay(overlay); });
    return v_flex().id("folder-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(h_flex().px(8).pt(6).pb(8).gap(6).items_center().children([null, ...Object.keys(MARK)].map(swatch)))
      .child(item("folder-space", "New space here", () => sidebarJob({ do: "new", machine, id })))
      .child(item("folder-edit", "Edit folder…", () => openOverlay({ mod: "folders", kind: "dialog", width: 460, props: { edit: id, machine } })))
      .child(item("folder-delete", "Delete folder", () => {
        // Its archived spaces stay, in no folder.
        saveFolders(machine, (f) => ({
          ...f,
          list: f.list.filter((x) => x.id !== id),
          of: Object.fromEntries(Object.entries(f.of).filter(([, v]) => v !== id)),
          archive: (f.archive ?? []).map((e) => e.folder === id ? { ...e, folder: null } : e),
        }));
      }));
  }

  // Herdr's own space menu (the `menu` mod) with the space's colour, git pull and
  // archive added. A colour of "auto" drops the choice, and the least used one
  // is picked again.
  spaceMenuView(t) {
    const { id, machine, git, folder, overlay } = this.spaceMenu, s = spaces().find((x) => x.id === id);
    if (!s) return div();
    const current = folders(machine).colors?.[localId(s)] ?? null;
    const paint = (color) => { paintSpace(s, machine, color); closeOverlay(overlay); };
    const swatch = (color) => div().id(`space-color-${color ?? "auto"}`).size(20).flex_none().rounded(10).cursor_pointer()
      .bg(color ? MARK[color] : t.input).border_2().border_color(color === current ? t.foreground : t.popover)
      .hover((el) => el.border_color(t.muted)).on_click(() => paint(color))
      .when(!color, (el) => el.flex().items_center().justify_center().child(svg("mods/folders/auto.svg").size(12).text_color(t.muted)));
    const item = (key, label, icon, action, tone = null) => menuItem(t, overlay, key, label, action, { icon: `mods/workspace-chrome/${icon}.svg`, tone });
    const worktree = (action, size) => () => openOverlay({ mod: "worktree", kind: "dialog", ...size, props: { space: id, action } });
    return v_flex().id("space-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(h_flex().px(8).pt(6).pb(8).gap(6).items_center().children([...Object.keys(MARK), null].map(swatch)))
      .child(item("space-edit", "Edit space…", "square-pen", () => openOverlay({ mod: "folders", kind: "dialog", width: 460, props: { editSpace: id, machine } })))
      .when(Boolean(git), (el) => el
        .child(item("space-pull", "Git pull", "git-branch", () => pull(s)))
        .child(item("space-worktree-new", "New worktree", "git-branch", worktree("new", { width: 440, height: 260 })))
        .child(item("space-worktree-open", "Open worktree", "git-branch", worktree("open", { width: 560, height: 480 }))))
      .when(git === "linked", (el) => el.child(item("space-worktree-remove", "Remove worktree", "git-branch", worktree("remove", { width: 440, height: 260 }))))
      .child(item("space-archive", "Archive", "archive", () => sidebarJob({ do: "archive", id, folder })))
      .child(item("space-close", "Close", "x", () => run("space.close", { id }), t.ansi1));
  }

  // The update toast's dialog: Update installs the release here; when that fails, or by choice,
  //  the prompt an agent updates the mods with, to copy into a new space.
  updateView(t) {
    const { overlay } = this.update, found = shared(UPDATE);
    if (!found) return div();

    const { button } = dialogParts(t), prompt = updatePrompt(found);
    const copy = (cx) => { cx.write_to_clipboard(prompt); this.copied = true; cx.notify(); };
    const update = (_e, cx) => {
      this.installing = true;
      this.failure = null;
      cx.notify();
      cx.spawn(async (cx) => {
        this.failure = await install(found.latest);
        this.installing = false;
        this.agent = Boolean(this.failure);
        cx.notify();
      });
    };
    const agentPart = v_flex().gap(10)
      .child(div().text_size(12.5).text_color(t.muted).child("Create a new space and give its agent this prompt:"))
      .child(div().id("update-prompt").p(10).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).child(prompt))
      .child(h_flex().gap(8).justify_end()
        .child(button("update-copy", this.copied ? "Copied" : "Copy", false, (_e, cx) => copy(cx)))
        .child(button("update-space", "Copy and open a new space", false, (_e, cx) => {
          copy(cx);
          sidebarJob({ do: "new", machine: null, id: null });
          closeOverlay(overlay);
        })));
    return v_flex().id("update").w_full().p(20).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e) => { if (e.key === "escape") closeOverlay(overlay); })
      .child(div().text_size(15).font_semibold().child(`Update herdr-mods to ${found.latest}`))
      .child(div().text_size(12.5).text_color(t.muted).child(this.installing
        ? "Downloading the release and running its just deploy…"
        : "Update downloads the release and runs its just deploy, which needs curl, tar, just and jq."))
      .when(Boolean(this.failure), (el) => el.child(v_flex().gap(4)
        .child(div().text_size(12.5).text_color(t.ansi1).child("The update failed:"))
        .child(div().p(8).rounded(6).bg(t.background).text_size(11.5).text_color(t.muted).child(this.failure ?? ""))))
      .when(Boolean(this.agent), (el) => el.child(agentPart))
      .child(h_flex().pt(4).gap(8)
        .child(button("update-stop", "Stop checking", false, () => { stopChecking(); closeOverlay(overlay); }))
        .child(div().flex_1())
        .when(!this.agent, (el) => el.child(button("update-agent", "Use an agent", false, (_e, cx) => { this.agent = true; cx.notify(); })))
        .when(!this.installing, (el) => el.child(button("update-install", this.failure ? "Try again" : "Update", true, update))));
  }

  archivedMenuView(t) {
    const { id, machine, overlay } = this.archivedMenu;
    const entry = (folders(machine).archive ?? []).find((x) => x.id === id);
    const item = (key, label, icon, action, tone = null) => menuItem(t, overlay, key, label, () => { if (entry) action(); }, { icon, tone });
    const mode = entry ? restoreMode(machine, entry) : "resume";
    const restoreItem = (key, choice) => item(key, RESTORE_LABEL[choice], "mods/folders/archive-restore.svg", () => sidebarJob({ do: "restore", machine, id, mode: choice }));
    return v_flex().id("archived-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(restoreItem("archived-restore", mode))
      .child(restoreItem("archived-restore-other", otherMode(mode)))
      .child(item("archived-delete", "Delete", "mods/folders/trash.svg", () => forget(machine, id), t.ansi1));
  }

  // An archive's right-click menu: how its folder restores a Claude Code tab, and how every folder does.
  archiveMenuView(t) {
    const { folder, machine, overlay } = this.archiveMenu;
    const own = folders(machine).list.find((x) => x.id === folder)?.restore ?? null, every = everyMode();
    const heading = (label) => div().px(10).pt(6).pb(2).text_size(11.5).text_color(t.dim).child(label);
    const item = (key, label, chosen, action) => menuItem(t, overlay, key, label, action, { checked: chosen });
    return v_flex().id("archive-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .when(Boolean(folder), (el) => el
        .child(heading("Restoring in this folder"))
        .child(item("archive-folder-every", `As every folder: ${MODE_NAME[every].toLowerCase()}`, own === null, () => this.setRestore(machine, folder, null)))
        .child(item("archive-folder-resume", MODE_NAME.resume, own === "resume", () => this.setRestore(machine, folder, "resume")))
        .child(item("archive-folder-new", MODE_NAME.new, own === "new", () => this.setRestore(machine, folder, "new"))))
      .child(heading("Restoring in every folder"))
      .child(item("archive-every-resume", MODE_NAME.resume, every === "resume", () => setEvery("resume")))
      .child(item("archive-every-new", MODE_NAME.new, every === "new", () => setEvery("new")));
  }

  editView(t) {
    const { machine, overlay } = this.editing;
    const { button, field, choice } = dialogParts(t);
    return v_flex().id("folder-edit").w_full().p(20).gap(16).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => this.editKey(e, cx))
      .child(div().text_size(15).font_semibold().child("Edit folder"))
      .child(field("Name", this.name, null))
      .child(field("Start new spaces in", this.path, "Its + and New space here open a space there.",
        machine ? null : button("folder-choose", "Choose…", false, (_e, cx) => this.choose(cx))))
      .when(this.hintFor === "path" && this.hints.length > 0, (el) => el.child(this.hintList("path", t)))
      .child(field("Collect spaces from", this.match,
        "Spaces working in these folders join this one. Comma-separated: a folder name like web, or a path like ~/code/client-*."))
      .when(this.hintFor === "match" && this.hints.length > 0, (el) => el.child(this.hintList("match", t)))
      .child(this.colorPart(t, { fill: t.dim, label: "Grey", mark: null }, true))
      .children(this.restoreChoices(choice, "As every folder"))
      .when(Boolean(this.problem), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.problem)))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("folder-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(button("folder-save", "Save", true, (_e, cx) => this.saveFolder(cx))));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null })).filter((r) => this.shown.has(r.w.id));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      const top = { ...r, tree: null, kids: 0 };
      out.push(top);
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      top.kids = kids.length;
      if (this.foldedRepos.has(r.g.repo)) continue;
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    return out;
  }

  toggleRepo(repo, cx) {
    this.foldedRepos.has(repo) ? this.foldedRepos.delete(repo) : this.foldedRepos.add(repo);
    localStorage.setItem("repos.folded", JSON.stringify([...this.foldedRepos]));
    cx.notify();
  }

  // Whether a machine's spaces are still coming in.
  machineLoading(m) {
    const layout = machines().find(k => k.name === m)?.layout;
    return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
      || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
  }

  loadingRow(m, t, collapsed) {
    return div().id(`machine-loading-${m ?? "local"}`).h(30).flex_none().px(8).text_size(13).text_color(t.dim).child(collapsed ? "…" : "Loading…");
  }

  // A machine's header and, unless it's folded, its folders and spaces. In a
  // folder on this computer (`nested`) the header is indented like the
  // folder's spaces, and so are the machine's spaces.
  machineSection(m, mine, t, collapsed, { nested = false, guests = [], hidden = false, seen = [] } = {}) {
    const machine = this.machines.find(k => k.name === m);
    const connected = !m || machine?.state === "connected";
    const folded = this.folded.has(m);
    // Drawn as the agents list's group headers: the first under the heading, later ones 8px apart.
    const first = !m && !nested;
    const tool = (id, label, icon, action) => div().id(id).size(20).flex_none().flex().items_center().justify_center().rounded(4)
      .role("button").accessibility_label(label).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); action(); }).child(svg(`mods/workspace-chrome/${icon}.svg`).size(12));
    const head = h_flex().id(`machine-${m ?? "local"}`).when(!first, el => el.pt(8)).h(first ? 22 : 30).flex_none().pl(collapsed ? 2 : nested ? 26 : 8).pr(collapsed ? 2 : 8).gap(4).items_center()
      .text_size(11).font_medium().text_color(t.dim)
      .on_click((_e, cx) => {
        folded ? this.folded.delete(m) : this.folded.add(m);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(14).flex_none())
      .when(!collapsed, el => el.child(div().flex_1().min_w(0).truncate().child(m ?? "This computer"))
        .when(!connected, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
        .when(connected, el => el.child(tool(`machine-folder-${m ?? "local"}`, "New folder here", "folder-plus", () => this.newFolder(m))))
        .when(connected, el => el.child(tool(`machine-add-${m ?? "local"}`, "New space here", "plus", () => newSpaceIn(m, null))))
        .child(div().size(6).rounded_full().flex_none().bg(connected ? t.ansi2 : t.dim))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12).flex_none()));
    const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(30).flex_none().pl(nested ? 26 : 8).pr(8).gap(8).items_center().rounded(8)
      .text_size(13).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => newSpaceIn(m, null))
      .child(svg("mods/workspace-chrome/plus.svg").size(12)).when(!collapsed, el => el.child("New space there"));
    const body = mine.length || guests.length ? this.foldered(mine, m, t, collapsed, { guests, nested, hidden: hidden || folded, seen })
      : [this.machineLoading(m) ? this.loadingRow(m, t, collapsed) : empty];
    return hidden ? [] : [head, ...(folded ? [] : body)];
  }

  // The rows, under a header per machine once one isn't this computer. A
  // machine a folder here takes in shows in that folder instead. `seen`
  // collects the spaces in this order (see foldered).
  grouped(t, collapsed, seen = []) {
    const rows = this.ordered(), ps = panes();
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name)])].sort();
    const guests = remote.map((m) => {
      const mine = rows.filter((r) => r.w.machine === m);
      return { m, rows: mine, folder: machineFolder(m, mine, ps) };
    });
    const housed = guests.filter((g) => g.folder);
    const loose = guests.filter((g) => !g.folder);
    const local = rows.filter((r) => !r.w.machine);
    if (!loose.length) {
      return this.machineLoading(null) && !local.length && !housed.length ? [this.loadingRow(null, t, collapsed)] : this.foldered(local, null, t, collapsed, { guests: housed, seen });
    }
    return [
      ...this.machineSection(null, local, t, collapsed, { guests: housed, seen }),
      ...loose.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { seen })),
    ];
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one.
  gitTail(g, tree, w, t) {
    const name = w.name;
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(4)
      .justify_end()
      .items_center()
      .text_size(11)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().id(`space-pull-${w.id}`).flex_none().px(2).rounded(4).cursor_pointer().text_color(t.ansi1)
        .hover((s) => s.bg(t.hover)).role("button").accessibility_label(`Pull ${w.name}`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); pull(w); }).child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree, folder, nested, kids = 0 }, t) {
    const on = w.active;
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    // A checkout with worktrees folds them as an agent folds its sub-agents: hovered, its
    // avatar turns into the arrow; folded, a dim count at the end says how many and opens them.
    const folded = kids > 0 && this.foldedRepos.has(g.repo);
    const stop = (_e, cx) => cx.stop_propagation();
    const toggle = (_e, cx) => { cx.stop_propagation(); this.toggleRepo(g.repo, cx); };
    const indent = folder || nested ? 26 : 8;
    // The tree lines run from the center of the checkout's 18px avatar.
    const line = indent + 8.25;
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .pl(indent)
      .pr(8)
      .h(30)
      .flex_none()
      .justify_center()
      .rounded(8)
      .role("button")
      .accessibility_label(w.name)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_hover((over, cx) => this.hover(w.id, over, cx))
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === i && this.pressed !== i, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(this.pressed < i, line => line.bottom(0))
          .when(this.pressed > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces()[this.pressed];
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;
        if (this.pressed !== null && (this.over !== over || this.overFolder !== null)) {
          this.over = over;
          this.overFolder = null;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        // Dropped on a space: it goes to that place, and into that space's folder.
        if (from !== null && over === i && from !== i) { this.drop(from, folder); run("space.move", { id: spaces()[from].id, index: i + 1 }); }
        else if (from === i) select(w);
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => { this.hovered = null; cx.notify(); this.menu(w, folder); })
      // The same tree lines as sub-agents: from the checkout's avatar center, turning into the branch icon.
      .when(tree === "├─", el => el.child(div().absolute().left(line).top(0).bottom(0).w(1.5).bg(t.input)))
      .when(Boolean(tree), el => el.child(div().absolute().left(line).top(-4).h(19).w(9.75).border_l(1.5).border_b(1.5).rounded_bl(6).border_color(t.input)))
      .child(
        h_flex()
          .w_full().min_w(0)
          .gap(8)
          .items_center()
          .when(Boolean(tree), el => el.pl(20).child(h_flex().size(18).flex_none().items_center().justify_center()
            .child(svg("mods/workspace-chrome/branch.svg").size(16).text_color(t.dim))))
          .when(!tree && kids > 0 && this.hovered === w.id, el => el.child(h_flex().id(`space-fold-${w.id}`).size(18).flex_none().items_center().justify_center()
            .role("button").accessibility_label(folded ? "Expand worktrees" : "Collapse worktrees")
            .on_mouse_down("left", stop).on_click(toggle)
            .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12).text_color(t.foreground))))
          .when(!tree && !(kids > 0 && this.hovered === w.id), el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(11).font_bold().text_color("#ffffff").child(initial(w.name))))
          .child(div().min_w(0).max_w(150).truncate().text_color(t.foreground).child(w.name))
          .child(g ? this.gitTail(g, tree, w, t) : div().flex_1())
          .when(folded, el => el.child(div().id(`space-count-${w.id}`).h(20).min_w(20).px(4).flex_none().flex().items_center().justify_center().rounded(4)
            .text_size(11).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label("Expand worktrees")
            .on_mouse_down("left", stop).on_click(toggle).child(String(kids))))
          .when(this.hovered === w.id, el => el.child(this.tool(`space-archive-${w.id}`, "Archive space", "mods/workspace-chrome/archive.svg", t, (cx) => this.archive(w, folder, cx)))),
      );
  }

  hover(id, over, cx) {
    if (over) this.hovered = id;
    else if (this.hovered === id) this.hovered = null;
    cx.notify();
  }

  // A 20px icon button inside a row, which neither drags nor selects the row.
  tool(id, label, icon, t, action) {
    return h_flex().id(id).size(20).flex_none().items_center().justify_center().rounded(4).text_color(t.dim)
      .role("button").accessibility_label(label).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((click, cx) => { cx.stop_propagation(); action(cx, click); })
      .child(svg(icon).size(12));
  }

  // A folder's archived spaces (folder null: those in none, or in a folder since
  // deleted), newest first, behind one row at the folder's end.
  archived(machine, folder, list, t, nested) {
    const ids = new Set(list.map((x) => x.id));
    const mine = (folders(machine).archive ?? []).filter((e) => (ids.has(e.folder) ? e.folder : null) === folder).reverse();
    if (!mine.length) return [];
    const at = `${machine ?? ""}/${folder ?? ""}`, open = this.openArchives.has(at);
    const indent = folder || nested ? 26 : 8;
    const head = h_flex().id(`archive-${at}`).h(30).flex_none().pl(indent).pr(8).gap(8).items_center().rounded(8)
      .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .role("button").accessibility_label(open ? "Hide archived spaces" : "Show archived spaces")
      .on_click((_e, cx) => this.toggleArchive(at, cx))
      .on_mouse_down("right", () => openOverlay({ mod: "folders", kind: "popup", width: 250, height: 230, props: { archiveMenu: true, folder, machine } }))
      .child(h_flex().size(18).flex_none().items_center().justify_center().child(svg("mods/workspace-chrome/archive.svg").size(13)))
      .child(div().flex_1().min_w(0).truncate().child("Archive"))
      .child(div().flex_none().text_size(11.5).child(String(mine.length)))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none());
    return open ? [head, ...mine.map((e) => this.archivedRow(machine, e, indent, t))] : [head];
  }

  // Hovered, its age turns into the restore button; deleting is only in the right-click menu, so a stray click loses nothing.
  archivedRow(machine, e, indent, t) {
    return h_flex().id(`archived-${e.id}`).h(30).flex_none().pl(indent).pr(8).gap(8).items_center().rounded(8)
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_hover((over, cx) => this.hover(e.id, over, cx))
      .on_mouse_down("right", (_e, cx) => { this.hovered = null; cx.notify(); openOverlay({ mod: "folders", kind: "popup", width: 230, height: 110, props: { archivedMenu: e.id, machine } }); })
      .child(h_flex().size(18).flex_none().rounded(5).bg(t.input).items_center().justify_center().text_size(11).font_bold()
        .child(initial(e.label)))
      .child(div().flex_1().min_w(0).truncate().child(e.label))
      .child(this.hovered === e.id ? this.restoreTool(machine, e, t)
        : div().flex_none().text_size(11).text_color(t.dim).child(ago(e.at)));
  }

  // Restores the way the entry's folder says; with Shift, the other way.
  restoreTool(machine, e, t) {
    const mode = restoreMode(machine, e), other = otherMode(mode);
    const label = `${RESTORE_LABEL[mode]} (Shift: ${RESTORE_LABEL[other].toLowerCase()})`;
    return this.tool(`archived-restore-${e.id}`, label, "mods/folders/archive-restore.svg", t,
      (cx, click) => this.restore(machine, e, click.modifiers.shift ? other : mode, cx)).tooltip(label);
  }

  saveOpenArchives() {
    localStorage.setItem("archive.open", JSON.stringify([...this.openArchives]));
  }

  endDrag() {
    this.pressed = null; this.over = null; this.overFolder = null; this.moving = null; this.overMove = null;
  }

  toggleArchive(at, cx) {
    this.openArchives.has(at) ? this.openArchives.delete(at) : this.openArchives.add(at);
    this.saveOpenArchives();
    cx.notify();
  }

  compact({ w, i }, t) {
    return h_flex()
      .id(`space-${w.id}`)
      .h(26)
      .flex_none()
      .justify_center()
      .gap(4)
      .when(w.active, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => select(w))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().text_color(tone(t, w.status)).child(glyph(w.status)));
  }

  render() {
    return readingOnce(() => recordFailures("folders", () => this.draw()));
  }

  draw() {
    const t = theme();
    if (this.folderMenu) return this.folderMenuView(t);
    if (this.archivedMenu) return this.archivedMenuView(t);
    if (this.archiveMenu) return this.archiveMenuView(t);
    if (this.spaceMenu) return this.spaceMenuView(t);
    if (this.update) return this.updateView(t);
    if (this.snapshots) return this.snapshotsView(t);
    if (this.editing?.space) return this.spaceEditView(t);
    if (this.editing) return this.editView(t);
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      const chosen = folders(p.machine ?? null).colors?.[localId(p)];
      if (chosen && kept[p.id] !== chosen) { kept[p.id] = chosen; changed = true; }
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    // While a space in a folder is dragged, a place to drop it out of the folder.
    const dragged = this.pressed !== null ? spaces()[this.pressed] : null;
    const leaving = Boolean(dragged && folderOf(dragged, folders(dragged.machine ?? null), panes()));
    const button = (id, label, icon, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .role("button").accessibility_label(label).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(svg(`mods/workspace-chrome/${icon}.svg`).size(14));
    const seen = [], rows = this.grouped(t, collapsed, seen);
    this.seen = seen;
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().id("spaces-heading").h(32).flex_none().pl(16).pr(10).items_center().justify_between().text_size(12).font_medium().text_color(t.dim)
        .when(!collapsed, el => el.child(div().text_color(t.muted).child("Spaces")))
        .child(h_flex().gap(2)
          .when(!collapsed, el => el.child(button("snapshots-open", "Snapshots", "clock", () => openOverlay({ mod: "folders", kind: "dialog", width: 520, props: { snapshots: true } }))))
          .when(!collapsed, el => el.child(button("folder-new", "New folder", "folder-plus", () => this.newFolder(null))))
          .child(button("space-new", "New space", "plus", () => newSpaceIn(null, null)))))
      .child(v_flex().id("space-list").flex_1().min_h(0).overflow_y_scroll()
        // Released anywhere but on a space or a folder: out of its folder.
        .on_mouse_up("left", (_e, cx) => {
          if (this.pressed !== null) this.drop(this.pressed, null);
          this.endDrag();
          cx.notify();
        })
        .child(v_flex().id("space-content").w_full().flex_none().px(8).pb(8)
          .children(rows)
          .when(leaving && !collapsed, el => el.child(div().id("folder-out").mt(6).h(34).flex_none().flex().items_center().justify_center()
            .rounded(8).border_1().border_dashed().border_color(this.overFolder === "out" ? t.accent : t.border)
            .text_size(12).text_color(this.overFolder === "out" ? t.foreground : t.dim)
            .on_mouse_move((_e, cx) => { if (this.overFolder !== "out") { this.overFolder = "out"; this.over = null; cx.notify(); } })
            .child("Drop here to take it out of its folder")))));
  }
}
