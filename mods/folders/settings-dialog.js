// The mods' Settings dialog: a list of sections at the left. Each section of `SETTINGS` shows its
//  settings, a number or a folder one typed freely and a choice one picked, written to `SETTINGS_FILE`. Agent commands: every
//  agent the mod knows with the commands that start, resume and continue its chats, and the user's changes and
//  aliases, written to the user's `agents.json` over the stock one. Path variables: each machine's `path_vars`, written to
//  its folders file.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Popup, Textarea, TextareaState } from "gpui-base";
import { closeOverlay, exec, home, knownAgents, notify, openOverlay, pickFolder, readTextFile, shared, window } from "herdr";
import { CUSTOM, PROVIDERS_DIR, aliasOf, aliasWith, mergeAgent, rereadAgents } from "./agents.js";
import { STOCK } from "./providers/index.js";
import { FIND_KEYS, object, valid } from "./agent-shape.js";
import { dialogParts, dirHints, varHints } from "./dialogs.js";
import { menuItem as menuRow } from "./menus.js";
import { SETTINGS, SETTINGS_FILE, readSettings, setting, settingTakes, settingsProblem } from "./handoff.js";
import { parsed, unusable, writeJson } from "./migrations.js";
import { UPDATE, checkUpdate, lastCheck, running } from "./update.js";
import { VERSION } from "./version.js";
import { FILE, NAME, fillVars, folders, foldersProblem, machines, pathVars, replaceVar, saveFolders, unknownVar } from "./store.js";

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
// The agent's other lists, under the commands, one line of words each.
/** @type {["match" | "env", string, string, string][]} */
const NAMES = [
  ["match", "Other names", "e.g. cursor-agent", "Other names it runs or reports under."],
  ["env", "Account variables", "e.g. CLAUDE_CONFIG_DIR", "The variables that pick where it keeps its login and chats."],
];

const SAFE = /^[\w@%+=:,./{}-]+$/;
/** @param {string} word */
const quote = (word) => (SAFE.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);
// A list written by hand as text is shown as it is, and Save splits it into words.
/** @param {unknown} argv */
const commandLine = (argv) => (Array.isArray(argv) ? argv.filter((word) => typeof word === "string").map(quote).join(" ") : typeof argv === "string" ? argv : "");

// The lookup fields typed in the form as an object, or the note saying what is wrong with them.
/**
 * @param {string} text
 * @returns {Entries | string}
 */
function readLookup(text) {
  /** @type {unknown} */
  let fields;
  try {
    fields = text ? JSON.parse(text) : {};
  } catch (error) {
    return `Lookup fields are not JSON: ${error instanceof Error ? error.message : String(error)}.`;
  }

  if (!object(fields)) return 'Lookup fields are one JSON object, like { "session": "id" }.';
  if (Object.hasOwn(fields, "run")) return "The script goes in Lookup script, not in Lookup fields.";
  const strange = Object.keys(fields).find((key) => !FIND_KEYS.includes(key));
  if (strange !== undefined) return `${strange} is not a lookup field; they are ${FIND_KEYS.slice(1).join(", ")}.`;
  if (fields.session === "") return 'Lookup fields need "session", the field holding the chat\'s id; it is empty.';
  if (object(fields.where) && Object.values(fields.where).includes(null)) return 'A value in "where" is null, which would match every chat; give the value to match.';

  return fields;
}

// The user's entries a question about agent `id` describes, its own and its aliases', as text to compare.
/**
 * @param {Entries | undefined} custom
 * @param {string} id
 */
const described = (custom, id) => JSON.stringify(Object.entries(custom ?? {}).filter(([key, value]) => key === id || (object(value) && value.type === id)));

/** @param {string} id */
const changedUnder = (id) => `"${id}" or an alias of it changed in agents.json while the question was open, so nothing was changed; look at it again first.`;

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
const PATH_VARIABLES = "Path variables";
// How long typing in a number field pauses before the number is saved.
const TYPING_PAUSE = 500;
// An agent change the file as read just before the write does not allow; its message is shown in the form.
class Refused extends Error {}

