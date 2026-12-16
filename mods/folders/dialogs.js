// The sidebar's dialogs: editing a folder, a space or an archived space, and the update toast's dialog.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, SliderState, Slider, SliderTrack, SliderIndicator, SliderThumb } from "gpui-base";
import { run, closeOverlay, exec, theme, pickFolder, home } from "herdr";
import { agents, expand, folders, homes, isFolder, key, localId, paintSpace, panes, pin, saveFolders, shared, sidebarJob, spaces } from "./store.js";
import { MODE_NAME } from "./restore.js";
import { HEX, MARK, fillOf, hexHsl, hslHex } from "./colors.js";
import { agentStartFolder, place } from "./rules.js";
import { UPDATE, install, updatePrompt } from "./update.js";
import { deleteFolder } from "./menus.js";

const NEW_FOLDER = "New folder";
// The edit dialog's fields, in the order Tab walks them.
const FIELDS = ["name", "path", "match"];

// A path's last folder name: "~/Projects/herdr/" gives "herdr"; "~" or "/" give "".
const lastPart = (p) => {
  const part = p.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return part === "~" ? "" : part;
};

// The buttons and labelled fields of the folder and space dialogs.
export function dialogParts(t) {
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
    .child(h_flex().flex_wrap().gap(6).children(options.map(([option, text]) => h_flex().id(`${key}-${option ?? "inherit"}`).h(30).px(10).flex_none()
      .items_center().rounded(8).border_1().border_color(option === value ? t.accent : t.input).bg(option === value ? t.selected : t.raised)
      .text_size(12.5).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { pick(option, cx); cx.notify(); }).child(text))));
  return { button, field, choice };
}

export class EditDialog {
  constructor({ edit, editSpace, editArchived, machine, fresh, overlay }, cx) {
    if (editSpace) { this.editSpace(editSpace, machine, overlay, cx); return; }
    if (editArchived) { this.editArchived(editArchived, machine, overlay, cx); return; }
    const f = folders(machine).list.find((x) => x.id === edit) ?? { name: NEW_FOLDER };
    /** @type {{ id?: string, space?: string, archived?: string, machine: string | null, fresh?: boolean, overlay: string }} */
    this.editing = { id: edit, machine, fresh, overlay };
    this.fields = FIELDS;
    this.name = InputState.new({ value: f.name ?? "" });
    this.path = InputState.new({ value: f.path ?? "", placeholder: "e.g. ~/Documents/github.com/owner/repo" });
    this.match = InputState.new({ value: f.match ?? "", placeholder: "e.g. web, ~/code/client-*" });
    this.chosenMode = f.restore ?? null;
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
  }

  view(t) {
    if (this.editing.archived) return this.archivedEditView(t);
    if (this.editing.space) return this.spaceEditView(t);
    return this.editView(t);
  }

