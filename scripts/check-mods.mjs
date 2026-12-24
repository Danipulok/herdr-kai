// Fails when a dialog, a menu, the finish alerts or the chat lookup stops doing what a review once found broken by
//  hand: each case loads the mods in its own Node process, so the module state one case leaves (the settings read, the
//  folders copy, the finish list) never decides the next. `node scripts/check-mods.mjs <case>` runs one case
//  against the copies of `providers/` that `just _providers` makes.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, failures } from "./gate.mjs";

const FOLDERS = "../mods/folders/";

// What every case shares: the stand-ins, the files the mods read, and the commands they ran.
const herdr = await import("herdr");
const gpui = await import("gpui-kit");
const { HOME, files, hooks, host, opened, closed, actions, notified, sharedState, logged } = herdr;
const CUSTOM = `${HOME}/.config/herdr-kai/agents.json`;
const SETTINGS = `${HOME}/.config/herdr-kai/settings.json`;
const t = herdr.theme();

// Every command but `sh`, which the stand-in answers, is recorded and answered with `answer`.
/** @type {string[][]} */
const ran = [];
let answer = { code: 0, stdout: "", stderr: "" };
hooks.exec = (command, args) => {
  if (command === "sh") return null;

  ran.push([command, ...args]);
  return answer;
};

/** @param {Record<string, any>} table the built-in agents a case runs with, in place of `providers/` */
async function stock(table) {
  const { STOCK } = await import(FOLDERS + "providers/index.js");
  for (const id of Object.keys(STOCK)) delete STOCK[id];
  Object.assign(STOCK, table);
}

/** @param {string} key */
const json = (key) => JSON.parse(files.get(key) ?? "null");

/** @param {Record<string, unknown> | string} [custom] what the user's agents.json holds, a string as it stands */
async function settingsDialog(custom) {
  await stock({ claude: { fresh: ["claude"], resume: ["claude", "--resume", "{session}"] } });
  if (custom) files.set(CUSTOM, typeof custom === "string" ? custom : JSON.stringify(custom));
  const { SettingsDialog } = await import(FOLDERS + "settings-dialog.js");
  const cx = gpui.context();
  const dialog = new SettingsDialog("ov", cx);
  await cx.settle();
  return { dialog, cx };
}

/**
 * @param {any} root
 * @param {string} id
 */
const click = (root, id, cx = gpui.context()) => {
  const element = gpui.byId(root, id);
  element.handlers.on_click({ modifiers: {} }, cx);
  return element;
};
/**
 * @param {any} root
 * @param {string} key
 */
const press = (root, key, cx = gpui.context()) => root.handlers.on_key_down({ key, modifiers: {} }, cx);
const tick = async () => { for (let n = 0; n < 20; n++) await new Promise((resolve) => setTimeout(resolve, 0)); };

// Time moved on by `ms`, for the mods' "read again after a few seconds".
let shift = 0;
const realNow = Date.now;
Date.now = () => realNow() + shift;

// A clock only `advance` moves, with the `cx.sleep` the finish alerts wait on.
function fakeClock() {
  let clock = 1_000_000;
  Date.now = () => clock;
  /** @type {{ at: number, resolve: () => void }[]} */
  const sleepers = [];
  /** @type {any} */
  const cx = { spawn: (/** @type {any} */ body) => body(cx), sleep: (/** @type {number} */ ms) => new Promise((resolve) => sleepers.push({ at: clock + ms, resolve: () => resolve(undefined) })) };
  /** @param {number} to */
  const advance = async (to) => {
    for (;;) {
      sleepers.sort((a, b) => a.at - b.at);
      if (!sleepers.length || sleepers[0].at > to) break;

      const next = /** @type {{ at: number, resolve: () => void }} */ (sleepers.shift());
      clock = next.at;
      next.resolve();
      await tick();
    }
    clock = to;
  };
  return { cx, advance, now: () => clock };
}

// The finish alerts of agent-list and toast-filter together, as Herdr runs them; `finish` posts one agent's finish toast.
/** @param {Record<string, unknown>} settings */
async function finishAlerts(settings) {
  files.set(SETTINGS, JSON.stringify({ version: 2, finish_toast: "always", ...settings }));
  const clock = fakeClock();
  const filter = await import("../mods/toast-filter/handoff.js");
  await filter.readSettings();
  const { default: Toast } = await import("../mods/toast-filter/main.js");
  const { FinishAlerts } = await import("../mods/agent-list/finish.js");
  const list = await import("../mods/agent-list/handoff.js");
  await list.readSettings();
  const alerts = new FinishAlerts();
  host.agents = [{ address: "t1", status: "done" }, { address: "t2", status: "done" }];
  let n = 0;
  /** @param {string} terminal */
  const finish = (terminal) => {
    host.props = { overlay: `o${++n}`, level: "info", title: `${terminal} finished`, action: { name: "agent.focus", args: { terminal } } };
    new Toast().init();
    alerts.watch(clock.cx);
  };
  const verdicts = () => logged.map((line) => JSON.parse(line)).filter((entry) => entry.kind === "finish").map((entry) => [entry.overlay, entry.verdict, entry.reason ?? null]);
  const reread = async () => { await filter.readSettings(); await list.readSettings(); await tick(); };
  return { ...clock, finish, verdicts, reread, listRead: list.setting };
}

// The notes under a setting and in the agent list when a write is refused (the file changed since it was read) or the
//  file does not parse.
/** @param {"refused" | "broken"} how */
async function writeNotes(how) {
  const { SETTINGS: SPECS } = await import(FOLDERS + "handoff.js");
  files.set(SETTINGS, how === "broken" ? "{ oops" : JSON.stringify({ version: 2 }));
  const { dialog, cx } = await settingsDialog(how === "broken" ? "{ oops" : { version: 1, mine: { fresh: ["mine"] } });
  if (how === "refused") {
    // A hand edit lands on each file just after the save read it, so the write finds it changed.
    const get = files.get.bind(files);
    const edited = new Set();
    files.get = (key) => {
      const text = get(key);
      if ((key === SETTINGS || key === CUSTOM) && !edited.has(key)) {
        edited.add(key);
        files.set(key, `${text}\n`);
      }
      return text;
    };
  }
  dialog.saveSetting(SPECS.find((spec) => spec.key === "finish_wait"), 7, cx);
  await cx.settle();
  dialog.section = "Agent commands";
  dialog.forget("mine", cx);
  await cx.settle();
  for (const [file, note] of [["settings.json", dialog.settingProblems.finish_wait], ["agents.json", dialog.problem]]) {
    const why = how === "refused" ? "it changed since it was read." : "it is not valid JSON: ";
    const text = String(note);
    expect(`The note when ${file} cannot be written, ${how}`, [text.startsWith(`~/.config/herdr-kai/${file} could not be written: ${why}`), text.endsWith(" Fix it if needed, then try again.")], [true, true]);
  }
}

// What the folders mod finds and resumes for an agent started by `script` (given a scratch home), with a Claude Code
//  session file under `<home>/<dir>` and Herdr's own `CLAUDE_CONFIG_DIR` pointing elsewhere. Herdr names `script` as
//  the terminal's foreground, or with `hidden` names none and `script` as the terminal's shell, as it does for Codex.
//  Its cases run on Linux only, where `/proc` gives the agent's values.
/**
 * @param {(home: string) => string} script
 * @param {string} dir
 * @param {{ app?: string, hidden?: boolean }} [how]
 */
async function agentUnder(script, dir, { app = "claude-code", hidden = false, shellInFront = false } = {}) {
  const { agentSession } = await import(FOLDERS + "sessions.js");
  const { agentTable, chatArgv, startArgv } = await import(FOLDERS + "agents.js");
  const scratch = fileURLToPath(new URL("../node_modules/.cache/check-mods/", import.meta.url));
  mkdirSync(scratch, { recursive: true });
  const home = mkdtempSync(scratch);
  mkdirSync(`${home}/${dir}/sessions`, { recursive: true });
  hooks.exec = (command, args) => {
    const reply = spawnSync(command, args, { encoding: "utf8", env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: "/elsewhere" } });
    return { code: reply.status ?? 1, stdout: reply.stdout, stderr: reply.stderr };
  };

  const front = Number(spawnSync("sh", ["-c", `${script(home)} > /dev/null 2>&1 & echo $!`], { encoding: "utf8" }).stdout.trim());
  await new Promise((resolve) => setTimeout(resolve, 300));
  const children = (/** @type {number} */ pid) => spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).stdout.split("\n").map((line) => line.trim().split(/\s+/).map(Number)).filter(([, parent]) => parent === pid).map(([child]) => child);
  const below = [...children(front), ...children(front).flatMap(children)];
  const agent = below.at(-1) ?? front;
  writeFileSync(`${home}/${dir}/sessions/${agent}.json`, JSON.stringify({ sessionId: "chat-1", cwd: "/w" }));
  const terminal = hidden ? { pid: front, foreground: null } : { pid: shellInFront ? front : process.pid, foreground: { pid: front, name: "x", argv: ["x"], cwd: "/w" } };
  hooks.hc = () => ({ code: 0, stdout: JSON.stringify({ ...terminal, cwd: "/w", title: "x", status: { app } }), stderr: "" });

  const found = await agentSession(null, "t1");
  spawnSync("kill", [String(front), ...below.map(String)]);
  rmSync(home, { recursive: true, force: true });
  const claude = (await agentTable()).claude;
  return { found, argv: startArgv("fish", /** @type {string[]} */ (chatArgv(claude, "chat-1")), found?.env, claude.env ?? []), home };
}

// The sidebar's rows as they draw with `settings`, with no window behind them.
/** @param {Record<string, unknown>} settings */
async function sidebar(settings) {
  files.set(SETTINGS, JSON.stringify({ version: 2, ...settings }));
  const { readSettings } = await import(FOLDERS + "handoff.js");
  const { Sidebar } = await import(FOLDERS + "sidebar.js");
  await readSettings();
  const bar = Object.create(Sidebar.prototype);
  Object.assign(bar, { pressed: null, moving: null, overMove: null, overFolder: null, hovered: null, foldedRepos: new Set() });
  return bar;
}

