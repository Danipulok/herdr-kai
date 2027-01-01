// The folders mod's view: the spaces sidebar, the sidebar's footer, or one of its overlays (a menu or a dialog).

import { View } from "gpui-kit";
import { props, theme } from "herdr";
import { readingOnce } from "./store.js";
import { recordFailures } from "./handoff.js";
import { SettingsDialog } from "./settings-dialog.js";
import { DeleteDialog, EditDialog, UpdateDialog } from "./dialogs.js";
import { archiveMenuView, archivedMenuView, folderMenuView, spaceMenuView } from "./menus.js";
import { Sidebar } from "./sidebar.js";
import { footerView } from "./footer.js";
import { animatePrivacy } from "./privacy.js";

/** @typedef {import("./types.js").Theme} Theme */
/** @typedef {{ view: (t: Theme) => import("gpui-kit").NativeElement }} Screen */

/**
 * @template S
 * @param {(t: Theme, state: S) => import("gpui-kit").NativeElement} view
 * @param {S} state
 * @returns {Screen}
 */
const menu = (view, state) => ({ view: (t) => view(t, state) });

// As an overlay of the sidebar: a folder's menu, or the dialog editing one; else the sidebar itself.
/**
 * @param {import("gpui-kit").AsyncContext} cx
 * @returns {Screen}
 */
function screenOf(cx) {
  const { footer, update, settings, deleteFolder = null, deleteArchived = null, folderMenu, archivedMenu, archiveMenu, spaceMenu, editSpace, editArchived, git = null, folder = null, edit, machine = null, fresh = false, overlay } = props() ?? {};
  if (footer) return { view: footerView };
  if (settings) return new SettingsDialog(overlay, cx);
  if (deleteFolder || deleteArchived) return new DeleteDialog({ folder: deleteFolder, archived: deleteArchived, machine, overlay });
  if (update) return new UpdateDialog(overlay);
  if (folderMenu) return menu(folderMenuView, { id: folderMenu, machine, overlay });
  if (archivedMenu) return menu(archivedMenuView, { id: archivedMenu, machine, overlay });
  if (archiveMenu) return menu(archiveMenuView, { folder, machine, overlay });
  if (spaceMenu) return menu(spaceMenuView, { id: spaceMenu, machine, git, folder, overlay });
  if (edit || editSpace || editArchived) return new EditDialog({ edit, editSpace, editArchived, machine, fresh, overlay }, cx);
  return new Sidebar(cx);
}

export default class Spaces extends View {
  /**
   * @param {unknown} _props
   * @param {import("gpui-kit").AsyncContext} cx
   */
  init(_props, cx) {
    /** @type {Screen} */
    this.screen = screenOf(cx);
  }

  /** @param {import("gpui-kit").Context} cx */
  render(cx) {
    // The list's names, and a delete question's, scramble frame by frame while privacy mode turns on or off.
    animatePrivacy(this, cx);
    return readingOnce(() => recordFailures("folders", () => this.screen.view(/** @type {Theme} */ (theme()))));
  }
}
