// The mods' Settings dialog: a list of sections at the left. Each section of `SETTINGS` shows its
//  settings, a number one typed freely and a choice one picked, written to `SETTINGS_FILE`. Agent commands: every
//  agent the mod knows with the commands that start, resume and continue its chats, and the user's changes and
//  aliases, written to the user's `agents.json` over the stock one; a `find` lookup is a shell script, so it is
//  edited in the file itself, whose folder Open the folder shows.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Popup } from "gpui-base";
import { closeOverlay, exec, home, knownAgents, notify, readTextFile, window } from "herdr";
import { CUSTOM, STOCK, aliasOf, mergeAgent, rereadAgents } from "./agents.js";
import { object, valid } from "./agent-shape.js";
import { dialogParts } from "./dialogs.js";
import { SETTINGS, SETTINGS_FILE, readSettings, setting, settingTakes, settingsProblem } from "./handoff.js";
import { parsed, unusable, writeJson } from "./migrations.js";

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
// How long typing in a number field pauses before the number is saved.
const TYPING_PAUSE = 500;
// An agent change the file as read just before the write does not allow; its message is shown in the form.
class Refused extends Error {}

/** @param {string} path */
const shown = (path) => (path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);
/**
 * @param {string} path
 * @param {string} failure
 */
const notWritten = (path, failure) => `${shown(path)} could not be written: ${failure.replace(/\.$/, "")}. Fix it if needed, then try again.`;

