// The folders mod's view: the spaces sidebar, the sidebar's footer, or one of its overlays (a menu or a dialog).

import { View } from "gpui-kit";
import { props, theme } from "herdr";
import { readingOnce } from "./store.js";
import { recordFailures } from "./handoff.js";
import { SettingsDialog } from "./settings-dialog.js";
import { DeleteFolderDialog, EditDialog, UpdateDialog } from "./dialogs.js";
import { archiveMenuView, archivedMenuView, folderMenuView, spaceMenuView } from "./menus.js";
import { Sidebar } from "./sidebar.js";
import { footerView } from "./footer.js";

const menu = (view, state) => ({ view: (t) => view(t, state) });

export default class Spaces extends View {
  init(_props, cx) {
    // As an overlay of the sidebar: a folder's menu, or the dialog editing one.
    const { footer, update, settings, deleteFolder, folderMenu, archivedMenu, archiveMenu, spaceMenu, editSpace, editArchived, git = null, folder = null, edit, machine = null, fresh = false, overlay } = props() ?? {};
    if (footer) { this.screen = { view: footerView }; return; }
    if (settings) { this.screen = new SettingsDialog(overlay, cx); return; }
    if (deleteFolder) { this.screen = new DeleteFolderDialog({ id: deleteFolder, machine, overlay }); return; }
    if (update) { this.screen = new UpdateDialog(overlay); return; }
    if (folderMenu) { this.screen = menu(folderMenuView, { id: folderMenu, machine, overlay }); return; }
    if (archivedMenu) { this.screen = menu(archivedMenuView, { id: archivedMenu, machine, overlay }); return; }
    if (archiveMenu) { this.screen = menu(archiveMenuView, { folder, machine, overlay }); return; }
    if (spaceMenu) { this.screen = menu(spaceMenuView, { id: spaceMenu, machine, git, folder, overlay }); return; }
    if (edit || editSpace || editArchived) { this.screen = new EditDialog({ edit, editSpace, editArchived, machine, fresh, overlay }, cx); return; }
    this.screen = new Sidebar(cx);
  }

  render() {
    return readingOnce(() => recordFailures("folders", () => this.screen.view(/** @type {import("./types.js").Theme} */ (theme()))));
  }
}
