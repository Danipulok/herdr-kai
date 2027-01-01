// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind; its agent's state as the `space_status`
// setting says. Click to switch, right-click for its menu, drag to reorder. The sort button orders the folders and the
// spaces in each by hand, by name or by recent activity (see `sort.js`).
//
// Folders (grown from Herdr's own spaces mod, see the README's source table): spaces dragged onto a folder's
// header go in it, dropped on a space they join its folder, dropped below the
// list they leave. A folder folds; right-click colors, edits or deletes it.
// A folder can start its new spaces in a folder, and collect the spaces
// working in folders matching its rules. A folder on this computer collects
// another machine too, with its header and spaces, when a rule matches the
// machine's name or the folder one of its spaces works in.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, openOverlay, hc, terminals, watchFolder, home, nextCommand } from "herdr";
import { FILE, JOB, agents, folders, key, layout, localId, machines, panes, pin, readSettled, readingOnce, saveFolders, setShared, shared, spaces } from "./store.js";
import { archive, forget } from "./archive.js";
import { keepChats } from "./recovery.js";
import { Repos, pull } from "./git.js";
import { RESTORE_LABEL, otherMode, restore, restoreMode } from "./restore.js";
import { MARK, autoColor, fillOf } from "./colors.js";
import { inside } from "./hover.js";
import { agentStartFolder, folderOf, machineFolder, newSpaceIn, place, where } from "./rules.js";
import { SETTINGS, SETTINGS_FILE, SPACE_FOLDERS, busyAgents, readSettings, setting, settingsProblem, spaceFolders } from "./handoff.js";
import { report } from "./agents.js";
import { upgradeFiles } from "./migrations.js";
import { UPDATE, announceInstalled, checkUpdate } from "./update.js";
import { SPACE_SORTS, lastChanges, sortItems, spaceSort } from "./sort.js";
import { sortMenuHeight } from "./sort-menu.js";

/** @typedef {import("./types.js").Theme} Theme */
/** @typedef {import("./types.js").Folder} Folder */
/** @typedef {import("./types.js").Archived} Archived */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").NativeElement} NativeElement */
/** @typedef {import("herdr").SpaceInfo} Space */
/** @typedef {import("./git.js").Git} Git */
// A space as the list draws it: `i` its place in Herdr's order, `tree` its worktree line, `kids` its worktrees.
/**
 * @typedef {{ w: Space, i: number, g: Git | null, tree: string | null, kids: number, folder?: string | null,
 *   nested?: boolean, under?: string[] }} Row
 * @typedef {{ id: string, shown: boolean, folder: string | null }} Seen
 * @typedef {import("./handoff.js").SpaceFolders} Named
 * @typedef {{ m: string, rows: Row[], folder: string | null }} Guest
 * @typedef {{ name: string, state: string, temporary?: boolean }} Machine
 * @typedef {{ id: string, machine: string | null, folder: string | null, near: string | null }} Front
 * @typedef {{ guests?: Guest[], nested?: boolean, hidden?: boolean, seen?: Seen[], named?: Named, host?: string }} Placing
 */
// `layout()` in `herdr.d.ts` is `unknown`; these are the fields of its nodes the sidebar reads.
/** @typedef {{ id?: string, active?: string, size?: { px?: number }, children?: LayoutNode[] }} LayoutNode */

const URGENT = ["blocked", "done", "working"];
// A space's name and its git tail never shrink below this, so a short one ("api")
//  stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;

// A name's whole leading emoji. Newer pictographs such as 🖥 may be drawn as emoji
//  without VS16; a trailing selector, modifier or joiner means only part of a glyph matched.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
// An avatar's emoji or letter, nudged onto the tile's centre: centred as text, a letter sat
//  about 1px left of it and 0.5px above (measured on `herdr-app shot` at 1.33 scale).
/** @param {string} name */
const initial = (name) => div().relative().left(0.75).top(0.375).child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));

// A saved list read back as a set; a broken one starts empty instead of stopping the sidebar.
/**
 * @param {string} key
 * @returns {Set<string | null>}
 */
function savedSet(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) ?? "[]"));
  } catch {
    return new Set();
  }
}

/**
 * @param {Set<string | null>} set
 * @param {string} key
 * @param {string | null} item
 */
function toggleSaved(set, key, item) {
  if (!set.delete(item)) set.add(item);
  localStorage.setItem(key, JSON.stringify([...set]));
}

/** @param {number} at */
const ago = (at) => {
  const m = Math.floor((Date.now() - at) / 60000);
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
};

/**
 * @param {LayoutNode | undefined} node
 * @param {string} id
 * @returns {LayoutNode | null}
 */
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
/** @param {Space} s */
function select(s) {
  if (find(/** @type {LayoutNode} */ (layout()), "view")?.active === "agent") {
    const tab = s.tabs.find((c) => c.active)?.id, mine = agents().filter((a) => a.space === s.id);
    const a = mine.find((a) => a.tab === tab) ?? mine[0];
    if (a) return run("agent.focus", { terminal: a.address });
    run("layout.select", { stack: "view", child: "main" });
  }
  run("space.select", { id: s.id });
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(/** @type {LayoutNode} */ (layout()), "sidebar")?.size?.px ?? Infinity) < 160;

