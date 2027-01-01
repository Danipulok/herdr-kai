// The sidebar's dialogs: editing a folder, a space or an archived space, and the update toast's dialog.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, SliderState, Slider, SliderTrack, SliderIndicator, SliderThumb } from "gpui-base";
import { run, closeOverlay, exec, theme, pickFolder, home, knownAgents } from "herdr";
import { agents, expand, fillVars, folders, homes, isFolder, key, localId, paintSpace, panes, pathVars, pin, saveFolders, shared, sidebarJob, spaces, unknownVar } from "./store.js";
import { MODE_NAME } from "./restore.js";
import { HEX, MARK, fillOf, hexHsl, hslHex } from "./colors.js";
import { agentStartFolder, place } from "./rules.js";
import { UPDATE, install, updatePrompt } from "./update.js";
import { deleteFolder } from "./menus.js";
import { forget } from "./archive.js";
import { agentTable } from "./agents.js";
import { AGENT_START } from "./autostart.js";
import { STOCK } from "./providers/index.js";

/** @typedef {import("./types.js").Theme} Theme */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").NativeElement} NativeElement */
/** @typedef {import("gpui-base").InputState} TextState */
/** @typedef {"name" | "path" | "match" | "hex"} Field */
/**
 * @typedef {{ id?: string, space?: string, archived?: string, machine: string | null, fresh?: boolean,
 *   overlay: string }} Editing
 */
/**
 * @template T
 * @typedef {(key: string, label: string, options: [T, string][], value: T, pick: (value: T, cx: Context) => void) => NativeElement} Choice
 */

const NEW_FOLDER = "New folder";
// The edit dialog's fields, in the order Tab walks them.
/** @type {Field[]} */
const FIELDS = ["name", "path", "match"];

// A path under the home of `machine` written from "~", as the folder picker writes it; `expand` reads it back.
/**
 * @param {string | null} machine
 * @param {string} path
 */
const homeAsTilde = (machine, path) => {
  const own = machine ? homes[key(machine)] : home();
  return own && (path === own || path.startsWith(`${own}/`)) ? `~${path.slice(own.length)}` : path;
};

// A path on this computer written from the path variable whose folder holds it most closely ("{PROJECTS_DIR}/web"),
//  else as `homeAsTilde` writes it.
/** @param {string} path */
const shortPath = (path) => {
  const own = home(), vars = pathVars(folders(null));
  /** @type {{ name: string, dir: string } | null} */
  let best = null;
  for (const [name, value] of Object.entries(vars)) {
    const dir = fillVars(value, vars).replace(/^~(?=\/|$)/, own);
    const under = path === dir || path.startsWith(dir === "/" ? "/" : `${dir}/`);
    if (under && dir !== own && (!best || dir.length > best.dir.length)) best = { name, dir };
  }
  return best ? `{${best.name}}${path.slice(best.dir.length)}` : homeAsTilde(null, path);
};

// The help under a folder field names the path variables only on a machine whose folders file names one.
/** @param {string | null} machine */
const typeVarHint = (machine) => (Object.keys(pathVars(folders(machine))).length > 1 ? " Type { for a path variable." : "");

// A path's last folder name: "~/Projects/herdr/" gives "herdr"; "~" or "/" give "".
/** @param {string} p */
const lastPart = (p) => {
  const part = p.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return part === "~" ? "" : part;
};

// A part opening a "{" lists the machine's path variables but `own`; anything else is not a variable's start, null.
/**
 * @param {string | null} machine
 * @param {string} part
 * @param {string | null} [own]
 */
