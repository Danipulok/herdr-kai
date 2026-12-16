// The Settings dialog, the one way into settings: a list of sections at the left. Each section of `SETTINGS` shows its
//  settings, a number one typed freely and a choice one picked, written to `SETTINGS_FILE`. Agent commands: every
//  agent the mod knows with the commands that start, resume and continue its chats, and the user's changes and
//  aliases, written to the user's `agents.json` over the stock one; a `find` lookup is a shell script, so it is
//  edited in the file itself, which Edit the file opens. The Herdr items open Herdr's own window at that section,
//  whose section list a mod cannot add to.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { closeOverlay, home, knownAgents, readTextFile, run, window } from "herdr";
import { CUSTOM, STOCK, aliasOf, mergeAgent, rereadAgents } from "./agents.js";
import { object, valid } from "./agent-shape.js";
import { dialogParts } from "./dialogs.js";
import { SETTINGS, SETTINGS_FILE, readSettings, setting, settingTakes } from "./handoff.js";
import { parsed, writeJson } from "./migrations.js";

/** @typedef {import("./types.js").Theme} Theme */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-base").InputState} TextState */
/** @typedef {import("./handoff.js").Setting} Setting */
// The files are JSON a person edits, so an entry can hold anything until `valid` in `agent-shape.js` has checked it.
/** @typedef {Record<string, any>} Entries */
/**
 * @typedef {{ id: string, agent: Entries | null | undefined, state: string, name: string, installed: boolean }} Row
 */

// The three commands, in the order the dialog shows them.
/** @type {["fresh" | "resume" | "continue", string, string][]} */
const COMMANDS = [
  ["fresh", "New chat", "e.g. claude --model opus"],
  ["resume", "Resume a chat", "e.g. claude --resume {session}"],
  ["continue", "Continue the folder's latest chat", "e.g. claude --continue"],
];

const SAFE = /^[\w@%+=:,./{}-]+$/;
/** @param {string} word */
const quote = (word) => (SAFE.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);
/** @param {string[] | null | undefined} argv */
const commandLine = (argv) => argv?.map(quote).join(" ") ?? "";

// The words of a command line as `sh` splits it, quotes and backslashes included; null when a quote is left open.
/** @param {string} text */
function words(text) {
  /** @type {string[]} */
  const out = [];
  /** @type {string | null} */
  let word = null;
  /** @type {string | null} */
  let open = null;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (open === "'") {
      if (char === "'") open = null;
      else word = (word ?? "") + char;
      continue;
    }

    if (char === "\\" && at + 1 < text.length && (open === null || '"\\$`'.includes(text[at + 1]))) {
      word = (word ?? "") + text[++at];
      continue;
    }

    if (open === '"') {
      if (char === '"') open = null;
      else word = (word ?? "") + char;
      continue;
    }

    if (char === "'" || char === '"') {
      open = char;
      word ??= "";
      continue;
    }

    if (/\s/.test(char)) {
      if (word !== null) out.push(word);
      word = null;
      continue;
    }

    word = (word ?? "") + char;
  }

  if (open) return null;
  if (word !== null) out.push(word);
  return out;
}

/**
 * @param {unknown} left
 * @param {unknown} right
 */
const same = (left, right) => JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

/** @type {Record<string, string>} */
const unitName = { s: "seconds", h: "hours" };

const AGENT_COMMANDS = "Agent commands";
// Herdr's own settings sections, as `app.settings` takes them (`SECTIONS` of its `frame/settings/main.js`).
/** @returns {[string, string][]} */
const herdrSections = () => [
  ["look", "Look"],
  ...(window()?.platform === "macos" ? /** @type {[string, string][]} */ ([["keyboard", "Keyboard"]]) : []),
  ["machines", "Machines"],
  ["alerts", "Alerts"],
  ["updates", "Updates"],
  ["privacy", "Privacy"],
];
/** @param {string} path */
const shown = (path) => (path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);