// Opens a file or a folder in the system's default app, and says in a toast when that fails.
/** @param {string} path */
async function openPath(path) {
  const platform = window()?.platform;
  // `explorer` exits 1 even when it opened the path, so on Windows only a failed start is an error.
  //  https://github.com/microsoft/WSL/issues/6565
  const [command, argument] = platform === "macos" ? ["open", path] : platform === "windows" ? ["explorer", path.replaceAll("/", "\\")] : ["xdg-open", path];
  /** @param {string} why */
  const failed = (why) => notify({ title: "Can't open it", body: `${shown(path)}: ${why}`, level: "error" });
  const result = await exec(command, [argument]).catch((error) => {
    failed(`${command} could not start: ${error}`);
    return null;
  });
  if (result && result.code !== 0 && platform !== "windows") failed(result.stderr.trim() || `${command} exited with ${result.code}`);
}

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
    /** @type {string | null} */
    this.menuFor = null;
    /** @type {string | null} */
    this.deleting = null;
    this.showNotInstalled = false;
    /** @type {Record<string, { name: string, installed: boolean }>} */
    this.names = {};
    /** @type {Record<string, string>} */
    this.settingProblems = {};
    /** @type {Record<string, import("gpui-kit").Task>} */
    this.typing = {};
    // One settings save at a time, so each reads the file the one before it wrote.
    /** @type {Promise<unknown>} */
    this.saving = Promise.resolve();
    // One agent save at a time, each applied to the file as it is just before its write.
    /** @type {Promise<unknown>} */
    this.savingAgents = Promise.resolve();
    // What each number field was last set to; only a text that differs is the person's own and saved.
    /** @type {Record<string, string>} */
    this.shownNumbers = {};
    this.search = InputState.new({ value: "", placeholder: "Search agents" });
    this.search.on("change", (_e, cx) => cx.notify());
    /** @type {Record<string, TextState>} */
    this.numbers = Object.fromEntries(SETTINGS.filter((spec) => spec.unit).map((spec) => {
      this.shownNumbers[spec.key] = String(setting(spec.key));
      const input = InputState.new({ value: this.shownNumbers[spec.key], placeholder: String(spec.default) });
      input.on("submit", (_e, cx) => this.typeSetting(spec, cx));
      input.on("blur", (_e, cx) => this.typeSetting(spec, cx));
      input.on("change", (_e, cx) => {
        this.typing[spec.key]?.cancel();
        this.typing[spec.key] = cx.timer.after(TYPING_PAUSE, (cx) => this.typeSetting(spec, cx, true));
      });
      return [spec.key, input];
    }));
    this.load(cx);
    cx.spawn(async (cx) => {
      await readSettings();
      this.showNumbers(cx);
    });
    // A hand edit of either file shows within a few seconds (the sidebar reads `settings.json` every 3 s).
    cx.timer.every(3000, (cx) => this.showNumbers(cx));
    cx.timer.every(5000, (cx) => { if (!this.editing && !this.deleting) this.load(cx); });
    cx.spawn(async (cx) => {
      const known = await knownAgents().catch(() => []);
      this.names = Object.fromEntries(known.map((program) => [program.key, { name: program.name, installed: program.installed }]));
      cx.notify();
    });
  }

  // Reads both files again.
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

  // Each number field the person has not typed in since it was set shows the value the file holds now.
  /** @param {Context} cx */
  showNumbers(cx) {
    for (const [key, input] of Object.entries(this.numbers)) {
      const now = String(setting(key));
      if (input.value().trim() !== this.shownNumbers[key] || now === this.shownNumbers[key]) continue;

      this.shownNumbers[key] = now;
      input.set_value(now);
    }

    cx.notify();
  }

  // Saves a picked or typed value of `spec`, unless it is one `spec` does not take.
  /**
   * @param {Setting} spec
   * @param {unknown} value
   * @param {Context} cx
   */
  saveSetting(spec, value, cx, typing = false) {
    if (!settingTakes(spec, value)) {
      this.settingProblems[spec.key] = `A whole or decimal number of ${unitName[spec.unit ?? ""]}, ${spec.min} or more.`;
      cx.notify();
      return;
    }

    delete this.settingProblems[spec.key];
    const write = this.saving.then(async () => {
      const before = await readTextFile(SETTINGS_FILE).catch(() => null);
      return writeJson("settings", before, (values) => ({ ...values, [spec.key]: value }));
    });
    this.saving = write.catch(() => null);
    cx.spawn(async (cx) => {
      const failure = await write;
      if (failure !== null) this.settingProblems[spec.key] = notWritten(SETTINGS_FILE, failure);
      await readSettings();
      if (this.numbers[spec.key]) {
        this.shownNumbers[spec.key] = String(setting(spec.key));
        if (!typing) this.numbers[spec.key].set_value(this.shownNumbers[spec.key]);
      }
      cx.notify();
    });
  }

  /**
   * @param {Setting} spec
   * @param {Context} cx
   */
  typeSetting(spec, cx, typing = false) {
    const text = this.numbers[spec.key].value().trim();
    if (text === this.shownNumbers[spec.key] || (typing && text === "")) return;

    this.saveSetting(spec, text === "" ? NaN : Number(text), cx, typing);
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
      const state = own === undefined ? "stock" : typeof agent?.type === "string" ? "alias" : !Object.hasOwn(this.stock ?? {}, id) ? "added" : own === null ? "hidden" : "changed";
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

  // Leaves the edit form, and the note it showed with it.
  closeEdit() {
    this.editing = null;
    this.problem = null;
  }

  // Writes `change(custom)` to the user's file, unless it changed on disk since the dialog read it.
  /**
   * @param {(custom: Entries) => Entries} change
   * @param {Context} cx
   */
  async save(change, cx) {
    const write = this.savingAgents.then(async () => writeJson("agents", await readTextFile(CUSTOM).catch(() => null), change));
    this.savingAgents = write.catch(() => null);
    const failure = await write.catch((error) => error);
    if (failure instanceof Refused) {
      this.problem = failure.message;
      cx.notify();
      return;
    }

    if (failure !== null) {
      this.problem = notWritten(CUSTOM, failure instanceof Error ? failure.message : String(failure));
      cx.notify();
      return;
    }

    rereadAgents();
    this.closeEdit();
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
    if (id === "version") return fail("version is the file's own key; pick another name.");
    if (!editing.id && (Object.hasOwn(this.stock ?? {}, id) || Object.hasOwn(this.custom ?? {}, id))) return fail(`${id} is already in the list; pick it there.`);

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
    const worksLike = this.worksLike;
    // The entry as the user's file `custom` would keep it, built on what that file holds for the agent.
    /** @param {Entries} custom */
    const entry = (custom) => {
      const kept = object(custom[id]) ? custom[id] : {};
      /** @type {Entries} */
      const own = base ? { ...kept, type: worksLike } : { ...kept };
      for (const [key] of COMMANDS) {
        if (!(key in typed)) continue;

        delete own[key];
        if (stock && same(typed[key], stock[key])) continue;
        if (typed[key] || stock?.[key]) own[key] = typed[key];
      }

      const merged = stock ? mergeAgent(stock, own) : JSON.parse(JSON.stringify(own, (_key, value) => (value === null ? undefined : value)));
      return { own, merged };
    };
    // What is wrong with the agent as it would be stored: the typed commands, or a `find` kept in the file.
    /** @param {Entries} merged */
    const problem = (merged) => {
      if (valid(merged)) return null;
      if (valid({ ...merged, find: undefined })) return `The lookup (find) stored for ${id} in agents.json is not valid; fix it in the file, which Open the folder shows.`;
      return "A new chat command is needed, and Resume a chat needs {session} where the chat's id goes.";
    };

    const wrong = problem(entry(this.custom ?? {}).merged);
    if (wrong) return fail(wrong);

    cx.spawn((cx) => this.save((custom) => {
      const { own, merged } = entry(editing.id ? custom : {});
      // A second Save of the same new agent finds it written by the first.
      if (!editing.id && Object.hasOwn(custom, id)) {
        if (JSON.stringify(custom[id]) === JSON.stringify(stock ? own : merged)) return custom;
        throw new Refused(`${id} is already in the list; pick it there.`);
      }

      const refused = problem(merged);
      if (refused) throw new Refused(refused);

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

  // Drops the user's entry for agent `id` (Delete or Back to stock), from its menu or its edit form; asks first as the
  //  `folder_delete` setting says.
  /**
   * @param {string} id
   * @param {Context} cx
   */
  askDelete(id, cx) {
    this.closeEdit();
    if (setting("folder_delete") === "ask") this.deleting = id;
    else this.forget(id, cx);
    cx.notify();
  }

  // The folder holding the user's `agents.json` and `settings.json`, in the system's file manager; `agents.json` is
  //  made with only its `version` first when missing, so the folder is there.
  /** @param {Context} cx */
  async openFolder(cx) {
    if (this.customText === null) {
      await writeJson("agents", null, (values) => values).catch(() => null);
      this.load(cx);
    }

    await openPath(CUSTOM.slice(0, CUSTOM.lastIndexOf("/")));
  }

  /** @param {Theme} t */
  view(t) {
    if (this.deleting) return this.deleteView(t, this.deleting);
    if (this.editing) return this.editView(t, this.editing);

    const { button } = dialogParts(t);
    const agents = this.section === AGENT_COMMANDS;
    /**
     * @param {string} key
     * @param {string} label
     * @param {(event: import("gpui-kit").ClickEvent, cx: Context) => void} action
     */
    const item = (key, label, action) => h_flex().id(`section-${key}`).h(30).px(10).gap(6).items_center().rounded(8).cursor_pointer()
      .text_size(13).text_color(this.section === label ? t.foreground : t.muted).when(this.section === label, (el) => el.bg(t.selected).font_medium())
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action)
      .child(div().flex_1().min_w(0).truncate().child(label));
    /** @param {string} label */
    const pick = (label) => /** @type {(event: unknown, cx: Context) => void} */ ((_e, cx) => { this.section = label; this.problem = null; cx.notify(); });
    return h_flex().id("settings").size_full().bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;

        if (this.menuFor) {
          this.menuFor = null;
          cx.notify();
          return;
        }

        // Only a number still waiting out its typing pause is saved; the other fields may show a value changed since.
        for (const spec of SETTINGS.filter((each) => this.typing[each.key]?.is_done() === false)) {
          this.typing[spec.key].cancel();
          this.typeSetting(spec, cx, true);
        }
        closeOverlay(this.overlay);
      })
      .child(v_flex().id("settings-sections").w(180).flex_none().h_full().p(10).gap(1).border_r_1().border_color(t.border).bg(t.chrome)
        .children([...new Set(SETTINGS.map((spec) => spec.section)), AGENT_COMMANDS].map((label) => item(label, label, pick(label)))))
      .child(v_flex().flex_1().min_w(0).h_full().p(20).gap(12)
        .child(div().text_size(15).font_semibold().child(this.section))
        .children(agents ? this.agentsTab(t) : this.settingsTab(t))
        .when(agents, (el) => el.child(h_flex().gap(8).justify_end()
          .child(button("agents-folder", "Open the folder", false, (_e, cx) => this.openFolder(cx)))
          .child(button("agents-alias", "Add alias", false, (_e, cx) => this.edit(null, cx, true)))
          .child(button("agents-add", "Add agent", false, (_e, cx) => this.edit(null, cx))))));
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
    const broken = settingsProblem();
    return [
      ...broken ? [div().text_size(12).text_color(t.ansi1).child(`${shown(SETTINGS_FILE)}: ${broken}. Every setting shows its default, and nothing is saved until it is fixed.`)] : [],
      v_flex().id("settings-list").flex_1().min_h(0).overflow_y_scroll().gap(18).children(SETTINGS.filter((spec) => spec.section === this.section).map(row)),
      div().text_size(11.5).text_color(t.dim).child(`Changes are saved to ${shown(SETTINGS_FILE)} as you make them.`),
    ];
  }

  /** @param {Theme} t */
  agentsTab(t) {
    /** @type {Record<string, string>} */
    const tag = { added: "Added", changed: "Changed", hidden: "Deleted" };
    const asks = setting("folder_delete") === "ask" ? "…" : "";
    /** @param {string} key @param {string} label @param {string} icon @param {(cx: Context) => void} action @param {import("gpui-kit").Color | null} [tone] */
    const menuItem = (key, label, icon, action, tone = null) => h_flex().id(key).h(30).px(10).gap(8).items_center().rounded(6).cursor_pointer()
      .text_color(tone ?? t.foreground).hover((el) => el.bg(t.hover))
      .on_click((_e, cx) => { this.menuFor = null; action(cx); })
      .child(svg(icon).size(13).flex_none().text_color(tone ?? t.muted))
      .child(label);
    /** @param {Row} row */
    const menu = ({ id, state }) => v_flex().id("agent-menu").w(190).p(5).gap(1).rounded(8).border_1().border_color(t.border).bg(t.popover).text_size(12.5)
      .on_mouse_down_out((_e, cx) => { this.menuFor = null; cx.notify(); })
      .child(menuItem("agent-menu-edit", "Edit…", "mods/workspace-chrome/square-pen.svg", (cx) => this.edit(id, cx)))
      .when(state === "changed" || state === "hidden", (el) => el.child(menuItem("agent-menu-stock", `Back to stock${asks}`, "mods/folders/archive-restore.svg", (cx) => this.askDelete(id, cx))))
      .when(state === "added" || state === "alias", (el) => el.child(menuItem("agent-menu-delete", `Delete${asks}`, "mods/folders/trash.svg", (cx) => this.askDelete(id, cx), t.ansi1)));
    /** @param {Row} agentRow */
    const row = (agentRow) => Popup.new(`agent-popup-${agentRow.id}`, rowView(agentRow)).anchor("top_right")
      .when(this.menuFor === agentRow.id, (el) => el.content(menu(agentRow)));
    // One line per agent; its commands show in a tooltip and in the edit form.
    /** @param {Row} row */
    const rowView = ({ id, agent, state, name, installed }) => h_flex().id(`agent-${id}`).h(34).px(10).gap(8).items_center().rounded(8).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.edit(id, cx))
      .on_mouse_down("right", (_e, cx) => { this.menuFor = id; cx.notify(); })
      .tooltip(agent ? COMMANDS.filter(([key]) => agent[key]).map(([key, label]) => `${label}: ${commandLine(agent[key])}`).join("\n") : "Not used by Restore")
      .child(div().text_size(13).font_medium().child(name))
      .when(name !== id, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(id)))
      .when(installed && state !== "stock", (el) => el.child(div().text_size(11.5).text_color(t.ansi2).child("installed")))
      .child(div().flex_1())
      .when(state !== "stock", (el) => el.child(div().text_size(11.5).text_color(t.accent).child(state === "alias" ? `Alias of ${agent?.type}` : tag[state])))
      .child(svg("mods/workspace-chrome/square-pen.svg").size(13).flex_none().text_color(t.dim));
    /** @param {string} key @param {string} label @param {number} count @param {boolean | null} [open] */
    const heading = (key, label, count, open = null) => h_flex().id(key).h(28).px(10).pt(6).gap(6).items_center().text_size(12).text_color(t.muted)
      .child(div().font_medium().child(label))
      .child(div().text_color(t.dim).child(String(count)))
      .when(open !== null, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.showNotInstalled = !open; cx.notify(); })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none()));
    const query = this.search.value().trim().toLowerCase();
    const found = this.agents().filter((agent) => !query || agent.name.toLowerCase().includes(query) || agent.id.toLowerCase().includes(query));
    const yours = found.filter((agent) => agent.state !== "stock");
    const installed = found.filter((agent) => agent.state === "stock" && agent.installed);
    const missing = found.filter((agent) => agent.state === "stock" && !agent.installed);
    // A search shows every match, folded or not.
    const showMissing = this.showNotInstalled || Boolean(query);
    /** @type {import("gpui-kit").NativeElement[]} */
    const groups = [
      ...yours.length ? [heading("agents-yours", "Changed by you", yours.length), ...yours.map(row)] : [],
      ...installed.length ? [heading("agents-installed", "Installed", installed.length), ...installed.map(row)] : [],
      ...missing.length ? [heading("agents-missing", "Not installed", missing.length, query ? null : this.showNotInstalled), ...showMissing ? missing.map(row) : []] : [],
    ];
    const broken = unusable(this.customText ?? null);
    return [
      ...broken ? [div().text_size(12).text_color(t.ansi1).child(`${shown(CUSTOM)}: ${broken}. Only the built-in agents show, and nothing is saved until it is fixed.`)] : [],
      div().text_size(11.5).text_color(t.dim).child("What Restore runs to start, resume or continue each agent's chat."),
      h_flex().h(32).px(10).gap(8).items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(14).flex_none().text_color(t.dim))
        .child(Input.new(this.search).w_full().text_size(13).text_color(t.foreground)),
      v_flex().id("agents-list").flex_1().min_h(0).overflow_y_scroll().gap(1).children(groups)
        .when(found.length === 0, (el) => el.child(div().px(10).py(8).text_size(12.5).text_color(t.muted).child(`No agent matches "${this.search.value().trim()}".`))),
      ...this.problem ? [div().text_size(12).text_color(t.ansi1).child(this.problem)] : [],
      h_flex().text_size(11.5).text_color(t.dim)
        .child(`Your changes: ${shown(CUSTOM)}, merged over the\u00a0`)
        .child(div().id("agents-built-in").text_color(t.accent).cursor_pointer().hover((el) => el.text_color(t.foreground))
          .tooltip(shown(STOCK)).on_click(() => openPath(STOCK)).child("built-in list"))
        .child("."),
    ];
  }

  // The question before deleting an agent the person added or an alias, or putting a stock one back, worded as the folder's.
  /**
   * @param {Theme} t
   * @param {string} id
   */
  deleteView(t, id) {
    const { button } = dialogParts(t);
    const row = this.agents().find((agent) => agent.id === id);
    const name = row?.name ?? id;
    const stock = row?.state === "changed" || row?.state === "hidden";
    const keep = (/** @type {unknown} */ _e, /** @type {Context} */ cx) => { this.deleting = null; cx.notify(); };
    const remove = (/** @type {unknown} */ _e, /** @type {Context} */ cx) => { this.deleting = null; this.forget(id, cx); };
    const body = !stock ? `Its commands go from ${shown(CUSTOM)}, and Restore no longer starts or resumes it.`
      : row?.state === "hidden" ? "It goes back among the built-in agents, and Restore runs its built-in commands again."
      : `Your own commands for it go from ${shown(CUSTOM)}, and Restore runs the built-in ones again.`;
    return v_flex().id("agent-delete-ask").w_full().p(20).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "enter") remove(e, cx);
        if (e.key === "escape") keep(e, cx);
      })
      .child(div().text_size(15).font_semibold().child(stock ? `Put "${name}" back to stock?` : `Delete the agent "${name}"?`))
      .child(div().text_size(12.5).text_color(t.muted).child(body))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("agent-delete-keep", stock ? "Keep my changes" : "Keep the agent", false, keep))
        .child(h_flex().id("agent-delete-confirm").h(32).px(14).flex_none().items_center().rounded(8).bg(t.ansi1)
          .text_color(t.popover).text_size(12.5).font_medium().cursor_pointer().hover((el) => el.opacity(0.88))
          .on_click(remove).child(stock ? "Back to stock" : "Delete agent")));
  }

  /**
   * @param {Theme} t
   * @param {{ id: string | null, alias: boolean }} editing
   */
  editView(t, editing) {
    const { button, field, choice } = dialogParts(t);
    const { id, alias } = editing;
    const row = id ? this.agents().find((agent) => agent.id === id) : null;
    const asks = setting("folder_delete") === "ask" ? "…" : "";
    /** @type {[string, string][]} */
    const bases = this.bases().map((base) => [base.id, base.name]);
    return v_flex().id("agent-edit").w_full().p(20).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.closeEdit(); cx.notify(); }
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
        .when(row?.state === "changed" || row?.state === "hidden", (el) => el.child(button("agent-stock", `Back to stock${asks}`, false, (_e, cx) => row && this.askDelete(row.id, cx))))
        .when(row?.state === "added" || row?.state === "alias", (el) => el.child(button("agent-delete", `Delete${asks}`, false, (_e, cx) => row && this.askDelete(row.id, cx)).text_color(t.ansi1)))
        .child(div().flex_1())
        .child(button("agent-cancel", "Cancel", false, (_e, cx) => { this.closeEdit(); cx.notify(); }))
        .child(button("agent-save", "Save", true, (_e, cx) => this.saveEdit(cx))));
  }
}
