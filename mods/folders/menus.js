// The sidebar's right-click menus, each drawn from the props its overlay was opened with: a folder's, a space's,
//  an archived space's and an archive's; and the popup of the Spaces heading's sort button.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, run } from "herdr";
import { folders, localId, paintFolder, paintSpace, saveFolders, setShared, sidebarJob, spaces } from "./store.js";
import { forget } from "./archive.js";
import { MARK } from "./colors.js";
import { pull } from "./git.js";
import { setting } from "./handoff.js";
import { MODE_NAME, RESTORE_LABEL, everyMode, otherMode, restoreMode, setRestore } from "./restore.js";
import { SPACE_SORT, SPACE_SORTS, spaceSort } from "./sort.js";
import { sortMenu } from "./sort-menu.js";

/** @typedef {import("./types.js").Theme} Theme */
/** @typedef {import("gpui-kit").Color} Color */

// A right-click menu's row, led by an icon, a check mark column or nothing; a click closes the menu first.
/**
 * @param {Theme} t
 * @param {() => void} close
 * @param {string} key
 * @param {string} label
 * @param {(cx: import("gpui-kit").Context) => void} action
 * @param {{ icon?: string | null, checked?: boolean | null, tone?: Color | null }} [lead]
 */
export function menuItem(t, close, key, label, action, { icon = null, checked = null, tone = null } = {}) {
  return h_flex().id(key).h(30).px(10).gap(8).items_center().rounded(6).cursor_pointer()
    .text_color(tone ?? t.foreground).hover((el) => el.bg(t.hover)).on_click((_e, cx) => { close(); action(cx); })
    .children(icon ? [svg(icon).size(13).flex_none().text_color(tone ?? t.muted)] : [])
    .when(checked !== null, (el) => el.child(div().w(13).flex_none().text_color(t.muted).child(checked ? "✓" : "")))
    .child(label);
}

// Removes folder `id`; its spaces go where the other folders' rules put them, its archived spaces stay, in no folder.
/**
 * @param {string | null} machine
 * @param {string} id
 */
export function deleteFolder(machine, id) {
  saveFolders(machine, (f) => ({
    ...f,
    list: f.list.filter((x) => x.id !== id),
    folder_by_space: Object.fromEntries(Object.entries(f.folder_by_space).filter(([, v]) => v !== id)),
    archive: (f.archive ?? []).map((e) => e.folder === id ? { ...e, folder: null } : e),
  }));
}

/**
 * @param {Theme} t
 * @param {{ id: string, machine: string | null, overlay: string }} menu
 */