export class SettingsDialog {
  /**
   * @param {string} overlay
   * @param {Context} cx
   */
  constructor(overlay, cx) {
    this.overlay = overlay;
    this.section = SETTINGS[0].section;
    /** @type {{ id: string | null, alias: boolean } | null} */
    this.editing = null;
    /** @type {string | null} */
    this.problem = null;
    /** @type {Record<string, { name: string, installed: boolean }>} */
    this.names = {};
    /** @type {Record<string, string>} */
    this.settingProblems = {};
    /** @type {Record<string, TextState>} */
    this.numbers = Object.fromEntries(SETTINGS.filter((spec) => spec.unit).map((spec) => {
      const input = InputState.new({ value: String(setting(spec.key)), placeholder: String(spec.default) });
      input.on("submit", (_e, cx) => this.typeSetting(spec, cx));
      input.on("blur", (_e, cx) => this.typeSetting(spec, cx));
      return [spec.key, input];
    }));
    this.load(cx);
    cx.spawn(async (cx) => {
      await readSettings();
      for (const [key, input] of Object.entries(this.numbers)) input.set_value(String(setting(key)));
      cx.notify();
    });
    cx.spawn(async (cx) => {
      const known = await knownAgents().catch(() => []);
      this.names = Object.fromEntries(known.map((program) => [program.key, { name: program.name, installed: program.installed }]));
      cx.notify();
    });
  }

  // Reads both files again; `customText` is what a save must still find on disk.
  /** @param {Context} cx */
  load(cx) {
    cx.spawn(async (cx) => {
      const [stockText, customText] = await Promise.all([readTextFile(STOCK).catch(() => null), readTextFile(CUSTOM).catch(() => null)]);
      /** @type {Entries | undefined} */
      this.stock = parsed(stockText);
      /** @type {string | null | undefined} */
      this.customText = customText;
      const { version: _, ...custom } = parsed(customText);
      /** @type {Entries | undefined} */
      this.custom = custom;
      cx.notify();
    });
  }

  // Saves a picked or typed value of `spec`, unless it is one `spec` does not take.
  /**
   * @param {Setting} spec
   * @param {unknown} value
   * @param {Context} cx
   */
  saveSetting(spec, value, cx) {
    if (!settingTakes(spec, value)) {
      this.settingProblems[spec.key] = `A whole or decimal number of ${unitName[spec.unit ?? ""]}, ${spec.min} or more.`;
      cx.notify();
      return;
    }

    delete this.settingProblems[spec.key];
    cx.spawn(async (cx) => {
      const before = await readTextFile(SETTINGS_FILE).catch(() => null);
      const written = await writeJson("settings", before, (values) => ({ ...values, [spec.key]: value }));
      if (!written) this.settingProblems[spec.key] = `${shown(SETTINGS_FILE)} could not be written: if it was edited by hand, check it is valid JSON, then try again.`;
      await readSettings();
      this.numbers[spec.key]?.set_value(String(setting(spec.key)));
      cx.notify();
    });
  }

  /**
   * @param {Setting} spec
   * @param {Context} cx
   */
  typeSetting(spec, cx) {
    const text = this.numbers[spec.key].value().trim();
    if (text === String(setting(spec.key))) return;

    this.saveSetting(spec, text === "" ? NaN : Number(text), cx);
  }

  // The agent `id` as the user's file and the stock one make it, an alias not yet filled in from its base.
  /**
   * @param {string} id
   * @returns {Entries | undefined | null}
   */
  plain(id) {
    const own = this.custom?.[id];
    if (own === null) return null;

    return object(own) ? mergeAgent(this.stock?.[id], own) : this.stock?.[id];
  }

  // Agents an alias can work like: every one that is not an alias itself.
  bases() {
    return this.agents().filter((row) => row.agent && !row.agent.type);
  }

  // Every agent of both files, the user's merged over the stock one and an alias filled in from its base, the user's
  //  own entries first, then installed ones.
  /** @returns {Row[]} */
  agents() {
    const ids = [...new Set([...Object.keys(this.stock ?? {}), ...Object.keys(this.custom ?? {})])];
    const list = ids.map((id) => {
      const own = this.custom?.[id];
      let agent = this.plain(id);
      const base = typeof agent?.type === "string" ? this.plain(agent.type) : null;
      if (base && !base.type) agent = { ...aliasOf(base, id), ...agent };
      const state = own === undefined ? "stock" : typeof agent?.type === "string" ? "alias" : !(id in (this.stock ?? {})) ? "yours" : own === null ? "hidden" : "changed";
      return { id, agent, state, name: this.names[id]?.name ?? id, installed: this.names[id]?.installed === true };
    });
    /** @param {Row} row */
    const rank = (row) => (row.state === "stock" ? 0 : 2) + Number(row.installed);
    return list.sort((left, right) => rank(right) - rank(left) || left.name.localeCompare(right.name));
  }