export const varHints = (machine, part, own = null) => /^\{[A-Za-z0-9_]*$/.test(part)
  ? Object.keys(pathVars(folders(machine))).filter((n) => n !== own).map((n) => `{${n}}`).filter((n) => n.startsWith(part))
  : null;

// The folders a typed path goes on to on its machine, each keeping what was typed in front ("~", "{PROJECTS_DIR}").
/**
 * @param {string | null} machine
 * @param {string} part
 */
export async function dirHints(machine, part) {
  // A string in, a string out: `expand` passes a path with no variable and no leading "~" through.
  const full = /** @type {string} */ (await expand(machine, part));
  const r = await exec("sh", ["-c", 'ls -d -- "$1"*/ 2>/dev/null | head -8', "sh", full], { on: machine }).catch(() => null);
  /** @param {string} d */
  const typed = (d) => d.startsWith(full) ? part + d.slice(full.length) : d;
  return (r?.stdout ?? "").split("\n").filter(Boolean).map((d) => typed(d.replace(/\/+$/, ""))).filter((d) => d !== part);
}

// The buttons and labelled fields of the folder and space dialogs.
/** @param {Theme} t */
export function dialogParts(t) {
  /**
   * @param {string} key
   * @param {string} label
   * @param {boolean} primary
   * @param {(event: import("gpui-kit").ClickEvent, cx: Context) => void} action
   */
  const button = (key, label, primary, action) => h_flex().id(key).h(32).px(14).flex_none().items_center().rounded(8).border_1()
    .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
    .text_size(12.5).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action).child(label);
  /**
   * @param {string} label
   * @param {TextState} input
   * @param {string | null} hint
   * @param {NativeElement | null} extra
   */
  const field = (label, input, hint, extra = null) => v_flex().gap(6)
    .child(div().text_size(12).font_medium().text_color(t.muted).child(label))
    .child(h_flex().gap(8)
      .child(div().flex_1().min_w(0).h(34).px(10).flex().items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
        .child(Input.new(input).w_full().text_size(13).text_color(t.foreground)))
      .children(extra ? [extra] : []))
    .children(hint ? [div().text_size(11.5).text_color(t.dim).child(hint)] : []);
  // One of a few answers, the chosen one outlined; `pick` holds it until the dialog is saved.
  /**
   * @template T
   * @param {string} key
   * @param {string} label
   * @param {[T, string][]} options
   * @param {T} value
   * @param {(value: T, cx: Context) => void} pick
   */
  const choice = (key, label, options, value, pick) => v_flex().gap(6)
    .child(div().text_size(12).font_medium().text_color(t.muted).child(label))
    .child(h_flex().flex_wrap().gap(6).children(options.map(([option, text]) => h_flex().id(`${key}-${option ?? "inherit"}`).h(30).px(10).flex_none()
      .items_center().rounded(8).border_1().border_color(option === value ? t.accent : t.input).bg(option === value ? t.selected : t.raised)
      .text_size(12.5).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { pick(option, cx); cx.notify(); }).child(text))));
  // The question before a delete: Enter deletes, Escape keeps, and the delete button is red.
  /**
   * @param {string} id
   * @param {string} prefix
   * @param {{ title: string, body: string, keep: string, confirm: string }} ask
   * @param {(cx: Context) => void} keep
   * @param {(cx: Context) => void} remove
   */
  const question = (id, prefix, ask, keep, remove) => v_flex().id(id).w_full().p(20).gap(14).bg(t.popover).text_color(t.foreground)
    .on_key_down((e, cx) => {
      if (e.key === "enter") remove(cx);
      if (e.key === "escape") keep(cx);
    })
    .child(div().text_size(15).font_semibold().child(ask.title))
    .child(div().text_size(12.5).text_color(t.muted).child(ask.body))
    .child(h_flex().pt(4).gap(8).justify_end()
      .child(button(`${prefix}-keep`, ask.keep, false, (_e, cx) => keep(cx)))
      .child(button(`${prefix}-confirm`, ask.confirm, false, (_e, cx) => remove(cx)).border_color(t.ansi1).bg(t.ansi1).text_color(t.popover)));
  // A folder field's hints under it, the one Tab takes marked.
  /**
   * @param {string} id
   * @param {string[]} list
   * @param {number} at
   * @param {(hint: string, cx: Context) => void} take
   */
  const hints = (id, list, at, take) => v_flex().id(id).mt(-10).p(4).gap(1).rounded(8).border_1().border_color(t.input).bg(t.background)
    .children(list.map((h, i) => div().id(`${id}-${i}`).h(24).px(8).flex().items_center().rounded(5).cursor_pointer()
      .text_size(12.5).when(i === at, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => take(h, cx)).child(h)));
  return { button, field, choice, question, hints };
}