export function folderMenuView(t, menu) {
  const { id, machine, overlay } = menu;
  /** @type {(key: string, label: string, icon: string, action: () => void, tone?: Color | null) => import("gpui-kit").NativeElement} */
  const item = (key, label, icon, action, tone = null) => menuItem(t, () => closeOverlay(overlay), key, label, action, { icon, tone });
  const current = folders(machine).list.find((x) => x.id === id)?.color ?? null;
  /** @param {string | null} color */
  const swatch = (color) => div().id(`folder-color-${color ?? "grey"}`).size(20).flex_none().rounded(10).cursor_pointer()
    .bg(color ? MARK[color] : t.dim).border_2().border_color(color === current ? t.foreground : t.popover)
    .hover((s) => s.border_color(t.muted)).on_click(() => { paintFolder(machine, id, color); closeOverlay(overlay); });
  const ask = setting("folder_delete") === "ask";
  const remove = () => ask
    ? openOverlay({ mod: "folders", kind: "dialog", width: 420, props: { deleteFolder: id, machine } })
    : deleteFolder(machine, id);
  return v_flex().id("folder-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
    .child(h_flex().px(8).pt(6).pb(8).gap(6).items_center().children([null, ...Object.keys(MARK)].map(swatch)))
    .child(item("folder-space", "New space here", "mods/workspace-chrome/plus.svg", () => sidebarJob({ do: "new", machine, id })))
    .child(item("folder-edit", "Edit folder…", "mods/workspace-chrome/square-pen.svg",
      () => openOverlay({ mod: "folders", kind: "dialog", width: 460, props: { edit: id, machine } })))
    .child(item("folder-delete", ask ? "Delete folder…" : "Delete folder", "mods/folders/trash.svg", remove, t.ansi1));
}

// Herdr's own space menu (the `menu` mod) with the space's colour, git pull and
// archive added. A colour of "auto" drops the choice, and the space's id picks
// its color again.
/**
 * @param {Theme} t
 * @param {{ id: string, machine: string | null, git: string | null, folder: string | null, overlay: string }} menu
 */
export function spaceMenuView(t, menu) {
  const { id, machine, git, folder, overlay } = menu, s = spaces().find((x) => x.id === id);
  if (!s) return div();
  const current = folders(machine).colors?.[localId(s)] ?? null;
  /** @param {string | null} color */
  const paint = (color) => { paintSpace(s, machine, color); closeOverlay(overlay); };
  /** @param {string | null} color */
  const swatch = (color) => div().id(`space-color-${color ?? "auto"}`).size(20).flex_none().rounded(10).cursor_pointer()
    .bg(color ? MARK[color] : t.input).border_2().border_color(color === current ? t.foreground : t.popover)
    .hover((el) => el.border_color(t.muted)).on_click(() => paint(color))
    .when(!color, (el) => el.flex().items_center().justify_center().child(svg("mods/folders/auto.svg").size(12).text_color(t.muted)));
  /** @type {(key: string, label: string, icon: string, action: () => void, tone?: Color | null) => import("gpui-kit").NativeElement} */
  const item = (key, label, icon, action, tone = null) => menuItem(t, () => closeOverlay(overlay), key, label, action, { icon: `mods/workspace-chrome/${icon}.svg`, tone });
  /**
   * @param {string} action
   * @param {{ width: number, height: number }} size
   */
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

/**
 * @param {Theme} t
 * @param {{ id: string, machine: string | null, overlay: string }} menu
 */
export function archivedMenuView(t, menu) {
  const { id, machine, overlay } = menu;
  const entry = (folders(machine).archive ?? []).find((x) => x.id === id);
  /** @type {(key: string, label: string, icon: string, action: () => void, tone?: Color | null) => import("gpui-kit").NativeElement} */
  const item = (key, label, icon, action, tone = null) => menuItem(t, () => closeOverlay(overlay), key, label, () => { if (entry) action(); }, { icon, tone });
  const mode = entry ? restoreMode(machine, entry) : "resume";
  /**
   * @param {string} key
   * @param {string} choice
   */
  const restoreItem = (key, choice) => item(key, RESTORE_LABEL[choice], "mods/folders/archive-restore.svg", () => sidebarJob({ do: "restore", machine, id, mode: choice }));
  const ask = setting("folder_delete") === "ask";
  const remove = () => ask
    ? openOverlay({ mod: "folders", kind: "dialog", width: 420, props: { deleteArchived: id, machine } })
    : forget(machine, id);
  return v_flex().id("archived-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
    .child(item("archived-edit", "Edit space…", "mods/workspace-chrome/square-pen.svg", () => openOverlay({ mod: "folders", kind: "dialog", width: 460, props: { editArchived: id, machine } })))
    .child(restoreItem("archived-restore", mode))
    .child(restoreItem("archived-restore-other", otherMode(mode)))
    .child(item("archived-delete", ask ? "Delete…" : "Delete", "mods/folders/trash.svg", remove, t.ansi1));
}

// An archive's right-click menu: how its folder restores an agent tab.
/**
 * @param {Theme} t
 * @param {{ folder: string, machine: string | null, overlay: string }} menu
 */
export function archiveMenuView(t, menu) {
  const { folder, machine, overlay } = menu;
  const own = folders(machine).list.find((x) => x.id === folder)?.restore ?? null, every = everyMode();
  /** @param {string} label */
  const heading = (label) => div().px(10).pt(6).pb(2).text_size(11.5).text_color(t.dim).child(label);
  /** @type {(key: string, label: string, chosen: boolean, action: () => void) => import("gpui-kit").NativeElement} */
  const item = (key, label, chosen, action) => menuItem(t, () => closeOverlay(overlay), key, label, action, { checked: chosen });
  return v_flex().id("archive-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
    .child(heading("Restoring in this folder"))
    .child(item("archive-folder-every", `As in Mod settings: ${MODE_NAME[every].toLowerCase()}`, own === null, () => setRestore(machine, folder, null)))
    .child(item("archive-folder-resume", MODE_NAME.resume, own === "resume", () => setRestore(machine, folder, "resume")))
    .child(item("archive-folder-new", MODE_NAME.new, own === "new", () => setRestore(machine, folder, "new")));
}

// The sorts of the Spaces list, as the agents list's sort button shows its own; the one picked holds until changed.
/**
 * @param {Theme} t
 * @param {{ overlay: string }} menu
 */
export function sortMenuView(t, { overlay }) {
  return sortMenu(t, SPACE_SORTS, spaceSort().id, (id) => {
    setShared(SPACE_SORT, id);
    closeOverlay(overlay);
  });
}