  /**
   * @param {string | null} id
   * @param {Context} cx
   */
  edit(id, cx, alias = false) {
    const agent = id ? this.agents().find((row) => row.id === id)?.agent ?? {} : {};
    this.editing = { id, alias: alias || typeof agent.type === "string" };
    /** @type {string | null} */
    this.worksLike = agent.type ?? this.bases()[0]?.id ?? null;
    this.problem = null;
    /** @type {TextState} */
    this.name = InputState.new({ value: "", placeholder: this.editing.alias ? "e.g. claudew" : "e.g. my-agent" });
    /** @type {Record<string, TextState>} */
    this.inputs = Object.fromEntries(COMMANDS.map(([key, , example]) => [key, InputState.new({ value: commandLine(agent[key]), placeholder: example })]));
    cx.notify();
  }

  // Writes `change(custom)` to the user's file, unless it changed on disk since the dialog read it.
  /**
   * @param {(custom: Entries) => Entries} change
   * @param {Context} cx
   */
  async save(change, cx) {
    // Not read yet: as a new file, which a file already on disk refuses.
    if (!await writeJson("agents", this.customText ?? null, change)) {
      this.problem = `${shown(CUSTOM)} could not be written: it is not valid JSON, or it changed since this dialog opened; fix it or open the dialog again.`;
      cx.notify();
      return;
    }

    rereadAgents();
    this.editing = null;
    this.load(cx);
  }

  // The edited agent as the user's file keeps it: for a stock agent only what differs from the stock one, for an
  //  alias its `type` and only what differs from its base.
  /** @param {Context} cx */
  saveEdit(cx) {
    const editing = this.editing;
    if (!editing) return;

    /** @param {string} problem */
    const fail = (problem) => { this.problem = problem; cx.notify(); };
    const id = editing.id ?? this.name.value().trim();
    if (!id || !/^[\w.-]+$/.test(id)) return fail("Give the agent a name: letters, digits, dot, dash or underscore.");
    if (!editing.id && (id in (this.stock ?? {}) || id in (this.custom ?? {}))) return fail(`${id} is already in the list; pick it there.`);

    const base = editing.alias && this.worksLike ? this.plain(this.worksLike) : null;
    if (editing.alias && !base) return fail("Pick the agent it works like.");

    // A new alias takes its base's commands; they are changed after it is saved.
    /** @type {Record<string, string[] | null>} */
    const typed = {};
    for (const [key] of editing.alias && !editing.id ? [] : COMMANDS) {
      const line = this.inputs[key].value().trim();
      const argv = words(line);
      if (argv === null) return fail(`A quote is left open in ${line}.`);
      typed[key] = argv.length ? argv : null;
    }

    const stock = base ? aliasOf(base, id) : this.stock?.[id];
    const kept = object(this.custom?.[id]) ? this.custom?.[id] : {};
    /** @type {Entries} */
    const own = base ? { ...kept, type: this.worksLike } : { ...kept };
    for (const [key] of COMMANDS) {
      if (!(key in typed)) continue;

      delete own[key];
      if (stock && same(typed[key], stock[key])) continue;
      if (typed[key] || stock?.[key]) own[key] = typed[key];
    }

    const merged = stock ? mergeAgent(stock, own) : JSON.parse(JSON.stringify(own, (_key, value) => (value === null ? undefined : value)));
    if (!valid(merged)) return fail("A new chat command is needed, and Resume a chat needs {session} where the chat's id goes.");

    cx.spawn((cx) => this.save((custom) => {
      if (!base && stock && Object.keys(own).length === 0) delete custom[id];
      else custom[id] = stock ? own : merged;
      return custom;
    }, cx));
  }

  // Drops the user's entry: a stock agent goes back to the stock commands, one of the user's own goes away.
  /**
   * @param {string} id
   * @param {Context} cx
   */
  forget(id, cx) {
    cx.spawn((cx) => this.save((custom) => {
      delete custom[id];
      return custom;
    }, cx));
  }