export class EditDialog {
  /**
   * @param {{ edit?: string, editSpace?: string, editArchived?: string, machine: string | null, fresh: boolean, overlay: string }} props
   * @param {Context} cx
   */
  constructor({ edit, editSpace, editArchived, machine, fresh, overlay }, cx) {
    if (editSpace) { this.editSpace(editSpace, machine, overlay, cx); return; }
    if (editArchived) { this.editArchived(editArchived, machine, overlay, cx); return; }
    /** @type {Partial<import("./types.js").Folder>} */
    const f = folders(machine).list.find((x) => x.id === edit) ?? { name: NEW_FOLDER };
    /** @type {Editing} */
    this.editing = { id: edit, machine, fresh, overlay };
    /** @type {Field[]} */
    this.fields = FIELDS;
    /** @type {TextState} */
    this.name = InputState.new({ value: f.name ?? "" });
    /** @type {TextState} */
    this.path = InputState.new({ value: f.path ?? "", placeholder: "e.g. ~/Documents/github.com/owner/repo" });
    /** @type {TextState} */
    this.match = InputState.new({ value: f.match ?? "", placeholder: "e.g. web, ~/code/client-*" });
    /** @type {string | null} */
    this.chosenMode = f.restore ?? null;
    /** @type {string | null} */
    this.chosenAgent = f.agent ?? null;
    /** @type {string | null} */
    this.chosenStart = f.agent_start ?? null;
    /** @type {[string, string][]} */
    this.agentChoices = f.agent ? [[f.agent, f.agent]] : [];
    this.loadAgentChoices(machine, cx);
    this.colorState(f.color ?? null, /** @type {Theme} */ (theme()).dim);
    // The rules follow the start folder until they're given rules of their own.
    /** @type {boolean} */
    this.mirror = !f.match || f.match === f.path;
    this.path.on("change", (_e, cx) => { if (this.mirror) { this.match.set_value(this.path.value()); cx.notify(); } });
    this.match.on("change", () => { this.mirror = this.match.value() === this.path.value(); });
    // The name follows the start folder's last part while it's still the default
    // (or already that part); typing a name of its own stops that.
    /** @param {string} n */
    const named = (n) => !n || n === NEW_FOLDER || n === this.pathName();
    /** @type {boolean} */
    this.nameMirror = named(this.name.value());
    this.path.on("change", (_e, cx) => { this.follow(); cx.notify(); });
    this.name.on("change", () => { this.nameMirror = named(this.name.value()); });
    this.name.set_selected_range({ start: 0, end: this.name.value().length });
    this.dialogFields("name", (cx) => this.saveFolder(cx), cx);
  }

  // The agents a folder can start: those of Agent commands installed on its machine, the user's own, and the one it
  //  names, by the name Herdr gives them.
  /**
   * @param {string | null} machine
   * @param {Context} cx
   */
  loadAgentChoices(machine, cx) {
    cx.spawn(async (cx) => {
      const [table, known] = await Promise.all([agentTable(), knownAgents({ on: machine }).catch(() => [])]);
      /** @type {Record<string, { name: string, installed: boolean }>} */
      const programs = {};
      for (const program of known) programs[program.key] = program;
      this.agentChoices = Object.keys(table)
        .filter((id) => programs[id]?.installed || !Object.hasOwn(STOCK, id) || id === this.chosenAgent)
        .map((id) => [id, programs[id]?.name ?? id]);
      cx.notify();
    });
  }

  /** @param {Theme} t */
  view(t) {
    if (this.editing.archived) return this.archivedEditView(t);
    if (this.editing.space) return this.spaceEditView(t);
    return this.editView(t);
  }

  // A dialog's restore setting, its own space's or folder's; `inherit` names what leaving it unset means.
  /**
   * @param {Choice<string | null>} choice
   * @param {string} inherit
   */
  restoreChoices(choice, inherit) {
    /** @type {[string | null, string][]} */
    const modes = [["resume", MODE_NAME.resume], ["new", MODE_NAME.new]];
    return [choice("restore-own", "Restoring an agent's chat from the archive", [[null, inherit], ...modes], this.chosenMode, (mode) => { this.chosenMode = mode; })];
  }