// A space's agent state: Herdr's, but working while one of its agents runs a shell, monitor or workflow after its turn,
//  as the agent list shows it, unless one waits for you.
/** @param {Space} w */
const stateOf = (w) => (w.status !== "blocked" && agents().some((a) => a.space === w.id && busyAgents().includes(a.address)) ? "working" : w.status);

// A space speaks up only when something in it needs you.
/** @param {string | null} status */
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

/**
 * @param {Theme} t
 * @param {string | null} status
 */
export function tone(t, status) {
  return t[status ?? ""] ?? t.unknown;
}

// A spinner while an agent works, a dot when it waits for you or is done, nothing otherwise.
/**
 * @param {Theme} t
 * @param {string | null | undefined} status
 */
function statusMark(t, status) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900);
  if (status && URGENT.includes(status)) return div().flex_none().text_color(tone(t, status)).child(glyph(status));
  return null;
}

export class Sidebar {
  /** @param {Context} cx */
  constructor(cx) {
    /** @type {string | null} */
    this.overFolder = null;
    /** @type {{ machine: string | null, id: string, index: number } | null} */
    this.moving = null; // a folder being dragged
    /** @type {string | null} */
    this.overMove = null;
    this.repos = new Repos();
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    /** @type {Record<string, number>} */
    this.born = {};
    // The space in front at the last look and the folder it showed in, so a
    // space made from there (a key, the palette) can join it (see join).
    this.known = new Set(spaces().map((s) => s.id));
    /** @type {Front | null} */
    this.front = null;
    /** @type {Record<string, { at: number, from: Front }>} */
    this.coming = {}; // a new space -> { at, from: this.front then }
    /** @type {number | null} */
    this.pressed = null;
    /** @type {number | null} */
    this.over = null;
    /** @type {string | null} */
    this.hovered = null;
    /** @type {Machine[]} */
    this.machines = [];
    this.folded = savedSet("machines.folded");
    this.foldedRepos = savedSet("repos.folded");
    this.openArchives = savedSet("archive.open");
    // Not in the render: reading every agent there took a render past the shell's budget.
    /** @type {Set<string>} */
    this.placing = new Set();
    // Machines whose folders file was read, missing or not: until then their pins are unknown, and a pin made then
    //  would replace one the file holds.
    /** @type {Set<string>} */
    this.loaded = new Set();
    this.watching = false;
    cx.timer.every(1000, (cx) => readingOnce(() => this.pinAgentSpaces(spaces(), cx)));
    cx.timer.every(1000, () => readingOnce(() => this.keepChats()));
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Another screen may have changed them: read every machine's file again now and then.
    this.loadFolders(cx);
    announceInstalled();

    // A setting changed in the file or the dialog redraws the list within a few seconds, not at its next change.
    this.settingsShown = "";
    cx.timer.every(3000, (cx) => {
      const broken = settingsProblem();
      report("settings", "Settings not used", broken && `${SETTINGS_FILE.replace(home(), "~")}: ${broken}. Until it is fixed, every setting is at its default.`);
      const values = JSON.stringify(SETTINGS.map((spec) => setting(spec.key)));
      if (values === this.settingsShown) return;
      this.settingsShown = values;
      cx.notify();
    });
    // The first check waits for `update_check` as the settings migration leaves it.
    cx.spawn(async () => {
      await upgradeFiles();
      await readSettings();
      await checkUpdate();
    });
    cx.timer.every(60 * 60 * 1000, (cx) => cx.spawn(async () => checkUpdate()));
    cx.timer.every(15000, (cx) => {
      this.loadFolders(cx);
      this.watchFolders(cx);
    });
    this.watchFolders(cx);
    // Refresh only when the refs could have changed (see `Repos.due` in `git.js`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
    // `folders.next` and `.prev` in `keys.json`: the next space down the
    // list as it shows, where Herdr's own space.next goes by its own order.
    /** @type {Seen[]} */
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
        if (c === "check-updates") cx.spawn(async () => checkUpdate({ now: true }));
        cx.notify();
      }
    });
  }

  // A menu's action runs here: Herdr cancels a closed popup's unfinished tasks,
  //  which stopped archive, restore and a new space at their first `exec` (its `AGENTS.md`, "Cleanup").
  /** @param {Context} cx */
  job(cx) {
    const job = /** @type {{ do: string, id: string, machine: string | null, folder?: string | null, mode?: string } | null} */ (shared(JOB));
    setShared(JOB, null);
    if (job?.do === "archive") {
      const space = spaces().find((x) => x.id === job.id);
      if (space) this.archive(space, job.folder ?? null, cx);
    }

    if (job?.do === "restore") {
      const entry = (folders(job.machine).archive ?? []).find((x) => x.id === job.id);
      if (entry) this.restore(job.machine, entry, job.mode, cx);
    }

    if (job?.do === "new") newSpaceIn(job.machine, job.id);
  }

  // A space archived or taken back folds the archive it goes to or came from.
  /**
   * @param {Space} s
   * @param {string | null} folder
   * @param {Context} cx
   */
  archive(s, folder, cx) {
    archive(s, folder);
    this.foldArchive(s.machine ?? null, folder, cx);
  }

  /**
   * @param {string | null} machine
   * @param {Archived} entry
   * @param {unknown} mode
   * @param {Context} cx
   */
  restore(machine, entry, mode, cx) {
    cx.spawn(async (cx) => {
      if (await restore(machine, entry, mode)) this.foldArchive(machine, entry.folder, cx);
    });
  }

  /**
   * @param {string | null} machine
   * @param {string | null} folder
   * @param {Context} cx
   */
  foldArchive(machine, folder, cx) {
    const shown = folders(machine).list.some((x) => x.id === folder) ? folder : null;
    if (!this.openArchives.delete(`${machine ?? ""}/${shown ?? ""}`)) return;

    localStorage.setItem("archive.open", JSON.stringify([...this.openArchives]));
    cx.notify();
  }

  // One space down (1) or up (-1) from the one in front, past the spaces in
  // folded folders and machines, round from the end to the top.
  /** @param {number} dir */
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

  /** @param {Context} cx */
  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    this.closed(sp);
    this.join(sp, now, this.adopt(sp, now));
    const due = this.repos.due(now, sp, panes(), this.folded);
    if (due.size) this.repos.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  /** @param {Context} cx */
  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((/** @type {Machine} */ m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  keepChats() {
    const local = new Set(spaces().filter((s) => !s.machine).map((s) => s.id));
    keepChats(terminals(), agents().filter((a) => local.has(a.space)));
  }

  // A space's folder stays where its first agent started, whatever its terminals `cd` to later:
  //  the folder its agent's own chat started in, else, with none, the folder the space shows now. A machine
  //  that can't be asked pins nothing, so a remote space is not pinned to a folder it moved to.
  /**
   * @param {Space[]} sp
   * @param {Context} cx
   */
  pinAgentSpaces(sp, cx) {
    const ps = panes(), all = agents();
    for (const s of sp) {
      const machine = s.machine ?? null;
      if (!this.loaded.has(key(machine)) || this.placing.has(s.id) || folders(machine).pins?.[localId(s)]) continue;

      const terminals = all.filter((a) => a.space === s.id).map((a) => a.address);
      if (terminals.length === 0) continue;

      const shown = place(s, ps);
      this.placing.add(s.id);
      cx.spawn(async () => {
        const folder = await agentStartFolder(machine, terminals);
        if (folder !== null && !folders(machine).pins?.[localId(s)]) pin(s, folder || shown);
        this.placing.delete(s.id);
      });
    }
  }

  /**
   * @param {Space} w
   * @param {string | null | undefined} folder
   */
  menu(w, folder) {
    const g = this.repos.git[where(w, panes())] ?? null;
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "folders", kind: "popup", width: 236, height: 300, props: { spaceMenu: w.id, machine: w.machine ?? null, git: g ? (g.linked ? "linked" : "main") : null, folder } });
  }

  // ---- folders ----

  // This computer's file at once when another program changes it; a batch
  //  naming the folder itself means anything in it may have changed. A watch that
  //  fails, as on a folder not made yet, is started again by the 15s timer.
  /** @param {Context} cx */
  watchFolders(cx) {
    if (this.watching) return;
    const file = `${home()}${FILE.slice(1)}`, dir = file.replace(/\/[^/]*$/, "");
    this.watching = true;
    cx.spawn(async (cx) => {
      for (;;) {
        const changed = await watchFolder(dir).catch(() => null);
        if (changed === null) break;
        if (changed.some((path) => path === file || path === dir)) this.loadFolders(cx);
      }

      this.watching = false;
    });
  }

  // Each machine's file, read again and shown unless a save ran meanwhile (see `readSettled`).
  /** @param {Context} cx */
  loadFolders(cx) {
    const names = [null, ...this.machines.filter((m) => m.state === "connected").map((m) => m.name)];
    cx.spawn(async (cx) => {
      for (const m of names) {
        if (await readSettled(m) !== undefined) this.loaded.add(key(m));
      }
      cx.notify();
    });
  }

  // A new folder is only made when its dialog is saved; cancelled, nothing's left.
  /** @param {string | null} machine */
  newFolder(machine) {
    const id = `f${Date.now().toString(36)}`;
    openOverlay({ mod: "folders", kind: "dialog", width: 460, props: { edit: id, machine, fresh: true } });
  }

  /**
   * @param {string | null} machine
   * @param {string} from
   * @param {string} to
   */
  reorder(machine, from, to) {
    const f = folders(machine);
    if (!f.list.some((x) => x.id === from) || !f.list.some((x) => x.id === to)) return;
    saveFolders(machine, (data) => {
      const list = [...data.list], i = list.findIndex((x) => x.id === from), j = list.findIndex((x) => x.id === to);
      if (i >= 0 && j >= 0) list.splice(j, 0, ...list.splice(i, 1));
      return { ...data, list };
    });
  }

  /**
   * @param {string | null} machine
   * @param {string} id
   */
  toggleFolder(machine, id) {
    saveFolders(machine, (f) => ({ ...f, list: f.list.map((x) => x.id === id ? { ...x, folded: !x.folded } : x) }));
  }

  // A space dropped into a folder (or out of one, with null): only one of its own
  // machine's. Out of a folder its rules would put it in, it stays out ("").
  /**
   * @param {number} index
   * @param {string | null | undefined} id
   */
  drop(index, id) {
    const s = spaces()[index], machine = s?.machine ?? null, f = folders(machine);
    if (!s || (id && !f.list.some((x) => x.id === id))) return;
    saveFolders(machine, (data) => {
      const folderBySpace = { ...data.folder_by_space };
      if (id) folderBySpace[localId(s)] = id;
      else if (folderOf(s, data, panes())) folderBySpace[localId(s)] = "";
      else delete folderBySpace[localId(s)];
      return { ...data, folder_by_space: folderBySpace };
    });
  }

  // A space made from a folder (its + or its menu) goes in it: the first new space
  // on that machine, once Herdr has made it. Returns that space's id, also for
  // one made in no folder (a machine's +), so join leaves it alone.
  /**
   * @param {Space[]} sp
   * @param {number} now
   */
  adopt(sp, now) {
    // What `restore` in `restore.js` and `newSpaceIn` in `rules.js` leave for the space they make.
    const want = /** @type {{ machine: string | null, id: string | null, before: string[], until: number, restored?: string,
      tabs?: Record<string, unknown>[], own?: Partial<Record<"restores" | "colors" | "pins", string | null>> } | null} */ (shared("space-folders.new"));
    if (!want) return null;
    const before = new Set(want.before), fresh = sp.find((s) => !before.has(s.id) && (s.machine ?? null) === (want.machine ?? null));
    if (fresh || now > want.until) setShared("space-folders.new", null);
    if (!fresh) return null;

    if (want.restored) forget(want.machine, want.restored);
    for (const tab of want.tabs ?? []) run("tab.new", { ...tab, space: fresh.id, focus: false });

    const spaceId = localId(fresh), inFolder = folders(want.machine).list.some((x) => x.id === want.id);
    const own = /** @type {["restores" | "colors" | "pins", string][]} */ (Object.entries(want.own ?? {}).filter(([, value]) => value));
    if (!inFolder && own.length === 0) return fresh.id;

    saveFolders(want.machine, (data) => ({
      ...data,
      ...(inFolder && want.id ? { folder_by_space: { ...data.folder_by_space, [spaceId]: want.id } } : {}),
      ...Object.fromEntries(own.map(([map, value]) => [map, { ...data[map], [spaceId]: value }])),
    }));
    return fresh.id;
  }

  // A space made from the one in front (Herdr's new-space keys, the palette)
  // goes right under it (see settle): a new space that comes up in front
  // within a few seconds, on the same machine, the only one that appeared then.
  // Not one a + made (`made`), nor the spaces of a machine coming in.
  /**
   * @param {Space[]} sp
   * @param {number} now
   * @param {string | null} made
   */
  join(sp, now, made) {
    const fresh = sp.filter((s) => !this.known.has(s.id));
    for (const s of fresh) {
      this.known.add(s.id);
      if (fresh.length === 1 && s.id !== made && this.front) this.coming[s.id] = { at: now, from: this.front };
    }
    for (const [id, c] of Object.entries(this.coming)) if (now - c.at > 3000) delete this.coming[id];
    const front = sp.find((s) => s.active), c = front && this.coming[front.id];
    if (front && c) {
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
  /**
   * @param {Space[]} sp
   * @param {Space} s
   * @param {Front} from
   */
  settle(sp, s, from) {
    const f = folders(from.machine), folder = from.folder;
    if (folder && f.folder_by_space[localId(s)] === undefined && f.list.some((x) => x.id === folder)) {
      saveFolders(from.machine, (data) => ({ ...data, folder_by_space: { ...data.folder_by_space, [localId(s)]: folder } }));
    }
    const i = sp.findIndex((w) => w.id === from.id), j = sp.findIndex((w) => w.id === s.id);
    if (i >= 0 && j >= 0 && j !== i + 1) run("space.move", { id: s.id, index: j > i ? i + 2 : i + 1 });
  }

  // Where to go when this space closes: the space shown above it in the list,
  // else the one below. Spaces in folded folders don't count.
  /** @param {string} id */
  near(id) {
    const list = this.seen.filter((e) => e.shown || e.id === id), i = list.findIndex((e) => e.id === id);
    return i < 0 ? null : (list[i - 1] ?? list[i + 1])?.id ?? null;
  }

  // The space in front is gone (closed): show the one above it in the list,
  // where Herdr picks by its own order, which folders don't change.
  /** @param {Space[]} sp */
  closed(sp) {
    const was = this.front;
    if (!was?.id || sp.some((s) => s.id === was.id)) return;
    this.front = null;
    // A machine going away takes its spaces with it: nothing was closed.
    if (was.machine && !sp.some((s) => s.machine === was.machine)) return;
    if (was.near && sp.some((s) => s.id === was.near)) run("space.select", { id: was.near });
  }

  // A machine's folders, each with its spaces and the machines it takes in,
  // then the spaces in none. A worktree goes where its checkout's space goes.
  // Every space goes in `seen` in this order, folded away (`hidden`) or not,
  // for the keys that step through the list. `named` takes, for the agents list, the
  // folders in this order and the one each space is drawn in, a folded worktree's included:
  // its own machine's folder, else the folder here that takes the machine in (`host`).
  /**
   * @param {Row[]} rows
   * @param {string | null} machine
   * @param {Theme} t
   * @param {boolean} collapsed
   * @param {Placing} placing
   * @returns {NativeElement[]}
   */
  foldered(rows, machine, t, collapsed, { guests = [], nested = false, hidden = false, seen = [], named = { order: [], of: {} }, host = "" } = {}) {
    /**
     * @param {Row & { folder: string | null }} r
     * @param {boolean} away
     */
    const draw = (r, away) => {
      seen.push({ id: r.w.id, shown: !away, folder: r.folder });
      return away ? [] : [collapsed ? this.compact(r, t) : this.row(r, t)];
    };
    const f = folders(machine), { list } = f, ps = panes();
    /** @type {string | null} */
    let parent = null;
    const placed = rows.map((r) => {
      if (!r.tree) parent = folderOf(r.w, f, ps);
      return { ...r, folder: parent, nested };
    });
    for (const r of placed) {
      const name = list.find((x) => x.id === r.folder)?.name ?? host;
      for (const id of [r.w.id, ...(r.under ?? [])]) named.of[id] = name;
    }
    // Under a sort other than Custom, the folders and the spaces in each go by it: a checkout with its worktrees under it
    //  as one, a folder as its most recent space.
    const recent = spaceSort().id === "recent" ? lastChanges() : null;
    /** @param {Row[]} group */
    const latest = (group) => Math.max(0, ...group.flatMap((r) => [r.w.id, ...(r.under ?? [])]).map((id) => recent?.get(id) ?? 0));
    /** @param {(Row & { folder: string | null })[]} inside */
    const sorted = (inside) => {
      /** @type {(Row & { folder: string | null })[][]} */
      const groups = [];
      for (const r of inside) {
        const last = groups.at(-1);
        if (r.tree && last) last.push(r);
        else groups.push([r]);
      }
      return sortItems(groups, (g) => g[0].w.name, latest).flat();
    };
    const sections = list.map((f, n) => {
      const inside = sorted(placed.filter((r) => r.folder === f.id));
      const visitors = guests.filter((g) => g.folder === f.id);
      return { f, n, inside, visitors, counted: [...inside, ...visitors.flatMap((g) => g.rows)] };
    });
    return [
      ...sortItems(sections, (x) => x.f.name, (x) => latest(x.counted)).flatMap(({ f, n, inside, visitors, counted }) => {
        const away = hidden || f.folded;
        named.order.push(f.name);
        return [
          ...(hidden ? [] : [this.folderHead(f, n, machine, counted, t, collapsed)]),
          ...inside.flatMap((r) => draw(r, away)),
          ...visitors.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { nested: true, hidden: away, seen, named, host: f.name })),
          ...(away || collapsed ? [] : this.archived(machine, f.id, list, t, nested)),
        ];
      }),
      ...sorted(placed.filter((r) => !r.folder)).flatMap((r) => draw(r, hidden)),
      ...(hidden || collapsed ? [] : this.archived(machine, null, list, t, nested)),
    ];
  }

  /**
   * @param {Folder} f
   * @param {number} n
   * @param {string | null} machine
   * @param {Row[]} inside
   * @param {Theme} t
   * @param {boolean} collapsed
   */
  folderHead(f, n, machine, inside, t, collapsed) {
    const status = URGENT.find((s) => inside.some((r) => stateOf(r.w) === s));
    const target = this.pressed !== null && this.overFolder === f.id;
    // A folder dragged over this one: a line where it would go, as for spaces.
    const moving = this.moving, aimed = moving && moving.id !== f.id && this.overMove === f.id;
    // As tall as a space's row, with an 18px tile where a space has its avatar.
    const head = h_flex().relative().id(`folder-${f.id}`).h(30).flex_none().px(collapsed ? 2 : 8).gap(9).items_center().rounded(8)
      .text_color(t.foreground).cursor_pointer()
      .when(target, (el) => el.bg(t.selected).border_1().border_color(t.accent))
      .when(!target, (el) => el.hover((s) => s.bg(t.hover)))
      .when(moving?.id === f.id && this.overMove !== f.id, (el) => el.opacity(0.5))
      .children(moving && aimed ? [div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(moving.index < n, (line) => line.bottom(0)).when(moving.index > n, (line) => line.top(0))] : [])
      // Folders are dragged into an order only while the list keeps the order by hand.
      .on_mouse_down("left", () => { if (spaceSort().id === "custom") { this.moving = { machine, id: f.id, index: n }; this.overMove = f.id; } })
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
    const tile = h_flex().size(18).flex_none().rounded(5).items_center().justify_center().bg(f.color ? fillOf(f.color) : t.dim)
      .child(svg("mods/workspace-chrome/folder.svg").size(13).text_color("#ffffff"));
    if (collapsed) return head.justify_center().child(tile);
    return head
      .child(tile)
      .child(div().flex_1().min_w(0).truncate().font_medium().child(f.name))
      // Folded, it still says when something in it is running or needs you, unless spaces show no state.
      .children(f.folded && setting("space_status") !== "hide" ? [statusMark(t, status)].filter((mark) => mark !== null) : [])
      .child(div().id(`folder-add-${f.id}`).flex_none().px(4).rounded(4).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); newSpaceIn(machine, f.id); }).child("+"))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(inside.length)))
      .child(svg(`mods/workspace-chrome/chevron-${f.folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  /** @returns {Row[]} */
  ordered() {
    const sp = spaces(), ps = panes();
    /** @param {Space} w */
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.repos.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.repos.git[where(w, ps)] ?? null })).filter((r) => this.shown.has(r.w.id));
    const mains = new Set(list.flatMap((r) => (r.g && !r.g.linked ? [r.g.repo] : [])));
    /** @param {{ g: Git | null }} r */
    const nested = (r) => Boolean(r.g?.linked && mains.has(r.g.repo));
    /** @type {Row[]} */
    const out = [];
    /** @type {Set<string>} */
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      /** @type {Row} */
      const top = { ...r, tree: null, kids: 0 };
      out.push(top);
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      const repo = r.g.repo;
      placed.add(repo);
      const kids = list.filter((k) => nested(k) && k.g?.repo === repo);
      top.kids = kids.length;
      if (this.foldedRepos.has(repo)) {
        top.under = kids.map((k) => k.w.id);
        continue;
      }
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─", kids: 0 }));
    }
    return out;
  }

  // Whether a machine's spaces are still coming in.
  /** @param {string | null} m */
  machineLoading(m) {
    const layout = machines().find(k => k.name === m)?.layout;
    return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
      || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
  }

  /**
   * @param {string | null} m
   * @param {Theme} t
   * @param {boolean} collapsed
   */
  loadingRow(m, t, collapsed) {
    return div().id(`machine-loading-${m ?? "local"}`).h(30).flex_none().px(8).text_size(13).text_color(t.dim).child(collapsed ? "…" : "Loading…");
  }

  // A machine's header and, unless it's folded, its folders and spaces. In a
  // folder on this computer (`nested`) the header is indented like the
  // folder's spaces, and so are the machine's spaces.
  /**
   * @param {string | null} m
   * @param {Row[]} mine
   * @param {Theme} t
   * @param {boolean} collapsed
   * @param {Placing} placing
   * @returns {NativeElement[]}
   */
  machineSection(m, mine, t, collapsed, { nested = false, guests = [], hidden = false, seen = [], named = { order: [], of: {} }, host = "" } = {}) {
    const machine = this.machines.find(k => k.name === m);
    const connected = !m || machine?.state === "connected";
    const folded = this.folded.has(m);
    // Drawn as the agents list's group headers: the first under the heading, later ones 8px apart.
    const first = !m && !nested;
    const head = h_flex().id(`machine-${m ?? "local"}`).when(!first, el => el.pt(8)).h(first ? 22 : 30).flex_none().pl(collapsed ? 2 : nested ? 26 : 8).pr(collapsed ? 2 : 8).gap(4).items_center()
      .text_size(11).font_medium().text_color(t.dim)
      .on_click((_e, cx) => { toggleSaved(this.folded, "machines.folded", m); cx.notify(); })
      .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(14).flex_none())
      .when(!collapsed, el => el.child(div().flex_1().min_w(0).truncate().child(m ?? "This computer"))
        .when(!connected, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
        // This computer's are the Spaces heading's.
        .when(connected && Boolean(m), el => el.child(this.tool(`machine-folder-${m}`, "New folder here", "mods/workspace-chrome/folder-plus.svg", t, () => this.newFolder(m))))
        .when(connected && Boolean(m), el => el.child(this.tool(`machine-add-${m}`, "New space here", "mods/workspace-chrome/plus.svg", t, () => newSpaceIn(m, null))))
        .child(div().size(6).rounded_full().flex_none().bg(connected ? t.ansi2 : t.dim))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12).flex_none()));
    const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(30).flex_none().pl(nested ? 26 : 8).pr(8).gap(8).items_center().rounded(8)
      .text_size(13).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => newSpaceIn(m, null))
      .child(svg("mods/workspace-chrome/plus.svg").size(12)).when(!collapsed, el => el.child("New space there"));
    const body = mine.length || guests.length ? this.foldered(mine, m, t, collapsed, { guests, nested, hidden: hidden || folded, seen, named, host })
      : [this.machineLoading(m) ? this.loadingRow(m, t, collapsed) : empty];
    return hidden ? [] : [head, ...(folded ? [] : body)];
  }

  // The rows, under a header per machine once one isn't this computer. A
  // machine a folder here takes in shows in that folder instead. `seen`
  // collects the spaces in this order, `named` their folders (see foldered).
  /**
   * @param {Theme} t
   * @param {boolean} collapsed
   * @param {Seen[]} seen
   * @param {Named} named
   */
  grouped(t, collapsed, seen = [], named = { order: [], of: {} }) {
    const rows = this.ordered(), ps = panes();
    const remote = [...new Set([...rows.flatMap(r => (r.w.machine ? [r.w.machine] : [])), ...this.machines.map(m => m.name)])].sort();
    /** @type {Guest[]} */
    const guests = remote.map((m) => {
      const mine = rows.filter((r) => r.w.machine === m);
      return { m, rows: mine, folder: machineFolder(m, mine, ps) };
    });
    const housed = guests.filter((g) => g.folder);
    const loose = guests.filter((g) => !g.folder);
    const local = rows.filter((r) => !r.w.machine);
    if (!loose.length) {
      return this.machineLoading(null) && !local.length && !housed.length ? [this.loadingRow(null, t, collapsed)] : this.foldered(local, null, t, collapsed, { guests: housed, seen, named });
    }
    return [
      ...this.machineSection(null, local, t, collapsed, { guests: housed, seen, named }),
      ...loose.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { seen, named })),
    ];
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  /**
   * @param {Git} g
   * @param {string | null} tree
   * @param {Space} w
   * @param {Theme} t
   */
  gitTail(g, tree, w, t) {
    const name = w.name;
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    /** @param {string} a */
    const same = (a) => [fullName, label].includes(a.toLowerCase());
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = setting("space_git") === "all" ? [repo, branch].filter(Boolean).join(" \u00b7 ") : "";
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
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

  /**
   * @param {Row} row
   * @param {Theme} t
   */
  row({ w, i, g, tree, folder, nested, kids = 0 }, t) {
    const on = w.active;
    const colors = /** @type {Record<string, string> | null} */ (shared("space.colors")) ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? fillOf(color) : (MARK[color] ?? t[color]);
    const custom = spaceSort().id === "custom", aimed = this.pressed !== null && this.over === i && this.pressed !== i;
    // A checkout with worktrees folds them as an agent folds its sub-agents: hovered, its
    // avatar turns into the arrow; folded, a dim count at the end says how many and opens them.
    const repo = g?.repo ?? null;
    const folded = kids > 0 && this.foldedRepos.has(repo);
    /**
     * @param {unknown} _e
     * @param {Context} cx
     */
    const stop = (_e, cx) => cx.stop_propagation();
    /**
     * @param {unknown} _e
     * @param {Context} cx
     */
    const toggle = (_e, cx) => { cx.stop_propagation(); if (repo) { toggleSaved(this.foldedRepos, "repos.folded", repo); cx.notify(); } };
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
      .when(this.hovered === w.id, (el) => el.on_window_mouse_move((e, cx) => this.leave(w.id, e, cx)))
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      // A line where the dragged space would go; under another sort only its folder changes, so the row of a space
      //  in another folder lights up as a folder's head does.
      .children(aimed && custom ? [
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(this.pressed !== null && this.pressed < i, line => line.bottom(0))
          .when(this.pressed !== null && this.pressed > i, line => line.top(0)),
      ] : [])
      .when(aimed && !custom && this.dragFolder() !== (folder ?? null), (el) => el.border_1().border_color(t.accent))
      .on_mouse_down("left", () => {
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => {
        const source = this.pressed === null ? undefined : spaces()[this.pressed];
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
        // Dropped on a space: it goes into that space's folder, and to that place while the list keeps the order by hand.
        if (from !== null && over === i && from !== i) {
          this.drop(from, folder);
          if (custom) run("space.move", { id: spaces()[from].id, index: i + 1 });
        }
        else if (from === i) select(w);
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => { this.hovered = null; cx.notify(); this.menu(w, folder); })
      // Its agent's state, in the state's color: working, waiting for you, or done.
      .when(setting("space_status") === "bar" && URGENT.includes(stateOf(w) ?? ""), el => el.child(div().absolute().left(2).top(8).bottom(8).w(3).rounded(2).bg(tone(t, stateOf(w)))))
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
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(t.foreground).child(w.name))
          .child(g && setting("space_git") !== "hide" ? this.gitTail(g, tree, w, t) : div().flex_1())
          .when(folded, el => el.child(div().id(`space-count-${w.id}`).h(20).min_w(20).px(4).flex_none().flex().items_center().justify_center().rounded(4)
            .text_size(11).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label("Expand worktrees")
            .on_mouse_down("left", stop).on_click(toggle).child(String(kids))))
          .children(this.hovered !== w.id && setting("space_status") === "mark" ? [statusMark(t, stateOf(w))].filter((mark) => mark !== null) : [])
          .when(this.hovered === w.id, el => el.child(this.tool(`space-archive-${w.id}`, "Archive space", "mods/workspace-chrome/archive.svg", t, (cx) => this.archive(w, folder ?? null, cx)))),
      );
  }

  /**
   * @param {string} id
   * @param {boolean} over
   * @param {Context} cx
   */
  hover(id, over, cx) {
    if (over) this.hovered = id;
    else if (this.hovered === id) this.hovered = null;
    cx.notify();
  }

  /**
   * @param {string} id
   * @param {import("gpui-kit").MouseMoveEvent} e
   * @param {Context} cx
   */
  leave(id, e, cx) {
    if (!inside(e)) this.hover(id, false, cx);
  }

  // A 20px icon button inside a row, which neither drags nor selects the row.
  /**
   * @param {string} id
   * @param {string} label
   * @param {string} icon
   * @param {Theme} t
   * @param {(cx: Context, click: import("gpui-kit").ClickEvent) => void} action
   */
  tool(id, label, icon, t, action) {
    return h_flex().id(id).size(20).flex_none().items_center().justify_center().rounded(4).text_color(t.dim)
      .role("button").accessibility_label(label).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((click, cx) => { cx.stop_propagation(); action(cx, click); })
      .child(svg(icon).size(12));
  }

  // A folder's archived spaces (folder null: those in none, or in a folder since
  // deleted), newest first, behind one row at the folder's end.
  /**
   * @param {string | null} machine
   * @param {string | null} folder
   * @param {Folder[]} list
   * @param {Theme} t
   * @param {boolean} nested
   */
  archived(machine, folder, list, t, nested) {
    const ids = new Set(list.map((x) => x.id));
    const mine = (folders(machine).archive ?? []).filter((e) => (e.folder && ids.has(e.folder) ? e.folder : null) === folder).reverse();
    if (!mine.length) return [];
    const at = `${machine ?? ""}/${folder ?? ""}`, open = this.openArchives.has(at);
    const indent = folder || nested ? 26 : 8;
    const head = h_flex().id(`archive-${at}`).h(30).flex_none().pl(indent).pr(8).gap(8).items_center().rounded(8)
      .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .role("button").accessibility_label(open ? "Hide archived spaces" : "Show archived spaces")
      .on_click((_e, cx) => { toggleSaved(this.openArchives, "archive.open", at); cx.notify(); })
      .when(Boolean(folder), (el) => el.on_mouse_down("right", () => openOverlay({ mod: "folders", kind: "popup", width: 250, height: 130, props: { archiveMenu: true, folder, machine } })))
      .child(h_flex().size(18).flex_none().items_center().justify_center().child(svg("mods/workspace-chrome/archive.svg").size(13)))
      .child(div().flex_1().min_w(0).truncate().child("Archive"))
      .child(div().flex_none().text_size(11.5).child(String(mine.length)))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none());
    return open ? [head, ...mine.map((e) => this.archivedRow(machine, e, indent, t))] : [head];
  }

  // Hovered, its age turns into the restore button; deleting is only in the right-click menu, so a stray click loses nothing.
  /**
   * @param {string | null} machine
   * @param {Archived} e
   * @param {number} indent
   * @param {Theme} t
   */
  archivedRow(machine, e, indent, t) {
    return h_flex().id(`archived-${e.id}`).h(30).flex_none().pl(indent).pr(8).gap(8).items_center().rounded(8)
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_hover((over, cx) => this.hover(e.id, over, cx))
      .when(this.hovered === e.id, (el) => el.on_window_mouse_move((move, cx) => this.leave(e.id, move, cx)))
      .on_mouse_down("right", (_e, cx) => { this.hovered = null; cx.notify(); openOverlay({ mod: "folders", kind: "popup", width: 230, height: 141, props: { archivedMenu: e.id, machine } }); })
      .child(h_flex().size(18).flex_none().rounded(5).bg(t.input).items_center().justify_center().text_size(11).font_bold()
        .child(initial(e.label)))
      .child(div().flex_1().min_w(0).truncate().child(e.label))
      .child(this.hovered === e.id ? this.restoreTool(machine, e, t)
        : div().flex_none().text_size(11).text_color(t.dim).child(ago(e.archived_at)));
  }

  // Restores the way the entry's folder says; with Shift, the other way.
  /**
   * @param {string | null} machine
   * @param {Archived} e
   * @param {Theme} t
   */
  restoreTool(machine, e, t) {
    const mode = restoreMode(machine, e), other = otherMode(mode);
    const label = `${RESTORE_LABEL[mode]} (Shift: ${RESTORE_LABEL[other].toLowerCase()})`;
    return this.tool(`archived-restore-${e.id}`, label, "mods/folders/archive-restore.svg", t,
      (cx, click) => this.restore(machine, e, click.modifiers.shift ? other : mode, cx)).tooltip(label);
  }

  // The folder the space being dragged is drawn in.
  dragFolder() {
    const id = this.pressed === null ? null : spaces()[this.pressed]?.id;
    return this.seen.find((e) => e.id === id)?.folder ?? null;
  }

  endDrag() {
    this.pressed = null; this.over = null; this.overFolder = null; this.moving = null; this.overMove = null;
  }

  /**
   * @param {Row} row
   * @param {Theme} t
   */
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
      .children(setting("space_status") === "hide" ? [] : [div().text_color(tone(t, stateOf(w))).child(glyph(stateOf(w)))]);
  }

  /** @param {Theme} t */
  view(t) {
    const collapsed = narrow();
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const colors = /** @type {Record<string, string> | null} */ (shared("space.colors")) ?? {};
    const kept = Object.fromEntries(Object.entries(colors).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(colors).length;
    for (const p of sp) {
      if (p.name === "~") continue;
      const color = folders(p.machine ?? null).colors?.[localId(p)] ?? autoColor(localId(p));
      if (kept[p.id] !== color) { kept[p.id] = color; changed = true; }
    }
    if (changed) setShared("space.colors", kept);
    // While a space in a folder is dragged, a place to drop it out of the folder.
    const dragged = this.pressed !== null ? spaces()[this.pressed] : null;
    const leaving = Boolean(dragged && folderOf(dragged, folders(dragged.machine ?? null), panes()));
    /**
     * @param {string} id
     * @param {string} label
     * @param {string} icon
     * @param {() => void} action
     */
    const button = (id, label, icon, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .role("button").accessibility_label(label).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(svg(icon).size(14));
    const sort = spaceSort();
    /** @type {Seen[]} */
    const seen = [];
    /** @type {Named} */
    const named = { order: [], of: {} };
    const rows = this.grouped(t, collapsed, seen, named);
    this.seen = seen;
    if (JSON.stringify(named) !== JSON.stringify(spaceFolders())) setShared(SPACE_FOLDERS, named);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().id("spaces-heading").h(32).flex_none().pl(16).pr(10).items_center().justify_between().text_size(12).font_medium().text_color(t.dim)
        .when(!collapsed, el => el.child(div().text_color(t.muted).child("Spaces")))
        .child(h_flex().gap(2)
          .when(!collapsed, el => el.child(button("space-sort", "Sort spaces", sort.icon, () => openOverlay({ mod: "folders", kind: "popup", width: 200, height: sortMenuHeight(SPACE_SORTS.length), props: { sortMenu: true } }))))
          .when(!collapsed, el => el.child(button("folder-new", "New folder", "mods/workspace-chrome/folder-plus.svg", () => this.newFolder(null))))
          .child(button("space-new", "New space", "mods/workspace-chrome/plus.svg", () => newSpaceIn(null, null)))))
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