  // Opens the user's file in a new tab with `$VISUAL` or `$EDITOR`, made with only its `version` first when missing.
  /** @param {Context} cx */
  openFile(cx) {
    cx.spawn(async () => {
      if (this.customText === null) await writeJson("agents", null, (values) => values).catch(() => null);
      run("tab.new", { name: "agents.json", argv: ["sh", "-c", 'exec "${VISUAL:-${EDITOR:-vi}}" "$1"', "sh", CUSTOM], focus: true });
      closeOverlay(this.overlay);
    });
  }

  /** @param {Theme} t */
  view(t) {
    if (this.editing) return this.editView(t, this.editing);

    const { button } = dialogParts(t);
    const agents = this.section === AGENT_COMMANDS;
    /** @param {string} label */
    const heading = (label) => div().px(10).pt(10).pb(4).text_size(11.5).text_color(t.dim).child(label);
    /**
     * @param {string} key
     * @param {string} label
     * @param {(event: import("gpui-kit").ClickEvent, cx: Context) => void} action
     */
    const item = (key, label, action, external = false) => h_flex().id(`section-${key}`).h(30).px(10).gap(6).items_center().rounded(8).cursor_pointer()
      .text_size(13).text_color(!external && this.section === label ? t.foreground : t.muted).when(!external && this.section === label, (el) => el.bg(t.selected).font_medium())
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action)
      .child(div().flex_1().min_w(0).truncate().child(label))
      .when(external, (el) => el.child(svg("mods/workspace-chrome/chevron-right.svg").size(12).flex_none().text_color(t.dim)));
    /** @param {string} label */
    const pick = (label) => /** @type {(event: unknown, cx: Context) => void} */ ((_e, cx) => { this.section = label; this.problem = null; cx.notify(); });
    /** @param {string} section */
    const herdr = (section) => () => { closeOverlay(this.overlay); run("app.settings", { section }); };
    return h_flex().id("settings").size_full().bg(t.popover).text_color(t.foreground)
      .on_key_down((e) => { if (e.key === "escape") closeOverlay(this.overlay); })
      .child(v_flex().id("settings-sections").w(180).flex_none().h_full().p(10).gap(1).border_r_1().border_color(t.border).bg(t.chrome)
        .child(heading("Mods"))
        .children([...new Set(SETTINGS.map((spec) => spec.section)), AGENT_COMMANDS].map((label) => item(label, label, pick(label))))
        .child(heading("Herdr"))
        .children(herdrSections().map(([section, label]) => item(`herdr-${section}`, label, herdr(section), true))))
      .child(v_flex().flex_1().min_w(0).h_full().p(20).gap(12)
        .child(div().text_size(15).font_semibold().child(this.section))
        .children(agents ? this.agentsTab(t) : this.settingsTab(t))
        .child(h_flex().gap(8).justify_end()
          .when(agents, (el) => el
            .child(button("agents-file", "Edit the file", false, (_e, cx) => this.openFile(cx)))
            .child(button("agents-alias", "Add alias", false, (_e, cx) => this.edit(null, cx, true)))
            .child(button("agents-add", "Add agent", false, (_e, cx) => this.edit(null, cx))))
          .child(button("settings-close", "Close", true, () => closeOverlay(this.overlay)))));
  }

  /** @param {Theme} t */
  settingsTab(t) {
    const { choice } = dialogParts(t);
    /** @param {Setting} spec */
    const row = (spec) => {
      const value = setting(spec.key);
      const input = spec.unit ? h_flex().gap(6).items_center()
        .child(div().w(90).h(30).px(8).flex().items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
          .child(Input.new(this.numbers[spec.key]).w_full().text_size(12.5).text_color(t.foreground)))
        .child(div().w(56).text_size(12).text_color(t.dim).child(unitName[spec.unit])) : null;
      return v_flex().gap(4)
        .child(h_flex().gap(10).items_end()
          .child(div().flex_1().min_w(0).child(choice(`setting-${spec.key}`, spec.label, spec.choices, value, (picked, cx) => this.saveSetting(spec, picked, cx))))
          .children(input ? [input] : []))
        .child(div().text_size(11.5).text_color(this.settingProblems[spec.key] ? t.ansi1 : t.dim).child(this.settingProblems[spec.key] ?? spec.description));
    };
    return [
      v_flex().id("settings-list").flex_1().min_h(0).overflow_y_scroll().gap(18).children(SETTINGS.filter((spec) => spec.section === this.section).map(row)),
      div().text_size(11.5).text_color(t.dim).child(`Saved to ${shown(SETTINGS_FILE)}. A number setting takes any value typed in; Enter saves it.`),
    ];
  }

  /** @param {Theme} t */
  agentsTab(t) {
    /** @type {Record<string, string>} */
    const tag = { yours: "Yours", changed: "Changed", hidden: "Removed" };
    /** @param {Row} row */
    const row = ({ id, agent, state, name, installed }) => v_flex().id(`agent-${id}`).px(10).py(8).gap(2).rounded(8).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.edit(id, cx))
      .child(h_flex().gap(8).items_center()
        .child(div().text_size(13).font_medium().child(name))
        .when(name !== id, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(id)))
        .when(installed, (el) => el.child(div().text_size(11.5).text_color(t.ansi2).child("installed")))
        .child(div().flex_1())
        .when(state !== "stock", (el) => el.child(div().text_size(11.5).text_color(t.accent).child(state === "alias" ? `Alias of ${agent?.type}` : tag[state]))))
      .children(agent ? COMMANDS.filter(([key]) => agent[key]).map(([key, label]) => h_flex().gap(6).text_size(11.5)
        .child(div().w(220).flex_none().text_color(t.dim).child(label))
        .child(div().min_w(0).truncate().text_color(t.muted).child(commandLine(agent[key]))))
        : []);
    return [
      div().text_size(12).text_color(t.muted).child("How Restore and chat recovery start, resume and continue each agent's chat. Click an agent to change its commands."),
      v_flex().id("agents-list").flex_1().min_h(0).overflow_y_scroll().gap(2).children(this.agents().map(row)),
      ...this.problem ? [div().text_size(12).text_color(t.ansi1).child(this.problem)] : [],
      div().text_size(11.5).text_color(t.dim).child(`Your changes: ${shown(CUSTOM)}, merged over the stock list.`),
    ];
  }

  /**
   * @param {Theme} t
   * @param {{ id: string | null, alias: boolean }} editing
   */
  editView(t, editing) {
    const { button, field, choice } = dialogParts(t);
    const { id, alias } = editing;
    const row = id ? this.agents().find((agent) => agent.id === id) : null;
    /** @type {[string, string][]} */
    const bases = this.bases().map((base) => [base.id, base.name]);
    return v_flex().id("agent-edit").w_full().p(20).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.editing = null; cx.notify(); }
        if (e.key === "enter") this.saveEdit(cx);
      })
      .child(div().text_size(15).font_semibold().child(id ? row?.name ?? id : alias ? "Add alias" : "Add agent"))
      .when(!id, (el) => el.child(field("Name", this.name, alias
        ? "The alias's name, e.g. claudew. Herdr tells it apart when it is a symlink or a script that runs the agent without exec; a shell alias shows as the agent itself."
        : "The program's name, as Herdr shows it.")))
      .when(alias, (el) => el.child(choice("works-like", "Works like", bases, this.worksLike, (picked) => { this.worksLike = picked; })))
      .when(!alias || Boolean(id), (el) => el.children(COMMANDS.map(([key, label]) => field(label, this.inputs[key], key === "resume" ? "{session} is where the chat's id goes." : null))))
      .children(this.problem ? [div().text_size(12).text_color(t.ansi1).child(this.problem)] : [])
      .child(h_flex().pt(4).gap(8)
        .when(row?.state === "changed" || row?.state === "hidden", (el) => el.child(button("agent-stock", "Back to stock", false, (_e, cx) => row && this.forget(row.id, cx))))
        .when(row?.state === "yours" || row?.state === "alias", (el) => el.child(button("agent-remove", "Remove", false, (_e, cx) => row && this.forget(row.id, cx))))
        .child(div().flex_1())
        .child(button("agent-cancel", "Cancel", false, (_e, cx) => { this.editing = null; this.problem = null; cx.notify(); }))
        .child(button("agent-save", "Save", true, (_e, cx) => this.saveEdit(cx))));
  }
}