// Why `folder` cannot be a start folder of this computer's, as a path variable's folder is held to; `null` when it can be.
/** @param {string} folder */
function folderShape(folder) {
  const start = new RegExp(`^(~(?=/|$)|/(?!$)|\\{${NAME}\\}(?=/|$))`);
  if (!start.test(folder) || /[*?[]/.test(folder) || /[{}]/.test(folder.replace(new RegExp(`\\{${NAME}\\}`, "g"), ""))) return "Start the folder with ~, / and a name, or a path variable, with no *, ?, [ or stray brace, e.g. ~/code.";
  if (folder.indexOf("{", 1) !== -1) return "Use a variable only at the start of the folder, e.g. {CODE}/web.";
  return unknownVar(folder, null);
}

// What a delete question showed of a variable: its folder as written and the folders and variables that use it.
/** @typedef {{ value: unknown, users: string[] }} Asked */
/**
 * @param {import("./types.js").Folders} data
 * @param {string} name
 * @param {string | null} machine
 */
const usersIn = (data, name, machine) => {
  const named = `{${name}}`;
  return [
    ...data.list.filter((f) => f.path?.includes(named) || f.match?.includes(named)).map((f) => `the folder "${f.name}"`),
    ...Object.entries(data.path_vars ?? {}).filter(([other, value]) => other !== name && typeof value === "string" && value.includes(named)).map(([other]) => `{${other}}`),
    ...!machine && String(setting("space_start")).includes(named) ? ["New space start folder"] : [],
  ];
};
// New space start folder is one setting for every machine, each filling it in with its own path variables, so a
//  rewrite from `start` to `next` can move it on another connected machine: what it does there, one line each.
/** @param {unknown} start @param {unknown} next */
const startMoves = (start, next) => (typeof start !== "string" || typeof next !== "string" ? [] : machines().flatMap((each) => {
  if (!each.name || each.layout !== "ready") return [];
  const vars = pathVars(folders(each.name)), was = fillVars(start, vars), now = fillVars(next, vars);
  if (was === now) return [];
  return [unknownVar(next, each.name, vars) ? `on ${each.name} New space will make no space, since ${next} has no folder there` : `on ${each.name} New space will start in ${now} instead of ${was}`];
}));
/** @param {string[]} moves */
const startMoved = (moves) => `New space start folder is one setting for every machine, so ${moves.join(", and ")}.`;
// This computer, or a machine that is connected now.
/** @param {string | null} machine */
const connected = (machine) => !machine || machines().some((each) => each.name === machine && each.layout === "ready");

/** @param {string} path */
const shown = (path) => (path === home() ? "~" : path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);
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
    // A stock agent whose Delete is being asked about.
    /** @type {string | null} */
    this.hiding = null;
    // Enter in a lookup box starts a new line there, so it saves the form only from the other fields.
    /** @type {object | null} */
    this.lookupFocus = null;
    this.showNotInstalled = false;
    // The machine whose variables Path variables shows, "" for this computer.
    this.variableMachine = "";
    // The open form or delete question, with the machine it was opened for, so a disconnect never moves it to another file.
    /** @type {{ name: string | null, machine: string | null, opened: unknown } | null} */
    this.variableEditing = null;
    /** @type {Asked & { name: string, machine: string | null } | null} */
    this.variableDeleting = null;
    /** @type {string | null} */
    this.variableProblem = null;
    this.variableName = InputState.new({ value: "", placeholder: "e.g. PROJECTS_DIR" });
    this.variableFolder = InputState.new({ value: "", placeholder: "e.g. ~/Projects" });
    // The Folder field's hints, as a folder dialog's; a slower answer to an older value is dropped.
    /** @type {string[]} */
    this.variableHints = [];
    this.variableHintAt = 0;
    this.variableHintSeq = 0;
    this.variableFolder.on("change", (_e, cx) => this.suggestVariable(cx));
    this.variableName.on("focus", (_e, cx) => { this.dropVariableHints(); cx.notify(); });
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
    // What each number or text field was last set to; only a text that differs is the person's own and saved.
    /** @type {Record<string, string>} */
    this.shownNumbers = {};
    this.search = InputState.new({ value: "", placeholder: "Search agents" });
    this.search.on("change", (_e, cx) => cx.notify());
    /** @type {Record<string, TextState>} */
    this.numbers = Object.fromEntries(SETTINGS.filter((spec) => spec.unit || spec.text).map((spec) => {
      this.shownNumbers[spec.key] = String(setting(spec.key));
      const input = InputState.new({ value: this.shownNumbers[spec.key], placeholder: spec.text ?? String(spec.default) });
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
    cx.timer.every(5000, (cx) => { if (!this.editing && !this.deleting && !this.hiding) this.load(cx); });
    cx.spawn(async (cx) => {
      const known = await knownAgents().catch(() => []);
      this.names = Object.fromEntries(known.map((program) => [program.key, { name: program.name, installed: program.installed }]));
      cx.notify();
    });
  }

  // Reads the user's file again.
  /** @param {Context} cx */
  load(cx) {
    cx.spawn(async (cx) => {
      const customText = await readTextFile(CUSTOM).catch(() => null);
      /** @type {Entries | undefined} */
      this.stock = STOCK;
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
      this.settingProblems[spec.key] = spec.text ? "A folder, such as ~ or ~/code." : `A whole or decimal number of ${unitName[spec.unit ?? ""]}, ${spec.min} or more.`;
      cx.notify();
      return;
    }
    // The one start folder serves every machine, so its form and variables are checked here and whether it exists only by New space's toast.
    const shape = spec.text ? folderShape(String(value).trim()) : null;
    if (shape) {
      this.settingProblems[spec.key] = shape;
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

    this.saveSetting(spec, spec.text ? text : text === "" ? NaN : Number(text), cx, typing);
  }

  // The agent `id` as the user's file `custom` and the stock one make it, an alias not yet filled in from its base.
  /**
   * @param {string} id
   * @param {Entries | undefined} [custom]
   * @returns {Entries | undefined | null}
   */
  plain(id, custom = this.custom) {
    const own = custom?.[id];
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
      if (base && !base.type) agent = aliasWith(base, id, own);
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
    const row = id ? this.agents().find((agent) => agent.id === id) : undefined;
    // A Deleted agent opens as its stock one, the agent Save would bring back.
    const agent = row?.state === "hidden" ? this.stock?.[row.id] ?? {} : row?.agent ?? {};
    this.editing = { id, alias: alias || typeof agent.type === "string" };
    /** @type {string | null} */
    this.worksLike = agent.type ?? this.bases()[0]?.id ?? null;
    this.openedWorksLike = this.worksLike;
    this.problem = null;
    /** @type {TextState} */
    this.name = InputState.new({ value: "", placeholder: this.editing.alias ? "e.g. claudew" : "e.g. my-agent" });
    /** @type {Record<string, TextState>} */
    this.inputs = Object.fromEntries([...COMMANDS, ...NAMES].map(([key, , example]) => [key, InputState.new({ value: "", placeholder: example })]));
    /** @type {import("gpui-base").TextareaState} */
    this.script = TextareaState.new({ value: "", placeholder: 'e.g. cat -- "$HOME/.my-agent/$PID.json"' });
    this.script.set_auto_grow(2, 10);
    /** @type {import("gpui-base").TextareaState} */
    this.lookupFields = TextareaState.new({ value: "", placeholder: '{ "session": "id", "folder": "cwd" }' });
    this.lookupFields.set_auto_grow(2, 8);
    /** @type {Record<string, string>} */
    this.opened = {};
    this.fill(agent);
    // A blur clears only its own box, so moving between the two boxes works whichever event Herdr sends first.
    this.lookupFocus = null;
    for (const box of [this.script, this.lookupFields]) {
      box.on("focus", () => { this.lookupFocus = box; });
      box.on("blur", () => { if (this.lookupFocus === box) this.lookupFocus = null; });
    }

    cx.notify();
  }

  // Shows `agent` in every field of the form that still holds what it opened with, so a field the person typed in keeps
  //  their text. Every field then counts as opened with `agent`'s value, so text typed back to it is left alone.
  /** @param {Entries} agent */
  fill(agent) {
    const { run, ...fields } = object(agent.find) ? agent.find : {};
    /** @type {[string, TextState | import("gpui-base").TextareaState, string][]} */
    const boxes = [
      ...[...COMMANDS, ...NAMES].map(([key]) => /** @type {[string, TextState, string]} */ ([key, this.inputs[key], commandLine(agent[key])])),
      ["script", this.script, Array.isArray(run) ? run.join("\n") : run === undefined ? "" : String(run)],
      ["lookupFields", this.lookupFields, Object.keys(fields).length ? JSON.stringify(fields, null, 2) : ""],
    ];
    for (const [key, box, value] of boxes) {
      if (box.value() === (this.opened[key] ?? "")) box.set_value(value);
      this.opened[key] = value;
    }
  }

  // Works like for alias `id` set to `picked`, the fields the person left alone showing the new agent's values.
  /**
   * @param {string} id
   * @param {string} picked
   */
  worksLikeChanged(id, picked) {
    this.worksLike = picked;
    const base = this.plain(picked);
    const own = this.custom?.[id];
    if (base) this.fill(aliasWith(base, id, object(own) ? own : {}));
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

    if (editing.alias && !this.worksLike) return fail("Pick the agent it works like.");

    const worksLike = this.worksLike;
    const worksLikePicked = worksLike !== this.openedWorksLike;
    /** @type {Set<string>} */
    const asOpened = new Set();
    /** @type {Record<string, string[] | null>} */
    const typed = {};
    for (const [key] of [...COMMANDS, ...NAMES]) {
      const line = this.inputs[key].value().trim();
      if (line === (this.opened[key] ?? "").trim()) asOpened.add(key);

      const argv = words(line)?.filter((word) => word);
      if (argv === undefined) return fail(`A quote is left open in ${line}.`);
      typed[key] = argv.length ? argv : null;
    }

    const script = this.script.value().trim();
    const fieldsText = this.lookupFields.value().trim();
    // A lookup box left as it opened stays as the file has it, a hand edit made meanwhile included.
    const scriptTouched = script !== (this.opened.script ?? "").trim();
    const fieldsTouched = fieldsText !== (this.opened.lookupFields ?? "").trim();
    const touched = scriptTouched || fieldsTouched;
    const fields = fieldsTouched ? readLookup(fieldsText) : {};
    if (typeof fields === "string") return fail(fields);

    // Left as it opened, a list stays as the file holds it at Save, a hand edit made meanwhile included, unless that
    //  is a shape no agent can use, which is stored as the field shows it.
    /** @param {string} key @param {Entries} entry */
    const keeps = (key, entry) => asOpened.has(key) && (entry[key] == null || (Array.isArray(entry[key]) && entry[key].length > 0 && entry[key].every((/** @type {unknown} */ word) => typeof word === "string" && word && (key !== "env" || /^[A-Za-z_]\w*$/.test(word)))));
    // The lookup as the form shows it, a script of several lines as one text, so a stock list compares equal.
    /** @param {Entries | undefined} find @returns {Entries} */
    const shownFind = (find) => (object(find) ? { ...find, run: [find.run].flat().join("\n").trim() } : {});
    // The entry as the user's file `custom` would keep it, built and checked on what that file holds at Save: the
    //  agent's own entry, and for an alias its base.
    /** @param {Entries} custom */
    const entry = (custom) => {
      const kept = editing.id && object(custom[id]) ? custom[id] : {};
      // Works like left as it opened stays as the file has it, a hand edit made meanwhile included.
      const type = !worksLikePicked && typeof kept.type === "string" ? kept.type : worksLike;
      const base = editing.alias ? this.plain(type ?? "", custom) : null;
      if (editing.alias && !base) throw new Refused("Pick the agent it works like.");
      if (base?.type) throw new Refused(`${type} works like another agent itself now; pick the agent it works like again.`);

      const stock = base ? aliasOf(base, id) : this.stock?.[id];
      const badName = keeps("env", kept) ? undefined : typed.env?.find((name) => !/^[A-Za-z_]\w*$/.test(name));
      if (badName !== undefined) throw new Refused(`${badName} is not a variable name: letters, digits and underscores, not starting with a digit.`);

      /** @type {Entries} */
      const own = base ? { ...kept, type } : { ...kept };
      for (const [key] of [...COMMANDS, ...NAMES]) {
        if (keeps(key, kept)) continue;

        delete own[key];
        if (stock && same(typed[key], stock[key])) continue;
        if (typed[key] || stock?.[key]) own[key] = typed[key];
      }

      if (touched) {
        const { run: storedRun = "", ...storedFields } = shownFind((base ? aliasWith(base, id, kept) : stock ? mergeAgent(stock, kept) : kept).find);
        const run = scriptTouched ? script : storedRun;
        if (fieldsTouched && !run && Object.keys(fields).length) throw new Refused("Lookup fields need a lookup script that prints the chats.");

        delete own.find;
        /** @type {Entries | null} */
        const lookup = run ? { run, ...(fieldsTouched ? fields : storedFields) } : null;
        const before = shownFind(stock?.find);
        if (base) {
          // An alias stores its whole lookup, which replaces its base's, or none while it matches the base's.
          const shown = lookup ?? {};
          const keys = new Set([...Object.keys(shown), ...Object.keys(before)]);
          if ([...keys].some((key) => !same(shown[key], before[key]))) own.find = lookup;
        } else if (!lookup) {
          if (stock?.find) own.find = null;
        } else {
          // Only the keys that differ from the stock lookup, and null for a stock key taken out.
          const changed = Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(lookup)])]
            .filter((key) => !same(lookup[key], before[key]))
            .map((key) => [key, lookup[key] ?? null]));
          if (Object.keys(changed).length) own.find = changed;
        }
      }

      const merged = base ? aliasWith(base, id, own) : stock ? mergeAgent(stock, own) : JSON.parse(JSON.stringify(own, (_key, value) => (value === null ? undefined : value)));
      if (valid(merged)) return { own, merged, stock, base };

      if (base && !valid(base)) throw new Refused(`${type}, the agent it works like, is not valid in agents.json; open it and save it first.`);
      if (valid({ ...merged, find: undefined }) && !touched) throw new Refused(`The lookup (find) stored for ${id} in agents.json is not valid; type a new one in Lookup script and Lookup fields.`);
      if (valid({ ...merged, find: undefined })) {
        throw new Refused('Lookup fields need "session", the field holding the chat\'s id; "folder", "title" and "title_prefix" are text, "pick" is "title" with a "title", and "where" is an object.');
      }

      throw new Refused("A new chat command is needed, and Resume a chat needs {session} where the chat's id goes.");
    };

    cx.spawn((cx) => this.save((custom) => {
      const { own, merged, stock, base } = entry(custom);
      // A second Save of the same new agent finds it written by the first.
      if (!editing.id && Object.hasOwn(custom, id)) {
        if (JSON.stringify(custom[id]) === JSON.stringify(stock ? own : merged)) return custom;
        throw new Refused(`${id} is already in the list; pick it there.`);
      }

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
    const asked = described(this.custom, id);
    cx.spawn((cx) => this.save((custom) => {
      if (described(custom, id) !== asked) throw new Refused(changedUnder(id));

      delete custom[id];
      return custom;
    }, cx));
  }

  // Hides stock agent `id`: the user's file keeps it as null, so Restore leaves it out until Back to stock.
  /**
   * @param {string} id
   * @param {Context} cx
   */
  hide(id, cx) {
    const asked = described(this.custom, id);
    cx.spawn((cx) => this.save((custom) => {
      if (described(custom, id) !== asked) throw new Refused(changedUnder(id));

      custom[id] = null;
      return custom;
    }, cx));
  }

  // Delete for a stock agent, from its menu or its edit form; asks first as the `folder_delete` setting says.
  /**
   * @param {string} id
   * @param {Context} cx
   */
  askHide(id, cx) {
    this.closeEdit();
    if (setting("folder_delete") === "ask") this.hiding = id;
    else this.hide(id, cx);
    cx.notify();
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
    if (this.hiding) return this.hideView(t, this.hiding);
    if (this.editing) return this.editView(t, this.editing);
    if (this.variableDeleting) return this.variableDeleteView(t, this.variableDeleting);
    if (this.variableEditing) return this.variableEditView(t, this.variableEditing);

    const { button } = dialogParts(t);
    const agents = this.section === AGENT_COMMANDS;
    const variables = this.section === PATH_VARIABLES;
    /** @param {string} label */
    const item = (label) => h_flex().id(`section-${label}`).h(30).px(10).gap(6).items_center().rounded(8).cursor_pointer()
      .text_size(13).text_color(this.section === label ? t.foreground : t.muted).when(this.section === label, (el) => el.bg(t.selected).font_medium())
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { this.section = label; this.problem = null; cx.notify(); })
      .child(div().flex_1().min_w(0).truncate().child(label));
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
        .children([...new Set(SETTINGS.map((spec) => spec.section)), AGENT_COMMANDS, PATH_VARIABLES].map(item)))
      .child(v_flex().flex_1().min_w(0).h_full().p(20).gap(12)
        .child(div().text_size(15).font_semibold().child(this.section))
        .children(agents ? this.agentsTab(t) : variables ? this.variablesTab(t) : this.settingsTab(t))
        .when(variables, (el) => el.child(h_flex().gap(8).justify_end()
          .child(button("variable-add", "Add variable", false, (_e, cx) => this.editVariable(null, cx)))))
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
      const input = spec.unit || spec.text ? h_flex().gap(6).items_center()
        .child(div().w(spec.text ? 200 : 90).h(30).px(8).flex().items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
          .child(Input.new(this.numbers[spec.key]).w_full().text_size(12.5).text_color(t.foreground)))
        .when(Boolean(spec.unit), (el) => el.child(div().w(56).text_size(12).text_color(t.dim).child(unitName[spec.unit ?? ""]))) : null;
      return v_flex().gap(4)
        .child(h_flex().gap(10).items_end()
          .child(div().flex_1().min_w(0).child(choice(`setting-${spec.key}`, spec.label, spec.choices, value, (picked, cx) => this.saveSetting(spec, picked, cx))))
          .children(input ? [input] : []))
        .child(div().text_size(11.5).text_color(this.settingProblems[spec.key] ? t.ansi1 : t.dim).child(this.settingProblems[spec.key] ?? spec.description));
    };
    const broken = settingsProblem();
    return [
      ...broken ? [div().text_size(12).text_color(t.ansi1).child(`${shown(SETTINGS_FILE)}: ${broken}. Every setting shows its default, and nothing is saved until it is fixed.`)] : [],
      v_flex().id("settings-list").flex_1().min_h(0).overflow_y_scroll().gap(18).children(SETTINGS.filter((spec) => spec.section === this.section).map(row))
        .when(this.section === "Updates", (el) => el.child(this.versionView(t))),
      div().text_size(11.5).text_color(t.dim).child(`Changes are saved to ${shown(SETTINGS_FILE)} as you make them.`),
    ];
  }

  // The installed version, what the last check found, Check now, and Update, which opens the dialog the update toast opens.
  /** @param {Theme} t */
  versionView(t) {
    const { button } = dialogParts(t), found = /** @type {{ latest: string } | null} */ (shared(UPDATE)), { checked, failed } = lastCheck();
    const minutes = Math.floor((Date.now() - checked) / 60000), days = Math.floor(minutes / 1440), busy = running();
    const when = minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ago` : `${days} ${days === 1 ? "day" : "days"} ago`;
    // A release found earlier stays out when a later check fails, so both are said.
    const [text, wrong] = busy ? ["Checking GitHub…", false]
      : !checked ? ["Not checked yet.", false]
      : failed ? [`${found ? `${found.latest} is out. ` : ""}The last check, ${when}, failed: ${failed}.`, true]
      : found ? [`${found.latest} is out. Checked ${when}.`, false]
      : [`Up to date. Checked ${when}.`, false];
    /**
     * @param {unknown} _e
     * @param {Context} cx
     */
    const check = (_e, cx) => {
      // The check marks itself running before its first wait, so the redraw shows it.
      const done = checkUpdate({ now: true, toast: false });
      cx.notify();
      cx.spawn(async (cx) => {
        try {
          await done;
        } finally {
          cx.notify();
        }
      });
    };
    return v_flex().id("settings-version").gap(4)
      .child(div().text_size(12.5).text_color(t.muted).child("Version"))
      .child(h_flex().gap(10).items_center()
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().text_size(13).child(`herdr-kai ${VERSION}`))
          .child(div().id("settings-version-status").text_size(11.5).text_color(wrong ? t.ansi1 : t.dim).child(text)))
        .child(button("settings-check-now", "Check now", false, check).when(busy, (el) => el.opacity(0.5).cursor_default()))
        .when(Boolean(found) && !busy, (el) => el.child(button("settings-update", `Update to ${found?.latest}…`, true, () => {
          closeOverlay(this.overlay);
          openOverlay({ mod: "folders", kind: "dialog", width: 540, props: { update: true } });
        }))));
  }

  /** @param {Theme} t */
  agentsTab(t) {
    /** @type {Record<string, string>} */
    const tag = { added: "Added", changed: "Changed", hidden: "Deleted" };
    const asks = setting("folder_delete") === "ask" ? "…" : "";
    /** @param {string} key @param {string} label @param {string} icon @param {(cx: Context) => void} action @param {import("gpui-kit").Color | null} [tone] */
    const menuItem = (key, label, icon, action, tone = null) => menuRow(t, () => { this.menuFor = null; }, key, label, action, { icon, tone });
    /** @param {Row} row */
    const menu = ({ id, state }) => v_flex().id("agent-menu").w(190).p(5).gap(1).rounded(8).border_1().border_color(t.border).bg(t.popover).text_size(12.5)
      .on_mouse_down_out((_e, cx) => { this.menuFor = null; cx.notify(); })
      .child(menuItem("agent-menu-edit", "Edit…", "mods/workspace-chrome/square-pen.svg", (cx) => this.edit(id, cx)))
      .when(state === "changed" || state === "hidden", (el) => el.child(menuItem("agent-menu-stock", `Back to stock${asks}`, "mods/folders/archive-restore.svg", (cx) => this.askDelete(id, cx))))
      .when(state === "stock" || state === "changed", (el) => el.child(menuItem("agent-menu-hide", `Delete${asks}`, "mods/folders/trash.svg", (cx) => this.askHide(id, cx), t.ansi1)))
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
          .tooltip(shown(PROVIDERS_DIR)).on_click(() => openPath(PROVIDERS_DIR)).child("built-in list"))
        .child("."),
    ];
  }

  // The question before deleting an agent the person added or an alias, or putting a stock one back, worded as the folder's.
  /**
   * @param {Theme} t
   * @param {string} id
   */
  deleteView(t, id) {
    const row = this.agents().find((agent) => agent.id === id);
    const name = row?.name ?? id;
    const stock = row?.state === "changed" || row?.state === "hidden";
    const body = !stock ? `Its entry goes from ${shown(CUSTOM)}, and Restore no longer starts or resumes it: an archived space restored meanwhile opens its tabs as a shell, and their chats leave the archive. ${this.stoppingAliases(id)}`.trim()
      : row?.state === "hidden" ? "It goes back among the built-in agents, and Restore runs its built-in commands again."
      : `Your own commands, names and lookup for it go from ${shown(CUSTOM)}, and Restore runs the built-in ones again.`;
    return dialogParts(t).question("agent-delete-ask", "agent-delete", {
      title: stock ? `Put "${name}" back to stock?` : `Delete the agent "${name}"?`, body,
      keep: row?.state === "hidden" ? "Keep it deleted" : stock ? "Keep my changes" : "Keep the agent", confirm: stock ? "Back to stock" : "Delete agent",
    }, (cx) => { this.deleting = null; cx.notify(); }, (cx) => { this.deleting = null; this.forget(id, cx); });
  }

  // The sentence naming the aliases of `id` that stop when it goes: those whose own entry is no agent without it.
  /** @param {string} id */
  stoppingAliases(id) {
    const aliases = this.agents().filter((agent) => agent.state === "alias" && agent.agent?.type === id && !valid(mergeAgent(undefined, this.custom?.[agent.id] ?? {}))).map((agent) => `"${agent.name}"`);
    if (aliases.length === 1) return `Its alias ${aliases[0]} stops too, since it runs this agent's commands.`;
    return aliases.length ? `Its aliases ${aliases.join(", ")} stop too, since they run this agent's commands.` : "";
  }

  // The question before deleting a stock agent.
  /**
   * @param {Theme} t
   * @param {string} id
   */
  hideView(t, id) {
    const row = this.agents().find((agent) => agent.id === id);
    const changed = row?.state === "changed";
    const body = [
      changed ? `Your own commands, names and lookup for it go from ${shown(CUSTOM)}, and Restore no longer starts or resumes it: an archived space restored meanwhile opens its tabs as a shell, and their chats leave the archive.` : "Restore no longer starts or resumes it: an archived space restored meanwhile opens its tabs as a shell, and their chats leave the archive.",
      this.stoppingAliases(id),
      changed ? "It stays in the list as Deleted, and Back to stock brings back only the built-in one." : "It stays in the list as Deleted, and Back to stock brings it back.",
    ].filter(Boolean).join(" ");
    return dialogParts(t).question("agent-hide-ask", "agent-hide", {
      title: `Delete the agent "${row?.name ?? id}"?`,
      body,
      keep: "Keep the agent", confirm: "Delete agent",
    }, (cx) => { this.hiding = null; cx.notify(); }, (cx) => { this.hiding = null; this.hide(id, cx); });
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
    /**
     * @param {string} key
     * @param {string} label
     * @param {import("gpui-base").TextareaState} state
     * @param {string} hint
     */
    const box = (key, label, state, hint) => v_flex().id(key).gap(6)
      .child(div().text_size(12).font_medium().text_color(t.muted).child(label))
      .child(div().px(10).py(6).rounded(8).border_1().border_color(t.input).bg(t.background)
        .child(Textarea.new(state).w_full().text_size(12.5).text_color(t.foreground)))
      .child(div().text_size(11.5).text_color(t.dim).child(hint));
    const full = !alias || Boolean(id);
    return v_flex().id("agent-edit").size_full().p(20).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.closeEdit(); cx.notify(); }
        if (e.key === "enter" && !this.lookupFocus) this.saveEdit(cx);
      })
      .child(div().text_size(15).font_semibold().child(id ? row?.name ?? id : alias ? "Add alias" : "Add agent"))
      .child(v_flex().id("agent-edit-fields").flex_1().min_h(0).overflow_y_scroll().gap(14)
        .when(!id, (el) => el.child(field("Name", this.name, alias
          ? "The alias's name, e.g. claudew. Herdr tells it apart when it is a symlink or a script that runs the agent without exec; a shell alias shows as the agent itself."
          : "The program's name, as Herdr shows it.")))
        .when(alias, (el) => el.child(choice("works-like", "Works like", bases, this.worksLike, (picked) => picked && this.worksLikeChanged(editing.id ?? "", picked))))
        .when(full, (el) => el.children(COMMANDS.map(([key, label]) => field(label, this.inputs[key], key === "resume" ? "{session} is where the chat's id goes." : null))))
        .when(full, (el) => el.children(NAMES.map(([key, label, , hint]) => field(label, this.inputs[key], hint))))
        .when(full, (el) => el.child(box("agent-script", "Lookup script", this.script,
          "A shell script that prints the agent's chats as JSON, one per line or a list; $PID, $FOLDER and $TITLE hold the running agent's.")))
        .when(full, (el) => el.child(box("agent-fields", "Lookup fields", this.lookupFields,
          'Which field of a printed chat holds what, as JSON: "session" (its id, needed), "folder", "title", "title_prefix", "pick", "where".'))))
      .children(this.problem ? [div().text_size(12).text_color(t.ansi1).child(this.problem)] : [])
      .child(h_flex().pt(4).gap(8)
        .when(row?.state === "changed" || row?.state === "hidden", (el) => el.child(button("agent-stock", `Back to stock${asks}`, false, (_e, cx) => row && this.askDelete(row.id, cx))))
        .when(row?.state === "stock" || row?.state === "changed", (el) => el.child(button("agent-hide", `Delete${asks}`, false, (_e, cx) => row && this.askHide(row.id, cx)).text_color(t.ansi1)))
        .when(row?.state === "added" || row?.state === "alias", (el) => el.child(button("agent-delete", `Delete${asks}`, false, (_e, cx) => row && this.askDelete(row.id, cx)).text_color(t.ansi1)))
        .child(div().flex_1())
        .child(button("agent-cancel", "Cancel", false, (_e, cx) => { this.closeEdit(); cx.notify(); }))
        .child(button("agent-save", "Save", true, (_e, cx) => this.saveEdit(cx))));
  }

  // The machine Path variables lists: the picked one while it is still connected, else `null` for this computer.
  variableMachineOf() {
    return this.variableMachine && connected(this.variableMachine) ? this.variableMachine : null;
  }

  /**
   * @param {string | null} name
   * @param {Context} cx
   */
  editVariable(name, cx) {
    const machine = this.variableMachineOf();
    const opened = name ? folders(machine).path_vars?.[name] : undefined;
    this.variableEditing = { name, machine, opened };
    this.variableProblem = null;
    this.variableName.set_value(name ?? "");
    this.variableFolder.set_value(typeof opened === "string" ? opened : "");
    this.dropVariableHints();
    cx.notify();
  }

  closeVariable() {
    this.variableEditing = null;
    this.dropVariableHints();
  }

  // Closes the Folder field's hints, and a folder list still on its way stays closed.
  dropVariableHints() {
    this.variableHintSeq++;
    this.variableHints = [];
  }

  // On "{" the other variables, never the one edited, which would loop; on a path the folders under it on the form's machine.
  /** @param {Context} cx */
  suggestVariable(cx) {
    const editing = this.variableEditing;
    if (!editing) return;

    const seq = ++this.variableHintSeq, part = this.variableFolder.value().trim();
    /**
     * @param {string[]} hints
     * @param {Context} cx
     */
    const show = (hints, cx) => { this.variableHints = hints; this.variableHintAt = 0; cx.notify(); };
    const vars = varHints(editing.machine, part, editing.name);
    if (vars) return show(vars, cx);
    if (!/[\\/~{]/.test(part)) return show([], cx);
    show(this.variableHints.filter((h) => h !== part && h.startsWith(part)), cx);
    cx.spawn(async (cx) => {
      const found = await dirHints(editing.machine, part);
      if (seq === this.variableHintSeq) show(found, cx);
    });
  }

  /**
   * @param {string} hint
   * @param {Context} cx
   */
  takeVariableHint(hint, cx) {
    this.variableFolder.set_value(hint);
    this.variableFolder.set_selected_range({ start: hint.length, end: hint.length });
    this.variableFolder.focus();
    this.suggestVariable(cx);
  }

  // Saves the edited variable; a rename writes the new name wherever a folder or another variable used the old one.
  /** @param {Context} cx */
  saveVariable(cx) {
    const editing = this.variableEditing;
    if (!editing) return;

    const { machine } = editing;
    /** @param {string} problem */
    const fail = (problem) => { this.variableProblem = problem; cx.notify(); };
    if (!connected(machine)) return fail(`${machine} is no longer connected, so nothing was saved.`);
    const broken = foldersProblem(machine);
    if (broken) return fail(broken);
    const name = this.variableName.value().trim().replace(/^\{(.*)\}$/, "$1");
    const value = this.variableFolder.value().trim().replace(/\/{2,}/g, "/").replace(/(.)\/$/, "$1");
    if (!new RegExp(`^${NAME}$`).test(name)) return fail("Give the variable a name: letters, digits and _, not starting with a digit.");
    if (name === "HOME_DIR") return fail("{HOME_DIR} is always your home; pick another name.");
    if (name !== editing.name && Object.hasOwn(pathVars(folders(machine)), name)) return fail(`{${name}} is already a variable; pick it in the list.`);
    if (!value) return fail("Give the variable its folder, e.g. ~/Projects.");
    const start = new RegExp(`^(~(?=/|$)|/(?!$)|\\{${NAME}\\}(?=/|$))`);
    if (!start.test(value) || /[*]/.test(value) || /[{}]/.test(value.replace(new RegExp(`\\{${NAME}\\}`, "g"), ""))) return fail("Start the folder with ~/, / and a name, or another variable, with no * or stray brace, e.g. ~/Projects.");
    if (value.indexOf("{", 1) !== -1) return fail("Use a variable only at the start of the folder, e.g. {CODE}/web.");

    const old = editing.name, file = `${FILE}${machine ? ` on ${machine}` : ""}`;
    /** @type {string | null} */
    let kept = null;
    // Checked again on the file as `saveFolders` reads it: a hand edit after the list was read wins, as every hand
    //  edit of the file does, and a variable changed there may make this one loop.
    /** @param {import("./types.js").Folders} data */
    const change = (data) => {
      kept = null;
      // A retried write whose first answer was lost finds its own change there, not a hand edit.
      const stored = data.path_vars?.[name] === value && (name === old || !Object.hasOwn(data.path_vars ?? {}, old ?? ""));
      if (old && !stored && data.path_vars?.[old] !== editing.opened) kept = `{${old}} changed in ${file} since you opened it, so it was kept as it is there.`;
      else if (name !== old && Object.hasOwn(pathVars(data), name) && data.path_vars?.[name] !== value) kept = `{${name}} is already in ${file}, so it was kept as it is there.`;
      if (kept) return data;

      const renamed = old && old !== name ? replaceVar(data, old, `{${name}}`) : data;
      const { [old ?? name]: _, ...others } = renamed.path_vars ?? {};
      const next = { ...renamed, path_vars: { ...others, [name]: value } };
      const vars = pathVars(next), was = pathVars(data);
      // A variable that had a folder keeps it: a deeper folder here can push one built on it past the limit.
      const lost = Object.keys(vars).find((other) => !unknownVar(`{${other}}`, machine, was) && unknownVar(`{${other}}`, machine, vars));
      kept = unknownVar(`{${name}}`, machine, vars) ?? (lost ? `With {${name}} as ${value}, ${unknownVar(`{${lost}}`, machine, vars)}` : null);
      return kept ? data : next;
    };
    change(folders(machine));
    if (kept) return fail(kept);

    saveFolders(machine, change).then((stored) => {
      if (kept) notify({ title: "Variable not saved", body: kept, level: "error" });
      else if (stored && old && old !== name && !machine) this.swapStart(old, `{${name}}`);
    });
    this.closeVariable();
    cx.notify();
  }

  // Drops a variable from `machine`'s file, writing its folder wherever a folder or another variable used it; kept when
  //  its folder or its uses changed since `asked` showed them, or when a comma in its folder would split a rule.
  /** @param {string} name @param {string | null} machine @param {Asked} [asked] */
  dropVariable(name, machine, asked) {
    const refused = connected(machine) ? foldersProblem(machine) : `${machine} is no longer connected, so {${name}} was kept.`;
    if (refused) {
      notify({ title: "Variable not deleted", body: refused, level: "error" });
      return;
    }

    /** @type {string | null} */
    let kept = null;
    /** @type {string | null} */
    let folder = null;
    saveFolders(machine, (data) => {
      kept = null;
      folder = null;
      if (typeof data.path_vars?.[name] !== "string") return data;

      const value = pathVars(data)[name];
      folder = value;
      const ruled = data.list.filter((f) => f.match?.includes(`{${name}}`)).map((f) => `the folder "${f.name}"`);
      if (asked && (data.path_vars[name] !== asked.value || usersIn(data, name, machine).join() !== asked.users.join())) kept = `{${name}} changed in ${FILE}${machine ? ` on ${machine}` : ""} since you were asked, so it was kept; delete it again.`;
      else if (value.includes(",") && ruled.length) kept = `{${name}} is kept: its folder, ${value}, holds a comma, and written into the rules of ${ruled.join(", ")} it would split them in two. Take it out of those rules first.`;
      if (kept) return data;

      const filled = replaceVar(data, name, value);
      const { [name]: _, ...others } = filled.path_vars ?? {};
      return { ...filled, path_vars: others };
    }).then((stored) => {
      if (kept) notify({ title: "Variable not deleted", body: kept, level: "error" });
      else if (stored && folder !== null && !machine) this.swapStart(name, folder);
    });
  }

  // New space start folder names this computer's variables as a folder does, so a renamed or deleted one is written
  //  there too, as `replaceVar` writes the folders file, and a rewrite that moves New space on another connected
  //  machine says where in a toast.
  /** @param {string} name @param {string} by */
  swapStart(name, by) {
    /** @param {unknown} start */
    const swap = (start) => (typeof start === "string" ? start.split(`{${name}}`).join(by) : start);
    // Asked of the file inside the queue, not of the settings read before it: a rename queued right after another
    //  (A to B, then B to C) finds B there only once the first write is stored.
    const write = this.saving.then(async () => {
      const before = await readTextFile(SETTINGS_FILE).catch(() => null);
      // A file that does not parse goes on to `writeJson`, which refuses it and says so.
      const start = unusable(before) === null ? parsed(before).space_start : undefined;
      if (unusable(before) === null && !String(start ?? "").includes(`{${name}}`)) return null;
      const failure = await writeJson("settings", before, (values) => ({ ...values, ...Object.hasOwn(values, "space_start") ? { space_start: swap(values.space_start) } : {} }));
      return { failure, moves: startMoves(start, swap(start)) };
    });
    this.saving = write.catch(() => null);
    write.then(async (done) => {
      const failure = done?.failure ?? null;
      if (done && failure === null && done.moves.length) notify({ title: "New space moved on other machines", body: startMoved(done.moves), level: "warning" });
      if (failure !== null) notify({ title: "Start folder not changed", body: `New space start folder still names {${name}}: ${notWritten(SETTINGS_FILE, failure)}`, level: "error" });
      await readSettings();
    });
  }

  /**
   * @param {string} name
   * @param {Context} cx
   */
  askDropVariable(name, cx) {
    const machine = this.variableEditing?.machine ?? null;
    const broken = foldersProblem(machine);
    if (broken) {
      this.variableProblem = broken;
      cx.notify();
      return;
    }

    this.closeVariable();
    const data = folders(machine);
    if (setting("folder_delete") === "ask") this.variableDeleting = { name, machine, value: data.path_vars?.[name], users: usersIn(data, name, machine) };
    else this.dropVariable(name, machine);
    cx.notify();
  }

  /** @param {Theme} t */
  variablesTab(t) {
    const { choice } = dialogParts(t);
    const machine = this.variableMachineOf();
    const loaded = ["", ...machines().flatMap((each) => each.name && each.layout === "ready" ? [each.name] : [])];
    const problem = foldersProblem(machine);
    const vars = Object.entries(pathVars(folders(machine))).filter(([name]) => name !== "HOME_DIR").sort(([left], [right]) => left.localeCompare(right));
    /** @param {string} name @param {string} value @param {boolean} fixed */
    const row = (name, value, fixed) => h_flex().id(`variable-${name}`).h(34).px(10).gap(8).items_center().rounded(8)
      .when(!fixed, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.editVariable(name, cx)))
      .child(div().text_size(13).font_medium().child(`{${name}}`))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(value))
      .child(fixed ? div().text_size(11.5).text_color(t.dim).child("always your home") : svg("mods/workspace-chrome/square-pen.svg").size(13).flex_none().text_color(t.dim));
    return [
      div().text_size(11.5).text_color(t.dim).child("Folders a start folder or a rule names as {NAME}, so a path is typed from there and changed in one place."),
      ...loaded.length > 1 ? [choice("variable-machine", "Machine", loaded.map((each) => [each, each || "This computer"]), machine ?? "", (picked) => { this.variableMachine = picked; })] : [],
      v_flex().id("variables-list").flex_1().min_h(0).overflow_y_scroll().gap(1)
        .children([...vars.map(([name, value]) => row(name, value, false)), row("HOME_DIR", "~", true)]),
      problem
        ? div().text_size(11.5).text_color(t.ansi1).child(problem)
        : div().text_size(11.5).text_color(t.dim).child(`Saved to ${FILE}${machine ? ` on ${machine}` : ""}.`),
    ];
  }

  /**
   * @param {Theme} t
   * @param {{ name: string | null, machine: string | null }} editing
   */
  variableEditView(t, editing) {
    const { button, field, hints } = dialogParts(t);
    const { machine } = editing, listed = this.variableHints;
    const asks = setting("folder_delete") === "ask" ? "…" : "";
    const choose = machine ? null : button("variable-choose", "Choose…", false, (_e, cx) => cx.spawn(async (cx) => {
      const picked = await pickFolder({ prompt: "The variable's folder" });
      if (!picked || this.variableEditing !== editing) return;
      this.variableFolder.set_value(shown(picked));
      this.dropVariableHints();
      cx.notify();
    }));
    return v_flex().id("variable-edit").w_full().p(20).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && listed.length) this.dropVariableHints();
        else if (e.key === "escape") { this.closeVariable(); return cx.notify(); }
        else if ((e.key === "down" || e.key === "up") && listed.length) this.variableHintAt = (this.variableHintAt + (e.key === "down" ? 1 : listed.length - 1)) % listed.length;
        else if (e.key === "tab" && !e.modifiers.shift && listed.length) this.takeVariableHint(listed[this.variableHintAt], cx);
        else if (e.key === "enter") return this.saveVariable(cx);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(div().text_size(15).font_semibold().child(editing.name ? `{${editing.name}}` : "Add variable"))
      .child(field("Name", this.variableName, "Letters, digits and _, not starting with a digit. A new name is written wherever the old one was used."))
      .child(field("Folder", this.variableFolder, `From ~ or /, or from another variable, e.g. {HOME_DIR}/code${machine ? `, on ${machine}` : ""}. Type { for one.`, choose))
      .when(listed.length > 0, (el) => el.child(hints("variable-hints", listed, this.variableHintAt, (h, cx) => this.takeVariableHint(h, cx))))
      .children(this.variableProblem ? [div().text_size(12).text_color(t.ansi1).child(this.variableProblem)] : [])
      .child(h_flex().pt(4).gap(8)
        .when(Boolean(editing.name), (el) => el.child(button("variable-delete", `Delete${asks}`, false, (_e, cx) => editing.name && this.askDropVariable(editing.name, cx)).text_color(t.ansi1)))
        .child(div().flex_1())
        .child(button("variable-cancel", "Cancel", false, (_e, cx) => { this.closeVariable(); cx.notify(); }))
        .child(button("variable-save", "Save", true, (_e, cx) => this.saveVariable(cx))));
  }

  /**
   * @param {Theme} t
   * @param {Asked & { name: string, machine: string | null }} deleting
   */
  variableDeleteView(t, deleting) {
    const { name, machine, value, users } = deleting;
    const start = setting("space_start"), moves = !machine && typeof value === "string" ? startMoves(start, String(start).split(`{${name}}`).join(value.replace(/(.)\/+$/, "$1"))) : [];
    const shared = moves.length ? ` ${startMoved(moves)}` : "";
    const body = (users.length ? `Its folder, ${value ?? ""}, is written in its place in ${users.join(", ")}.` : "No folder or variable uses it.") + shared;
    return dialogParts(t).question("variable-delete-ask", "variable-delete", {
      title: `Delete the variable {${name}}${machine ? ` on ${machine}` : ""}?`, body, keep: "Keep the variable", confirm: "Delete variable",
    }, (cx) => { this.variableDeleting = null; cx.notify(); }, (cx) => { this.variableDeleting = null; this.dropVariable(name, machine, deleting); cx.notify(); });
  }
}