  // A dialog's restore setting, its own space's or folder's; `inherit` names what leaving it unset means.
  restoreChoices(choice, inherit) {
    const modes = [["resume", MODE_NAME.resume], ["new", MODE_NAME.new]];
    return [choice("restore-own", "Restoring an agent's chat from the archive", [[null, inherit], ...modes], this.chosenMode, (mode) => { this.chosenMode = mode; })];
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
    this.hex.on("submit", (_e, cx) => this.saveEditing(cx));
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

  // The dialog editing a space: its name, and the folder it is pinned to, empty
  //  to pin it back where its first agent started; the folder field's hints and picker are the folder dialog's.
  editSpace(id, machine, overlay, cx) {
    const space = spaces().find((x) => x.id === id);
    this.editing = { space: id, machine, overlay };
    this.fields = ["name", "path"];
    this.name = InputState.new({ value: space?.name ?? "" });

    const pinned = space ? folders(machine).pins?.[localId(space)] ?? null : null;
    this.live = space ? place({ ...space, machine }, panes()) : "";
    this.path = InputState.new({ value: pinned ?? this.live, placeholder: "Empty: where its first agent started" });
    if (space && !pinned) this.fillSessionFolder(space, machine, cx);

    this.mirror = false;
    this.nameMirror = false;
    this.chosenMode = space ? folders(machine).restores?.[localId(space)] ?? null : null;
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

  fillSessionFolder(space, machine, cx) {
    const terminals = agents().filter((a) => a.space === space.id).map((a) => a.address);
    if (terminals.length === 0) return;

    cx.spawn(async (cx) => {
      const folder = await agentStartFolder(machine, terminals);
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
      saveFolders(machine, (data) => {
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
      .child(field("Folder", this.path, "Its folder, git status and folder rules go by this one. Filled with where its first agent started.",
        machine ? null : button("space-choose", "Choose…", false, (_e, cx) => this.choose(cx))))
      .when(this.hintFor === "path" && this.hints.length > 0, (el) => el.child(this.hintList("path", t)))
      .child(this.colorPart(t, { fill: t.input, label: "Automatic: by the space's id", mark: "mods/folders/auto.svg" }, false))
      .children(this.restoreChoices(choice, "As its folder"))
      .when(Boolean(this.problem), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.problem)))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("space-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(button("space-save", "Save", true, (_e, cx) => this.saveSpace(cx))));
  }

  saveEditing(cx) {
    if (this.editing.archived) return this.saveArchived();
    if (this.editing.space) return this.saveSpace(cx);
    return this.saveFolder(cx);
  }

  // The dialog editing an archived space: its name, color and restore mode, which its restore gives the new space.
  editArchived(id, machine, overlay, cx) {
    const entry = (folders(machine).archive ?? []).find((x) => x.id === id);
    this.editing = { archived: id, machine, overlay };
    this.fields = ["name"];
    this.name = InputState.new({ value: entry?.label ?? "" });

    this.chosenMode = entry?.restore ?? null;
    this.colorState(entry?.color ?? null, theme().dim);
    this.dialogFields("name", () => this.saveArchived(), cx);
  }

  // A name left as shown renames nothing, so a space nobody named keeps the name Herdr gives it.
  saveArchived() {
    const { archived: id, machine, overlay } = this.editing;
    const typed = this.name.value().trim();
    saveFolders(machine, (data) => ({
      ...data,
      archive: (data.archive ?? []).map((entry) => {
        if (entry.id !== id) return entry;

        const renamed = typed && typed !== entry.label ? { name: typed, label: typed } : {};
        return { ...entry, ...renamed, color: this.color, restore: this.chosenMode };
      }),
    }));
    closeOverlay(overlay);
  }

  archivedEditView(t) {
    const { overlay } = this.editing;
    const { button, field, choice } = dialogParts(t);
    return v_flex().id("archived-edit").w_full().p(20).gap(16).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => this.editKey(e, cx))
      .child(div().text_size(15).font_semibold().child("Edit space"))
      .child(field("Name", this.name, null))
      .child(this.colorPart(t, { fill: t.input, label: "Automatic: by the space's id once restored", mark: "mods/folders/auto.svg" }, false))
      .children(this.restoreChoices(choice, "As its folder"))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("archived-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(button("archived-save", "Save", true, () => this.saveArchived())));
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

  editView(t) {
    const { machine, overlay } = this.editing;
    const { button, field, choice } = dialogParts(t);
    return v_flex().id("folder-edit").w_full().p(20).gap(16).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => this.editKey(e, cx))
      .child(div().text_size(15).font_semibold().child(this.editing.fresh ? "New folder" : "Edit folder"))
      .child(field("Name", this.name, null))
      .child(field("Start new spaces in", this.path, "Its + and New space here open a space there.",
        machine ? null : button("folder-choose", "Choose…", false, (_e, cx) => this.choose(cx))))
      .when(this.hintFor === "path" && this.hints.length > 0, (el) => el.child(this.hintList("path", t)))
      .child(field("Collect spaces from", this.match,
        "Spaces working in these folders join this one. Comma-separated: a folder name like web, or a path like ~/code/client-*."))
      .when(this.hintFor === "match" && this.hints.length > 0, (el) => el.child(this.hintList("match", t)))
      .child(this.colorPart(t, { fill: t.dim, label: "Grey", mark: null }, true))
      .children(this.restoreChoices(choice, "As in Settings"))
      .when(Boolean(this.problem), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.problem)))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("folder-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(button("folder-save", "Save", true, (_e, cx) => this.saveFolder(cx))));
  }
}

export class DeleteFolderDialog {
  constructor(state) {
    this.state = state;
  }

  // Asks before Delete folder, as the `folder_delete` setting says; Enter deletes, Escape keeps.
  view(t) {
    const { id, machine, overlay } = this.state, folder = folders(machine).list.find((x) => x.id === id);
    if (!folder) return div();

    const { button } = dialogParts(t);
    const remove = () => { deleteFolder(machine, id); closeOverlay(overlay); };
    return v_flex().id("folder-delete").w_full().p(20).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e) => {
        if (e.key === "escape") closeOverlay(overlay);
        if (e.key === "enter") remove();
      })
      .child(div().text_size(15).font_semibold().child(`Delete the folder "${folder.name}"?`))
      .child(div().text_size(12.5).text_color(t.muted).child("Its spaces go where the other folders' rules put them, and its archived spaces stay, in no folder."))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("folder-delete-keep", "Keep the folder", false, () => closeOverlay(overlay)))
        .child(h_flex().id("folder-delete-confirm").h(32).px(14).flex_none().items_center().rounded(8).bg(t.ansi1)
          .text_color(t.popover).text_size(12.5).font_medium().cursor_pointer().hover((el) => el.opacity(0.88))
          .on_click(remove).child("Delete folder")));
  }
}

export class UpdateDialog {
  constructor(overlay) {
    this.update = { overlay };
  }

  // The update toast's dialog: Update installs the release here; when that fails, or by choice,
  //  the prompt an agent updates the mods with, to copy into a new space.
  view(t) {
    const { overlay } = this.update, found = shared(UPDATE);
    if (!found) return div();

    const { button } = dialogParts(t), prompt = updatePrompt(found);
    const copy = (cx) => { cx.write_to_clipboard(prompt); };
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
      .child(h_flex().pt(4).gap(8).justify_end()
        .when(!this.agent, (el) => el.child(button("update-agent", "Use an agent", false, (_e, cx) => { this.agent = true; cx.notify(); })))
        .when(!this.installing, (el) => el.child(button("update-install", this.failure ? "Try again" : "Update", true, update))));
  }
}