  // A dialog's color: `color` is what is stored (a preset name, a "#rrggbb" or null), `shown` what null looks like now.
  //  The hex field and the sliders write each other; `syncing` keeps one from answering the other's write.
  /**
   * @param {string | null} color
   * @param {import("gpui-kit").Color} shown
   */
  colorState(color, shown) {
    /** @type {string | null} */
    this.color = color;
    /** @type {import("gpui-kit").Color} */
    this.colorShown = shown;
    /** @type {boolean} */
    this.syncing = false;
    /** @type {TextState} */
    this.hex = InputState.new({ value: color ? fillOf(color) : "", placeholder: "#rrggbb" });
    const [hue, saturation, lightness] = hexHsl(color ? fillOf(color) : shown);
    /** @type {import("gpui-base").SliderState} */
    this.hue = SliderState.new({ max: 360, value: hue });
    /** @type {import("gpui-base").SliderState} */
    this.saturation = SliderState.new({ value: saturation });
    /** @type {import("gpui-base").SliderState} */
    this.lightness = SliderState.new({ value: lightness });
    for (const slider of [this.hue, this.saturation, this.lightness]) {
      slider.on("change", (_value, cx) => {
        if (this.syncing) return;

        this.color = hslHex(Number(this.hue.value()), Number(this.saturation.value()), Number(this.lightness.value()));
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
    this.hex.on("focus", (_e, cx) => { this.dropHints(); this.focused = "hex"; cx.notify(); });
    this.hex.on("submit", (_e, cx) => this.saveEditing(cx));
  }

  /** @param {string} fill */
  slideTo(fill) {
    this.syncing = true;
    hexHsl(fill).forEach((value, at) => [this.hue, this.saturation, this.lightness][at].set_value(value));
    this.syncing = false;
  }

  /** @param {string | null} color */
  pickColor(color) {
    this.color = color;
    this.syncing = true;
    this.hex.set_value(color ? fillOf(color) : "");
    this.syncing = false;
    if (color) this.slideTo(fillOf(color));
  }

  // Presets (`none` first or last, with its look), the hex field and three sliders, each track drawn in what it would give.
  /**
   * @param {Theme} t
   * @param {{ fill: import("gpui-kit").Color, label: string, mark: string | null }} none
   * @param {boolean} noneFirst
   */
  colorPart(t, none, noneFirst) {
    const presets = noneFirst ? [null, ...Object.keys(MARK)] : [...Object.keys(MARK), null];
    /** @param {string | null} color */
    const swatch = (color) => div().id(`color-${color ?? "none"}`).size(22).flex_none().rounded(11).cursor_pointer()
      .bg(color ? MARK[color] : none.fill).border_2().border_color(color === this.color ? t.foreground : t.popover)
      .hover((el) => el.border_color(t.muted)).tooltip(color ? MARK[color] : none.label)
      .on_click((_e, cx) => { this.pickColor(color); cx.notify(); })
      .when(Boolean(none.mark) && !color, (el) => el.flex().items_center().justify_center().child(svg(none.mark ?? "").size(12).text_color(t.muted)));
    const [hue, saturation, lightness] = [this.hue, this.saturation, this.lightness].map((slider) => Number(slider.value()));
    const steps = [...Array(24).keys()].map((n) => n / 23);
    /**
     * @param {string} key
     * @param {string} label
     * @param {import("gpui-base").SliderState} state
     * @param {(step: number) => import("gpui-kit").Color} paint
     */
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
  /**
   * @param {string} id
   * @param {string | null} machine
   * @param {string} overlay
   * @param {Context} cx
   */
  editSpace(id, machine, overlay, cx) {
    const space = spaces().find((x) => x.id === id);
    /** @type {Editing} */
    this.editing = { space: id, machine, overlay };
    /** @type {Field[]} */
    this.fields = ["name", "path"];
    /** @type {TextState} */
    this.name = InputState.new({ value: space?.name ?? "" });

    const pinned = space ? folders(machine).pins?.[localId(space)] ?? null : null;
    /** @type {string} */
    this.live = space ? homeAsTilde(machine, place({ ...space, machine }, panes())) : "";
    /** @type {TextState} */
    this.path = InputState.new({ value: pinned ? homeAsTilde(machine, pinned) : this.live, placeholder: "Empty: where its first agent started" });
    if (space && !pinned) this.fillSessionFolder(space, machine, cx);

    /** @type {boolean} */
    this.mirror = false;
    /** @type {boolean} */
    this.nameMirror = false;
    /** @type {string | null} */
    this.chosenMode = space ? folders(machine).restores?.[localId(space)] ?? null : null;
    this.colorState(space ? folders(machine).colors?.[localId(space)] ?? null : null, fillOf(/** @type {Record<string, string> | null} */ (shared("space.colors"))?.[id] ?? "ansi6"));
    this.dialogFields("path", (cx) => this.saveSpace(cx), cx);
  }

  // Both dialogs' text fields: hints answer the field being typed in, except the name; Enter saves.
  /**
   * @param {Field} focused
   * @param {(cx: Context) => void} save
   * @param {Context} cx
   */
  dialogFields(focused, save, cx) {
    /** @type {Field} */
    this.focused = focused;
    /** @type {string[]} */
    this.hints = [];
    /** @type {Field | null} */
    this.hintFor = null;
    /** @type {number} */
    this.hintAt = 0;
    /** @type {number} */
    this.hintSeq = 0;
    /** @type {string | null} */
    this.problem = null;

    for (const field of this.fields) {
      this[field].on("focus", (_e, cx) => { if (this.hintFor !== field) this.dropHints(); this.focused = field; cx.notify(); });
      this[field].on("change", (_e, cx) => { this.problem = null; if (this.focused === field && field !== "name") this.suggest(field, cx); });
      this[field].on("submit", (_e, cx) => save(cx));
    }

    this[focused].focus();
    cx.timer.after(300, () => this[focused].focus());
  }

  /**
   * @param {import("herdr").SpaceInfo} space
   * @param {string | null} machine
   * @param {Context} cx
   */
  fillSessionFolder(space, machine, cx) {
    const terminals = agents().filter((a) => a.space === space.id).map((a) => a.address);
    if (terminals.length === 0) return;

    cx.spawn(async (cx) => {
      const folder = await agentStartFolder(machine, terminals);
      if (!folder || this.path.value() !== this.live) return;

      this.live = homeAsTilde(machine, folder);
      this.path.set_value(this.live);
      cx.notify();
    });
  }

  // A folder left as found pins nothing, so the space keeps following its terminals;
  //  a name left as shown renames nothing, so a space nobody named keeps following its folder.
  /** @param {Context} cx */
  saveSpace(cx) {
    const { space: id, machine, overlay } = this.editing;
    const space = spaces().find((x) => x.id === id);
    if (!space) return closeOverlay(overlay);

    const name = this.name.value().trim(), folder = this.path.value().trim();
    const pinned = folders(machine).pins?.[localId(space)] ?? null;
    /** @param {string | null} full */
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
    if (!pinned && folder === this.live && folder === homeAsTilde(machine, place({ ...space, machine }, panes()))) return save(null);

    // A folder whose own name holds "{name}" (a template's "{{project_name}}") is taken as it is, so a variable
    //  that is not named only explains a folder that is not there.
    cx.spawn(async (cx) => {
      const full = await expand(machine, folder).catch(() => null);
      if (full && await isFolder(machine, full)) return save(full.replace(/(.)\/+$/, "$1"));
      this.problem = unknownVar(folder, machine) ?? `${folder} is not a folder${machine ? ` on ${machine}` : ""}.`;
      cx.notify();
    });
  }

  /** @param {Theme} t */
  spaceEditView(t) {
    const { machine, overlay } = this.editing;
    const { button, field, choice } = dialogParts(t);
    const typeVar = typeVarHint(machine);
    return v_flex().id("space-edit").w_full().p(20).gap(16).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => this.editKey(e, cx))
      .child(div().text_size(15).font_semibold().child("Edit space"))
      .child(field("Name", this.name, null))
      .child(field("Folder", this.path, `Its folder, git status and folder rules go by this one. Filled with where its first agent started.${typeVar}`,
        machine ? null : button("space-choose", "Choose…", false, (_e, cx) => this.choose(cx))))
      .when(this.hintFor === "path" && this.hints.length > 0, (el) => el.child(this.hintList("path", t)))
      .child(this.colorPart(t, { fill: t.input, label: "Automatic: by the space's id", mark: "mods/folders/auto.svg" }, false))
      .children(this.restoreChoices(choice, "As its folder"))
      .children(this.problem ? [div().text_size(12).text_color(t.ansi1).child(this.problem)] : [])
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("space-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(button("space-save", "Save", true, (_e, cx) => this.saveSpace(cx))));
  }

  /** @param {Context} cx */
  saveEditing(cx) {
    if (this.editing.archived) return this.saveArchived();
    if (this.editing.space) return this.saveSpace(cx);
    return this.saveFolder(cx);
  }

  // The dialog editing an archived space: its name, color and restore mode, which its restore gives the new space.
  /**
   * @param {string} id
   * @param {string | null} machine
   * @param {string} overlay
   * @param {Context} cx
   */
  editArchived(id, machine, overlay, cx) {
    const entry = (folders(machine).archive ?? []).find((x) => x.id === id);
    /** @type {Editing} */
    this.editing = { archived: id, machine, overlay };
    /** @type {Field[]} */
    this.fields = ["name"];
    /** @type {TextState} */
    this.name = InputState.new({ value: entry?.label ?? "" });

    /** @type {string | null} */
    this.chosenMode = entry?.restore ?? null;
    this.colorState(entry?.color ?? null, /** @type {Theme} */ (theme()).dim);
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

  /** @param {Theme} t */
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
  /** @param {Context} cx */
  saveFolder(cx) {
    const { id, machine, fresh, overlay } = this.editing;
    if (!id) return closeOverlay(overlay);

    const name = this.name.value().trim(), path = this.path.value().trim() || null, match = this.match.value().trim() || null;
    const save = () => {
      // A folder deleted while its dialog was open isn't made again; a new one is made now.
      saveFolders(machine, (f) => {
        const list = fresh && !f.list.some((x) => x.id === id) ? [...f.list, { id, name: NEW_FOLDER, folded: false }] : f.list;
        // No agent, no start: `agent_start` goes with it.
        const agent = this.chosenAgent ? { agent: this.chosenAgent, ...(this.chosenStart ? { agent_start: this.chosenStart } : {}) } : {};
        /** @param {import("./types.js").Folder} x */
        const set = (x) => {
          const { agent: _, agent_start: __, ...rest } = x;
          return { ...rest, name: name || x.name, path, match, color: this.color, restore: this.chosenMode, ...agent };
        };
        return { ...f, list: list.map((x) => x.id === id ? set(x) : x) };
      });
      closeOverlay(overlay);
    };
    // Only rules typed now are checked, and not those following the start folder, which is checked with it, so rules
    //  naming a folder whose own name holds "{name}" still save.
    const stored = folders(machine).list.find((x) => x.id === id)?.match ?? null;
    const unknown = match && match !== path && match !== stored && match.split(",").map((p) => unknownVar(p, machine)).find(Boolean);
    if (unknown) {
      this.problem = unknown;
      cx.notify();
      return;
    }
    if (!path) return save();
    if (/[*?[]/.test(path)) {
      this.problem = "Start new spaces in takes one folder, not a pattern: patterns go in Collect spaces from.";
      cx.notify();
      return;
    }
    cx.spawn(async (cx) => {
      if (await isFolder(machine, await expand(machine, path).catch(() => null))) return save();
      this.problem = unknownVar(path, machine) ?? `${path} is not a folder${machine ? ` on ${machine}` : ""}.`;
      cx.notify();
    });
  }

  // The start folder's last part, its variables filled in, so "{ACME}" names the folder after ACME's own directory.
  pathName() {
    return lastPart(fillVars(this.path.value(), pathVars(folders(this.editing.machine))));
  }

  // The name, while it follows the start folder, set to that folder's last part.
  follow() {
    const part = this.pathName();
    if (this.nameMirror && part && part !== this.name.value()) this.name.set_value(part);
  }

  // A field's text completed: the start folder from the folder's machine; the
  // rules' last part the same, or as a bare name from the folders the open
  // spaces there work in. A part opening a "{" lists the path variables; a
  // path after one completes as written, variable kept.
  // A slower answer to an older value is dropped.
  /**
   * @param {Field} field
   * @param {Context} cx
   */
  suggest(field, cx) {
    const seq = ++this.hintSeq, { machine } = this.editing, value = this[field].value();
    const part = (field === "match" ? value.split(",").at(-1) ?? "" : value).trim();
    /**
     * @param {string[]} hints
     * @param {Context} cx
     */
    const show = (hints, cx) => { this.hints = hints; this.hintFor = field; this.hintAt = 0; cx.notify(); };
    if (!part) return show([], cx);
    const vars = varHints(machine, part);
    if (vars) return show(vars, cx);
    if (!/[\\/~{]/.test(part)) {
      if (field !== "match") return show([], cx);
      const ps = panes(), mine = spaces().filter((s) => (s.machine ?? null) === machine);
      return show([...new Set(mine.map((s) => lastPart(place(s, ps) ?? "")))].filter((n) => n && n !== part && n.startsWith(part)).slice(0, 8), cx);
    }
    show(this.hints.filter((h) => h !== part && h.startsWith(part)), cx);
    cx.spawn(async (cx) => {
      const found = await dirHints(machine, part);
      if (seq === this.hintSeq) show(found, cx);
    });
  }

  /**
   * @param {string} hint
   * @param {Context} cx
   */
  takeHint(hint, cx) {
    const field = this.hintFor;
    if (!field) return;

    const input = this[field];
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
  /**
   * @param {import("gpui-kit").KeyEvent} e
   * @param {Context} cx
   */
  editKey(e, cx) {
    const shown = this.hintFor === this.focused ? this.hints : [];
    if (e.key === "escape" && shown.length) this.dropHints();
    else if (e.key === "escape") return closeOverlay(this.editing.overlay);
    else if ((e.key === "down" || e.key === "up") && shown.length) this.hintAt = (this.hintAt + (e.key === "down" ? 1 : shown.length - 1)) % shown.length;
    else if (e.key === "tab" && !e.modifiers.shift && shown.length) this.takeHint(shown[this.hintAt], cx);
    else if (e.key === "tab") {
      /** @type {Field[]} */
      const fields = [...this.fields, "hex"], next = fields[(fields.indexOf(this.focused) + (e.modifiers.shift ? fields.length - 1 : 1)) % fields.length];
      this.dropHints();
      this.focused = next;
      this[next].focus();
    }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  /**
   * @param {Field} field
   * @param {Theme} t
   */
  hintList(field, t) {
    return dialogParts(t).hints(`folder-hints-${field}`, this.hints, this.hintAt, (h, cx) => this.takeHint(h, cx));
  }

  // Closes the hints, and a folder list still on its way stays closed.
  dropHints() {
    this.hintSeq++;
    this.hints = [];
  }

  // The system's folder picker, for this computer: written from a path variable, else home as "~".
  /** @param {Context} cx */
  choose(cx) {
    cx.spawn(async (cx) => {
      const picked = await pickFolder({ prompt: "Start new spaces in" });
      if (!picked) return;
      this.path.set_value(shortPath(picked));
      if (this.mirror) this.match.set_value(this.path.value());
      this.dropHints();
      this.follow();
      cx.notify();
    });
  }

  /** @param {Theme} t */
  editView(t) {
    const { machine, overlay } = this.editing;
    const { button, field, choice } = dialogParts(t);
    const typeVar = typeVarHint(machine);
    // The fields scroll between the title and the buttons once the dialog is taller than the window.
    const fields = v_flex().id("folder-edit-fields").flex_1().min_h(0).overflow_y_scroll().gap(16)
      .child(field("Name", this.name, null))
      .child(field("Start new spaces in", this.path, `Its + and New space here open a space there.${typeVar}`,
        machine ? null : button("folder-choose", "Choose…", false, (_e, cx) => this.choose(cx))))
      .when(this.hintFor === "path" && this.hints.length > 0, (el) => el.child(this.hintList("path", t)))
      .child(field("Collect spaces from", this.match,
        "Spaces working in these folders join this one. Comma-separated: a folder name like web, or a path like ~/code/client-*."))
      .when(this.hintFor === "match" && this.hints.length > 0, (el) => el.child(this.hintList("match", t)))
      .child(this.colorPart(t, { fill: t.dim, label: "Grey", mark: null }, true))
      .children(this.restoreChoices(choice, "As in Mod settings"))
      .child(choice("folder-agent", "Agent", [[null, "None"], ...this.agentChoices], this.chosenAgent, (agent) => { this.chosenAgent = agent; }))
      .when(Boolean(this.chosenAgent), (el) => el
        .child(choice("folder-agent-start", "Start the agent by itself", [[null, "Never"], ...Object.entries(AGENT_START)], this.chosenStart, (start) => { this.chosenStart = start; })))
      .child(div().mt(-8).text_size(11.5).text_color(t.dim).child("The folder's right-click menu starts and stops it, in a tab of its own. Agents and their commands are in Mod settings."))
      .children(this.problem ? [div().text_size(12).text_color(t.ansi1).child(this.problem)] : []);
    return v_flex().id("folder-edit").w_full().max_h_full().p(20).gap(16).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => this.editKey(e, cx))
      .child(div().text_size(15).font_semibold().child(this.editing.fresh ? "New folder" : "Edit folder"))
      .child(fields)
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("folder-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(button("folder-save", "Save", true, (_e, cx) => this.saveFolder(cx))));
  }
}

export class DeleteDialog {
  /** @param {{ folder: string | null, archived: string | null, machine: string | null, overlay: string }} state */
  constructor(state) {
    this.state = state;
  }

  // Asks before Delete folder or deleting an archived space, as the `folder_delete` setting says; Enter deletes, Escape keeps.
  /** @param {Theme} t */
  view(t) {
    const { folder: folderId, archived, machine, overlay } = this.state;
    const folder = folders(machine).list.find((x) => x.id === folderId);
    const space = (folders(machine).archive ?? []).find((x) => x.id === archived);
    const tabs = space?.tabs.length ?? 0;
    const ask = space ? {
      title: `Delete the archived space "${space.label}"?`,
      body: `It leaves the archive with its ${tabs === 1 ? "tab" : `${tabs} tabs`}, and Restore can no longer bring it back. The agents' chats stay in each agent's own history.`,
      keep: "Keep the space", confirm: "Delete space", remove: () => forget(machine, space.id),
    } : folder ? {
      title: `Delete the folder "${folder.name}"?`,
      body: "Its spaces go where the other folders' rules put them, and its archived spaces stay, in no folder.",
      keep: "Keep the folder", confirm: "Delete folder", remove: () => deleteFolder(machine, folder.id),
    } : null;
    if (!ask) return div();

    return dialogParts(t).question("folder-delete", "folder-delete", ask, () => closeOverlay(overlay), () => { ask.remove(); closeOverlay(overlay); });
  }
}

export class UpdateDialog {
  /** @param {string} overlay */
  constructor(overlay) {
    this.update = { overlay };
    this.installing = false;
    /** @type {string | null} */
    this.failure = null;
    this.agent = false;
  }

  // The update toast's dialog: Update installs the release here; when that fails, or by choice,
  //  the prompt an agent updates the mods with, to copy into a new space.
  /** @param {Theme} t */
  view(t) {
    const { overlay } = this.update, found = /** @type {{ latest: string, url: string } | null} */ (shared(UPDATE));
    if (!found) return div();

    const { button } = dialogParts(t), prompt = updatePrompt(found);
    /** @param {Context} cx */
    const copy = (cx) => { cx.write_to_clipboard(prompt); };
    /**
     * @param {unknown} _e
     * @param {Context} cx
     */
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
      .child(div().text_size(15).font_semibold().child(`Update herdr-kai to ${found.latest}`))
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