/** @type {Record<string, () => Promise<void>>} */
const CASES = {
  async "open-folder"() {
    const { dialog, cx } = await settingsDialog();
    expect("No agents.json before Open the folder", [files.get(CUSTOM), dialog.customText], [undefined, null]);

    await dialog.openFolder(cx);
    await cx.settle();
    expect("Open the folder writes an empty agents.json and opens its folder", [files.get(CUSTOM), ran.at(-1), dialog.customText], ['{\n  "version": 1\n}\n', ["xdg-open", `${HOME}/.config/herdr-kai`], '{\n  "version": 1\n}\n']);

    dialog.edit(null, cx);
    dialog.name.set_value("my-agent");
    dialog.inputs.fresh.set_value("my-agent --fast");
    dialog.saveEdit(cx);
    await cx.settle();
    expect("An agent added after Open the folder is saved", [json(CUSTOM), dialog.problem, dialog.editing], [{ version: 1, "my-agent": { fresh: ["my-agent", "--fast"] } }, null, null]);
  },

  async "open-twice"() {
    const { dialog, cx } = await settingsDialog();
    await Promise.all([dialog.openFolder(cx), dialog.openFolder(cx)]);
    await cx.settle();
    const opener = ["xdg-open", `${HOME}/.config/herdr-kai`];
    expect("Open the folder pressed twice opens it twice with no toast", [ran.filter((command) => command[0] !== "mkdir"), notified], [[opener, opener], []]);

    dialog.edit(null, cx);
    dialog.name.set_value("x");
    dialog.inputs.fresh.set_value("x");
    dialog.saveEdit(cx);
    await cx.settle();
    expect("An agent added after a double Open the folder is saved", [json(CUSTOM), dialog.problem], [{ version: 1, x: { fresh: ["x"] } }, null]);

    answer = { code: 1, stdout: "", stderr: "" };
    for (const [platform, command, toasts] of [["windows", ["explorer", "\\home\\user\\.config\\herdr-kai"], 0], ["macos", ["open", `${HOME}/.config/herdr-kai`], 1]]) {
      host.platform = String(platform);
      ran.length = 0;
      const before = notified.length;
      await dialog.openFolder(cx);
      expect(`Open the folder on ${platform}, its opener failing`, [ran, notified.length - before], [[command], toasts]);
    }
  },

  async "agent-titles"() {
    const { namer } = await import("../mods/agent-list/name.js");
    const terminals = [{ address: "t1", cwd: "/w/repo", labels: { "pi.session": "named" } }, { address: "t2", cwd: "/w/repo" }, { address: "t3", cwd: "/w/repo" }];
    const name = namer({ terminals, spaces: [], agents: [] });
    expect("Each agent's title is read by its own provider, and another agent's mark reads as left behind", [
      name({ address: "t1", program: { key: "pi", name: "Pi" }, title: "π - fix bug - repo" }),
      name({ address: "t2", program: { key: "pi", name: "Pi" }, title: "π - fix bug - repo" }),
      name({ address: "t2", program: { key: "opencode", name: "OpenCode" }, title: "OC | fix bug" }),
      name({ address: "t3", program: { key: "claude", name: "Claude Code" }, title: "OC | fix bug" }),
    ], ["named", "fix bug", "fix bug", "Claude Code"]);
  },

  async "footer"() {
    const { footerView } = await import(FOLDERS + "footer.js");
    const { archiveMenuView } = await import(FOLDERS + "menus.js");
    const footer = footerView(t);
    const settings = gpui.byId(footer, "settings-open"), mods = gpui.byId(footer, "settings-mods");
    settings.handlers.on_click();
    mods.handlers.on_click();
    expect("Settings opens Herdr's settings, Mod settings the mods' dialog", [gpui.text(settings), actions, gpui.text(mods), opened], [
      "Settings", [["app.settings", undefined]], "Mod settings", [{ mod: "folders", kind: "dialog", width: 700, height: 0.7, props: { settings: true } }],
    ]);
    /** @param {any} root */
    const dots = (root) => [...gpui.walk(gpui.byId(root, "settings-open"))].filter((el) => el.props?.bg === "theme.accent").length;
    const idle = dots(footer);
    host.updates = { app: { ready: true } };
    expect("Settings carries a dot while a Herdr update is ready", [idle, dots(footerView(t))], [0, 1]);

    sharedState.set("space-folders", { "": { list: [{ id: "f1", name: "work" }], of: {} } });
    const menu = archiveMenuView(t, { folder: "f1", machine: null, overlay: "o" });
    expect("The archive menu names the dialog Mod settings", gpui.text(menu), "Restoring in this folder | As in Mod settings: resume the chat | ✓ | Resume the chat |  | Start a new chat | ");
  },

  async "destroy"() {
    const { folderMenuView, archivedMenuView } = await import(FOLDERS + "menus.js");
    const store = await import(FOLDERS + "store.js");
    const archive = [{ id: "a1", label: "api", folder: "f1", at: 1, tabs: [{ name: null, cwd: "/w", agent: "claude", session: "s1" }, { name: null, cwd: "/w", agent: "claude", session: "s2" }] }];
    sharedState.set("space-folders", { [store.key(null)]: { version: 3, list: [{ id: "f1", name: "work" }], of: {}, archive } });

    const folderItem = click(folderMenuView(t, { id: "f1", machine: null, overlay: "o" }), "folder-delete");
    expect("Delete folder is red and asks", [folderItem.props.text_color, opened.at(-1)?.props], ["theme.ansi1", { deleteFolder: "f1", machine: null }]);

    const archivedItem = click(archivedMenuView(t, { id: "a1", machine: null, overlay: "o" }), "archived-delete");
    await tick();
    expect("An archived space's Delete is red, asks and keeps the entry", [archivedItem.props.text_color, opened.length, store.folders(null).archive], ["theme.ansi1", 2, archive]);

    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"] }, claude: { fresh: ["claude", "--model", "opus", "--verbose"] } });
    dialog.section = "Agent commands";
    dialog.menuFor = "mine";
    expect("An agent's Delete in its menu is red", gpui.byId(gpui.byId(dialog.view(t), "agent-menu"), "agent-menu-delete").props.text_color, "theme.ansi1");

    dialog.menuFor = null;
    dialog.edit("mine", cx);
    const formDelete = gpui.byId(dialog.view(t), "agent-delete");
    expect("An agent's Delete in its form is red", [formDelete.props.text_color, formDelete.props.bg], ["theme.ansi1", "theme.raised"]);

    dialog.closeEdit();
    dialog.menuFor = "claude";
    click(gpui.byId(dialog.view(t), "agent-menu"), "agent-menu-stock", cx);
    await cx.settle();
    const ask = dialog.view(t);
    expect("Back to stock asks first and names the agent", [dialog.deleting !== null, json(CUSTOM), gpui.byId(ask, "agent-delete-ask").kids.slice(0, 2).map((/** @type {any} */ kid) => kid.kids?.[0])], [
      true, { version: 1, mine: { fresh: ["mine"] }, claude: { fresh: ["claude", "--model", "opus", "--verbose"] } },
      ['Put "claude" back to stock?', "Your own commands for it go from ~/.config/herdr-kai/agents.json, and Restore runs the built-in ones again."],
    ]);

    click(ask, "agent-delete-confirm", cx);
    await cx.settle();
    expect("Back to stock confirmed drops the user's entry", json(CUSTOM), { version: 1, mine: { fresh: ["mine"] } });
  },

  async "archived-delete"() {
    const store = await import(FOLDERS + "store.js");
    const archive = [{ id: "a1", name: null, label: "api", folder: null, at: 1, tabs: [{ name: null, cwd: "/w", live: "/w", agent: "claude", session: "s1" }, { name: null, cwd: "/w", live: "/w", agent: null, session: null }] }];
    const data = { list: [], of: {}, archive, colors: {}, at: 1, version: 3 };
    sharedState.set("space-folders", { [store.key(null)]: data });
    files.set(herdr.FOLDERS_FILE, JSON.stringify(data));
    const { archivedMenuView } = await import(FOLDERS + "menus.js");
    const { DeleteDialog } = await import(FOLDERS + "dialogs.js");

    const menu = archivedMenuView(t, { id: "a1", machine: null, overlay: "m" });
    expect("An archived space's menu", gpui.text(menu), "Edit space… | Restore, resume the chat | Restore with a new chat | Delete…");

    click(menu, "archived-delete");
    expect("Delete… opens the question and closes the menu", [opened.at(-1), closed], [{ mod: "folders", kind: "dialog", width: 420, props: { deleteArchived: "a1", machine: null } }, ["m"]]);

    const dialog = new DeleteDialog({ folder: null, archived: "a1", machine: null, overlay: "q" });
    expect("The question names the space and its tabs", gpui.text(dialog.view(t)), 'Delete the archived space "api"? | It leaves the archive with its 2 tabs, and Restore can no longer bring it back. The agents\' chats stay in each agent\'s own history. | Keep the space | Delete space');
    store.folders(null).archive.push({ id: "a2", name: "web", label: "web", folder: null, at: 1, tabs: [archive[0].tabs[1]] });
    const one = new DeleteDialog({ folder: null, archived: "a2", machine: null, overlay: "q2" });
    expect("A space of one tab says its tab", gpui.text(one.view(t)).includes("It leaves the archive with its tab,"), true);
    store.folders(null).archive.pop();

    const ids = () => store.folders(null).archive.map((/** @type {any} */ entry) => entry.id);
    press(dialog.view(t), "escape");
    expect("Escape keeps the space", [closed, ids()], [["m", "q"], ["a1"]]);

    press(dialog.view(t), "enter");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect("Enter deletes it", [ids(), closed], [[], ["m", "q", "q"]]);
  },

  async "folder-mark"() {
    const bar = await sidebar({ space_status: "hide" });
    const row = { w: { id: "s1", name: "acme-api", status: "blocked", tabs: [], active: false }, i: 0, g: null, tree: null, kids: 0, folder: "f1" };
    /** @param {any} root */
    const marks = (root) => [...gpui.walk(root)].filter((el) => el.kids?.includes("●") || el.props?.icon?.endsWith("spinner.svg")).length;
    const head = bar.folderHead({ id: "f1", name: "work", folded: true }, 0, null, [row], t, false);
    /** @param {any} root */
    const blocked = (root) => [...gpui.walk(root)].some((el) => el.props?.bg === "theme.blocked");
    expect("space_status hide shows no state on a row, the rail or a folded folder", [marks(bar.row(row, t)), blocked(bar.row(row, t)), marks(bar.compact(row, t)), blocked(bar.compact(row, t)), marks(head)], [0, false, 0, false, 0]);
  },

  async "busy-space"() {
    const bar = await sidebar({ space_status: "bar" });
    host.agents = [{ address: "t1", space: "s1", status: "done", app: "claude-code" }];
    const row = { w: { id: "s1", name: "acme-api", status: "done", tabs: [], active: false }, i: 0, g: null, tree: null, kids: 0, folder: "f1" };
    /** @param {any} root */
    const bars = (root) => [...gpui.walk(root)].map((el) => el.props?.bg).filter((bg) => /working|done|blocked/.test(bg ?? ""));
    const before = bars(bar.row(row, t));
    sharedState.set("agents.busy", ["t1"]);
    expect("A space whose agent runs a shell after its turn shows as working", [before, bars(bar.row(row, t))], [["theme.done"], ["theme.working"]]);
    const waiting = { ...row, w: { ...row.w, status: "blocked" } };
    host.agents = [{ ...host.agents[0], status: "blocked" }];
    expect("A space waiting for you stays blocked while its agent runs a shell", bars(bar.row(waiting, t)), ["theme.blocked"]);
  },

  async "busy-shared"() {
    const { default: Agents } = await import("../mods/agent-list/main.js");
    host.agents = [{ address: "t1", space: "s1", status: "done", app: "claude-code" }, { address: "t2", space: "s1", status: "done", app: "claude-code" }];
    hooks.hc = (args) => ({ code: 0, stdout: `> done\n${"─".repeat(20)}\n⏵⏵ auto mode on${args[1] === "t1" ? " · 1 shell" : ""}\n`, stderr: "" });
    const list = Object.create(Agents.prototype);
    Object.assign(list, { background: {}, workflows: {} });
    const cx = gpui.context();
    list.readBackground(cx);
    await cx.settle();
    expect("The agent list shares which agents still run something", sharedState.get("agents.busy"), ["t1"]);
  },

  async "escape-revert"() {
    files.set(SETTINGS, `${JSON.stringify({ version: 2, finish_wait: 3, recovery_wait: 60 })}\n`);
    const { readSettings, setting } = await import(FOLDERS + "handoff.js");
    const { dialog, cx } = await settingsDialog();
    files.set(SETTINGS, `${JSON.stringify({ version: 2, finish_wait: 7, recovery_wait: 90 })}\n`);
    await readSettings();
    expect("A hand edit is read while the fields keep what they show", [setting("finish_wait"), setting("recovery_wait"), dialog.numbers.finish_wait.value(), dialog.numbers.recovery_wait.value()], [7, 90, "3", "60"]);

    press(dialog.view(t), "escape", cx);
    await cx.settle();
    expect("Escape writes back nothing the person did not type", [closed, json(SETTINGS), dialog.settingProblems], [["ov"], { version: 2, finish_wait: 7, recovery_wait: 90 }, {}]);
  },

  async "escape-typed"() {
    files.set(SETTINGS, `${JSON.stringify({ version: 2, finish_wait: 3, recovery_wait: 60 })}\n`);
    const { dialog, cx } = await settingsDialog();
    dialog.numbers.finish_wait.type("12", cx);
    press(dialog.view(t), "escape", cx);
    await cx.settle();
    expect("A number typed just before Escape is saved", [json(SETTINGS), dialog.settingProblems], [{ version: 2, finish_wait: 12, recovery_wait: 60 }, {}]);
  },

  async "settings-hand-edit"() {
    files.set(SETTINGS, JSON.stringify({ version: 2, finish_wait: 3 }));
    const { dialog, cx } = await settingsDialog();
    files.set(SETTINGS, JSON.stringify({ version: 2, finish_wait: 10 }));
    shift += 3500;
    const handoff = await import(FOLDERS + "handoff.js");
    handoff.setting("finish_wait");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect("A hand edit is read, the field keeps its value", [handoff.setting("finish_wait"), dialog.numbers.finish_wait.value()], [10, "3"]);

    dialog.numbers.finish_wait.emit("blur", cx);
    await cx.settle();
    expect("A click in and out of the field keeps the hand edit", json(SETTINGS), { version: 2, finish_wait: 10 });
  },

  async "every-fires"() {
    files.set(SETTINGS, JSON.stringify({ version: 2, finish_wait: 3 }));
    await stock({ claude: { fresh: ["claude"] } });
    files.set(CUSTOM, JSON.stringify({ version: 1 }));
    const { SettingsDialog } = await import(FOLDERS + "settings-dialog.js");
    const handoff = await import(FOLDERS + "handoff.js");
    const cx = gpui.context();
    /** @type {{ ms: number, fn: (cx: any) => void }[]} */
    const every = [];
    cx.timer.every = (/** @type {number} */ ms, /** @type {(cx: any) => void} */ fn) => { every.push({ ms, fn }); return { cancel() {} }; };
    const dialog = new SettingsDialog("ov", cx);
    await cx.settle();
    dialog.numbers.recovery_wait.set_value("45");
    files.set(SETTINGS, JSON.stringify({ version: 2, finish_wait: 10, recovery_wait: 90 }));
    files.set(CUSTOM, JSON.stringify({ version: 1, handmade: { fresh: ["handmade"] } }));
    await handoff.readSettings();
    for (const { fn } of every) fn(cx);
    await cx.settle();
    expect("Mod settings shows hand edits of both files, and keeps a field the person typed in", [every.map((timer) => timer.ms), dialog.numbers.finish_wait.value(), dialog.numbers.recovery_wait.value(), dialog.agents().map((/** @type {any} */ row) => row.id)], [[3000, 5000], "10", "45", ["handmade", "claude"]]);
  },

  async "empty-files"() {
    files.set(SETTINGS, "");
    files.set(CUSTOM, "");
    const { SETTINGS: SPECS } = await import(FOLDERS + "handoff.js");
    const { dialog, cx } = await settingsDialog();
    dialog.saveSetting(SPECS.find((spec) => spec.key === "space_git"), "hide", cx);
    await cx.settle();
    expect("An empty settings.json takes a setting", [files.get(SETTINGS), dialog.settingProblems.space_git], ['{\n  "version": 2,\n  "space_git": "hide"\n}\n', undefined]);

    dialog.section = "Agent commands";
    dialog.edit(null, cx);
    dialog.name.set_value("other");
    dialog.inputs.fresh.set_value("other");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("An empty agents.json takes an agent", [json(CUSTOM), dialog.problem], [{ other: { fresh: ["other"] }, version: 1 }, null]);
  },

  async "agent-keys"() {
    const store = await import(FOLDERS + "store.js");
    const { DeleteDialog } = await import(FOLDERS + "dialogs.js");
    sharedState.set("space-folders", { [store.key(null)]: { version: 3, list: [{ id: "f1", name: "work" }], of: {}, archive: [] } });
    const folderAsk = new DeleteDialog({ folder: "f1", archived: null, machine: null, overlay: "fq" }).view(t);
    expect("The folder question says where its spaces go", gpui.text(folderAsk), 'Delete the folder "work"? | Its spaces go where the other folders\' rules put them, and its archived spaces stay, in no folder. | Keep the folder | Delete folder');
    press(folderAsk, "escape");
    expect("Escape closes the folder question", closed, ["fq"]);

    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.askDelete("mine", cx);
    expect("Delete on an agent asks", dialog.view(t).props.id, "agent-delete-ask");

    press(dialog.view(t), "escape", cx);
    expect("Escape on the agent question goes back to the list", [dialog.view(t).props.id, dialog.deleting, closed], ["settings", null, ["fq"]]);

    dialog.menuFor = "mine";
    press(dialog.view(t), "escape", cx);
    expect("Escape on the agent menu closes only the menu", [closed, dialog.menuFor], [["fq"], null]);

    dialog.edit(null, cx);
    dialog.name.set_value("other");
    dialog.inputs.fresh.set_value("other --x");
    const form = dialog.view(t);
    click(form, "agent-save", cx);
    click(form, "agent-save", cx);
    await cx.settle();
    expect("Save clicked twice writes the agent once", [json(CUSTOM), dialog.editing, dialog.problem], [{ version: 1, mine: { fresh: ["mine"] }, other: { fresh: ["other", "--x"] } }, null, null]);
  },

  async "agent-ask-setting"() {
    files.set(SETTINGS, JSON.stringify({ version: 2, folder_delete: "now" }));
    const { readSettings } = await import(FOLDERS + "handoff.js");
    await readSettings();
    const { folderMenuView } = await import(FOLDERS + "menus.js");
    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.menuFor = "mine";
    const item = gpui.byId(dialog.view(t), "agent-menu-delete");
    const folderLabel = gpui.text(gpui.byId(folderMenuView(t, { id: "f1", machine: null, overlay: "o" }), "folder-delete"));
    expect("folder_delete now drops the question mark of both Deletes", [folderLabel, gpui.text(item)], ["Delete folder", "Delete"]);

    item.handlers.on_click({}, cx);
    await cx.settle();
    expect("folder_delete now deletes an agent at once", [dialog.view(t).props.id, json(CUSTOM)], ["settings", { version: 1 }]);

    const store = await import(FOLDERS + "store.js");
    const data = { list: [], of: {}, archive: [{ id: "a1", name: null, label: "api", folder: null, at: 1, tabs: [] }], colors: {}, at: 1, version: 3 };
    sharedState.set("space-folders", { [store.key(null)]: data });
    files.set(herdr.FOLDERS_FILE, JSON.stringify(data));
    const { archivedMenuView } = await import(FOLDERS + "menus.js");
    const menu = archivedMenuView(t, { id: "a1", machine: null, overlay: "m" });
    const label = gpui.text(gpui.byId(menu, "archived-delete"));
    click(menu, "archived-delete");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect("folder_delete now deletes an archived space at once", [label, opened, store.folders(null).archive], ["Delete", [], []]);
  },

  async "hand-edit"() {
    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    await dialog.openFolder(cx);
    await cx.settle();
    files.set(CUSTOM, JSON.stringify({ version: 1, mine: { fresh: ["mine"] }, handmade: { fresh: ["handmade"] } }));
    shift += 6000;
    dialog.view(t);
    await cx.settle();
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --fast");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("A Save after a hand edit keeps the edit", [dialog.problem, json(CUSTOM)], [null, { version: 1, mine: { fresh: ["mine", "--fast"] }, handmade: { fresh: ["handmade"] } }]);
  },

  async "save-then-delete"() {
    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"] }, gone: { fresh: ["gone"] } });
    dialog.section = "Agent commands";
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --x");
    click(dialog.view(t), "agent-save", cx);
    dialog.askDelete("gone", cx);
    click(dialog.view(t), "agent-delete-confirm", cx);
    await cx.settle();
    expect("A delete confirmed while a Save writes is done too", [json(CUSTOM), dialog.problem, dialog.view(t).props.id], [{ version: 1, mine: { fresh: ["mine", "--x"] } }, null, "settings"]);
  },

  async "edit-stale-own"() {
    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.edit("mine", cx);
    files.set(CUSTOM, JSON.stringify({ version: 1, mine: { fresh: ["mine"], find: { run: "ls ~/.mine", session: "id" } } }));
    dialog.inputs.fresh.set_value("mine --fast");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("A Save keeps a find added by hand meanwhile", [dialog.problem, json(CUSTOM)], [null, { version: 1, mine: { find: { run: "ls ~/.mine", session: "id" }, fresh: ["mine", "--fast"] } }]);
  },

  async "add-same-name"() {
    const { dialog, cx } = await settingsDialog({ version: 1 });
    dialog.section = "Agent commands";
    dialog.edit(null, cx);
    const hand = { version: 1, mine: { fresh: ["mine", "--hand"], find: { run: "ls ~/.mine", session: "id" } } };
    files.set(CUSTOM, JSON.stringify(hand));
    dialog.name.set_value("mine");
    dialog.inputs.fresh.set_value("mine");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("A new agent named as one added by hand is refused", [dialog.problem, json(CUSTOM)], ["mine is already in the list; pick it there.", hand]);
  },

  async "double-save-new"() {
    for (const alias of [false, true]) {
      const { dialog, cx } = await settingsDialog({ version: 1 });
      dialog.section = "Agent commands";
      dialog.edit(null, cx, alias);
      dialog.name.set_value("mine");
      if (!alias) {
        dialog.inputs.fresh.set_value("mine --a");
        dialog.inputs.resume.set_value("mine -r {session}");
      }
      click(dialog.view(t), "agent-save", cx);
      click(dialog.view(t), "agent-save", cx);
      await cx.settle();
      const mine = alias ? { type: "claude" } : { fresh: ["mine", "--a"], resume: ["mine", "-r", "{session}"] };
      expect(`Save clicked twice on a new ${alias ? "alias" : "agent"}`, [dialog.problem, dialog.editing, json(CUSTOM)], [null, null, { version: 1, mine }]);
    }
  },

  async "broken-find"() {
    const broken = { version: 1, mine: { fresh: ["mine"], find: { run: "ls ~/.mine" } } };
    for (const when of ["before", "while"]) {
      const { dialog, cx } = await settingsDialog(when === "before" ? broken : { version: 1, mine: { fresh: ["mine"] } });
      dialog.section = "Agent commands";
      dialog.edit("mine", cx);
      files.set(CUSTOM, JSON.stringify(broken));
      dialog.inputs.fresh.set_value("mine --fast");
      click(dialog.view(t), "agent-save", cx);
      await cx.settle();
      expect(`A find broken by hand ${when} the form opened is named, and nothing saved`, [dialog.problem, json(CUSTOM)], ["The lookup (find) stored for mine in agents.json is not valid; fix it in the file, which Open the folder shows.", broken]);
    }
  },

  async "version-name"() {
    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.edit(null, cx);
    dialog.name.set_value("version");
    dialog.inputs.fresh.set_value("version");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("An agent named version is refused and the file kept", [dialog.problem, json(CUSTOM)], ["version is the file's own key; pick another name.", { version: 1, mine: { fresh: ["mine"] } }]);

    files.delete(CUSTOM);
    dialog.saveEdit(cx);
    await cx.settle();
    expect("An agent named version with no agents.json yet is refused, not lost", [dialog.problem, files.get(CUSTOM) ?? null], ["version is the file's own key; pick another name.", null]);
  },

  async "deleted-stock-agent"() {
    const { dialog, cx } = await settingsDialog({ version: 1, claude: null });
    dialog.section = "Agent commands";
    const list = dialog.view(t);
    const row = gpui.byId(list, "agent-claude");
    dialog.askDelete("claude", cx);
    expect("A deleted stock agent shows tagged, and Back to stock says what it brings back", [row && gpui.text(row), row?.props.tooltip, gpui.text(dialog.view(t))], ["claude | Deleted", "Not used by Restore", 'Put "claude" back to stock? | It goes back among the built-in agents, and Restore runs its built-in commands again. | Keep my changes | Back to stock']);
  },

  async "section-problem"() {
    const { dialog, cx } = await settingsDialog({ version: 1 });
    dialog.section = "Agent commands";
    dialog.edit(null, cx);
    dialog.saveEdit(cx);
    const inForm = dialog.problem;
    click(dialog.view(t), "agent-cancel", cx);
    dialog.problem = "left over";
    click(dialog.view(t), "section-Agents", cx);
    click(dialog.view(t), "section-Agent commands", cx);
    expect("A note left in the list goes when the section changes", [inForm !== null, dialog.problem], [true, null]);
  },

  async "search"() {
    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.search.set_value("zzz");
    const none = gpui.text(dialog.view(t));
    dialog.search.set_value("cla");
    const rows = [...gpui.walk(dialog.view(t))].map((el) => el.props?.id).filter((id) => /^agent-[a-z]/.test(id ?? "") && !id.startsWith("agent-popup"));
    expect("Search filters the list, unfolds Not installed and says when nothing matches", [none.includes('No agent matches "zzz".'), rows], [true, ["agent-claude"]]);
    const missing = gpui.byId(dialog.view(t), "agents-missing");
    expect("While searching, the Not installed heading takes no click and shows no chevron", [missing.handlers.on_click ?? null, [...gpui.walk(missing)].some((el) => el.props?.icon?.includes("chevron"))], [null, false]);
  },

  async "form-keys"() {
    const { dialog, cx } = await settingsDialog({ version: 1 });
    dialog.section = "Agent commands";
    dialog.edit(null, cx);
    dialog.name.set_value("mine");
    dialog.inputs.fresh.set_value("mine");
    press(dialog.view(t), "enter", cx);
    await cx.settle();
    const saved = json(CUSTOM);
    dialog.edit("mine", cx);
    press(dialog.view(t), "escape", cx);
    expect("Enter saves the agent form and Escape leaves it", [saved, dialog.editing, closed], [{ version: 1, mine: { fresh: ["mine"] } }, null, []]);
  },

  async "typing-pause"() {
    files.set(SETTINGS, JSON.stringify({ version: 2, finish_wait: 3 }));
    const { dialog, cx } = await settingsDialog();
    const field = dialog.numbers.finish_wait;
    field.type("", cx);
    cx.fireTimers();
    await cx.settle();
    const cleared = [dialog.settingProblems.finish_wait, json(SETTINGS).finish_wait];
    field.type("3.50", cx);
    cx.fireTimers();
    await cx.settle();
    expect("A field cleared to type anew shows no note, and the typed number is saved with the field left as typed", [cleared, json(SETTINGS).finish_wait, field.value(), dialog.settingProblems.finish_wait], [[undefined, 3], 3.5, "3.50", undefined]);
  },

  async "installed-tag"() {
    host.known = [{ key: "claude", name: "claude", installed: true }];
    const { dialog } = await settingsDialog({ version: 1, claude: { fresh: ["claude", "--x"] } });
    dialog.section = "Agent commands";
    const row = gpui.byId(dialog.view(t), "agent-claude");
    expect("An installed agent you changed is tagged installed", gpui.text(row), "claude | installed | Changed");
  },

  async "saved-folds"() {
    /** @type {Map<string, string>} */
    const stored = new Map();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (/** @type {string} */ key) => stored.get(key) ?? null, setItem: (/** @type {string} */ key, /** @type {string} */ value) => stored.set(key, value) } });
    const store = await import(FOLDERS + "store.js");
    sharedState.set("space-folders", { [store.key(null)]: { version: 3, list: [], of: {}, archive: [{ id: "a1", name: null, label: "api", folder: null, at: 1, tabs: [] }] } });
    const bar = await sidebar({});
    Object.assign(bar, { machines: [], folded: new Set(), openArchives: new Set() });
    const cx = gpui.context();
    click(gpui.div().children(bar.machineSection(null, [], t, false)), "machine-local", cx);
    click(gpui.div().children(bar.archived(null, null, [], t, false)), "archive-/", cx);
    expect("A folded machine and an opened archive are saved for the next start", [stored.get("machines.folded"), stored.get("archive.open")], ["[null]", '["/"]']);
  },

  "write-refused": () => writeNotes("refused"),
  "write-broken": () => writeNotes("broken"),

  async "broken-agents-list"() {
    const { dialog } = await settingsDialog('{ "version": 1, "mine": { "fresh": ["mine"] }, }');
    dialog.section = "Agent commands";
    const view = dialog.view(t);
    const rows = [...gpui.walk(view)].map((el) => el.props?.id).filter((id) => /^agents?-/.test(id ?? ""));
    const text = gpui.text(gpui.byId(view, "settings"));
    expect("A broken agents.json shows the built-in agents and says why, with no toast", [rows, text.includes("~/.config/herdr-kai/agents.json: it is not valid JSON:"), text.includes("Only the built-in agents show, and nothing is saved until it is fixed."), notified], [
      ["agents-list", "agents-missing", "agents-built-in", "agents-folder", "agents-alias", "agents-add"], true, true, [],
    ]);
  },

  async "agents-toast"() {
    await stock({ claude: { fresh: ["claude"] } });
    files.set(CUSTOM, '[]');
    const { agentTable } = await import(FOLDERS + "agents.js");
    await agentTable();
    expect("A broken agents file says which, why and what still works", notified, [
      { title: "Agents file not used", body: "~/.config/herdr-kai/agents.json: it is not an object of agents. Until it is fixed, only the built-in agents are used.", level: "error" },
    ]);
  },

  async "broken-settings-view"() {
    files.set(SETTINGS, '{ "version": 2, "finish_wait": 30, }');
    const { dialog } = await settingsDialog();
    const text = gpui.text(dialog.view(t));
    expect("A broken settings.json shows the defaults and says why", [dialog.numbers.finish_wait.value(), dialog.settingProblems, text.includes("~/.config/herdr-kai/settings.json: it is not valid JSON:")], ["3", {}, true]);
  },

  async "finish-wait-long"() {
    const alerts = await finishAlerts({ finish_wait: 120 });
    const start = alerts.now();
    alerts.finish("t1");
    await alerts.advance(start + 10_000);
    alerts.finish("t1");
    await alerts.advance(start + 75_000);
    alerts.finish("t2");
    await alerts.advance(start + 400_000);
    expect("finish_wait past the 60 s list rings each agent once", [alerts.listRead("finish_wait"), notified.map((toast) => toast.title), alerts.verdicts()], [
      120, ["t1 finished", "t2 finished"], [["o1", "dropped", "a later finish"], ["o2", "rung", null], ["o3", "rung", null]],
    ]);
  },

  async "finish-wait-lowered"() {
    const alerts = await finishAlerts({ finish_wait: 120 });
    const start = alerts.now();
    alerts.finish("t1");
    await alerts.advance(start + 5_000);
    files.set(SETTINGS, JSON.stringify({ version: 2, finish_wait: 3, finish_toast: "always" }));
    await alerts.reread();
    await alerts.advance(start + 10_000);
    alerts.finish("t1");
    await alerts.advance(start + 75_000);
    alerts.finish("t2");
    await alerts.advance(start + 400_000);
    expect("A finish waiting on an old, longer finish_wait rings no second time", [notified.map((toast) => toast.title), alerts.verdicts()], [
      ["t1 finished", "t2 finished"], [["o2", "rung", null], ["o3", "rung", null], ["o1", "dropped", "a later finish"]],
    ]);
  },

  async "old-entry"() {
    sharedState.set("agents.finishes", [{ id: "old", at: 1_000_000 - 10_000, note: { title: "t9 finished", action: { name: "agent.focus", args: { terminal: "t9" } } } }]);
    const alerts = await finishAlerts({ finish_wait: 3 });
    host.agents = [{ address: "t1", status: "done" }];
    const listed = () => /** @type {any[]} */ (sharedState.get("agents.finishes")).map((entry) => [entry.id, entry.wait]);
    const start = alerts.now();
    alerts.finish("t1");
    const first = listed();
    await alerts.advance(start + 2_000);
    alerts.finish("t1");
    const second = listed();
    await alerts.advance(start + 30_000);
    expect("A finish list entry of 1.5.0 is pruned and breaks nothing", [first, second, notified.map((toast) => toast.title), alerts.verdicts()], [
      [["o1", 3000]], [["o1", 3000], ["o2", 3000]], ["t1 finished"], [["o1", "dropped", "a later finish"], ["o2", "rung", null]],
    ]);
  },

  async "finish-toast"() {
    const { FinishAlerts } = await import("../mods/agent-list/finish.js");
    const list = await import("../mods/agent-list/handoff.js");
    /** @type {Record<string, number[]>} */
    const toasts = {};
    for (const when of ["always", "background", "never"]) {
      for (const active of [true, false]) {
        files.set(SETTINGS, JSON.stringify({ version: 2, finish_toast: when }));
        await list.readSettings();
        host.active = active;
        const before = notified.length;
        new FinishAlerts().ring({ overlay: "o", title: "t1 finished" });
        (toasts[when] ??= []).push(notified.length - before);
      }
    }
    expect("finish_toast, the window active and then not", toasts, { always: [1, 1], background: [0, 1], never: [0, 0] });
  },

  async "second-account"() {
    if (process.platform !== "linux") return;

    // `claudec() ( CLAUDE_CONFIG_DIR=... claude "$@"; true )`: a subshell in front, the agent its only child.
    const { found, argv, home } = await agentUnder((home) => `bash -c 'f() ( CLAUDE_CONFIG_DIR="$0/acct" sleep 30; true ); f' '${home}'`, "acct");
    expect("A chat under a shell function setting CLAUDE_CONFIG_DIR is found in that directory", found, { agent: "claude", session: "chat-1", cwd: "/w", guessed: false, shell: process.pid, env: { CLAUDE_CONFIG_DIR: `${home}/acct` } });
    expect("It is resumed with that directory", argv, ["env", `CLAUDE_CONFIG_DIR=${home}/acct`, "claude", "--resume", "chat-1"]);
  },

  async "hidden-foreground"() {
    if (process.platform !== "linux") return;

    const { found } = await agentUnder((home) => `bash -c 'f() ( CODEX_HOME="$0/codex" sleep 30; true ); f; true' '${home}'`, "codex", { app: "codex", hidden: true });
    expect("With no foreground named, the agent under the terminal shell's only child gives its values", found?.env?.CODEX_HOME?.endsWith("/codex"), true);
  },

  async "shell-in-front"() {
    if (process.platform !== "linux") return;

    // Herdr naming the terminal's own shell in front means no agent runs there; a job it left running below is not one.
    const { found } = await agentUnder((home) => `bash -c 'f() ( CLAUDE_CONFIG_DIR="$0/acct" sleep 30; true ); f; true' '${home}'`, "acct", { shellInFront: true });
    expect("With the terminal shell in front, the walk stops there and never reads a job below it", found?.env, { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR ?? null });
  },

  async "no-proc"() {
    const { agentSession } = await import(FOLDERS + "sessions.js");
    const { agentTable, chatArgv, startArgv } = await import(FOLDERS + "agents.js");
    // Off Linux there is no `/proc/<pid>/environ`: the process walk prints the agent's pid and nothing more.
    const asks = hooks.exec;
    hooks.exec = (command, args) => (command === "sh" && args[1].startsWith("pid=$1") ? { code: 0, stdout: "6\n", stderr: "" } : asks?.(command, args) ?? null);
    hooks.hc = () => ({ code: 0, stdout: JSON.stringify({ pid: 5, foreground: { pid: 6, name: "claude", argv: ["claude"], cwd: "/w" }, cwd: "/w", title: "x", status: { app: "claude-code" } }), stderr: "" });
    const found = await agentSession(null, "t1");
    const claude = (await agentTable()).claude;
    expect("With no values read, nothing is stored and Restore starts the agent as it is", [found && "env" in found, startArgv("bash", /** @type {string[]} */ (chatArgv(claude, "chat-1")), found?.env, claude.env ?? [])], [false, ["claude", "--resume", "chat-1"]]);
  },

  async "env-no-find"() {
    const { agentSession } = await import(FOLDERS + "sessions.js");
    const { restore } = await import(FOLDERS + "restore.js");
    files.set(CUSTOM, JSON.stringify({ version: 1, mine: { fresh: ["mine"], continue: ["mine", "-c"], env: ["MINE_HOME"] } }));
    const asks = hooks.exec;
    hooks.exec = (command, args) => (command === "sh" && args[1].startsWith("pid=$1") ? { code: 0, stdout: "6\n-\nMINE_HOME=/m c\n", stderr: "" } : command === "sh" && args[1].includes("SHELL") ? { code: 0, stdout: "bash", stderr: "" } : asks?.(command, args) ?? null);
    hooks.hc = () => ({ code: 0, stdout: JSON.stringify({ pid: 5, foreground: { pid: 6, name: "mine", argv: ["mine"], cwd: "/w" }, cwd: "/w", title: "x", status: { app: "mine" } }), stderr: "" });
    const found = await agentSession(null, "t1");
    const entry = { id: "a1", name: null, label: "s", folder: null, at: 0, restore: null, color: null, pin: null, tabs: [{ name: null, cwd: "/w", live: "/w", agent: "mine", session: null, env: found?.env }] };
    await restore(null, entry, "resume");
    expect("An agent with env and no find has its values read, and Restore continues its chat with them", [found?.env, /** @type {any} */ (actions.at(-1)?.[1])?.argv], [{ MINE_HOME: "/m c" }, ["eval", "MINE_HOME='/m c' mine -c"]]);
  },

  async "restore-env"() {
    const { restore } = await import(FOLDERS + "restore.js");
    // A key that is none of the agent's `env` names, as a hand edit could add, is never run.
    const env = { CLAUDE_CONFIG_DIR: "/home/u/.claude c", "X=1; touch RAN; Y": "v" };
    const entry = { id: "a1", name: null, label: "s", folder: null, at: 0, restore: null, color: null, pin: null, tabs: [
      { name: null, cwd: "/w", live: "/w", agent: "claude", session: "chat-1", env },
      { name: null, cwd: "/w", live: "/w", agent: "opencode", session: "ses-1", env: { XDG_DATA_HOME: null, OPENCODE_CONFIG_DIR: null } },
    ] };
    const started = [];
    for (const mode of ["resume", "new"]) {
      await restore(null, entry, mode);
      started.push(/** @type {any} */ (actions.at(-1)?.[1]).argv, /** @type {any} */ (sharedState.get("space-folders.new")).tabs[0].argv);
    }
    expect("Restore starts each chat with its agent's values, the names it lacked unset, and no other key", started, [
      ["env", "CLAUDE_CONFIG_DIR=/home/u/.claude c", "claude", "--resume", "chat-1"], ["env", "-u", "XDG_DATA_HOME", "-u", "OPENCODE_CONFIG_DIR", "opencode", "--session", "ses-1"],
      ["env", "CLAUDE_CONFIG_DIR=/home/u/.claude c", "claude"], ["env", "-u", "XDG_DATA_HOME", "-u", "OPENCODE_CONFIG_DIR", "opencode"],
    ]);
  },

  async "recovery-line"() {
    const { typedLine } = await import(FOLDERS + "recovery.js");
    /** @param {Record<string, string | null>} env */
    const typed = (env) => {
      const line = typedLine("bash", "/", env, ["CLAUDE_CONFIG_DIR"], ["claude", "--resume", "chat-1"]);
      const script = `shopt -s expand_aliases; claude() { echo "function \${CLAUDE_CONFIG_DIR-unset} $*"; }; alias claude='claude via-alias'\neval "$0"; echo "after \${CLAUDE_CONFIG_DIR-unset}"`;
      const shell = spawnSync("bash", ["-c", script, line], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: "/herdr" } });
      return [line, shell.stdout.trim()];
    };
    expect("Recovery types the values in front, so an alias and a function of the agent's name still run", typed({ CLAUDE_CONFIG_DIR: "/acct c" }), ["cd -- '/' && CLAUDE_CONFIG_DIR='/acct c' claude --resume chat-1", "function /acct c via-alias --resume chat-1\nafter /herdr"]);
    expect("Recovery unsets a name the agent lacked for the agent alone, so the shell keeps its own value", typed({ CLAUDE_CONFIG_DIR: null }), ["cd -- '/' && (unset CLAUDE_CONFIG_DIR; claude --resume chat-1)", "function unset via-alias --resume chat-1\nafter /herdr"]);
    expect("A key that is none of the agent's names is never typed", typedLine("bash", "/w", { "A=1; echo RAN; B": "v" }, ["CLAUDE_CONFIG_DIR"], ["claude"]), "cd -- '/w' && claude");
    expect("fish starts it through env", typedLine("fish", "/", { CLAUDE_CONFIG_DIR: null }, ["CLAUDE_CONFIG_DIR"], ["claude"]), "cd -- '/' && env -u CLAUDE_CONFIG_DIR claude");
  },

  async "restore-eval"() {
    const { restore } = await import(FOLDERS + "restore.js");
    const asks = hooks.exec;
    hooks.exec = (command, args) => (command === "sh" && args[1].includes("SHELL") ? { code: 0, stdout: "bash", stderr: "" } : asks?.(command, args) ?? null);
    /** @param {Record<string, string | null>} env */
    const started = async (env) => {
      await restore(null, { id: "a1", name: null, label: "s", folder: null, at: 0, tabs: [{ name: null, cwd: "/w", live: "/w", agent: "claude", session: "chat-1", env }] }, "resume");
      const argv = /** @type {any} */ (actions.at(-1)?.[1]).argv;
      // Herdr's `bash -ic '"$@"; exec "$0" -i' bash <argv>`, with a function of the agent's name from `~/.bashrc`.
      const script = 'claude() { echo "function ${CLAUDE_CONFIG_DIR-unset} $*"; }; "$@"; echo "after ${CLAUDE_CONFIG_DIR-unset}"';
      const shell = spawnSync("bash", ["-c", script, "bash", ...argv], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: "/herdr" } });
      return [argv, shell.stdout.trim()];
    };
    expect("Restore under bash keeps a function of the agent's name, with the chat's values", [await started({ CLAUDE_CONFIG_DIR: "/acct c" }), await started({ CLAUDE_CONFIG_DIR: null })], [
      [["eval", "CLAUDE_CONFIG_DIR='/acct c' claude --resume chat-1"], "function /acct c --resume chat-1\nafter /herdr"],
      [["eval", "(unset CLAUDE_CONFIG_DIR; claude --resume chat-1)"], "function unset --resume chat-1\nafter /herdr"],
    ]);
    // A tab archived with no values (off Linux, or by 1.5.0) starts as it was; a value with a quote goes through `env`.
    expect("Restore leaves a tab with no values alone, and starts a quoted value through env", [(await started({}))[0], (await started({ CLAUDE_CONFIG_DIR: "/it's" }))[0]], [
      ["claude", "--resume", "chat-1"], ["env", "CLAUDE_CONFIG_DIR=/it's", "claude", "--resume", "chat-1"],
    ]);
  },

  async "recovery-env"() {
    const { LABEL, keepChats } = await import(FOLDERS + "recovery.js");
    /** @type {string[][]} */
    const sent = [];
    /**
     * @param {string} address
     * @param {Record<string, string | null>} env
     */
    const recover = async (address, env) => {
      const labels = { [LABEL]: JSON.stringify({ agent: "claude", session: "chat-1", folder: "/w", shell: 1, env }) };
      // A new shell, pid 2, where the label's chat ran in pid 1.
      const info = { address, state: "live", labels, pid: 2, foreground: { pid: 2, name: "bash" } };
      hooks.hc = (args) => {
        if (args[0] === "send") sent.push(args);
        return { code: 0, stdout: args[0] === "get" ? JSON.stringify(info) : "", stderr: "" };
      };
      await keepChats([/** @type {any} */ (info)], []);
      await tick();
      shift += 3500;
      await keepChats([/** @type {any} */ (info)], []);
      await tick();
    };
    await recover("t1", { CLAUDE_CONFIG_DIR: "/acct c" });
    await recover("t2", { CLAUDE_CONFIG_DIR: "/it's" });
    expect("Recovery types the label's values, and refuses one holding a quote", [sent, notified.map((/** @type {any} */ toast) => toast.body)], [
      [["send", "t1", "cd -- '/w' && CLAUDE_CONFIG_DIR='/acct c' claude --resume chat-1"]], [`"CLAUDE_CONFIG_DIR=/it's" holds a quote, a backslash or a control character.`],
    ]);
  },

  async "archive-env"() {
    const store = await import(FOLDERS + "store.js");
    const data = { list: [], of: {}, archive: [], colors: {}, at: 1, version: 3 };
    sharedState.set("space-folders", { [store.key(null)]: data });
    files.set(herdr.FOLDERS_FILE, JSON.stringify(data));
    const { archive } = await import(FOLDERS + "archive.js");
    hooks.hc = () => ({ code: 0, stdout: JSON.stringify({ pid: 5, foreground: { pid: 6, name: "claude", argv: ["claude"], cwd: "/w" }, cwd: "/w", title: "x", status: { app: "claude-code" } }), stderr: "" });
    const asks = hooks.exec;
    let chat = "";
    // The agent's process holds a value with `=` in it; the lookup prints `chat` as its sessions file.
    hooks.exec = (command, args) => (command === "sh" && args[1].includes("/proc/") ? { code: 0, stdout: "6\n-\nCLAUDE_CONFIG_DIR=/acct=c\n", stderr: "" } : command === "env" ? { code: 0, stdout: chat, stderr: "" } : asks?.(command, args) ?? null);
    host.agents = [{ address: "t1", space: "s1", tab: "c1", status: "idle", app: "claude-code" }];
    const space = { id: "s1", name: "api", named: false, machine: null, folder: "/w", tabs: [{ id: "c1", name: "t", named: false }] };
    await archive(/** @type {any} */ (space), null);
    chat = JSON.stringify({ sessionId: "chat-1", cwd: "/w" });
    await archive(/** @type {any} */ (space), null);
    // A guessed chat with the terminal's label of the same agent takes the label's chat and values.
    chat = "";
    host.terminals = [{ address: "t1", labels: { "folders.chat": JSON.stringify({ agent: "claude", session: "chat-2", folder: "/w", shell: 5, env: { CLAUDE_CONFIG_DIR: "/label" } }) } }];
    await archive(/** @type {any} */ (space), null);
    const tabs = store.folders(null).archive.map((/** @type {any} */ entry) => entry.tabs[0]);
    expect("An archived tab keeps the agent's values, a guessed one's and a label's too", tabs.map((/** @type {any} */ tab) => [tab.session, tab.env]), [
      [null, { CLAUDE_CONFIG_DIR: "/acct=c" }], ["chat-1", { CLAUDE_CONFIG_DIR: "/acct=c" }], ["chat-2", { CLAUDE_CONFIG_DIR: "/label" }],
    ]);
  },

  async "label-env"() {
    const { LABEL, keepChats } = await import(FOLDERS + "recovery.js");
    const info = { address: "t1", state: "live", pid: 5, turn: 1, labels: {}, report: { app: "claude-code" }, foreground: { pid: 6, name: "claude", argv: ["claude"], cwd: "/w" }, cwd: "/w", title: "x", status: { app: "claude-code" } };
    /** @type {string[][]} */
    const labelled = [];
    hooks.hc = (args) => {
      if (args[0] === "label") labelled.push(args);
      return { code: 0, stdout: args[0] === "get" ? JSON.stringify(info) : "", stderr: "" };
    };
    const asks = hooks.exec;
    hooks.exec = (command, args) => (command === "sh" && args[1].includes("/proc/") ? { code: 0, stdout: "6\n-\nCLAUDE_CONFIG_DIR=/acct\n", stderr: "" } : command === "env" && args.includes("sh") ? { code: 0, stdout: JSON.stringify({ sessionId: "chat-1", cwd: "/w" }), stderr: "" } : asks?.(command, args) ?? null);
    await keepChats([/** @type {any} */ (info)], [/** @type {any} */ ({ address: "t1", title: "x" })]);
    await tick();
    const chat = JSON.parse(labelled[0]?.[2].slice(LABEL.length + 1) ?? "null");
    expect("The label keeps the chat with the agent's values", [chat?.session, chat?.env], ["chat-1", { CLAUDE_CONFIG_DIR: "/acct" }]);
  },

  async "agent-env-names"() {
    const { valid } = await import(FOLDERS + "agent-shape.js");
    expect("An env entry takes variable names only", [valid({ fresh: ["a"], env: ["CLAUDE_CONFIG_DIR"] }), valid({ fresh: ["a"], env: ["BAD-NAME"] }), valid({ fresh: ["a"], env: ["X=1"] })], [true, false, false]);
  },

  async "setting-fields"() {
    files.set(SETTINGS, JSON.stringify({ version: 2, finish_wait: 3 }));
    const { dialog, cx } = await settingsDialog();
    const field = dialog.numbers.finish_wait;
    click(dialog.view(t), "setting-finish_wait-10", cx);
    await cx.settle();
    const preset = [json(SETTINGS).finish_wait, field.value()];
    field.set_value("-1");
    field.emit("blur", cx);
    await cx.settle();
    const refused = [json(SETTINGS).finish_wait, dialog.settingProblems.finish_wait];
    field.set_value("7");
    field.emit("submit", cx);
    await cx.settle();
    expect("A preset click saves, a value under min is refused with a note, Enter saves a typed one", [preset, refused, json(SETTINGS).finish_wait, dialog.settingProblems.finish_wait], [
      [10, "10"], [10, "A whole or decimal number of seconds, 0 or more."], 7, undefined,
    ]);
  },

  async "delete-from-form"() {
    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.edit("mine", cx);
    click(dialog.view(t), "agent-delete", cx);
    click(dialog.view(t), "agent-delete-keep", cx);
    expect("Keep on the question asked from the agent form goes back to the list", dialog.view(t).props.id, "settings");
    dialog.edit("mine", cx);
    click(dialog.view(t), "agent-delete", cx);
    click(dialog.view(t), "agent-delete-confirm", cx);
    await cx.settle();
    await cx.settle();
    expect("Delete from the agent form, confirmed, goes back to the list, which no longer shows it", [dialog.view(t).props.id, json(CUSTOM), dialog.agents().some((/** @type {any} */ agent) => agent.id === "mine")], ["settings", { version: 1 }, false]);
  },

  async "alias-form"() {
    const { dialog, cx } = await settingsDialog({ version: 1, cw: { type: "claude" } });
    dialog.section = "Agent commands";
    dialog.edit("cw", cx);
    const form = dialog.view(t);
    expect("An alias opened from the list shows Works like, offering only agents that are no alias", [Boolean(gpui.byId(form, "works-like-claude")), gpui.byId(form, "works-like-cw")], [true, null]);
  },

  async "space-settings"() {
    const row = { w: { id: "s1", name: "acme", status: "blocked", tabs: [], active: false }, i: 0, g: { name: "herdr", branch: "spike", ahead: 2, behind: 0, repo: "/r", linked: false }, tree: null, kids: 0, folder: null };
    /** @type {Record<string, string>} */
    const shown = {};
    for (const [status, git] of [["mark", "all"], ["bar", "counts"], ["bar", "hide"]]) {
      const bar = await sidebar({ space_status: status, space_git: git });
      shown[`${status}/${git}`] = gpui.text(bar.row(row, t));
    }
    expect("space_status mark and space_git all, counts and hide", shown, { "mark/all": "A | acme | herdr · spike | ↑2 | ●", "bar/counts": "A | acme | ↑2", "bar/hide": "A | acme" });
  },

  async "settings-toast"() {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    files.set(SETTINGS, '{ "version": 2, }');
    const { readSettings } = await import(FOLDERS + "handoff.js");
    await readSettings();
    const { Sidebar } = await import(FOLDERS + "sidebar.js");
    const cx = gpui.context();
    /** @type {Record<number, (cx: any) => void>} */
    const every = {};
    cx.timer.every = (/** @type {number} */ ms, /** @type {(cx: any) => void} */ fn) => { every[ms] ??= fn; return { cancel() {} }; };
    new Sidebar(cx);
    every[3000](cx);
    expect("A broken settings.json raises a toast from the sidebar", notified.map((/** @type {any} */ toast) => toast.title), ["Settings not used"]);
  },

  async "agents-list-clicks"() {
    const { dialog, cx } = await settingsDialog({ version: 1, mine: { fresh: ["mine"], continue: ["mine", "-c"] } });
    dialog.section = "Agent commands";
    expect("An agent row's tooltip shows its commands, one per line", gpui.byId(dialog.view(t), "agent-mine").props.tooltip, "New chat: mine\nContinue the folder's latest chat: mine -c");
    const rows = () => [...gpui.walk(dialog.view(t))].filter((el) => el.props?.id === "agent-claude").length;
    const folded = rows();
    click(dialog.view(t), "agents-missing", cx);
    const opened = rows();
    dialog.menuFor = "mine";
    gpui.byId(dialog.view(t), "agent-menu").handlers.on_mouse_down_out({}, cx);
    const menu = dialog.menuFor;
    click(dialog.view(t), "agent-mine", cx);
    expect("Not installed unfolds on a click, a click outside closes an agent's menu, a row click opens its form", [folded, opened, menu, dialog.editing], [0, 1, null, { id: "mine", alias: false }]);
    dialog.closeEdit();
    dialog.askDelete("mine", cx);
    const confirm = gpui.byId(dialog.view(t), "agent-delete-confirm");
    expect("The question's delete button is red", [confirm.props.bg, confirm.props.text_color], ["theme.ansi1", "theme.popover"]);
  },

  async "toast-login"() {
    const { default: Toast } = await import("../mods/toast-filter/main.js");
    host.props = { overlay: "o", level: "warning", title: "box", body: "box needs login; run hc machine login box" };
    const toast = new Toast();
    const cx = gpui.context();
    /** @type {string[]} */
    const copied = [];
    cx.write_to_clipboard = (/** @type {string} */ text) => { copied.push(text); };
    const before = gpui.text(toast.draw(cx));
    click(toast.draw(cx), "toast-login-copy", cx);
    expect("A login toast shows the command, and Copy copies it and says so", [before, copied, gpui.text(toast.draw(cx))], [
      "box needs a login: run | hc machine login box | Copy", ["hc machine login box"], "box needs a login: run | hc machine login box | Copied",
    ]);
  },

  async "folder-edit"() {
    const { EditDialog } = await import(FOLDERS + "dialogs.js");
    const dialog = new EditDialog({ machine: null, fresh: true, overlay: "e" }, gpui.context());
    expect("A folder's restore choice names Mod settings as what leaving it unset means", gpui.text(dialog.view(t)).includes("Restoring an agent's chat from the archive | As in Mod settings | Resume the chat | Start a new chat"), true);
    expect("With no path variables named, the help does not offer them", gpui.text(dialog.view(t)).includes("Type {"), false);
  },

  async "path-variables"() {
    const vars = { PROJECTS_DIR: "~/Projects", CLIENTS: "{PROJECTS_DIR}/clients", LOOP: "{LOOP}/x" };
    sharedState.set("space-folders", { "": { version: 3, list: [{ id: "f1", name: "work", folded: false }], of: {}, archive: [], at: 0, path_vars: vars } });
    const { folders, pathVars, unknownVar } = await import(FOLDERS + "store.js");
    const { folderOf, machineFolder, rule } = await import(FOLDERS + "rules.js");
    const space = { id: "s9", folder: `${HOME}/Projects/clients/b/src`, tabs: [], machine: null };
    expect("A space's folder and a machine's folder come from rules that name a variable",
      [folderOf(space, { list: [{ id: "c", name: "c", match: "{CLIENTS}/b" }], of: {}, path_vars: vars }, []),
        machineFolder("vm-1", [], []), machineFolder("other", [{ w: space }], [])],
      ["c", null, null]);
    sharedState.get("space-folders")[""].list[0].match = "{CLIENTS}/b";
    expect("A machine whose space works under a rule's variable joins that folder", machineFolder("other", [{ w: space }], []), "f1");
    delete sharedState.get("space-folders")[""].list[0].match;
    expect("A rule takes a variable that uses another, and {HOME_DIR} is any home",
      [rule("{CLIENTS}/a-*", pathVars({ path_vars: vars }))?.test("/home/me/Projects/clients/a-1/src"), rule("{HOME_DIR}/x", pathVars({}))?.test("/Users/me/x")], [true, true]);
    expect("A key that is no variable name, or whose value is no text, is not offered",
      Object.keys(pathVars({ path_vars: /** @type {any} */ ({ "PROJECTS-DIR": "~/Projects", OK: "/srv", N: 1 }) })), ["OK", "HOME_DIR"]);
    expect("A variable another machine lacks is named with that machine's file", unknownVar("{PROJECTS_DIR}/x", "box"),
      '{PROJECTS_DIR} is not a path variable: name its folder under "path_vars" in ~/.config/herdr-space-folders.json on box.');
    expect("A value ending in / fills in without a doubled slash", rule("{P}/web", pathVars({ path_vars: { P: "~/Projects/" } }))?.test("/home/me/Projects/web"), true);

    hooks.exec = (command, args) => {
      if (command === "sh" && args[1].includes("$HOME")) return { code: 0, stdout: HOME, stderr: "" };
      if (command === "sh" && args[1].startsWith("ls -d")) return { code: 0, stdout: args[3] === `${HOME}/Projects/w` ? `${HOME}/Projects/web/\n` : "", stderr: "" };
      return command === "sh" ? null : { code: 1, stdout: "", stderr: "" };
    };
    const { EditDialog } = await import(FOLDERS + "dialogs.js");
    const cx = gpui.context();
    const dialog = new EditDialog({ edit: "f1", machine: null, fresh: false, overlay: "e" }, cx);
    dialog.path.emit("focus", cx);
    const empty = dialog.hints;
    dialog.path.type("{", cx);
    const opened = dialog.hints;
    dialog.path.type("{PRO", cx);
    const started = dialog.hints;
    dialog.path.type("{PROJECTS_DIR}/w", cx);
    await cx.settle();
    expect("An empty start folder lists nothing, so Tab moves on; a typed { lists the variables, and completion keeps the variable",
      [empty, opened, started, dialog.hints], [[], ["{PROJECTS_DIR}", "{CLIENTS}", "{LOOP}", "{HOME_DIR}"], ["{PROJECTS_DIR}"], ["{PROJECTS_DIR}/web"]]);
    const fresh = new EditDialog({ edit: "f2", machine: null, fresh: true, overlay: "n" }, cx);
    fresh.path.type("{CLIENTS}", cx);
    expect("A new folder started in a variable is named after the variable's folder", fresh.name.value(), "clients");
    expect("The help names the variables on a machine that has some", gpui.text(dialog.view(t)).includes("open a space there. Type { for a path variable."), true);

    dialog.path.type("{NOPE}/x", cx);
    dialog.saveFolder(cx);
    await cx.settle();
    const unknown = dialog.problem;
    dialog.path.type("{LOOP}", cx);
    dialog.saveFolder(cx);
    await cx.settle();
    expect("Save refuses a variable that is not named, or that uses itself, and says which", [unknown, dialog.problem, closed], [
      '{NOPE} is not a path variable: name its folder under "path_vars" in ~/.config/herdr-space-folders.json.',
      '{LOOP} uses itself in "path_vars" of ~/.config/herdr-space-folders.json, so it has no folder.',
      [],
    ]);

    dialog.path.type("~/Projects", cx);
    dialog.match.type("{NOPE}/web", cx);
    dialog.saveFolder(cx);
    expect("Rules of their own are refused at once when they name an unknown variable", [dialog.problem, closed],
      ['{NOPE} is not a path variable: name its folder under "path_vars" in ~/.config/herdr-space-folders.json.', []]);
    dialog.match.type("", cx);

    const template = `${HOME}/tpl/{{name}}`;
    const exec = hooks.exec;
    hooks.exec = (command, args) => command === "test" ? { code: args[1] === template ? 0 : 1, stdout: "", stderr: "" } : exec(command, args);
    dialog.path.type(template, cx);
    dialog.match.type(template, cx);
    dialog.saveFolder(cx);
    await cx.settle();
    expect("A folder whose own name holds {name} saves as it is", [closed, folders(null).list[0].path], [["e"], template]);

    sharedState.get("space-folders")[""].list[0].match = `${template}, web`;
    const kept = new EditDialog({ edit: "f1", machine: null, fresh: false, overlay: "k" }, cx);
    kept.saveFolder(cx);
    await cx.settle();
    expect("Rules already stored are not checked again, so a change of colour alone saves", [kept.problem, closed], [null, ["e", "k"]]);
    hooks.exec = exec;
  },

  async "busy-claude-only"() {
    const { default: Agents } = await import("../mods/agent-list/main.js");
    host.agents = [{ address: "t1", space: "s1", status: "idle", app: "opencode" }];
    hooks.hc = () => ({ code: 0, stdout: "> 1 thought\n", stderr: "" });
    const list = Object.create(Agents.prototype);
    Object.assign(list, { background: {}, workflows: {} });
    const cx = gpui.context();
    list.readBackground(cx);
    await cx.settle();
    expect("An OpenCode screen is never read as background work", [sharedState.get("agents.busy") ?? [], list.background], [[], {}]);
  },

  async "finish-opencode"() {
    const alerts = await finishAlerts({ finish_wait: 3 });
    host.agents = [{ address: "t1", status: "done", app: "opencode" }];
    hooks.hc = () => ({ code: 0, stdout: "I committed the fix.\n 3 files changed, 12 insertions(+), 2 deletions(-)\n", stderr: "" });
    alerts.finish("t1");
    await alerts.advance(1_000_000 + 4000);
    await tick();
    expect("An OpenCode finish rings: only Claude Code's footer holds one", [notified.map((toast) => toast.title), alerts.verdicts()], [["t1 finished"], [["o1", "rung", null]]]);
  },

  async "finish-claude-footer"() {
    const alerts = await finishAlerts({ finish_wait: 3 });
    const rule = "─".repeat(20);
    /** @type {Record<string, string>} */
    const screens = {
      t1: `> done\n${rule}\n⏵⏵ auto mode on · 1 shell · ↓ to manage\n`,
      t2: `> done\n${rule}\n⏵⏵ auto mode on\n◯ general-purpose  Trimming axis headings in s1.md\n`,
      t3: `> done\n${rule}\n⏵⏵ auto mode on\n◯ review-round  ░░▓▓  2/5 · 8m29s\n`,
      t4: `> done\n${rule}\n⏵⏵ auto mode on\n`,
    };
    host.agents = Object.keys(screens).map((address) => ({ address, status: "done", app: "claude-code" }));
    hooks.hc = (args) => ({ code: 0, stdout: screens[args[1]], stderr: "" });
    for (const terminal of Object.keys(screens)) alerts.finish(terminal);
    await alerts.advance(1_000_000 + 4000);
    await tick();
    expect("A Claude Code finish waits while its footer counts a shell, a sub-agent or a workflow", [notified.map((toast) => toast.title), alerts.verdicts()], [
      ["t4 finished"], [["o1", "dropped", "background"], ["o2", "dropped", "background"], ["o3", "dropped", "workflow"], ["o4", "rung", null]],
    ]);
  },

  async "settings-redraw"() {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    files.set(SETTINGS, JSON.stringify({ version: 2 }));
    const { readSettings } = await import(FOLDERS + "handoff.js");
    await readSettings();
    const { Sidebar } = await import(FOLDERS + "sidebar.js");
    const cx = gpui.context();
    /** @type {Record<number, (cx: any) => void>} */
    const every = {};
    cx.timer.every = (/** @type {number} */ ms, /** @type {(cx: any) => void} */ fn) => { every[ms] ??= fn; return { cancel() {} }; };
    const pause = () => new Promise((done) => setTimeout(done, 100));
    new Sidebar(cx);
    await pause();
    every[3000](cx);
    await pause();
    const first = cx.notified;
    every[3000](cx);
    const same = cx.notified;
    files.set(SETTINGS, JSON.stringify({ version: 2, space_git: "hide" }));
    await readSettings();
    await pause();
    const before = cx.notified;
    every[3000](cx);
    expect("The sidebar redraws once a setting changed, and not when none did", [same - first, cx.notified - before], [0, 1]);
  },

  async "default-account"() {
    if (process.platform !== "linux") return;

    const { found, argv } = await agentUnder(() => "sleep 30", ".claude");
    expect("A chat of an agent with no CLAUDE_CONFIG_DIR is found in ~/.claude, whatever Herdr's own value", found, { agent: "claude", session: "chat-1", cwd: "/w", guessed: false, shell: process.pid, env: { CLAUDE_CONFIG_DIR: null } });
    expect("It is resumed with CLAUDE_CONFIG_DIR unset", argv, ["env", "-u", "CLAUDE_CONFIG_DIR", "claude", "--resume", "chat-1"]);
  },

  async "wrapper-script"() {
    // `~/bin/claudec`: `#!/bin/sh` then `CLAUDE_CONFIG_DIR=~/.claude-c claude "$@"`, a script in place of a function.
    const { found, home } = await agentUnder((home) => `printf '#!/bin/sh\\nCLAUDE_CONFIG_DIR=%s/acct sleep 30\\ntrue\\n' '${home}' > '${home}/claudec'; chmod +x '${home}/claudec'; exec '${home}/claudec'`, "acct");
    expect("A chat under a wrapper script setting CLAUDE_CONFIG_DIR is found in that directory", found, { agent: "claude", session: "chat-1", cwd: "/w", guessed: false, shell: process.pid, env: { CLAUDE_CONFIG_DIR: `${home}/acct` } });
  },

  async "agent-null-twice"() {
    await stock({ claude: { fresh: ["claude"] } });
    files.set(CUSTOM, JSON.stringify({ version: 1, claude: null }));
    const { agentTable, rereadAgents } = await import(FOLDERS + "agents.js");
    const removed = Object.hasOwn(await agentTable(), "claude");
    files.set(CUSTOM, JSON.stringify({ version: 1 }));
    rereadAgents();
    expect("A stock agent the user's file removes comes back once the file stops removing it", [removed, Object.hasOwn(await agentTable(), "claude")], [false, true]);
  },

  async "agent-table"() {
    await stock({
      claude: { match: ["claude-code"], fresh: ["claude"], resume: ["claude", "--resume", "{session}"], find: { run: "cat x", session: "sessionId", folder: "cwd" } },
    });
    files.set(CUSTOM, JSON.stringify({ version: 1, claudew: { type: "claude" }, claude: { find: { folder: "dir" } }, bad: { fresh: [] } }));
    const { agentTable } = await import(FOLDERS + "agents.js");
    const { agentIn } = await import(FOLDERS + "sessions.js");
    const agents = await agentTable();
    const info = { status: { app: "claude-code" }, foreground: { name: "claudew", argv: ["claudew"] } };
    expect("An alias is told apart by its program, keeps no match, and a find is merged key by key", [agentIn(agents, info), agents.claudew?.match, agents.claude?.find], [
      "claudew", undefined, { run: "cat x", session: "sessionId", folder: "dir" },
    ]);
    expect("A broken agent of the user's file is skipped with a toast naming it", [Object.hasOwn(agents, "bad"), notified.map((toast) => toast.title)], [false, ["Agents skipped"]]);
  },

  async "find-no-env"() {
    await stock({ claude: { match: ["claude-code"], fresh: ["claude"], find: { run: "cat x", session: "sessionId" } } });
    const { agentSession } = await import(FOLDERS + "sessions.js");
    hooks.exec = (command, args) => (command === "sh" ? { code: 0, stdout: "6\n-\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ sessionId: "chat-1" }), stderr: "" });
    hooks.hc = () => ({ code: 0, stdout: JSON.stringify({ pid: 5, foreground: { pid: 6, name: "claude", argv: ["claude"], cwd: "/w" }, cwd: "/w", title: "x", status: { app: "claude-code" } }), stderr: "" });
    const found = await agentSession(null, "t1");
    expect("An agent with a find and no env names stores no env", [found?.session, found && "env" in found], ["chat-1", false]);
  },

  async "folders-move"() {
    // The real move script on a scratch home: the old folders take the new name, a second start changes nothing,
    //  and a folder already under the new name is never written over.
    const scratch = fileURLToPath(new URL("../node_modules/.cache/check-mods/", import.meta.url));
    mkdirSync(scratch, { recursive: true });
    const home = mkdtempSync(scratch);
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("XDG_")));
    hooks.exec = (command, args) => {
      const reply = spawnSync(command, [...args.slice(0, 3), home], { encoding: "utf8", env });
      return { code: reply.status ?? 1, stdout: reply.stdout, stderr: reply.stderr };
    };
    const start = async (/** @type {number} */ count) => (await import(`${FOLDERS}handoff.js?move=${count}`)).moved;
    const read = (/** @type {string} */ path) => (existsSync(`${home}/${path}`) ? readFileSync(`${home}/${path}`, "utf8") : null);

    for (const dir of [".config", ".local/state", ".cache"]) mkdirSync(`${home}/${dir}/herdr-mods`, { recursive: true });
    writeFileSync(`${home}/.config/herdr-mods/settings.json`, "old settings");
    writeFileSync(`${home}/.local/state/herdr-mods/notifications.jsonl`, "old log");
    await start(1);
    await start(2);
    expect("The three folders move to herdr-kai, and a second start changes nothing",
      [read(".config/herdr-kai/settings.json"), read(".local/state/herdr-kai/notifications.jsonl"), existsSync(`${home}/.cache/herdr-kai`), existsSync(`${home}/.config/herdr-mods`)],
      ["old settings", "old log", true, false]);

    mkdirSync(`${home}/.config/herdr-mods`, { recursive: true });
    writeFileSync(`${home}/.config/herdr-mods/settings.json`, "stale");
    await start(3);
    expect("A herdr-kai folder already there is kept, and the old one left as it is",
      [read(".config/herdr-kai/settings.json"), read(".config/herdr-mods/settings.json")], ["old settings", "stale"]);

    env.XDG_STATE_HOME = `${home}/state`;
    env.XDG_CACHE_HOME = `${home}/cache`;
    for (const dir of ["state", "cache"]) mkdirSync(`${home}/${dir}/herdr-mods`, { recursive: true });
    await start(4);
    expect("The log and the downloads move where XDG_STATE_HOME and XDG_CACHE_HOME put them",
      [existsSync(`${home}/state/herdr-kai`), existsSync(`${home}/cache/herdr-kai`), existsSync(`${home}/state/herdr-mods`)], [true, true, false]);
    rmSync(home, { recursive: true, force: true });
  },

  async "folders-move-first"() {
    // Nothing under the new name is read or written before the move ends, or a file made there first stops the move
    //  and leaves the old folder behind.
    /** @type {(reply: { code: number, stdout: string, stderr: string }) => void} */
    let finish = () => {};
    hooks.exec = (command, args) => {
      if (command === "sh" && args[1].includes("herdr-mods")) return new Promise((resolve) => { finish = resolve; });

      return null;
    };
    files.set(SETTINGS, JSON.stringify({ version: 1, update_check: 12 }));
    const { readSettings, record } = await import(FOLDERS + "handoff.js");
    const { agentTable } = await import(FOLDERS + "agents.js");
    const { upgradeFiles } = await import(FOLDERS + "migrations.js");
    /** @type {string[]} */
    const done = [];
    const reads = [
      readSettings().then(() => done.push("settings")),
      agentTable().then(() => done.push("agents")),
      upgradeFiles().then(() => done.push("upgrade")),
    ];
    record({ kind: "toast" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect("Before the move ends nothing is read and nothing is logged", [done, logged.length], [[], 0]);

    finish({ code: 0, stdout: "", stderr: "" });
    await Promise.all(reads);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect("Once it ends the reads and the log go on", [done.sort(), logged.length], [["agents", "settings", "upgrade"], 1]);
  },

  async "no-proc-real"() {
    if (process.platform !== "linux") return;

    // The real process script, on a process whose values cannot be read (pid 1 is root's), as off Linux.
    const { agentSession } = await import(FOLDERS + "sessions.js");
    hooks.exec = (command, args) => {
      const reply = spawnSync(command, args, { encoding: "utf8" });
      return { code: reply.status ?? 1, stdout: reply.stdout, stderr: reply.stderr };
    };
    hooks.hc = () => ({ code: 0, stdout: JSON.stringify({ pid: process.pid, foreground: { pid: 1, name: "claude", argv: ["claude"], cwd: "/w" }, cwd: "/w", title: "x", status: { app: "claude-code" } }), stderr: "" });
    const found = await agentSession(null, "t1");
    expect("Values that cannot be read are stored as unknown, never as lacked", found && "env" in found, false);
  },

  async "newline-value"() {
    // Another variable whose value holds a line starting with `CLAUDE_CONFIG_DIR=`, placed before the real one.
    const { found, home } = await agentUnder((home) => `bash -c 'f() ( exec env -i PATH="$PATH" NOTE="$(printf "x\\nCLAUDE_CONFIG_DIR=/spoof")" CLAUDE_CONFIG_DIR="$0/acct" sleep 30 ); f' '${home}'`, "acct");
    expect("The agent's own CLAUDE_CONFIG_DIR is read, not a line inside another value", [found?.session, found?.env], ["chat-1", { CLAUDE_CONFIG_DIR: `${home}/acct` }]);
  },

  async "agent-waiting"() {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    const { default: Agents } = await import("../mods/agent-list/main.js");
    const agent = (/** @type {string} */ address, /** @type {string} */ status, /** @type {number} */ seq) => ({ address, space: "s1", space_name: "api", status, app: "claude-code", seq });
    host.agents = [agent("t1", "blocked", 1), agent("t2", "idle", 2)];
    host.terminals = host.agents.map(({ address }) => ({ address, state: "live" }));
    const cx = gpui.context();
    /** @type {((cx: any) => void)[]} */
    const every = [];
    cx.timer.every = (/** @type {number} */ _ms, /** @type {(cx: any) => void} */ fn) => { every.push(fn); return { cancel() {} }; };
    const list = new Agents();
    list.init(null, cx);
    /** @param {any} root */
    const groups = (root) => ["pinned", "sec-4", "sec-1", "waiting"].filter((id) => gpui.byId(root, id));
    const row = gpui.byId(list.draw(cx), "ag-t1");
    row.handlers.on_hover(true, cx);
    row.handlers["on_mouse_down:right"]({}, cx);
    host.props = { .../** @type {any} */ (opened[0]).props, overlay: "m" };
    const menu = new Agents();
    menu.init(null, cx);
    click(menu.draw(cx), "agent-waiting", cx);
    host.props = {};
    const marked = list.draw(cx);
    expect("Waiting for a reply moves the agent out of Needs you into a Waiting group, folded at first", [closed, Object.keys(sharedState.get("agents.waiting") ?? {}), groups(marked), Boolean(gpui.byId(marked, "ag-t1"))], [["m"], ["t1"], ["sec-1", "waiting"], false]);
    click(marked, "waiting", cx);
    const unfolded = list.draw(cx);
    expect("The marked row shows its time, not the pin button its hover left behind", [Boolean(gpui.byId(unfolded, "when-t1")), Boolean(gpui.byId(unfolded, "pin-t1"))], [true, false]);
    click(unfolded, "waiting", cx);

    host.agents = [agent("t1", "working", 1), agent("t2", "idle", 2)];
    const answered = groups(list.draw(cx));
    expect("The mark goes once the agent works again", [Object.keys(sharedState.get("agents.waiting") ?? {}), answered], [[], ["sec-1"]]);

    sharedState.set("agents.waiting", { t2: 1 });
    host.agents = [agent("t1", "working", 1), agent("t2", "working", 2)];
    for (const run of every) run(cx);
    expect("An agent answered while the list is not drawn loses its mark too", sharedState.get("agents.waiting"), {});

    /** @param {Record<string, any>[]} terminals */
    const headerBlocked = (terminals) => {
      host.terminals = terminals;
      const header = gpui.byId(list.draw(cx), "waiting");
      return [...gpui.walk(header)].some((element) => element.props?.text_color === "theme.blocked");
    };
    host.agents = [agent("t1", "blocked", 1), agent("t2", "idle", 2)];
    sharedState.set("agents.waiting", { t1: 1 });
    const live = [{ address: "t1", state: "live" }, { address: "t2", state: "live" }];
    expect("The folded Waiting header marks a sub-agent that needs you, never the agent's own question", [headerBlocked(live), headerBlocked([...live, { address: "t3", parent: "t1", state: "live", status: "blocked" }])], [false, true]);

    sharedState.set("agents.waiting", { t2: 1 });
    host.terminals = [{ address: "t1", state: "live" }, { address: "t2", state: "exited" }];
    list.draw(cx);
    expect("An ended agent loses its mark", sharedState.get("agents.waiting"), {});

    host.agents = [agent("t1", "idle", 1), agent("t2", "idle", 2)];
    host.terminals = live;
    sharedState.set("agents.pins", ["t1"]);
    sharedState.set("agents.waiting", { t1: Date.now() - 2 * 3600000, "box/t9": 1 });
    click(list.draw(cx), "waiting", cx);
    list.draw(cx);
    const parked = list.draw(cx);
    expect("A marked agent leaves Pinned, comes last in the agent order and counts from the mark; its opened group stays open, and a machine not heard from keeps its marks", [groups(parked), herdr.orders.at(-1), gpui.text(gpui.byId(parked, "when-t1")), Object.keys(sharedState.get("agents.waiting") ?? {})], [["sec-1", "waiting"], ["t2", "t1"], "2h", ["t1", "box/t9"]]);

    sharedState.set("agents.sort", "grouped");
    sharedState.set("agents.pins", []);
    const bySpace = list.draw(cx);
    sharedState.set("agents.pins", ["t1"]);
    host.props = { agentMenu: "t1", overlay: "m" };
    const menuOf = new Agents();
    menuOf.init(null, cx);
    const ticked = [...gpui.walk(menuOf.draw(cx))].some((el) => el.props?.icon === "mods/workspace-chrome/check.svg");
    host.props = {};
    sharedState.set("agents.sort", "priority");
    expect("Grouped by space, the open Waiting group shows its count and the row its space; the menu ticks Waiting for a reply", [gpui.text(gpui.byId(bySpace, "waiting")), gpui.text(gpui.byId(bySpace, "ag-t1")), ticked], ["Waiting | 1", "t1 | api | 2h", true]);

    /** @param {string} id */
    const pick = (id) => {
      host.props = { agentMenu: "t1", overlay: "m" };
      const popup = new Agents();
      popup.init(null, cx);
      click(popup.draw(cx), id, cx);
      host.props = {};
      return [sharedState.get("agents.pins"), Object.keys(sharedState.get("agents.waiting") ?? {})];
    };
    expect("The menu unpins, pins and clears the mark", [pick("agent-pin"), pick("agent-pin"), pick("agent-waiting")], [[[], ["t1", "box/t9"]], [["t1"], ["t1", "box/t9"]], [["t1"], ["box/t9"]]]);

    host.agents = [agent("t1", "idle", 1), agent("k", "blocked", 3)];
    host.terminals = [{ address: "t1", state: "live" }, { address: "k", parent: "t1", state: "live", status: "blocked" }];
    sharedState.set("agents.pins", ["k"]);
    sharedState.set("agents.waiting", { k: 1 });
    const pinnedAndMarked = groups(list.draw(cx));
    sharedState.set("agents.pins", []);
    expect("A marked sub-agent keeps its row in Waiting once unpinned", [pinnedAndMarked, groups(list.draw(cx))], [["sec-4", "waiting"], ["sec-4", "waiting"]]);
    /** @param {[string, string, number][]} states */
    const seen = (states) => list.track(states.map(([address, status, since], i) => ({ ...agent(address, status, 10 + i), since })), Date.now());
    sharedState.set("agents.waiting", {});
    seen([["w1", "blocked", 100], ["w2", "blocked", 100], ["w3", "idle", 100], ["w4", "working", 100], ["w5", "idle", 100]]);
    sharedState.set("agents.waiting", { w1: 1, w2: 1, w3: 1, w4: 1, w5: 1 });
    seen([["w1", "blocked", 300], ["w2", "idle", 300], ["w3", "done", 300], ["w4", "done", 300], ["w5", "idle", 100]]);
    expect("Unseen work clears a mark (a new question, a new finish); a dismissed question, a turn already running and no change keep it", Object.keys(sharedState.get("agents.waiting") ?? {}), ["w2", "w4", "w5"]);

    sharedState.set("agents.waiting", {});
    host.agents = [{ ...agent("t1", "blocked", 1), since: 100 }];
    host.terminals = [{ address: "t1", state: "live" }];
    list.changed = { t1: { s: "blocked", at: Date.now() - 5 * 3600000 } };
    expect("An entry stored before `since` was kept keeps its time on the row", gpui.text(gpui.byId(list.draw(cx), "when-t1")), "5h");
  },

  async "agent-recent"() {
    const noon = new Date(2026, 5, 15, 12).getTime();
    Date.now = () => noon;
    const minute = 60000;
    /** @type {Record<string, string>} */
    const stored = {
      changed: JSON.stringify({ t2: { s: "idle", at: noon - 10 * minute }, t3: { s: "blocked", at: noon - 2 * 1440 * minute }, t4: { s: "idle", at: noon - 2 * 1440 * minute }, t5: { s: "idle", at: noon - 120 * minute } }),
      folded: JSON.stringify({ "rec-older": false }),
    };
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (/** @type {string} */ key) => stored[key] ?? null, setItem: (/** @type {string} */ key, /** @type {string} */ value) => { stored[key] = value; } } });
    const { default: Agents } = await import("../mods/agent-list/main.js");
    const agent = (/** @type {string} */ address, /** @type {string} */ status, /** @type {number} */ seq) => ({ address, space: `s${seq}`, space_name: `api${seq}`, status, app: "claude-code", seq });
    host.agents = [agent("t4", "idle", 1), agent("t1", "working", 2), agent("t2", "idle", 3), agent("t3", "blocked", 4), agent("t5", "idle", 5)];
    host.terminals = host.agents.map(({ address }) => ({ address, state: "live" }));
    sharedState.set("agents.busy", ["t3"]);
    const cx = gpui.context();
    // The 1s checks that run while the list is not drawn.
    /** @type {(() => void)[]} */
    const everySecond = [];
    cx.timer.every = (/** @type {number} */ ms, /** @type {() => void} */ fn) => {
      if (ms === 1000) everySecond.push(fn);
      return { cancel() {} };
    };
    host.props = { sortMenu: true, overlay: "s" };
    const menu = new Agents();
    menu.init(null, cx);
    const sortMenu = menu.draw(cx);
    const icon = [...gpui.walk(gpui.byId(sortMenu, "sort-recent"))].find((element) => element.kind === "svg")?.props.icon;
    click(sortMenu, "sort-recent", cx);
    host.props = {};
    expect("The sort menu offers Recent activity with its own icon, and picks it", [sharedState.get("agents.sort"), closed, icon], ["recent", ["s"], "mods/agent-list/history.svg"]);

    // With no fold stored, Earlier starts folded.
    const { folded } = stored;
    delete stored.folded;
    const fresh = new Agents();
    fresh.init(null, gpui.context());
    const freshIds = [...gpui.walk(fresh.draw(cx))].map((element) => element.props?.id);
    stored.folded = folded;
    expect("Earlier starts folded", [freshIds.includes("rec-older"), freshIds.includes("ag-t4")], [true, false]);

    const list = new Agents();
    list.init(null, cx);
    const root = list.draw(cx);
    const ids = [...gpui.walk(root)].map((element) => element.props?.id).filter((id) => /^(rec-|ag-t)/.test(id ?? ""));
    expect("Recent activity puts working and busy agents first, newest first, then by last change, in Active now, Last hour, Today and Earlier, whose opened fold is kept", [ids, JSON.parse(stored.folded)], [["rec-now", "ag-t3", "ag-t1", "rec-hour", "ag-t2", "rec-today", "ag-t5", "rec-older", "ag-t4"], { "rec-older": false }]);
    expect("Its rows name their space and its section heads their count", [gpui.text(gpui.byId(root, "ag-t2")).includes("api3"), gpui.text(gpui.byId(root, "rec-now"))], [true, "Active now | 2"]);
    click(root, "ag-sort", cx);
    const buttonIcon = [...gpui.walk(gpui.byId(root, "ag-sort"))].find((element) => element.kind === "svg")?.props.icon;
    const nowColor = gpui.byId(root, "rec-now").kids[0].props.text_color;
    expect("The sort button shows Recent activity's icon and opens a menu tall enough for three sorts; Active now is in the working color", [buttonIcon, /** @type {any} */ (opened.at(-1)).height, nowColor], ["mods/agent-list/history.svg", 106, "theme.working"]);

    // The section an agent's row is drawn under, and the section heads in order.
    const sectionOf = (/** @type {any} */ view, /** @type {string} */ address) => {
      let section = null;
      for (const element of gpui.walk(view)) {
        const id = element.props?.id ?? "";
        if (id.startsWith("rec-")) section = id;
        if (id === `ag-${address}`) return section;
      }
      return null;
    };
    const heads = (/** @type {any} */ view) => [...gpui.walk(view)].map((element) => element.props?.id ?? "").filter((id) => id.startsWith("rec-"));
    sharedState.set("agents.busy", []);
    const ended = list.draw(cx);
    // t3's `since` moves with no change of state, which rewrites its stored entry.
    host.agents = [agent("t4", "working", 1), { ...agent("t3", "blocked", 2), since: 7 }, agent("t2", "done", 3), agent("t1", "working", 4), agent("t5", "idle", 5)];
    host.terminals = [...host.agents.map(({ address }) => ({ address, state: "live" })), { address: "t6", parent: "t4", state: "live", status: "blocked" }, { address: "t7", parent: "t2", state: "live", status: "working" }];
    const kids = list.draw(cx);
    expect("An agent whose shell just ended moves to Last hour, not by its older stop, and stays there when its entry is rewritten; a working agent whose sub-agent asks, and a finished one whose sub-agent works, stay in Active now; no section is drawn twice", [sectionOf(ended, "t3"), sectionOf(kids, "t3"), sectionOf(kids, "t4"), sectionOf(kids, "t2"), heads(kids)], ["rec-hour", "rec-hour", "rec-now", "rec-now", ["rec-now", "rec-hour", "rec-today"]]);
    expect("Past Active now, a row shows the time since it was last active, not since its older stop", gpui.text(gpui.byId(ended, "ag-t3")).includes("<1m"), true);

    sharedState.set("agents.sort", "priority");
    expect("By priority, the same row still shows the time in its state", gpui.text(gpui.byId(list.draw(cx), "when-t3")), "2d");
    sharedState.set("agents.sort", "recent");
    list.changed.t5 = { s: "idle", at: noon + 5000 };
    expect("A change stamped ahead of this clock (another machine's) splits no section", heads(list.draw(cx)), ["rec-now", "rec-hour"]);

    // Two agents finish 10 minutes apart while the list is not drawn (the inbox shows) and a third keeps working; it is drawn again 2 hours later.
    host.agents = [agent("t4", "working", 1), agent("t1", "working", 4), agent("t5", "working", 5)];
    host.terminals = host.agents.map(({ address }) => ({ address, state: "live" }));
    list.draw(cx);
    const offScreen = (/** @type {number} */ at, /** @type {string} */ address) => {
      Date.now = () => at;
      host.agents = host.agents.map((a) => (a.address === address ? { ...a, status: "idle" } : a));
      for (const fn of everySecond) fn();
    };
    offScreen(noon + 10 * minute, "t1");
    offScreen(noon + 20 * minute, "t4");
    Date.now = () => noon + 120 * minute;
    const back = list.draw(cx);
    const order = [...gpui.walk(back)].map((element) => element.props?.id ?? "").filter((id) => /^(rec-|ag-t)/.test(id));
    expect("Agents that finished while the list was not drawn keep when they finished, latest first; one in Active now shows the time in its state", [order, gpui.text(gpui.byId(back, "ag-t1")).includes("1h"), gpui.text(gpui.byId(back, "ag-t5")).includes("2h")], [["rec-now", "ag-t5", "rec-today", "ag-t4", "ag-t1"], true, true]);

    // t1's shell ends while the list is not drawn, then Herdr restarts; t4's state changed after its stamp.
    host.agents = [agent("t4", "idle", 1), agent("t1", "idle", 4)];
    host.terminals = host.agents.map(({ address }) => ({ address, state: "live" }));
    sharedState.set("agents.busy", ["t1"]);
    Date.now = () => noon + 130 * minute;
    for (const fn of everySecond) fn();
    sharedState.set("agents.busy", []);
    Date.now = () => noon + 140 * minute;
    for (const fn of everySecond) fn();
    const restarted = new Agents();
    restarted.init(null, gpui.context());
    restarted.changed.t4.at = noon + 145 * minute;
    Date.now = () => noon + 150 * minute;
    const afterRestart = [...gpui.walk(restarted.draw(cx))].map((element) => element.props?.id ?? "").filter((id) => /^(rec-|ag-t)/.test(id));
    expect("When an activity ended is kept across a restart, and a later change of state wins over it", afterRestart, ["rec-hour", "ag-t4", "ag-t1"]);

    // t1's shell ends while Herdr is closed: the stored busy list still names it until the first read of the footers.
    stored.changed = JSON.stringify({ t1: { s: "idle", at: noon - 2 * 1440 * minute } });
    sharedState.set("agents.busy", ["t1"]);
    hooks.hc = () => ({ code: 0, stdout: "", stderr: "" });
    host.agents = [agent("t1", "idle", 4)];
    host.terminals = [{ address: "t1", state: "live" }];
    const reopened = new Agents();
    reopened.init(null, gpui.context());
    reopened.draw(cx);
    const readFooters = async () => {
      /** @type {Promise<void>[]} */
      const reads = [];
      reopened.readBackground(/** @type {any} */ ({ spawn: (/** @type {any} */ job) => reads.push(job(cx)) }));
      await Promise.all(reads);
    };
    await readFooters();
    const afterReopen = heads(reopened.draw(cx));
    // Then a shell starts and ends after the start: that end is still dated.
    hooks.hc = () => ({ code: 0, stdout: `> done\n${"─".repeat(20)}\n⏵⏵ auto mode on · 1 shell\n`, stderr: "" });
    await readFooters();
    reopened.draw(cx);
    hooks.hc = () => ({ code: 0, stdout: "", stderr: "" });
    await readFooters();
    expect("A shell that ended while Herdr was closed is not dated as ending now; one that ends after the start is", [afterReopen, heads(reopened.draw(cx))], [["rec-older"], ["rec-hour"]]);
  },
};

const only = process.argv[2];
if (only) {
  await CASES[only]();
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exit(1);
  }
  process.exit(0);
}

const failed = [];
for (const name of Object.keys(CASES)) {
  const reply = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name], { encoding: "utf8" });
  if (reply.status !== 0) failed.push(`${name}:\n${reply.stderr || reply.stdout}`);
}

if (failed.length) {
  console.error(`mods: ${failed.length} case(s) failed\n${failed.join("\n")}`);
  process.exit(1);
}

console.log(`mods: ${Object.keys(CASES).length} cases pass`);
