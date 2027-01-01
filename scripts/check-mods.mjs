// Fails when a dialog, a menu, the new tab menu, a pane header, a button of the two bars, privacy mode, the finish alerts or the
//  chat lookup stops doing what a review once found broken by hand: each case loads the mods in its own Node
//  process, so the module state one case leaves (the settings read, the folders copy, the finish list) never
//  decides the next. `node scripts/check-mods.mjs <case>` runs one case against the copies of `providers/` that
//  `just _providers` makes.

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
  const { dialog, cx } = await settingsDialog(how === "broken" ? "{ oops" : { version: 2, mine: { fresh: ["mine"] } });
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
    expect("Open the folder writes an empty agents.json and opens its folder", [files.get(CUSTOM), ran.at(-1), dialog.customText], ['{\n  "version": 2\n}\n', ["xdg-open", `${HOME}/.config/herdr-kai`], '{\n  "version": 2\n}\n']);

    dialog.edit(null, cx);
    dialog.name.set_value("my-agent");
    dialog.inputs.fresh.set_value("my-agent --fast");
    dialog.saveEdit(cx);
    await cx.settle();
    expect("An agent added after Open the folder is saved", [json(CUSTOM), dialog.problem, dialog.editing], [{ version: 2, "my-agent": { fresh: ["my-agent", "--fast"] } }, null, null]);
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
    expect("An agent added after a double Open the folder is saved", [json(CUSTOM), dialog.problem], [{ version: 2, x: { fresh: ["x"] } }, null]);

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

  async "pane-head"() {
    const { default: PaneHead } = await import("../mods/pane-head/main.js");
    const pane = { pane: "p2", terminal: "t2", tab: "b", title: "pi", name: null, cwd: `${HOME}/project`, program: { key: "pi", name: "Pi", agent: true }, status: "working", focused: true, zoomed: false };
    host.panes = [pane];
    host.terminals = [{ address: "t2", labels: {} }];
    host.layout = { id: "root", children: [{ id: "sidebar-lists", active: "lists" }] };
    host.props = { pane: "p2" };
    const head = new PaneHead();
    head.init();
    head.hovered = true;
    for (const id of ["pane-head-p2", "ph-r-p2", "ph-d-p2", "ph-z-p2", "ph-x-p2"]) click(head.render(), id);
    expect("Focus, both splits, zoom and close each target their own pane", actions.splice(0), [
      ["pane.focus", { pane: "p2" }],
      ["pane.split", { direction: "right", pane: "p2" }],
      ["pane.split", { direction: "down", pane: "p2" }],
      ["pane.zoom", { pane: "p2" }],
      ["pane.close", { pane: "p2" }],
    ]);
    expect("The folder reads from home", gpui.text(head.render()).includes("~/project"), true);
    const bounds = { x: 0, y: 0, width: 400, height: 28 };
    gpui.byId(head.render(), "pane-head-p2").handlers.on_window_mouse_move({ local_position: { x: 20, y: 10 }, bounds }, gpui.context());
    const held = head.hovered;
    gpui.byId(head.render(), "pane-head-p2").handlers.on_window_mouse_move({ local_position: { x: 20, y: 40 }, bounds }, gpui.context());
    expect("A hovered pane header lets go when the pointer moves outside it, as when it left the window from it", [held, head.hovered], [true, false]);

    pane.status = "done";
    head.hovered = false;
    const dot = () => [...gpui.walk(head.render())].some((el) => el.props?.bg === t.done);
    host.terminals[0].labels.settled = "1:1";
    const underLists = dot();
    host.layout.children[0].active = "inbox";
    expect("A settled agent's done dot goes only while the inbox shows", [underLists, dot()], [true, false]);

    pane.status = "blocked";
    expect("An agent that needs you shows its mark", [...gpui.walk(head.render())].some((el) => el.props?.text_color === t.blocked), true);

    host.props = { pane: "missing" };
    expect("A pane that is gone draws nothing", gpui.byId(head.render(), "pane-head-p2"), null);
  },

  async "tab-bar"() {
    const { default: TabBar } = await import("../mods/tab-bar/main.js");
    host.spaces = [{ id: "s1", name: "web", active: true, tabs: [{ id: "a", active: true }, { id: "b" }] }];
    host.panes = [];
    host.agents = [{ address: "t1", tab: "a", status: "done" }, { address: "t2", tab: "b", status: "done" }];
    host.terminals = [{ address: "t1", labels: { settled: "1:1" } }, { address: "t2", labels: {} }];
    host.layout = { id: "root", children: [{ id: "sidebar-lists", active: "inbox" }] };
    const bar = new TabBar();
    bar.init({}, { spawn() {} });
    /** @param {string} id */
    const dot = (id) => [...gpui.walk(gpui.byId(bar.render(), id))].some((el) => el.props?.bg === t.done);
    expect("With the inbox showing, a settled agent's tab drops its done dot and the others keep theirs", [dot("tab-a"), dot("tab-b")], [false, true]);
  },

  async "sidebar-head-buttons"() {
    const { default: SidebarHead } = await import("../mods/sidebar-head/main.js");
    host.layout = { id: "root", children: [{ id: "sidebar-lists", active: "lists" }] };
    const head = new SidebarHead();
    head.init({}, gpui.context());
    click(head.render(), "sidebar-mode");
    host.layout.children[0].active = "inbox";
    click(head.render(), "sidebar-mode");
    click(head.render(), "sidebar-toggle");
    host.commands.push("sidebar");
    await tick();
    expect("The mode button shows the inbox, then the lists again, the toggle hides the sidebar, and the sidebar key switches", actions.splice(0), [
      ["layout.select", { stack: "sidebar-lists", child: "inbox" }],
      ["layout.select", { stack: "sidebar-lists", child: "lists" }],
      ["layout.toggle", { id: "sidebar" }],
      ["layout.select", { stack: "sidebar-lists", child: "lists" }],
    ]);
  },

  async "tab-bar-buttons"() {
    const { default: TabBar } = await import("../mods/tab-bar/main.js");
    host.spaces = [{ id: "s1", name: "web", active: true, tabs: [{ id: "a", active: true }, { id: "b" }, { id: "c" }] }];
    host.panes = [];
    host.agents = [];
    host.terminals = [];
    host.window = { buttons: true };
    host.layout = { id: "root", children: [{ id: "sidebar", hidden: true }, { id: "view", active: "main" }] };
    const bar = new TabBar();
    bar.init({}, gpui.context());
    const cx = gpui.context();
    /**
     * @param {string} id
     * @param {string} name
     * @param {Record<string, unknown>} [event]
     */
    const fire = (id, name, event = {}) => gpui.byId(bar.render(), id).handlers[name]({ click_count: 1, modifiers: {}, ...event }, cx);
    fire("tab-b", "on_mouse_down:left");
    fire("tab-b", "on_mouse_up:left");
    fire("tab-a", "on_mouse_down:left");
    fire("tab-c", "on_mouse_up:left");
    fire("tab-b", "on_mouse_down:left", { click_count: 2 });
    fire("tab-b", "on_mouse_up:left");
    for (const id of ["close-a", "view-toggle", "tab-new", "sidebar-toggle", "minimize", "maximize", "close-window"]) click(bar.render(), id, cx);
    const strip = bar.render();
    strip.handlers.on_scroll_wheel({ delta: { y: 3 } }, cx);
    strip.handlers.on_scroll_wheel({ delta: { y: -3 } }, cx);
    expect("A tab is selected, dragged to a new place and renamed, and every button runs its own command", actions.splice(0), [
      ["tab.select", { id: "b" }],
      ["tab.move", { id: "a", index: 3 }],
      ["tab.rename", { id: "b" }],
      ["tab.select", { id: "b" }],
      ["tab.close", { id: "a" }],
      ["layout.select", { stack: "view", child: "agent" }],
      ["tab.new", undefined],
      ["layout.toggle", { id: "sidebar" }],
      ["window.minimize", undefined],
      ["window.maximize", undefined],
      ["window.close", undefined],
      ["tab.prev", undefined],
      ["tab.next", undefined],
    ]);
    fire("tab-c", "on_mouse_down:right");
    expect("A right click on a tab opens its menu", opened.splice(0), [{ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: "c", space: "s1" } } }]);

    fire("tab-a", "on_mouse_down:left");
    bar.render().handlers["on_mouse_up:left"]({}, cx);
    fire("tab-c", "on_mouse_up:left");
    bar.render().handlers.on_scroll_wheel({ delta: { y: 0.5 } }, cx);
    host.layout.children[1].active = "agent";
    bar.render().handlers.on_scroll_wheel({ delta: { y: 3 } }, cx);
    bar.render().handlers.on_scroll_wheel({ delta: { y: -3 } }, cx);
    host.commands.push("view");
    await tick();
    expect("A press let go off the tabs moves nothing, a nudge of the wheel does nothing, the wheel steps agents in the agent view, and the view key switches", actions.splice(0), [
      ["tab.select", { id: "c" }],
      ["agent.prev", undefined],
      ["agent.next", undefined],
      ["layout.select", { stack: "view", child: "main" }],
    ]);
  },

  async "new-tab"() {
    const { default: NewTab } = await import("../mods/new-tab/main.js");
    host.spaces = [
      { id: "s1", name: "web", folder: "/w/web", machine: null, active: false, tabs: [] },
      { id: "s2", name: "api", folder: "/w/api", machine: null, active: true, tabs: [] },
    ];
    host.props = { overlay: "ov" };
    host.layout = { id: "root", children: [{ id: "view", active: "agent" }] };
    const menu = new NewTab();
    menu.init();
    const cx = gpui.context();
    herdr.sharedState.set("space.colors", { s1: "ansi3" });
    /** @param {string} id */
    const fills = (id) => [...gpui.walk(gpui.byId(menu.render(), id))].map((el) => el.props?.bg).filter(Boolean);
    expect("Each space's avatar takes its own colour, the default where it has none", [fills("space-s1").includes("#e3814f"), fills("space-s2").includes("#22a99a")], [true, true]);
    herdr.sharedState.delete("space.colors");
    expect("The shown space comes first, then New space, then the rest", gpui.text(menu.render()).split(" | ").filter((s) => ["api", "web", "New space"].includes(s)), ["api", "New space", "web"]);
    host.keys = [{ section: "layout:herdr-kai", keys: "ctrl-alt-n", action: "space.new" }, { section: "global", keys: "ctrl-shift-n", action: "space.new" }];
    const newKey = gpui.text(gpui.byId(menu.render(), "space-new"));
    host.keys = [];
    expect("New space shows the key the global section binds to space.new", newKey.includes("Ctrl+Shift+N") && !newKey.includes("Alt"), true);

    click(menu.render(), "space-s1");
    expect("A space picked closes the menu, leaves the agent view and opens a tab there", [closed.splice(0), actions.splice(0)],
      [["ov"], [["layout.select", { stack: "view", child: "main" }], ["tab.new", { space: "s1" }]]]);

    host.layout = {};
    menu.input.type("new", cx);
    menu.input.emit("submit", cx);
    expect("Typing filters the rows, and Enter takes the first left", actions.splice(0), [["space.new", undefined]]);

    menu.input.type("", cx);
    menu.render().handlers.on_key_down({ key: "2", modifiers: { platform: true } }, cx);
    expect("⌘2 takes the second space, New space aside", actions.splice(0), [["tab.new", { space: "s1" }]]);

    menu.render().handlers.on_key_down({ key: "up", modifiers: {} }, cx);
    menu.input.emit("submit", cx);
    expect("Up from the top wraps to the last row", actions.splice(0), [["tab.new", { space: "s1" }]]);

    host.spaces = Array.from({ length: 10 }, (_, i) => ({ id: `n${i + 1}`, name: `space ${i + 1}`, folder: "/w", machine: null, active: false, tabs: [] }));
    const marks = gpui.text(menu.render()).split(" | ").filter((s) => s.startsWith("⌘"));
    expect("The first nine spaces show ⌘1 to ⌘9, the tenth none", [marks.length, marks.at(-1)], [9, "⌘9"]);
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

    sharedState.set("space-folders", { "": { version: 4, list: [{ id: "f1", name: "work" }], folder_by_space: {} } });
    const menu = archiveMenuView(t, { folder: "f1", machine: null, overlay: "o" });
    expect("The archive menu names the dialog Mod settings", gpui.text(menu), "Restoring in this folder | As in Mod settings: resume the chat | ✓ | Resume the chat |  | Start a new chat | ");
  },

  async "destroy"() {
    const { folderMenuView, archivedMenuView } = await import(FOLDERS + "menus.js");
    const store = await import(FOLDERS + "store.js");
    const archive = [{ id: "a1", label: "api", folder: "f1", archived_at: 1, tabs: [{ name: null, cwd: "/w", agent: "claude", session: "s1" }, { name: null, cwd: "/w", agent: "claude", session: "s2" }] }];
    sharedState.set("space-folders", { [store.key(null)]: { version: 4, list: [{ id: "f1", name: "work" }], folder_by_space: {}, archive } });

    const folderItem = click(folderMenuView(t, { id: "f1", machine: null, overlay: "o" }), "folder-delete");
    expect("Delete folder is red and asks", [folderItem.props.text_color, opened.at(-1)?.props], ["theme.ansi1", { deleteFolder: "f1", machine: null }]);

    const archivedItem = click(archivedMenuView(t, { id: "a1", machine: null, overlay: "o" }), "archived-delete");
    await tick();
    expect("An archived space's Delete is red, asks and keeps the entry", [archivedItem.props.text_color, opened.length, store.folders(null).archive], ["theme.ansi1", 2, archive]);

    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] }, claude: { fresh: ["claude", "--model", "opus", "--verbose"] } });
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
      true, { version: 2, mine: { fresh: ["mine"] }, claude: { fresh: ["claude", "--model", "opus", "--verbose"] } },
      ['Put "claude" back to stock?', "Your own commands, names and lookup for it go from ~/.config/herdr-kai/agents.json, and Restore runs the built-in ones again."],
    ]);

    click(ask, "agent-delete-confirm", cx);
    await cx.settle();
    expect("Back to stock confirmed drops the user's entry", json(CUSTOM), { version: 2, mine: { fresh: ["mine"] } });
  },

  async "archived-delete"() {
    const store = await import(FOLDERS + "store.js");
    const archive = [{ id: "a1", name: null, label: "api", folder: null, archived_at: 1, tabs: [{ name: null, cwd: "/w", live: "/w", agent: "claude", session: "s1" }, { name: null, cwd: "/w", live: "/w", agent: null, session: null }] }];
    const data = { list: [], folder_by_space: {}, archive, colors: {}, version: 4 };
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
    store.folders(null).archive.push({ id: "a2", name: "web", label: "web", folder: null, archived_at: 1, tabs: [archive[0].tabs[1]] });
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
    Object.assign(list, { background: {}, workflows: {}, agentless: {}, ran: new Set() });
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
    files.set(CUSTOM, JSON.stringify({ version: 2 }));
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
    files.set(CUSTOM, JSON.stringify({ version: 2, handmade: { fresh: ["handmade"] } }));
    await handoff.readSettings();
    for (const { fn } of every) fn(cx);
    await cx.settle();
    expect("Mod settings shows hand edits of both files, and keeps a field the person typed in", [every.map((timer) => timer.ms), dialog.numbers.finish_wait.value(), dialog.numbers.recovery_wait.value(), dialog.agents().map((/** @type {any} */ row) => row.id)], [[3000, 5000], "10", "45", ["handmade", "claude"]]);
  },

  async "settings-update"() {
    const { STATE, announceInstalled, checkUpdate } = await import(FOLDERS + "update.js");
    const { VERSION } = await import(FOLDERS + "version.js");
    const { dialog, cx } = await settingsDialog();
    expect("The version block shows only in the Updates section", Boolean(gpui.byId(dialog.view(t), "settings-version")), false);
    dialog.section = "Updates";
    sharedState.set("folders.update", { latest: VERSION, url: "https://example.com/release" });
    announceInstalled();
    const installed = [sharedState.get("folders.update"), Boolean(gpui.byId(dialog.view(t), "settings-update"))];
    sharedState.set("folders.update", { latest: "99.0.0", url: "https://example.com/release" });
    announceInstalled();
    expect("A start drops a stored release no newer than the installed one, as after an update by hand, and keeps a newer one",
      [installed, sharedState.get("folders.update")?.latest], [[null, false], "99.0.0"]);
    sharedState.delete("folders.update");
    /** @type {any} */
    let reply = null;
    let fetches = 0;
    globalThis.fetch = async () => { fetches++; return /** @type {Response} */ (/** @type {unknown} */ (reply)); };
    const statusEl = () => gpui.byId(dialog.view(t), "settings-version-status");
    const status = () => gpui.text(statusEl());
    const red = () => statusEl().props.text_color === t.ansi1;
    const updateShown = () => Boolean(gpui.byId(dialog.view(t), "settings-update"));
    /** @param {any} answer */
    const checkWith = async (answer) => {
      reply = answer;
      click(dialog.view(t), "settings-check-now", cx);
      await cx.settle();
      return [status(), updateShown(), red()];
    };
    const release = (/** @type {string} */ tag) => ({ ok: true, status: 200, json: async () => ({ tag_name: tag, html_url: "https://example.com/release" }) });
    const before = [status(), updateShown(), red()];
    sharedState.set(STATE, { notified: 7 });
    const newer = await checkWith(release("v99.0.0"));
    const quiet = [notified.length, sharedState.get(STATE).notified];
    click(dialog.view(t), "settings-update", cx);
    const handed = [closed.at(-1), opened.at(-1)?.props];
    const stillOut = await checkWith({ ok: false, status: 503 });
    sharedState.delete("folders.update");
    const failed = await checkWith({ ok: false, status: 503 });
    const noTag = await checkWith({ ok: true, status: 200, json: async () => ({ tag_name: 5 }) });
    const current = await checkWith(release("v0.0.1"));
    expect("Updates in Mod settings checks at once and quietly, names what it found, and hands a newer release to the update dialog",
      [before, newer, quiet, handed, stillOut, failed, noTag, current],
      [["Not checked yet.", false, false], ["99.0.0 is out. Checked just now.", true, false], [0, 7], ["ov", { update: true }],
        ["99.0.0 is out. The last check, just now, failed: GitHub did not answer (503).", true, true],
        ["The last check, just now, failed: GitHub did not answer (503).", false, true],
        ["The last check, just now, failed: GitHub named no release.", false, true], ["Up to date. Checked just now.", false, false]]);

    sharedState.set("folders.update", { latest: "99.0.0", url: "https://example.com/release" });
    fetches = 0;
    /** @type {(value: any) => void} */
    let answer = () => {};
    globalThis.fetch = () => { fetches++; return new Promise((resolve) => { answer = resolve; }); };
    const drawn = cx.notified;
    click(dialog.view(t), "settings-check-now", cx);
    const drawnAtOnce = cx.notified - drawn;
    await new Promise((resolve) => setTimeout(resolve, 0));
    click(dialog.view(t), "settings-check-now", cx);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const busy = [status(), updateShown(), gpui.byId(dialog.view(t), "settings-check-now").props.opacity, fetches];
    const drawnBeforeEnd = cx.notified;
    const startedAt = sharedState.get(STATE).running;
    await new Promise((resolve) => setTimeout(resolve, 5));
    answer(release("v0.0.1"));
    await cx.settle();
    expect("A check is stamped with the time it started, so the update_check interval does not slip by the request's length",
      sharedState.get(STATE).checked, startedAt);
    expect("While a check runs, Check now is dimmed and does nothing, and Update to waits; the block redraws as it starts and as it ends",
      [...busy, drawnAtOnce, cx.notified - drawnBeforeEnd], ["Checking GitHub…", false, 0.5, 1, 1, 1]);

    const lastReal = sharedState.get(STATE);
    sharedState.set(STATE, { checked: Date.now() - 180 * 60000, failed: null });
    globalThis.fetch = () => new Promise(() => {});
    click(dialog.view(t), "settings-check-now", cx);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const cutShort = [sharedState.get(STATE).checked < Date.now() - 170 * 60000];
    sharedState.set(STATE, { ...sharedState.get(STATE), running: Date.now() - 2 * 60000 });
    cutShort.push(status());
    cx.tasks.length = 0;
    sharedState.set(STATE, lastReal);
    expect("A check a reload cut short keeps the time and answer of the last check that ended", cutShort, [true, "Up to date. Checked 3 h ago."]);

    fetches = 0;
    sharedState.set(STATE, { ...sharedState.get(STATE), running: Date.now(), notified: Date.now() });
    const elsewhere = [status(), updateShown()];
    click(dialog.view(t), "settings-check-now", cx);
    await cx.settle();
    await checkUpdate({ now: true });
    const elsewhereFetches = fetches, toastsAgain = sharedState.get(STATE).notified === 0;
    sharedState.set(STATE, { ...sharedState.get(STATE), running: Date.now() - 2 * 60000 });
    expect("A check started elsewhere shows as running, and neither Check now nor another check starts beside it, though the command lets it toast again; a mark a reload left behind does not",
      [elsewhere, elsewhereFetches, toastsAgain, status()], [["Checking GitHub…", false], 0, true, "Up to date. Checked just now."]);

    sharedState.delete("folders.update");
    const ago = (/** @type {number} */ minutes) => { sharedState.set(STATE, { checked: Date.now() - minutes * 60000, failed: null }); return status(); };
    expect("The age of the last check reads in minutes, hours and days", [ago(5), ago(180), ago(1440), ago(3 * 1440)],
      ["Up to date. Checked 5 min ago.", "Up to date. Checked 3 h ago.", "Up to date. Checked 1 day ago.", "Up to date. Checked 3 days ago."]);

    globalThis.fetch = async () => /** @type {Response} */ (/** @type {unknown} */ ({ ok: true, status: 200 }));
    click(dialog.view(t), "settings-check-now", cx);
    const thrown = await cx.settle().then(() => "no throw", () => "threw");
    expect("A check that throws still ends the Checking state", [thrown, status().startsWith("Checking")], ["threw", false]);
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
    expect("An empty agents.json takes an agent", [json(CUSTOM), dialog.problem], [{ other: { fresh: ["other"] }, version: 2 }, null]);
  },

  async "agent-keys"() {
    const store = await import(FOLDERS + "store.js");
    const { DeleteDialog } = await import(FOLDERS + "dialogs.js");
    sharedState.set("space-folders", { [store.key(null)]: { version: 4, list: [{ id: "f1", name: "work" }], folder_by_space: {}, archive: [] } });
    const folderAsk = new DeleteDialog({ folder: "f1", archived: null, machine: null, overlay: "fq" }).view(t);
    expect("The folder question says where its spaces go", gpui.text(folderAsk), 'Delete the folder "work"? | Its spaces go where the other folders\' rules put them, and its archived spaces stay, in no folder. | Keep the folder | Delete folder');
    press(folderAsk, "escape");
    expect("Escape closes the folder question", closed, ["fq"]);

    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] } });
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
    expect("Save clicked twice writes the agent once", [json(CUSTOM), dialog.editing, dialog.problem], [{ version: 2, mine: { fresh: ["mine"] }, other: { fresh: ["other", "--x"] } }, null, null]);
  },

  async "agent-ask-setting"() {
    files.set(SETTINGS, JSON.stringify({ version: 2, folder_delete: "now" }));
    const { readSettings } = await import(FOLDERS + "handoff.js");
    await readSettings();
    const { folderMenuView } = await import(FOLDERS + "menus.js");
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.menuFor = "mine";
    const item = gpui.byId(dialog.view(t), "agent-menu-delete");
    const folderLabel = gpui.text(gpui.byId(folderMenuView(t, { id: "f1", machine: null, overlay: "o" }), "folder-delete"));
    expect("folder_delete now drops the question mark of both Deletes", [folderLabel, gpui.text(item)], ["Delete folder", "Delete"]);

    item.handlers.on_click({}, cx);
    await cx.settle();
    expect("folder_delete now deletes an agent at once", [dialog.view(t).props.id, json(CUSTOM)], ["settings", { version: 2 }]);

    dialog.showNotInstalled = true;
    dialog.menuFor = "claude";
    gpui.byId(dialog.view(t), "agent-menu-hide").handlers.on_click({}, cx);
    await cx.settle();
    await cx.settle();
    expect("folder_delete now deletes a stock agent at once", [dialog.view(t).props.id, json(CUSTOM)], ["settings", { version: 2, claude: null }]);

    const store = await import(FOLDERS + "store.js");
    const data = { list: [], folder_by_space: {}, archive: [{ id: "a1", name: null, label: "api", folder: null, archived_at: 1, tabs: [] }], colors: {}, version: 4 };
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
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    await dialog.openFolder(cx);
    await cx.settle();
    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"] }, handmade: { fresh: ["handmade"] } }));
    shift += 6000;
    dialog.view(t);
    await cx.settle();
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --fast");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("A Save after a hand edit keeps the edit", [dialog.problem, json(CUSTOM)], [null, { version: 2, mine: { fresh: ["mine", "--fast"] }, handmade: { fresh: ["handmade"] } }]);
  },

  async "save-then-delete"() {
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] }, gone: { fresh: ["gone"] } });
    dialog.section = "Agent commands";
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --x");
    click(dialog.view(t), "agent-save", cx);
    dialog.askDelete("gone", cx);
    click(dialog.view(t), "agent-delete-confirm", cx);
    await cx.settle();
    expect("A delete confirmed while a Save writes is done too", [json(CUSTOM), dialog.problem, dialog.view(t).props.id], [{ version: 2, mine: { fresh: ["mine", "--x"] } }, null, "settings"]);
  },

  async "edit-stale-own"() {
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.edit("mine", cx);
    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"], find: { run: "ls ~/.mine", session: "id" } } }));
    dialog.inputs.fresh.set_value("mine --fast");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("A Save keeps a find added by hand meanwhile", [dialog.problem, json(CUSTOM)], [null, { version: 2, mine: { find: { run: "ls ~/.mine", session: "id" }, fresh: ["mine", "--fast"] } }]);
  },

  async "add-same-name"() {
    const { dialog, cx } = await settingsDialog({ version: 2 });
    dialog.section = "Agent commands";
    dialog.edit(null, cx);
    const hand = { version: 2, mine: { fresh: ["mine", "--hand"], find: { run: "ls ~/.mine", session: "id" } } };
    files.set(CUSTOM, JSON.stringify(hand));
    dialog.name.set_value("mine");
    dialog.inputs.fresh.set_value("mine");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("A new agent named as one added by hand is refused", [dialog.problem, json(CUSTOM)], ["mine is already in the list; pick it there.", hand]);
  },

  async "double-save-new"() {
    for (const alias of [false, true]) {
      const { dialog, cx } = await settingsDialog({ version: 2 });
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
      expect(`Save clicked twice on a new ${alias ? "alias" : "agent"}`, [dialog.problem, dialog.editing, json(CUSTOM)], [null, null, { version: 2, mine }]);
    }
  },

  async "broken-find"() {
    const broken = { version: 2, mine: { fresh: ["mine"], find: { run: "ls ~/.mine" } } };
    for (const when of ["before", "while"]) {
      const { dialog, cx } = await settingsDialog(when === "before" ? broken : { version: 2, mine: { fresh: ["mine"] } });
      dialog.section = "Agent commands";
      dialog.edit("mine", cx);
      files.set(CUSTOM, JSON.stringify(broken));
      dialog.inputs.fresh.set_value("mine --fast");
      click(dialog.view(t), "agent-save", cx);
      await cx.settle();
      expect(`A find broken by hand ${when} the form opened is named, and nothing saved`, [dialog.problem, json(CUSTOM)], ["The lookup (find) stored for mine in agents.json is not valid; type a new one in Lookup script and Lookup fields.", broken]);
    }
  },

  async "version-name"() {
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.edit(null, cx);
    dialog.name.set_value("version");
    dialog.inputs.fresh.set_value("version");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("An agent named version is refused and the file kept", [dialog.problem, json(CUSTOM)], ["version is the file's own key; pick another name.", { version: 2, mine: { fresh: ["mine"] } }]);

    files.delete(CUSTOM);
    dialog.saveEdit(cx);
    await cx.settle();
    expect("An agent named version with no agents.json yet is refused, not lost", [dialog.problem, files.get(CUSTOM) ?? null], ["version is the file's own key; pick another name.", null]);
  },

  async "deleted-stock-agent"() {
    const { dialog, cx } = await settingsDialog({ version: 2, claude: null });
    dialog.section = "Agent commands";
    const list = dialog.view(t);
    const row = gpui.byId(list, "agent-claude");
    dialog.askDelete("claude", cx);
    expect("A deleted stock agent shows tagged, and Back to stock says what it brings back", [row && gpui.text(row), row?.props.tooltip, gpui.text(dialog.view(t))], ["claude | Deleted", "Not used by Restore", 'Put "claude" back to stock? | It goes back among the built-in agents, and Restore runs its built-in commands again. | Keep it deleted | Back to stock']);
  },

  async "section-problem"() {
    const { dialog, cx } = await settingsDialog({ version: 2 });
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
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] } });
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
    const { dialog, cx } = await settingsDialog({ version: 2 });
    dialog.section = "Agent commands";
    dialog.edit(null, cx);
    dialog.name.set_value("mine");
    dialog.inputs.fresh.set_value("mine");
    press(dialog.view(t), "enter", cx);
    await cx.settle();
    const saved = json(CUSTOM);
    dialog.edit("mine", cx);
    press(dialog.view(t), "escape", cx);
    expect("Enter saves the agent form and Escape leaves it", [saved, dialog.editing, closed], [{ version: 2, mine: { fresh: ["mine"] } }, null, []]);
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
    const { dialog } = await settingsDialog({ version: 2, claude: { fresh: ["claude", "--x"] } });
    dialog.section = "Agent commands";
    const row = gpui.byId(dialog.view(t), "agent-claude");
    expect("An installed agent you changed is tagged installed", gpui.text(row), "claude | installed | Changed");
  },

  async "saved-folds"() {
    /** @type {Map<string, string>} */
    const stored = new Map();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (/** @type {string} */ key) => stored.get(key) ?? null, setItem: (/** @type {string} */ key, /** @type {string} */ value) => stored.set(key, value) } });
    const store = await import(FOLDERS + "store.js");
    sharedState.set("space-folders", { [store.key(null)]: { version: 4, list: [], folder_by_space: {}, archive: [{ id: "a1", name: null, label: "api", folder: null, archived_at: 1, tabs: [] }] } });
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
    const { dialog } = await settingsDialog('{ "version": 2, "mine": { "fresh": ["mine"] }, }');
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
    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"], continue: ["mine", "-c"], env: ["MINE_HOME"] } }));
    const asks = hooks.exec;
    hooks.exec = (command, args) => (command === "sh" && args[1].startsWith("pid=$1") ? { code: 0, stdout: "6\n-\nMINE_HOME=/m c\n", stderr: "" } : command === "sh" && args[1].includes("SHELL") ? { code: 0, stdout: "bash", stderr: "" } : asks?.(command, args) ?? null);
    hooks.hc = () => ({ code: 0, stdout: JSON.stringify({ pid: 5, foreground: { pid: 6, name: "mine", argv: ["mine"], cwd: "/w" }, cwd: "/w", title: "x", status: { app: "mine" } }), stderr: "" });
    const found = await agentSession(null, "t1");
    const entry = { id: "a1", name: null, label: "s", folder: null, archived_at: 0, restore: null, color: null, pin: null, tabs: [{ name: null, cwd: "/w", live: "/w", agent: "mine", session: null, env: found?.env }] };
    await restore(null, entry, "resume");
    expect("An agent with env and no find has its values read, and Restore continues its chat with them", [found?.env, /** @type {any} */ (actions.at(-1)?.[1])?.argv], [{ MINE_HOME: "/m c" }, ["eval", "MINE_HOME='/m c' mine -c"]]);
  },

  async "restore-env"() {
    const { restore } = await import(FOLDERS + "restore.js");
    // A key that is none of the agent's `env` names, as a hand edit could add, is never run.
    const env = { CLAUDE_CONFIG_DIR: "/home/u/.claude c", "X=1; touch RAN; Y": "v" };
    const entry = { id: "a1", name: null, label: "s", folder: null, archived_at: 0, restore: null, color: null, pin: null, tabs: [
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
      await restore(null, { id: "a1", name: null, label: "s", folder: null, archived_at: 0, tabs: [{ name: null, cwd: "/w", live: "/w", agent: "claude", session: "chat-1", env }] }, "resume");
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
    const data = { list: [], folder_by_space: {}, archive: [], colors: {}, version: 4 };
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
    const finding = (/** @type {unknown} */ prefix) => valid({ fresh: ["a"], find: { run: "a list", session: "id", title_prefix: prefix } });
    expect("A find's title_prefix is a string", [finding("T | "), finding(3)], [true, false]);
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
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] } });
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
    expect("Delete from the agent form, confirmed, goes back to the list, which no longer shows it", [dialog.view(t).props.id, json(CUSTOM), dialog.agents().some((/** @type {any} */ agent) => agent.id === "mine")], ["settings", { version: 2 }, false]);
  },

  async "agent-names"() {
    const { dialog, cx } = await settingsDialog({ version: 2 });
    await stock({ claude: { match: ["claude-code"], fresh: ["claude"], env: ["CLAUDE_CONFIG_DIR"], find: { run: ["cat a", "cat b"], session: "sessionId", folder: "cwd" } } });
    dialog.load(cx);
    await cx.settle();
    dialog.section = "Agent commands";
    dialog.edit("claude", cx);
    const form = dialog.view(t);
    const shown = [dialog.inputs.match.value(), dialog.inputs.env.value(), dialog.script.value(), JSON.parse(dialog.lookupFields.value())];
    expect("The agent form shows the other names, the account variables and the lookup", [shown, Boolean(gpui.byId(form, "agent-script")), Boolean(gpui.byId(form, "agent-fields"))],
      [["claude-code", "CLAUDE_CONFIG_DIR", "cat a\ncat b", { session: "sessionId", folder: "cwd" }], true, true]);

    click(form, "agent-save", cx);
    await cx.settle();
    expect("A stock agent saved untouched writes nothing", [dialog.problem, json(CUSTOM)], [null, { version: 2 }]);

    dialog.edit("claude", cx);
    dialog.inputs.env.set_value("1BAD");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("A word that is no variable name is refused, and nothing saved", [dialog.problem, json(CUSTOM)], ["1BAD is not a variable name: letters, digits and underscores, not starting with a digit.", { version: 2 }]);

    dialog.inputs.match.set_value("claude-code cc");
    dialog.inputs.env.set_value("");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("Other names are stored as typed, and emptied account variables as null over the stock ones", [dialog.problem, json(CUSTOM)], [null, { version: 2, claude: { match: ["claude-code", "cc"], env: null } }]);
  },

  async "agent-lookup"() {
    const { dialog, cx } = await settingsDialog({ version: 2 });
    await stock({ claude: { fresh: ["claude"], find: { run: ["cat a", "cat b"], session: "sessionId", folder: "cwd" } } });
    dialog.load(cx);
    await cx.settle();
    dialog.section = "Agent commands";
    /** @param {string} script @param {string} fields */
    const save = async (script, fields) => {
      dialog.edit("claude", cx);
      dialog.script.set_value(script);
      dialog.lookupFields.set_value(fields);
      click(dialog.view(t), "agent-save", cx);
      await cx.settle();
      return [dialog.problem, json(CUSTOM)];
    };
    const nothing = { version: 2 };
    expect("Lookup fields as they opened, spaced another way, write nothing, the stock script of several lines included", await save("cat a\ncat b", '{"session":"sessionId","folder":"cwd"}'), [null, { version: 2 }]);
    expect("An empty session is refused", await save("cat a", '{ "session": "" }'), ['Lookup fields need "session", the field holding the chat\'s id; it is empty.', { version: 2 }]);
    expect("A misspelt lookup key is refused, naming it", await save("cat a", '{ "session": "id", "titel": "x" }'), ["titel is not a lookup field; they are session, folder, title, title_prefix, pick, where.", { version: 2 }]);
    expect("A null in where is refused", await save("cat a", '{ "session": "id", "where": { "kind": null } }'), ['A value in "where" is null, which would match every chat; give the value to match.', { version: 2 }]);
    const [notJson, kept] = await save("cat a", "{ session");
    expect("Lookup fields that are not JSON are refused, with the parser's reason", [String(notJson).startsWith("Lookup fields are not JSON: "), kept], [true, nothing]);
    expect("Lookup fields that are no object are refused", await save("cat a", "[1]"), ['Lookup fields are one JSON object, like { "session": "id" }.', nothing]);
    expect("A run in the lookup fields is refused", await save("cat a", '{ "run": "x", "session": "id" }'), ["The script goes in Lookup script, not in Lookup fields.", nothing]);
    expect("Lookup fields with no script are refused", await save("", '{ "session": "id" }'), ["Lookup fields need a lookup script that prints the chats.", nothing]);
    expect("A lookup with no session is refused", await save("cat a", '{ "folder": "cwd" }'), ['Lookup fields need "session", the field holding the chat\'s id; "folder", "title" and "title_prefix" are text, "pick" is "title" with a "title", and "where" is an object.', nothing]);
    expect("A changed lookup of a stock agent stores only what differs, and null for a field taken out", await save("cat c", '{ "session": "sessionId" }'), [null, { version: 2, claude: { find: { run: "cat c", folder: null } } }]);
    expect("An emptied lookup of a stock agent is stored as null", await save("", ""), [null, { version: 2, claude: { find: null } }]);

    dialog.edit(null, cx);
    dialog.name.set_value("mine");
    dialog.inputs.fresh.set_value("mine");
    dialog.script.set_value("cat x\ncat y");
    dialog.lookupFields.set_value('{ "session": "id" }');
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("A new agent stores its whole lookup", [dialog.problem, json(CUSTOM).mine], [null, { fresh: ["mine"], find: { run: "cat x\ncat y", session: "id" } }]);
  },

  async "alias-lookup"() {
    const { dialog, cx } = await settingsDialog({ version: 2, cw: { type: "claude" }, cv: { type: "claude", find: { run: "cat b", session: "id" } } });
    const { agentTable, rereadAgents } = await import(FOLDERS + "agents.js");
    await stock({
      claude: { fresh: ["claude"], env: ["CLAUDE_CONFIG_DIR"], find: { run: "cat a", session: "sessionId", folder: "cwd" } },
      codex: { fresh: ["codex"], env: ["CODEX_HOME"] },
    });
    rereadAgents();
    dialog.load(cx);
    await cx.settle();
    dialog.section = "Agent commands";
    rereadAgents();
    expect("An alias's own lookup replaces its base's whole, as stored aliases expect", (await agentTable()).cv?.find, { run: "cat b", session: "id" });

    dialog.edit("cw", cx);
    dialog.inputs.fresh.set_value("cw --mine");
    click(dialog.view(t), "works-like-codex", cx);
    expect("Works like refills the fields still as they opened from the new agent, and keeps what was typed", [dialog.inputs.env.value(), dialog.script.value(), dialog.inputs.fresh.value()], ["CODEX_HOME", "", "cw --mine"]);

    dialog.edit("cw", cx);
    dialog.script.set_value("cat /my/chats.json");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    rereadAgents();
    const table = await agentTable();
    const shownFields = () => { dialog.edit("cw", cx); return JSON.parse(dialog.lookupFields.value() || "{}"); };
    expect("An alias whose lookup script alone changed stores its whole lookup, and keeps its base's fields in the table and the form", [json(CUSTOM).cw, table.cw?.find?.session, shownFields().session], [{ type: "claude", find: { run: "cat /my/chats.json", session: "sessionId", folder: "cwd" } }, "sessionId", "sessionId"]);

    dialog.edit("cw", cx);
    dialog.script.set_value("cat a");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("An alias's lookup put back to its base's stores none", json(CUSTOM).cw, { type: "claude" });

    dialog.edit("cw", cx);
    dialog.inputs.env.set_value("");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    rereadAgents();
    expect("An alias's emptied account variables stay empty in the table", [json(CUSTOM).cw.env, (await agentTable()).cw?.env], [null, undefined]);

    dialog.edit("cv", cx);
    dialog.script.set_value("");
    dialog.lookupFields.set_value("");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    rereadAgents();
    expect("An alias's emptied lookup is stored as none, so it does not take its base's", [json(CUSTOM).cv, (await agentTable()).cv?.find], [{ type: "claude", find: null }, undefined]);

    files.set(CUSTOM, JSON.stringify({ ...json(CUSTOM), cw: { type: "claude", env: ["MINE"] } }));
    dialog.load(cx);
    await cx.settle();
    dialog.edit("cw", cx);
    click(dialog.view(t), "works-like-codex", cx);
    expect("Works like keeps showing the alias's own stored values", dialog.inputs.env.value(), "MINE");
  },

  async "hidden-form"() {
    const { dialog, cx } = await settingsDialog({ version: 2, claude: null });
    await stock({ claude: { fresh: ["claude"], env: ["CLAUDE_CONFIG_DIR"], find: { run: "cat a", session: "sessionId" } } });
    dialog.load(cx);
    await cx.settle();
    dialog.section = "Agent commands";
    dialog.showNotInstalled = true;
    dialog.edit("claude", cx);
    expect("A Deleted agent opens with its stock values", [dialog.inputs.fresh.value(), dialog.inputs.env.value(), Boolean(dialog.script.value())], ["claude", "CLAUDE_CONFIG_DIR", true]);
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("Saving it as it opened brings it back", json(CUSTOM), { version: 2 });
  },

  async "agent-lookup-enter"() {
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"] } });
    dialog.section = "Agent commands";
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --x");
    dialog.script.emit("focus", cx);
    press(dialog.view(t), "enter", cx);
    await cx.settle();
    const inside = [dialog.editing !== null, json(CUSTOM)];
    dialog.script.emit("blur", cx);
    press(dialog.view(t), "enter", cx);
    await cx.settle();
    expect("Enter in a lookup area does not save the form, and in another field it does", [inside, dialog.editing, json(CUSTOM)], [[true, { version: 2, mine: { fresh: ["mine"] } }], null, { version: 2, mine: { fresh: ["mine", "--x"] } }]);

    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --y");
    dialog.lookupFields.emit("focus", cx);
    dialog.script.emit("focus", cx);
    dialog.lookupFields.emit("blur", cx);
    press(dialog.view(t), "enter", cx);
    await cx.settle();
    expect("Going back from Lookup fields to Lookup script, where Herdr sends the script's focus before the fields' blur, Enter still does not save",
      [dialog.editing !== null, json(CUSTOM).mine.fresh], [true, ["mine", "--x"]]);
  },

  async "agent-text-lists"() {
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"], match: "my-cli" } });
    dialog.section = "Agent commands";
    dialog.edit("mine", cx);
    expect("An agent whose other names were written by hand as text opens, showing the text", dialog.inputs.match.value(), "my-cli");
    dialog.inputs.match.set_value("my-cli other");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("Saving it stores the names as a list", json(CUSTOM).mine.match, ["my-cli", "other"]);

    dialog.edit("mine", cx);
    files.set(CUSTOM, JSON.stringify({ ...json(CUSTOM), mine: { ...json(CUSTOM).mine, env: ["NEW_HOME"] } }));
    dialog.inputs.fresh.set_value("mine --x");
    click(dialog.view(t), "agent-save", cx);
    await cx.settle();
    expect("A list the form left alone keeps a hand edit made while it was open", json(CUSTOM).mine, { fresh: ["mine", "--x"], match: ["my-cli", "other"], env: ["NEW_HOME"] });
  },

  async "agent-form-edges"() {
    /** @param {Record<string, unknown>} custom @param {Record<string, any>} [table] */
    const open = async (custom, table) => {
      const made = await settingsDialog(custom);
      if (table) {
        await stock(table);
        const { rereadAgents } = await import(FOLDERS + "agents.js");
        rereadAgents();
        made.dialog.load(made.cx);
        await made.cx.settle();
      }

      made.dialog.section = "Agent commands";
      made.dialog.showNotInstalled = true;
      return made;
    };
    /** @param {any} dialog @param {any} cx */
    const save = async (dialog, cx) => { click(dialog.view(t), "agent-save", cx); await cx.settle(); return [dialog.problem, json(CUSTOM)]; };

    let { dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], find: { run: "cat a", session: "id", note: "x" } } });
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --fast");
    expect("A key of its own in a stored lookup left alone does not block saving another field", await save(dialog, cx), [null, { version: 2, mine: { fresh: ["mine", "--fast"], find: { run: "cat a", session: "id", note: "x" } } }]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], find: { session: "" } } }));
    dialog.edit(null, cx, true);
    dialog.name.set_value("mw");
    click(dialog.view(t), "works-like-mine", cx);
    const baseNote = "mine, the agent it works like, is not valid in agents.json; open it and save it first.";
    expect("Add alias of an agent whose lookup is broken is refused with a note naming that agent", await save(dialog, cx), [baseNote, { version: 2, mine: { fresh: ["mine"], find: { session: "" } } }]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], env: "MY_HOME" } }));
    dialog.edit(null, cx, true);
    dialog.name.set_value("mw");
    click(dialog.view(t), "works-like-mine", cx);
    expect("Add alias of an agent whose env is broken names that agent", await save(dialog, cx), [baseNote, { version: 2, mine: { fresh: ["mine"], env: "MY_HOME" } }]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], find: { session: "" } }, mw: { type: "mine" } }));
    dialog.edit("mw", cx);
    dialog.inputs.fresh.set_value("mine --x");
    expect("Saving an alias of an agent whose lookup is broken names that agent", await save(dialog, cx), [baseNote, { version: 2, mine: { fresh: ["mine"], find: { session: "" } }, mw: { type: "mine" } }]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], match: "a b" } }));
    dialog.edit("mine", cx);
    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"], match: ["c", "d"] } }));
    dialog.inputs.fresh.set_value("mine --x");
    expect("A hand fix of an unusable list made while the form is open is kept", await save(dialog, cx), [null, { version: 2, mine: { fresh: ["mine", "--x"], match: ["c", "d"] } }]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], find: { run: "cat a", session: "id", note: "x" } } }));
    dialog.edit(null, cx, true);
    dialog.name.set_value("mw");
    click(dialog.view(t), "works-like-mine", cx);
    expect("Add alias of that agent shows no lists or lookup, and saves", [Boolean(gpui.byId(dialog.view(t), "agent-script")), Boolean(gpui.byId(dialog.view(t), "agent-fields")), (await save(dialog, cx))[0], json(CUSTOM).mw], [false, false, null, { type: "mine" }]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], match: "my-cli", env: "MY_HOME" } }));
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --fast");
    expect("Lists written as text and left alone are stored as lists when another field is saved", await save(dialog, cx), [null, { version: 2, mine: { fresh: ["mine", "--fast"], match: ["my-cli"], env: ["MY_HOME"] } }]);

    const table = { claude: { fresh: ["claude"], env: ["CLAUDE_CONFIG_DIR"], find: { run: "cat a\n", session: "sessionId" } }, codex: { fresh: ["codex"], env: ["CODEX_HOME"] } };
    ({ dialog, cx } = await open({ version: 2, cw: { type: "claude" } }, table));
    dialog.edit("cw", cx);
    dialog.inputs.env.set_value("OTHER");
    click(dialog.view(t), "works-like-codex", cx);
    dialog.inputs.env.set_value("CLAUDE_CONFIG_DIR");
    expect("After Works like changes, a field typed back to the old agent's value is stored, since it differs from the new one", (await save(dialog, cx))[1].cw, { type: "codex", env: ["CLAUDE_CONFIG_DIR"] });

    ({ dialog, cx } = await open({ version: 2, claude: { fresh: ["claude", "--x"] } }, table));
    dialog.edit("claude", cx);
    dialog.inputs.fresh.set_value("claude");
    expect("A list typed back to its stock value drops the entry", (await save(dialog, cx))[1], { version: 2 });

    dialog.edit("claude", cx);
    dialog.lookupFields.set_value('{ "session": "id" }');
    expect("A changed lookup field of a stock script ending in a newline stores that field alone", (await save(dialog, cx))[1], { version: 2, claude: { find: { session: "id" } } });

    ({ dialog, cx } = await open({ version: 2, codex: { find: { run: "cat c", session: "id" } } }, table));
    dialog.edit("codex", cx);
    dialog.script.set_value("");
    dialog.lookupFields.set_value("");
    expect("Emptying the lookup added to a stock agent that has none drops the entry", (await save(dialog, cx))[1], { version: 2 });

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], find: { run: "cat a", session: "id" } } }));
    dialog.edit("mine", cx);
    dialog.script.set_value("");
    dialog.lookupFields.set_value("");
    expect("Emptying an added agent's lookup drops it", (await save(dialog, cx))[1].mine, { fresh: ["mine"] });

    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --y");
    dialog.lookupFields.emit("focus", cx);
    press(dialog.view(t), "enter", cx);
    await cx.settle();
    const inFields = [dialog.editing !== null, json(CUSTOM).mine.fresh];
    press(dialog.view(t), "escape", cx);
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --z");
    press(dialog.view(t), "enter", cx);
    await cx.settle();
    expect("Enter in Lookup fields does not save, and after the form closed from there Enter in the next form does", [inFields, json(CUSTOM).mine.fresh], [[true, ["mine"]], ["mine", "--z"]]);

    dialog.menuFor = "mine";
    const menu = dialog.view(t);
    dialog.edit("mine", cx);
    expect("An added agent has one Delete, in its menu and its form", [Boolean(gpui.byId(menu, "agent-menu-hide")), Boolean(gpui.byId(menu, "agent-menu-delete")), Boolean(gpui.byId(dialog.view(t), "agent-hide")), Boolean(gpui.byId(dialog.view(t), "agent-delete"))], [false, true, false, true]);

    /** @type {[string, Record<string, unknown>, unknown][]} */
    const shapes = [
      ["an empty continue", { continue: [] }, { fresh: ["mine", "--fast"] }],
      ["an empty resume", { resume: [] }, { fresh: ["mine", "--fast"] }],
      ["empty account variables", { env: [] }, { fresh: ["mine", "--fast"] }],
      ["account variables as an object", { env: { A: 1 } }, { fresh: ["mine", "--fast"] }],
      ["other names as a number", { match: 5 }, { fresh: ["mine", "--fast"] }],
      ["other names holding an object", { match: [{}, "my-cli"] }, { fresh: ["mine", "--fast"], match: ["my-cli"] }],
    ];
    for (const [what, extra, stored] of shapes) {
      ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], ...extra } }));
      dialog.edit("mine", cx);
      dialog.inputs.fresh.set_value("mine --fast");
      expect(`A list stored as ${what} and left alone is stored as the form shows it`, await save(dialog, cx), [null, { version: 2, mine: stored }]);
    }

    const unusable = "The lookup (find) stored for {id} in agents.json is not valid; type a new one in Lookup script and Lookup fields.";
    for (const find of [{}, [], "cat a"]) {
      ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], find } }));
      dialog.edit("mine", cx);
      dialog.inputs.fresh.set_value("mine --fast");
      expect(`A lookup stored as ${JSON.stringify(find)} and left alone is refused, and the file kept`, await save(dialog, cx), [unusable.replace("{id}", "mine"), { version: 2, mine: { fresh: ["mine"], find } }]);
    }

    ({ dialog, cx } = await open({ version: 2, claude: { find: "cat ~/chats.json" } }, table));
    dialog.edit("claude", cx);
    dialog.inputs.fresh.set_value("claude --fast");
    expect("A stock agent's lookup stored as text and left alone is refused, so the built-in lookup is not turned off", await save(dialog, cx), [unusable.replace("{id}", "claude"), { version: 2, claude: { find: "cat ~/chats.json" } }]);

    const handFind = { version: 2, mine: { fresh: ["mine"], find: { run: "cat /old", session: "id", folder: "cwd" } } };
    ({ dialog, cx } = await open(handFind));
    dialog.edit("mine", cx);
    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"], find: { run: "cat /hand", session: "id", folder: "cwd" } } }));
    dialog.lookupFields.set_value('{ "session": "id" }');
    expect("A hand edit of the lookup script made while only Lookup fields changed is kept", (await save(dialog, cx))[1].mine.find, { run: "cat /hand", session: "id" });

    ({ dialog, cx } = await open(handFind));
    dialog.edit("mine", cx);
    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"], find: { run: "cat /old", session: "sid", folder: "cwd" } } }));
    dialog.script.set_value("cat /new");
    expect("A hand edit of the lookup fields made while only Lookup script changed is kept", (await save(dialog, cx))[1].mine.find, { run: "cat /new", session: "sid", folder: "cwd" });

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"] } }));
    dialog.edit("mine", cx);
    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"], find: { run: "cat /hand", session: "id" } } }));
    dialog.lookupFields.set_value('{ "session": "sid" }');
    expect("Lookup fields typed for a lookup script added by hand while the form is open are saved with it", await save(dialog, cx), [null, { version: 2, mine: { fresh: ["mine"], find: { run: "cat /hand", session: "sid" } } }]);

    ({ dialog, cx } = await open(handFind));
    dialog.edit("mine", cx);
    const noFind = { version: 2, mine: { fresh: ["mine"] } };
    files.set(CUSTOM, JSON.stringify(noFind));
    dialog.lookupFields.set_value('{ "session": "sid" }');
    expect("Lookup fields typed after the lookup script was removed by hand are refused, with the file kept", await save(dialog, cx), ["Lookup fields need a lookup script that prints the chats.", noFind]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], find: { run: "cat a", session: "id" } }, mw: { type: "mine" } }));
    dialog.edit("mw", cx);
    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"], find: { run: "cat a", session: "sid" } }, mw: { type: "mine" } }));
    dialog.script.set_value("cat b");
    expect("An alias's lookup script saved after its base's fields changed by hand takes the base's fields as the file has them", (await save(dialog, cx))[1].mw, { type: "mine", find: { run: "cat b", session: "sid" } });

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], env: ["1BAD"] } }));
    dialog.edit("mine", cx);
    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"], env: ["GOOD"] } }));
    dialog.inputs.fresh.set_value("mine --fast");
    expect("Account variables fixed by hand while the form is open are kept when another field is saved", await save(dialog, cx), [null, { version: 2, mine: { fresh: ["mine", "--fast"], env: ["GOOD"] } }]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"] }, other: { fresh: ["other"] }, mw: { type: "mine" } }));
    dialog.edit("mw", cx);
    const baseMadeAlias = { version: 2, mine: { fresh: ["mine"], type: "other" }, other: { fresh: ["other"] }, mw: { type: "mine" } };
    files.set(CUSTOM, JSON.stringify(baseMadeAlias));
    dialog.inputs.fresh.set_value("mw --x");
    expect("An alias whose base was made an alias by hand while the form is open is refused, with the file kept", await save(dialog, cx), ["mine works like another agent itself now; pick the agent it works like again.", baseMadeAlias]);

    const twoBases = { mine: { fresh: ["mine"], find: { run: "cat a", session: "id" } }, other: { fresh: ["other"], find: { run: "cat o", session: "sid" } } };
    ({ dialog, cx } = await open({ version: 2, ...twoBases, mw: { type: "mine" } }));
    dialog.edit("mw", cx);
    files.set(CUSTOM, JSON.stringify({ version: 2, ...twoBases, mw: { type: "other" } }));
    dialog.script.set_value("cat b");
    expect("Works like left alone keeps the agent an alias was set to work like by hand while the form is open", (await save(dialog, cx))[1].mw, { type: "other", find: { run: "cat b", session: "sid" } });

    files.set(CUSTOM, JSON.stringify({ version: 2, mine: { fresh: ["mine"], find: { run: "cat a", session: "" } } }));
    const { agentTable, rereadAgents } = await import(FOLDERS + "agents.js");
    rereadAgents();
    expect("A stored lookup with an empty session keeps its agent", (await agentTable()).mine?.fresh, ["mine"]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], match: [""] } }));
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --fast");
    expect("Other names stored as one empty word are dropped when another field is saved", await save(dialog, cx), [null, { version: 2, mine: { fresh: ["mine", "--fast"] } }]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"] } }));
    dialog.edit("mine", cx);
    dialog.inputs.match.set_value("''");
    expect("Other names typed as an empty word store none", await save(dialog, cx), [null, { version: 2, mine: { fresh: ["mine"] } }]);

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], resume: ["mine"], find: { run: "cat a", session: "id", note: "x" } } }));
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --fast");
    expect("Stored commands that no agent can use get the note about the commands, not the lookup", (await save(dialog, cx))[0], "A new chat command is needed, and Resume a chat needs {session} where the chat's id goes.");

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], env: ["MY-HOME"] } }));
    dialog.edit("mine", cx);
    dialog.inputs.fresh.set_value("mine --fast");
    expect("A stored account variable that is no variable name is named in the note", (await save(dialog, cx))[0], "MY-HOME is not a variable name: letters, digits and underscores, not starting with a digit.");

    ({ dialog, cx } = await open({ version: 2, mine: { fresh: ["mine"], find: { run: 5, session: "id" } } }));
    dialog.edit("mine", cx);
    expect("A lookup script stored as a number opens as its text", dialog.script.value(), "5");
  },

  async "stock-delete"() {
    const { dialog, cx } = await settingsDialog({ version: 2 });
    dialog.section = "Agent commands";
    dialog.showNotInstalled = true;
    dialog.menuFor = "claude";
    const menu = dialog.view(t);
    expect("A stock agent's menu offers Delete, and no Back to stock", [Boolean(gpui.byId(menu, "agent-menu-hide")), gpui.byId(menu, "agent-menu-stock")], [true, null]);

    click(menu, "agent-menu-hide", cx);
    const ask = dialog.view(t);
    expect("Delete on a stock agent asks, and says Back to stock brings it back", [ask.props.id, gpui.text(ask)], ["agent-hide-ask", 'Delete the agent "claude"? | Restore no longer starts or resumes it: an archived space restored meanwhile opens its tabs as a shell, and their chats leave the archive. It stays in the list as Deleted, and Back to stock brings it back. | Keep the agent | Delete agent']);

    click(ask, "agent-hide-keep", cx);
    expect("Keep goes back to the list and writes nothing", [dialog.view(t).props.id, json(CUSTOM)], ["settings", { version: 2 }]);

    dialog.edit("claude", cx);
    click(dialog.view(t), "agent-hide", cx);
    click(dialog.view(t), "agent-hide-keep", cx);
    expect("Keep after Delete from the form goes back to the list", dialog.view(t).props.id, "settings");

    dialog.edit("claude", cx);
    click(dialog.view(t), "agent-hide", cx);
    click(dialog.view(t), "agent-hide-confirm", cx);
    await cx.settle();
    await cx.settle();
    const row = dialog.agents().find((/** @type {any} */ agent) => agent.id === "claude");
    expect("Delete from the stock agent's form stores it as null, and the list shows it Deleted", [json(CUSTOM), row?.state], [{ version: 2, claude: null }, "hidden"]);
    expect("The question closes after Delete agent", dialog.view(t).props.id, "settings");

    const late = await settingsDialog({ version: 2 });
    late.dialog.section = "Agent commands";
    late.dialog.askHide("claude", late.cx);
    const changedMeanwhile = { version: 2, cw: { type: "claude" } };
    files.set(CUSTOM, JSON.stringify(changedMeanwhile));
    click(late.dialog.view(t), "agent-hide-confirm", late.cx);
    await late.cx.settle();
    expect("An alias added while the Delete question is open stops the delete, with a note", [late.dialog.problem, json(CUSTOM)], ['"claude" or an alias of it changed in agents.json while the question was open, so nothing was changed; look at it again first.', changedMeanwhile]);
  },

  async "stock-delete-changed"() {
    const { dialog, cx } = await settingsDialog({ version: 2, claude: { match: ["cc"] }, cw: { type: "claude" } });
    dialog.section = "Agent commands";
    dialog.menuFor = "claude";
    expect("A changed stock agent's menu offers Delete too", Boolean(gpui.byId(dialog.view(t), "agent-menu-hide")), true);

    dialog.edit("claude", cx);
    click(dialog.view(t), "agent-hide", cx);
    expect("Delete on a changed stock agent says the changes go for good and names the aliases that stop with it", gpui.text(dialog.view(t)), 'Delete the agent "claude"? | Your own commands, names and lookup for it go from ~/.config/herdr-kai/agents.json, and Restore no longer starts or resumes it: an archived space restored meanwhile opens its tabs as a shell, and their chats leave the archive. Its alias "cw" stops too, since it runs this agent\'s commands. It stays in the list as Deleted, and Back to stock brings back only the built-in one. | Keep the agent | Delete agent');

    const two = await settingsDialog({ version: 2, cw: { type: "claude" }, cx: { type: "claude" } });
    two.dialog.section = "Agent commands";
    two.dialog.askHide("claude", two.cx);
    expect("Two aliases are both named", gpui.text(two.dialog.view(t)), 'Delete the agent "claude"? | Restore no longer starts or resumes it: an archived space restored meanwhile opens its tabs as a shell, and their chats leave the archive. Its aliases "cw", "cx" stop too, since they run this agent\'s commands. It stays in the list as Deleted, and Back to stock brings it back. | Keep the agent | Delete agent');

    const own = await settingsDialog({ version: 2, cw: { type: "claude", fresh: ["cw", "--mine"], env: null }, cx: { type: "claude" } });
    own.dialog.section = "Agent commands";
    own.dialog.askHide("claude", own.cx);
    expect("An alias with a new chat command of its own keeps working, so it is not named", gpui.text(own.dialog.view(t)), 'Delete the agent "claude"? | Restore no longer starts or resumes it: an archived space restored meanwhile opens its tabs as a shell, and their chats leave the archive. Its alias "cx" stops too, since it runs this agent\'s commands. It stays in the list as Deleted, and Back to stock brings it back. | Keep the agent | Delete agent');

    const added = await settingsDialog({ version: 2, mine: { fresh: ["mine"] }, mw: { type: "mine" } });
    added.dialog.section = "Agent commands";
    added.dialog.deleting = "mine";
    expect("Deleting an added agent names its aliases that stop with it", gpui.text(added.dialog.view(t)), 'Delete the agent "mine"? | Its entry goes from ~/.config/herdr-kai/agents.json, and Restore no longer starts or resumes it: an archived space restored meanwhile opens its tabs as a shell, and their chats leave the archive. Its alias "mw" stops too, since it runs this agent\'s commands. | Keep the agent | Delete agent');

    /** @type {[string, Record<string, unknown>, Record<string, unknown>, string][]} */
    const lateCases = [
      ["Delete of an added agent", { version: 2, mine: { fresh: ["mine"] } }, { version: 2, mine: { fresh: ["mine", "--hand"] } }, "mine"],
      ["Back to stock", { version: 2, claude: { match: ["cc"] } }, { version: 2, claude: { match: ["dd"] } }, "claude"],
    ];
    for (const [what, before, meanwhile, id] of lateCases) {
      const late = await settingsDialog(before);
      late.dialog.section = "Agent commands";
      late.dialog.askDelete(id, late.cx);
      files.set(CUSTOM, JSON.stringify(meanwhile));
      click(late.dialog.view(t), "agent-delete-confirm", late.cx);
      await late.cx.settle();
      expect(`${what} after the entry changed while the question was open changes nothing, with a note`, [late.dialog.problem, json(CUSTOM)], [`"${id}" or an alias of it changed in agents.json while the question was open, so nothing was changed; look at it again first.`, meanwhile]);
    }
  },

  async "alias-form"() {
    const { dialog, cx } = await settingsDialog({ version: 2, cw: { type: "claude" } });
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
    const { dialog, cx } = await settingsDialog({ version: 2, mine: { fresh: ["mine"], continue: ["mine", "-c"] } });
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
    sharedState.set("space-folders", { "": { version: 4, list: [{ id: "f1", name: "work", folded: false }], folder_by_space: {}, archive: [], path_vars: vars } });
    const { folders, pathVars, unknownVar } = await import(FOLDERS + "store.js");
    const { folderOf, machineFolder, rule } = await import(FOLDERS + "rules.js");
    const space = { id: "s9", folder: `${HOME}/Projects/clients/b/src`, tabs: [], machine: null };
    expect("A space's folder and a machine's folder come from rules that name a variable",
      [folderOf(space, { list: [{ id: "c", name: "c", match: "{CLIENTS}/b" }], folder_by_space: {}, path_vars: vars }, []),
        machineFolder("vm-1", [], []), machineFolder("other", [{ w: space }], [])],
      ["c", null, null]);
    sharedState.get("space-folders")[""].list[0].match = "{CLIENTS}/b";
    expect("A machine whose space works under a rule's variable joins that folder", machineFolder("other", [{ w: space }], []), "f1");
    delete sharedState.get("space-folders")[""].list[0].match;
    expect("A rule takes a variable that uses another, and {HOME_DIR} is any home",
      [rule("{CLIENTS}/a-*", pathVars({ path_vars: vars }))?.test("/home/me/Projects/clients/a-1/src"), rule("{HOME_DIR}/x", pathVars({}))?.test("/Users/me/x")], [true, true]);
    expect("A key that is no variable name, or whose value is no text, is not offered",
      Object.keys(pathVars({ path_vars: /** @type {any} */ ({ "PROJECTS-DIR": "~/Projects", OK: "/srv", N: 1 }) })), ["OK", "HOME_DIR"]);
    expect("A variable another machine lacks is named with that machine and where to add it", unknownVar("{PROJECTS_DIR}/x", "box"),
      '{PROJECTS_DIR} is not a path variable on box: add it in Mod settings, Path variables.');
    const long = "/" + "a".repeat(4094);
    expect("A path longer than a path can be once filled in is named as too long, a variable on its own or with more after it",
      [unknownVar("{A}", null, { A: "/a".repeat(2050) }), unknownVar("{A}/x", null, { A: long })],
      ["{A} is longer than 4096 characters with its variables filled in, so it has no folder.", "{A}/x is longer than 4096 characters with its variables filled in, so it has no folder."]);
    const edge = "/" + "a".repeat(4095), half = "/" + "a".repeat(2999);
    const chain = Object.fromEntries([...Array(8)].map((_, i) => [`D${i}`, `{D${i + 1}}`]));
    const deep = "{D0} goes through more than 8 variables, so it has no folder.";
    expect("Two variables that fit alone but not together are too long, a path of exactly 4096 fills in, and a chain of 9 ending in one stays a chain, named without the space before it in a list",
      [unknownVar("{A}{A}", null, { A: half }), unknownVar("{A}", null, { A: edge }), unknownVar("{D0}", null, { ...chain, D8: edge }), unknownVar(" {D0}", null, { ...chain, D8: "/x" })],
      ["{A}{A} is longer than 4096 characters with its variables filled in, so it has no folder.", null, deep, deep]);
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

    /** @type {{ args: string[], on: string | null, answer: (value: unknown) => void }[]} */
    const held = [];
    const quick = hooks.exec;
    hooks.exec = (command, args, options) => command === "sh" && args[1].startsWith("ls -d")
      ? new Promise((resolve) => { held.push({ args, on: options?.on ?? null, answer: resolve }); })
      : quick(command, args, options);
    const lsOf = (dir) => ({ code: 0, stdout: dir ? `${dir}/\n` : "", stderr: "" });
    dialog.path.type("{", cx);
    dialog.path.type("~/Projects/w", cx);
    await tick();
    const waiting = dialog.hints;
    dialog.path.type("~/Projects/x", cx);
    await tick();
    held[1].answer(lsOf(""));
    held[0].answer(lsOf(`${HOME}/Projects/web`));
    await cx.settle();
    const older = dialog.hints;
    dialog.path.type("~/Projects/w", cx);
    await tick();
    held[2].answer(lsOf(`${HOME}/Projects/web`));
    await cx.settle();
    dialog.path.type("~/Projects/we", cx);
    await tick();
    const fitting = dialog.hints;
    held[3].answer(lsOf(`${HOME}/Projects/web`));
    await cx.settle();
    dialog.focused = "match";
    press(dialog.view(t), "tab", cx);
    const otherField = dialog.path.value();
    dialog.path.emit("focus", cx);
    dialog.path.type("/srv/a", cx);
    await tick();
    press(dialog.view(t), "tab", cx);
    held[4].answer(lsOf("/srv/abc"));
    await cx.settle();
    const leftByTab = dialog.hints;
    dialog.path.emit("focus", cx);
    dialog.path.type("~/Projects/w", cx);
    await tick();
    held[5].answer(lsOf(`${HOME}/Projects/web`));
    await cx.settle();
    dialog.name.emit("focus", cx);
    const leftByFocus = dialog.hints;
    dialog.path.emit("focus", cx);
    dialog.path.type("~/Projects/w", cx);
    await tick();
    herdr.host.pick = async () => `${HOME}/Music`;
    click(dialog.view(t), "folder-choose", cx);
    await tick();
    delete herdr.host.pick;
    held[6].answer(lsOf(`${HOME}/Projects/web`));
    await cx.settle();
    const picked = [dialog.path.value(), dialog.hints];
    dialog.path.type("{", cx);
    const listOpen = dialog.hints.length > 0;
    herdr.host.pick = async () => `${HOME}/Music`;
    click(dialog.view(t), "folder-choose", cx);
    await cx.settle();
    delete herdr.host.pick;
    const choseOpen = [listOpen, dialog.hints];
    sharedState.get("space-folders").box = sharedState.get("space-folders")[""];
    herdr.host.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
    const remote = new EditDialog({ edit: "f1", machine: "box", fresh: false, overlay: "b" }, cx);
    remote.path.emit("focus", cx);
    remote.path.type("/srv/w", cx);
    await tick();
    held[7].answer(lsOf(""));
    await cx.settle();
    herdr.host.machines = [];
    delete sharedState.get("space-folders").box;
    dialog.path.type("~/Projects/w", cx);
    await tick();
    held[8].answer(lsOf(`${HOME}/Projects/web`));
    await cx.settle();
    dialog.path.type("~/Projects/we", cx);
    await tick();
    press(dialog.view(t), "escape", cx);
    held[9].answer(lsOf(`${HOME}/Projects/web`));
    await cx.settle();
    const escapedLate = dialog.hints;
    hooks.exec = quick;
    expect("A folder's dialog drops its hints while a path's folders are looked up, keeps the hints that still fit meanwhile and an older lookup's answer out, takes no hint by Tab from another field, closes them for good on Tab, on Escape, on another field's focus and after Choose…, an open list included, and asks the dialog's own machine",
      [waiting, older, fitting, otherField, leftByTab, leftByFocus, picked, choseOpen, escapedLate, held.map((h) => h.on)],
      [[], [], ["~/Projects/web"], "~/Projects/we", [], [], ["~/Music", []], [true, []], [], [null, null, null, null, null, null, null, "box", null, null]]);
    dialog.path.type("~/Projects/w", cx);
    await cx.settle();
    dialog.path.emit("focus", cx);
    const refocused = dialog.hints;
    dialog.path.type("~/Projects/web", cx);
    const whole = dialog.hints;
    await cx.settle();
    dialog.path.type("{", cx);
    dialog.hex.emit("focus", cx);
    const leftToHex = dialog.hints;
    dialog.path.emit("focus", cx);
    expect("Hints stay when their own field takes the focus again, leave out the path typed in full, and close when the colour field takes the focus",
      [refocused, whole, leftToHex], [["~/Projects/web"], [], []]);

    dialog.path.type("{NOPE}/x", cx);
    dialog.saveFolder(cx);
    await cx.settle();
    const unknown = dialog.problem;
    dialog.path.type("{LOOP}", cx);
    dialog.saveFolder(cx);
    await cx.settle();
    expect("Save refuses a variable that is not named, or that uses itself, and says which", [unknown, dialog.problem, closed], [
      '{NOPE} is not a path variable: add it in Mod settings, Path variables.',
      '{LOOP} leads back to itself, so it has no folder.',
      [],
    ]);

    dialog.path.type("~/Projects", cx);
    dialog.match.type("{NOPE}/web", cx);
    dialog.saveFolder(cx);
    expect("Rules of their own are refused at once when they name an unknown variable", [dialog.problem, closed],
      ['{NOPE} is not a path variable: add it in Mod settings, Path variables.', []]);
    dialog.path.type("~/nowhere", cx);
    dialog.match.type(Array.from({ length: 80 }, (_, i) => `{PROJECTS_DIR}/${"d".repeat(60)}-${i}`).join(", "), cx);
    dialog.saveFolder(cx);
    await cx.settle();
    expect("Eighty rules on a variable are checked one by one, however long the whole list grows", dialog.problem, "~/nowhere is not a folder.");
    sharedState.get("space-folders")[""].path_vars.LONG = "/" + "l".repeat(4094);
    dialog.match.type("{PROJECTS_DIR}/x,  {LONG}", cx);
    dialog.saveFolder(cx);
    await cx.settle();
    expect("A rule's spaces count toward its length, as matching fills them in before it trims", dialog.problem, "{LONG} is longer than 4096 characters with its variables filled in, so it has no folder.");
    delete sharedState.get("space-folders")[""].path_vars.LONG;
    dialog.path.type("~/Projects", cx);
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

  async "space-folders"() {
    const bar = await sidebar({});
    Object.assign(bar, { machines: [{ name: "vm", state: "connected" }], folded: new Set(), seen: [] });
    const store = await import(FOLDERS + "store.js");
    sharedState.set("space-folders", {
      [store.key(null)]: { version: 4, list: [{ id: "f1", name: "work" }, { id: "f2", name: "home" }], folder_by_space: { s1: "f2", s2: "f1" }, archive: [] },
      [store.key("vm")]: { version: 4, list: [{ id: "v1", name: "lab" }], folder_by_space: { "r2": "v1" }, archive: [] },
    });
    /** @param {string} id @param {Partial<Record<string, any>>} more */
    const row = (id, more = {}) => ({ w: { id, name: id, status: "idle", tabs: [], active: false }, i: 0, g: null, tree: null, kids: 0, ...more });
    /** @type {{ order: string[], of: Record<string, string> }} */
    const named = { order: [], of: {} };
    // s1 in home with its worktree s4 drawn under it and s5 folded away; s3 in no folder; the machine vm housed in work.
    bar.foldered([row("s1", { kids: 2, under: ["s5"] }), row("s4", { tree: "└─" }), row("s2"), row("s3")], null, t, false, {
      guests: [{ m: "vm", rows: [row("vm/r1", { w: { id: "vm/r1", machine: "vm", name: "r1", tabs: [] } }), row("vm/r2", { w: { id: "vm/r2", machine: "vm", name: "r2", tabs: [] } })], folder: "f1" }],
      named,
    });
    expect("The sidebar shares its folders in the order it draws them, a housed machine's inside the folder taking it in, and the folder each space is drawn in: a worktree, folded or not, its checkout's, another machine's space its own folder, else the folder taking the machine in",
      named, { order: ["work", "lab", "home"], of: { s1: "home", s5: "home", s4: "home", s2: "work", s3: "", "vm/r1": "work", "vm/r2": "lab" } });
  },

  async "folder-groups"() {
    const { default: Agents } = await import("../mods/agent-list/main.js");
    sharedState.set("space.folders", { order: ["work", "lab", "home"], of: { s1: "home", s2: "work", s3: "", s5: "home", "vm/r2": "lab" } });
    const list = Object.create(Agents.prototype);
    const groups = list.byFolder([{ address: "t1", space: "s1" }, { address: "t2", space: "s3" }, { address: "t3", space: "s2" }, { address: "t4", space: "s5" }, { address: "t5", space: "vm/r2" }, { address: "t6", space: "s9" }]);
    /** @param {any} g */
    const shown = (g) => [g.label, g.members.map((/** @type {any} */ a) => a.address)];
    expect("Grouped by folder follows the folders list's order, gathers a folder's spaces, and ends with No folder, a space not shared yet included",
      groups.map(shown), [["work", ["t3"]], ["lab", ["t5"]], ["home", ["t1", "t4"]], ["No folder", ["t2", "t6"]]]);
  },

  async "folder-groups-drawn"() {
    const { default: Agents } = await import("../mods/agent-list/main.js");
    const store = await import(FOLDERS + "store.js");
    /** @param {string} id @param {Partial<Record<string, any>>} more */
    const space = (id, more = {}) => ({ id, name: id, status: "idle", tabs: [], active: false, folder: `/w/${id}`, ...more });
    // s1 in work with its worktree w1 folded away, s2 in home, s3 in none; vm housed in work by its name, then box on its own.
    host.spaces = [space("s1"), space("w1"), space("s2"), space("s3"), space("vm/r1", { machine: "vm" })];
    sharedState.set("space-folders", {
      [store.key(null)]: { version: 4, list: [{ id: "f1", name: "work", match: "vm" }, { id: "f2", name: "home" }], folder_by_space: { s1: "f1", s2: "f2" }, archive: [] },
      [store.key("vm")]: { version: 4, list: [{ id: "v1", name: "lab" }], folder_by_space: { r1: "v1" }, archive: [] },
      [store.key("box")]: { version: 4, list: [{ id: "b1", name: "dock" }], folder_by_space: { r1: "b1" }, archive: [] },
    });
    const bar = await sidebar({});
    const repo = '[null,"/r"]';
    Object.assign(bar, {
      machines: [{ name: "vm", state: "connected" }], folded: new Set(), openArchives: new Set(), seen: [], born: {},
      shown: new Set(host.spaces.map((s) => s.id)), foldedRepos: new Set([repo]),
      repos: { git: { '[null,"/w/s1"]': { name: "r", branch: "main", ahead: 0, behind: 0, repo, linked: false }, '[null,"/w/w1"]': { name: "r", branch: "b", ahead: 0, behind: 0, repo, linked: true } } },
    });
    bar.view(t);
    expect("With every other machine housed, the list shares its folders", sharedState.get("space.folders")?.order, ["work", "lab", "home"]);
    host.spaces = [...host.spaces, space("box/r1", { machine: "box" })];
    bar.machines = [...bar.machines, { name: "box", state: "connected" }];
    bar.shown.add("box/r1");
    bar.view(t);
    expect("The Spaces list shares its folders in drawn order, a housed machine's inside the folder taking it in, and each space's folder, a folded worktree's included",
      sharedState.get("space.folders"), { order: ["work", "lab", "home", "dock"], of: { s1: "work", w1: "work", s2: "home", s3: "", "vm/r1": "lab", "box/r1": "dock" } });
    const written = sharedState.get("space.folders");
    bar.view(t);
    expect("An unchanged list is not shared again", sharedState.get("space.folders") === written, true);

    /** @param {string} address @param {string} space */
    const agent = (address, space) => ({ address, space, space_name: space, status: "idle", app: "claude-code", tab: `c-${address}`, seq: 1 });
    host.agents = [agent("t1", "s3"), agent("t2", "box/r1"), agent("t3", "s2"), agent("t4", "vm/r1"), agent("t5", "w1"), agent("t6", "s1"), agent("t7", "s2")];
    host.terminals = host.agents.map((a) => ({ address: a.address, state: "live" }));
    sharedState.set("agents.sort", "folder");
    sharedState.set("agents.pins", ["t7"]);
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    const list = Object.create(Agents.prototype);
    Object.assign(list, { listed: new Map(), folded: { "fo-home": true, gone: true }, changed: {}, active: new Set(), confirmed: new Set(), background: {}, workflows: {}, agentless: {}, ran: new Set(), hot: null, hovered: null });
    const root = list.draw(gpui.context());
    const heads = [...gpui.walk(root)].map((el) => el.props?.id).filter((id) => /^(fo-|pinned$)/.test(id ?? ""));
    expect("Grouped by folder draws a section per folder in the Spaces list's order, then No folder, a folded section stays folded, and next and prev walk the agents as drawn",
      [heads, host.order, list.folded], [["pinned", "fo-work", "fo-lab", "fo-home", "fo-dock", "fo-"], ["t7", "t5", "t6", "t4", "t3", "t2", "t1"], { "fo-home": true }]);
    expect("A row grouped by folder names its space", gpui.text(root).includes("s1"), true);
  },

  async "hover-lets-go"() {
    const bounds = { x: 0, y: 0, width: 200, height: 30 };
    const near = { local_position: { x: 20, y: 10 }, bounds };
    const outside = [{ x: 20, y: 300 }, { x: 250, y: 10 }, { x: 20, y: -5 }, { x: -5, y: 10 }].map((local_position) => ({ local_position, bounds }));
    /** Holds on a move inside, lets go on one outside, from each side. @param {(move: object) => unknown} move @param {() => unknown} read @param {() => void} reset */
    const sides = (move, read, reset) => outside.map((away) => {
      reset();
      move(near);
      const held = read();
      move(away);
      return [held, read()];
    });

    const { default: Agents } = await import("../mods/agent-list/main.js");
    host.agents = [{ address: "t1", space: "s1", space_name: "s1", status: "working", app: "claude-code", tab: "c1", seq: 1 }];
    host.terminals = [{ address: "t1", state: "live" }];
    sharedState.set("agents.sort", "priority");
    sharedState.set("agents.pins", []);
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    const list = Object.create(Agents.prototype);
    Object.assign(list, { listed: new Map(), folded: {}, changed: {}, active: new Set(), confirmed: new Set(), background: {}, workflows: {}, agentless: {}, ran: new Set(), hot: null, hovered: null });
    const cx = gpui.context();
    const rowSides = sides((e) => gpui.byId(list.draw(cx), "ag-t1").handlers.on_window_mouse_move(e, cx), () => list.hovered, () => { list.hovered = "t1"; });
    expect("A hovered agent row lets go when the pointer moves outside it on any side", rowSides, outside.map(() => ["t1", null]));
    list.hovered = "t1";
    const staleRow = gpui.byId(list.draw(cx), "ag-t1").handlers.on_window_mouse_move;
    list.hovered = "t2";
    staleRow(outside[0], cx);
    expect("A row's listener from an older frame leaves the hover another row took since", list.hovered, "t2");
    list.hovered = "t1";
    const pinSides = sides((e) => gpui.byId(list.draw(cx), "pin-t1").handlers.on_window_mouse_move(e, cx), () => list.hot, () => { list.hot = "pin-t1"; });
    expect("A lit pin lets go when the pointer moves outside it, even back onto its own row", pinSides, outside.map(() => ["pin-t1", null]));
    host.terminals = [{ address: "t1", state: "live" }, { address: "k1", parent: "t1", state: "live", status: "working" }];
    const foldSides = sides((e) => gpui.byId(list.draw(cx), "fold-t1").handlers.on_window_mouse_move(e, cx), () => list.hot, () => { list.hot = "fold-t1"; });
    expect("A lit fold arrow lets go when the pointer moves outside it", foldSides, outside.map(() => ["fold-t1", null]));
    host.terminals = [{ address: "t1", state: "live" }];

    const bar = await sidebar({});
    const row = { w: { id: "s1", name: "acme-api", status: "idle", tabs: [], active: false }, i: 0, g: null, tree: null, kids: 0, folder: "f1" };
    const spaceSides = sides((e) => bar.row(row, t).handlers.on_window_mouse_move(e, cx), () => bar.hovered, () => { bar.hovered = "s1"; });
    expect("A hovered space row lets go when the pointer moves outside it on any side", spaceSides, outside.map(() => ["s1", null]));
    const archived = { id: "a1", label: "old-api", archived_at: 0 };
    const archivedSides = sides((e) => bar.archivedRow(null, archived, 8, t).handlers.on_window_mouse_move(e, cx), () => bar.hovered, () => { bar.hovered = "a1"; });
    expect("A hovered archived row lets go when the pointer moves outside it on any side", archivedSides, outside.map(() => ["a1", null]));
  },

  async "agent-order"() {
    const { default: Agents } = await import("../mods/agent-list/main.js");
    host.agents = [{ address: "t1", space: "s1", space_name: "s1", status: "idle", app: "claude-code", tab: "c1", seq: 1 }];
    host.terminals = [{ address: "t1", state: "live" }];
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    const list = Object.create(Agents.prototype);
    Object.assign(list, { listed: new Map(), folded: {}, changed: {}, active: new Set(), confirmed: new Set(), background: {}, workflows: {}, agentless: {}, ran: new Set(), hot: null, hovered: null });
    host.layout = { id: "root", children: [{ id: "sidebar-lists", active: "inbox" }] };
    host.order = [];
    list.draw(gpui.context());
    const underInbox = host.order;
    host.layout.children[0].active = "lists";
    list.draw(gpui.context());
    expect("The agents list sets the order next and prev walk only while it shows, since the inbox sets its own", [underInbox, host.order], [[], ["t1"]]);
  },

  async "pin-drag"() {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    const { default: Agents } = await import("../mods/agent-list/main.js");
    host.agents = ["t1", "t2", "t3", "t4"].map((address) => ({ address, space: "s1", space_name: address, status: "working", app: "claude-code" }));
    const list = Object.create(Agents.prototype);
    Object.assign(list, { listed: new Map(), hot: null, hovered: null, dragPin: null, overPin: null, background: {}, workflows: {}, agentless: {}, ran: new Set(), folded: {}, changed: {}, active: new Set(), confirmed: new Set() });
    const cx = gpui.context();
    /**
     * @param {string} from
     * @param {string} to
     */
    const drag = (from, to) => {
      gpui.byId(list.draw(cx), `ag-${from}`).handlers["on_mouse_down:left"]({}, cx);
      const target = gpui.byId(list.draw(cx), `ag-${to}`);
      target.handlers.on_mouse_move({ pressed_button: "left" }, cx);
      gpui.byId(list.draw(cx), "ag-list").handlers.on_window_mouse_move({ pressed_button: "left" }, cx);
      const view = list.draw(cx);
      const lines = [...gpui.walk(view)].filter((el) => el.props?.bg === "theme.accent").map((el) => ("top" in el.props ? "top" : "bottom"));
      const dimmed = gpui.byId(view, `ag-${from}`).props.opacity ?? 1;
      gpui.byId(list.draw(cx), `ag-${to}`).handlers["on_mouse_up:left"]({}, cx);
      return { lines, dimmed };
    };
    sharedState.set("agents.pins", ["t1", "t2", "t3"]);
    const down = drag("t1", "t3");
    const afterDown = sharedState.get("agents.pins");
    const up = drag("t1", "t3");
    expect("A pinned row dragged onto another lands after it going down and before it going up, dimmed, with a line on the side it goes", [down, afterDown, up, sharedState.get("agents.pins")], [
      { lines: ["bottom"], dimmed: 0.5 }, ["t2", "t3", "t1"], { lines: ["top"], dimmed: 0.5 }, ["t2", "t1", "t3"],
    ]);

    gpui.byId(list.draw(cx), "ag-t1").handlers["on_mouse_down:left"]({}, cx);
    gpui.byId(list.draw(cx), "ag-list").handlers["on_mouse_up:left"]({}, cx);
    expect("A release over the list but on no row ends the drag and moves nothing", [list.dragPin, sharedState.get("agents.pins")], [null, ["t2", "t1", "t3"]]);

    gpui.byId(list.draw(cx), "ag-t2").handlers["on_mouse_down:left"]({}, cx);
    const pressed = list.draw(cx);
    const pressedLook = [[...gpui.walk(pressed)].filter((el) => el.props?.bg === "theme.accent").length, gpui.byId(pressed, "ag-t2").props.opacity ?? 1];
    gpui.byId(list.draw(cx), "ag-t2").handlers["on_mouse_up:left"]({}, cx);
    expect("A click on a pinned row draws no line, dims nothing and keeps the order", [pressedLook, sharedState.get("agents.pins")], [[0, 1], ["t2", "t1", "t3"]]);

    gpui.byId(list.draw(cx), "ag-t2").handlers["on_mouse_down:left"]({}, cx);
    sharedState.set("agents.pins", ["t1", "t3"]);
    gpui.byId(list.draw(cx), "ag-t3").handlers["on_mouse_up:left"]({}, cx);
    expect("An agent unpinned while it is dragged is not pinned again by the drop", sharedState.get("agents.pins"), ["t1", "t3"]);
    sharedState.set("agents.pins", ["t2", "t1", "t3"]);

    gpui.byId(list.draw(cx), "ag-t4").handlers["on_mouse_down:left"]?.({}, cx);
    expect("An unpinned row starts no drag", list.dragPin, null);

    gpui.byId(list.draw(cx), "ag-t1").handlers["on_mouse_down:left"]({}, cx);
    gpui.byId(list.draw(cx), "ag-t3").handlers.on_mouse_move({ pressed_button: "left" }, cx);
    gpui.byId(list.draw(cx), "ag-t3").handlers.on_hover(false, cx);
    const left = [...gpui.walk(list.draw(cx))].filter((el) => el.props?.bg === "theme.accent").length;
    list.endPinDrag();
    expect("Leaving a pinned row for a header takes its line away", left, 0);

    gpui.byId(list.draw(cx), "ag-t1").handlers["on_mouse_down:left"]({}, cx);
    gpui.byId(list.draw(cx), "ag-list").handlers.on_window_mouse_move({}, cx);
    expect("A drag released outside the list ends on the next move without the button", [list.dragPin, list.overPin], [null, null]);

    gpui.byId(list.draw(cx), "ag-t1").handlers["on_mouse_down:left"]({}, cx);
    gpui.byId(list.draw(cx), "ag-t3").handlers.on_hover(true, cx);
    gpui.byId(list.draw(cx), "ag-t3").handlers.on_mouse_move({ pressed_button: "left" }, cx);
    gpui.byId(list.draw(cx), "ag-t3").handlers.on_window_mouse_move({ pressed_button: "left", local_position: { x: 20, y: -80 }, bounds: { x: 0, y: 0, width: 200, height: 30 } }, cx);
    const gone = [...gpui.walk(list.draw(cx))].filter((el) => el.props?.bg === "theme.accent").length;
    list.endPinDrag();
    expect("A pinned row the pointer left with no hover event takes its line away", [gone, list.overPin], [0, null]);

    gpui.byId(list.draw(cx), "ag-t2").handlers["on_mouse_down:left"]({}, cx);
    gpui.byId(list.draw(cx), "ag-list").handlers.on_mouse_down_out({}, cx);
    expect("A press outside the list ends a drag whose release fell outside", [list.dragPin, sharedState.get("agents.pins")], [null, ["t2", "t1", "t3"]]);

    actions.splice(0);
    /** @param {number} y */
    const pressAndRelease = (y) => {
      gpui.byId(list.draw(cx), "ag-t1").handlers["on_mouse_down:left"]({ position: { x: 20, y: 10 } }, cx);
      gpui.byId(list.draw(cx), "ag-list").handlers.on_window_mouse_move({ pressed_button: "left", position: { x: 20, y } }, cx);
      gpui.byId(list.draw(cx), "ag-list").handlers.on_window_mouse_move({ pressed_button: "left", position: { x: 20, y: 10 } }, cx);
      gpui.byId(list.draw(cx), "ag-t1").handlers["on_mouse_up:left"]({}, cx);
      gpui.byId(list.draw(cx), "ag-t1").handlers.on_click({}, cx);
      return actions.splice(0).length;
    };
    expect("A drag dropped back on its own row focuses nothing, while a click that barely moves focuses the agent", [pressAndRelease(70), pressAndRelease(13)], [0, 1]);
    // An activation with no press, as from a screen reader, focuses even after a drag, released on its row or off it.
    const activate = () => {
      gpui.byId(list.draw(cx), "ag-t1").handlers.on_click({}, cx);
      return actions.splice(0).length;
    };
    const releasedOff = () => {
      gpui.byId(list.draw(cx), "ag-t1").handlers["on_mouse_down:left"]({ position: { x: 20, y: 10 } }, cx);
      gpui.byId(list.draw(cx), "ag-list").handlers.on_window_mouse_move({ pressed_button: "left", position: { x: 20, y: 400 } }, cx);
      gpui.byId(list.draw(cx), "ag-list").handlers.on_window_mouse_move({ position: { x: 20, y: 400 } }, cx);
      return actions.splice(0).length;
    };
    expect("An activation with no press focuses the agent after a drag ends on its own row or off it", [pressAndRelease(70), activate(), releasedOff(), activate()], [0, 1, 0, 1]);

    // A press goes from the element under the pointer out to the list, until a handler stops it.
    /**
     * @param {any} root
     * @param {string} id
     * @returns {any[]}
     */
    const pathTo = (root, id) => {
      if (root?.props?.id === id) return [root];
      for (const kid of root?.kids ?? []) {
        const found = pathTo(kid, id);
        if (found.length) return [...found, root];
      }
      return [];
    };
    /** @param {string} id */
    const pressOn = (id) => {
      let stopped = false;
      const press = { ...cx, stop_propagation: () => { stopped = true; } };
      for (const el of pathTo(list.draw(cx), id)) {
        el.handlers["on_mouse_down:left"]?.({}, press);
        if (stopped) break;
      }
    };
    list.hovered = "t1";
    pressOn("pin-t1");
    expect("A press on a pinned row's Unpin button starts no drag", list.dragPin, null);
    list.hovered = null;
    host.terminals = [...host.agents, { address: "k1", parent: "t1", status: "working" }].map((k) => ({ ...k, state: "live" }));
    for (const id of ["fold-t1", "agent-fold-t1"]) {
      pressOn(id);
      expect(`A press on ${id} starts no drag`, [pathTo(list.draw(cx), id).length > 0, list.dragPin], [true, null]);
      list.endPinDrag();
    }
    host.terminals = [];

    expect("A drop on an unpinned row changes no pin", [drag("t2", "t4"), sharedState.get("agents.pins"), list.dragPin], [{ lines: [], dimmed: 0.5 }, ["t2", "t1", "t3"], null]);
  },

  async "busy-claude-only"() {
    const { default: Agents } = await import("../mods/agent-list/main.js");
    host.agents = [{ address: "t1", space: "s1", status: "idle", app: "opencode" }];
    hooks.hc = () => ({ code: 0, stdout: "> 1 thought\n", stderr: "" });
    const list = Object.create(Agents.prototype);
    Object.assign(list, { background: {}, workflows: {}, agentless: {}, ran: new Set() });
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
    files.set(CUSTOM, JSON.stringify({ version: 2, claude: null }));
    const { agentTable, rereadAgents } = await import(FOLDERS + "agents.js");
    const removed = Object.hasOwn(await agentTable(), "claude");
    files.set(CUSTOM, JSON.stringify({ version: 2 }));
    rereadAgents();
    expect("A stock agent the user's file removes comes back once the file stops removing it", [removed, Object.hasOwn(await agentTable(), "claude")], [false, true]);
  },

  async "agent-table"() {
    await stock({
      claude: { match: ["claude-code"], fresh: ["claude"], resume: ["claude", "--resume", "{session}"], find: { run: "cat x", session: "sessionId", folder: "cwd" } },
    });
    files.set(CUSTOM, JSON.stringify({ version: 2, claudew: { type: "claude" }, claude: { find: { folder: "dir" } }, bad: { fresh: [] } }));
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

  async "renamed-keys"() {
    const store = await import(FOLDERS + "store.js");
    const { deleteFolder } = await import(FOLDERS + "menus.js");
    const start = (/** @type {Record<string, string>} */ folderBySpace) => {
      const data = { version: 4, list: [{ id: "f1", name: "work" }, { id: "f2", name: "home" }], folder_by_space: folderBySpace, archive: [], colors: {} };
      sharedState.set("space-folders", { [store.key(null)]: data });
      files.set(herdr.FOLDERS_FILE, JSON.stringify(data));
    };
    const stored = async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return JSON.parse(files.get(herdr.FOLDERS_FILE)).folder_by_space;
    };

    start({ s1: "f1", s2: "f2" });
    deleteFolder(null, "f1");
    expect("Delete folder takes its spaces out of folder_by_space", await stored(), { s2: "f2" });

    const bar = await sidebar({});
    host.spaces = ["s1", "s2"].map((id) => ({ id, name: id, folder: "/w", machine: null, active: false, tabs: [] }));
    start({});
    bar.drop(0, "f2");
    expect("A space dropped on a folder is stored in folder_by_space", await stored(), { s1: "f2" });

    start({});
    bar.settle(host.spaces, host.spaces[1], { id: "s1", machine: null, folder: "f1" });
    expect("A space made from one in a folder joins it in folder_by_space", await stored(), { s2: "f1" });

    start({});
    sharedState.set("space-folders.new", { machine: null, id: "f2", before: ["s1"], until: Number.MAX_SAFE_INTEGER });
    bar.adopt(host.spaces, 0);
    expect("A new space made in a folder is stored in folder_by_space", await stored(), { s2: "f2" });

    const { agentSession } = await import(FOLDERS + "sessions.js");
    const chats = [{ id: "ses-1", directory: "/w", title: "fix bug" }, { id: "ses-2", directory: "/w", title: "other" }];
    hooks.exec = (command, args) => (command === "sh" && args[1].startsWith("pid=$1") ? { code: 0, stdout: "6\n-\n", stderr: "" } : { code: 0, stdout: JSON.stringify(chats), stderr: "" });
    hooks.hc = () => ({ code: 0, stdout: JSON.stringify({ pid: 5, foreground: { pid: 6, name: "opencode", argv: ["opencode"], cwd: "/w" }, cwd: "/w", title: "OC | fix bug", status: { app: "opencode" } }), stderr: "" });
    expect("OpenCode's chat is found by the title after its title_prefix", (await agentSession(null, "t1"))?.session, "ses-1");
  },

  async "privacy-mask"() {
    const { mask, maskInitial } = await import("../mods/tab-bar/privacy.js");
    const names = ["acme-api", "Draft the release post", "vps", "feat/login-limit"];
    const off = names.map(mask);
    sharedState.set("privacy", { on: true, at: 0 });
    const on = names.map(mask);
    expect("Off, a name shows as it is; on, each is 4 to 10 dots, the same name the same run, whatever its length", [
      off, on.every((s, i) => /^•{4,10}$/.test(s) && s === mask(names[i])), new Set(on.map((s) => s.length)).size > 1, maskInitial("A"), mask(""), mask(null),
    ], [names, true, true, "•", "", null]);
    sharedState.set("privacy", { on: true, at: 0, peek: true });
    expect("Peeking shows every name", [names.map(mask), maskInitial("A")], [names, "A"]);

    // Each mod that draws names, with privacy on: none of these names is drawn, and statuses and counts stay.
    sharedState.set("privacy", { on: true, at: 0 });
    const secret = /acme|Draft|release|vps|login|project|blog/;
    /** @param {string} where @param {any} tree @param {string[]} [kept] */
    const hides = (where, tree, kept = []) => {
      const said = [...gpui.walk(tree)].flatMap((el) => [el.props?.accessibility_label, el.props?.tooltip]).filter(Boolean).join(" | ");
      const drawn = gpui.text(tree);
      expect(`${where} masks every name, its screen reader labels and tooltips too, and keeps ${kept.join(", ") || "its marks"}`, [secret.test(drawn), secret.test(said), kept.filter((k) => !drawn.includes(k))], [false, false, []]);
    };

    const { default: TabBar } = await import("../mods/tab-bar/main.js");
    host.spaces = [{ id: "s1", name: "acme-api", active: true, tabs: [{ id: "a", active: true, named: true, name: "Draft the release post" }, { id: "b" }] }];
    host.panes = [{ pane: "p1", tab: "b", terminal: "t2", title: "login fix", program: { key: "claude", name: "acme" }, status: "working", focused: true, cwd: `${HOME}/project` }];
    host.agents = [{ address: "t2", tab: "b", status: "blocked", space_name: "acme-api" }];
    host.terminals = [{ address: "t2", labels: {} }];
    host.layout = { id: "root", children: [{ id: "view", active: "main" }, { id: "privacy" }] };
    const bar = new TabBar();
    bar.init({}, gpui.context());
    hides("The tab bar", bar.render(gpui.context()), ["!"]);
    host.layout = { id: "root", children: [{ id: "view", active: "main" }] };
    const noEye = bar.render(gpui.context()).props.pr;
    host.layout = { id: "root", children: [{ id: "view", active: "main" }, { id: "privacy" }] };
    expect("The tab bar keeps the eye 4px off its last button, as its buttons are spaced, and no gap without the eye", [bar.render(gpui.context()).props.pr, noEye], [4, undefined]);
    host.agents = [{ address: "t2", tab: "b", status: "working", space_name: "acme-api", title: "Draft the release post", program: { key: "claude", name: "acme" }, focused: true }];
    host.layout = { id: "root", children: [{ id: "view", active: "agent" }, { id: "privacy" }] };
    host.focused = { agent: "t2" };
    const agentBar = bar.render(gpui.context());
    host.focused = null;
    expect("The agent view's bar draws the shown agent", Boolean(gpui.byId(agentBar, "agent-bar")) && !gpui.text(agentBar).includes("No agent"), true);
    hides("The agent view's bar", agentBar);
    host.layout = { id: "root", children: [{ id: "view", active: "main" }, { id: "privacy" }] };
    const { FRAME_MS } = await import("../mods/tab-bar/privacy.js");
    /** @param {string} where @param {(cx: any) => unknown} draw */
    const animates = (where, draw) => {
      sharedState.set("privacy", { on: true, at: Date.now() });
      const cx = gpui.context();
      draw(cx);
      sharedState.set("privacy", { on: true, at: 0 });
      expect(`${where} asks for the next frame while names scramble`, cx.timers.filter((timer) => timer.ms === FRAME_MS).length, 1);
    };
    animates("The tab bar", (cx) => bar.render(cx));

    const { default: PaneHead } = await import("../mods/pane-head/main.js");
    host.props = { pane: "p1" };
    const head = new PaneHead();
    head.init();
    hides("A pane header", head.render(gpui.context()));
    animates("A pane header", (cx) => head.render(cx));

    const { default: NewTab } = await import("../mods/new-tab/main.js");
    host.spaces = [{ id: "s1", name: "acme-api", folder: "/w/blog", machine: "vps", active: true, tabs: [] }];
    host.props = { overlay: "ov" };
    const menu = new NewTab();
    menu.init();
    hides("The new tab menu", menu.render(gpui.context()), ["New space"]);
    animates("The new tab menu", (cx) => menu.render(cx));
    expect("The new tab menu's space avatar shows a dot for its initial", gpui.text(gpui.byId(menu.render(), "space-s1")).split(" | ")[0], "•");

    const { default: Toast } = await import("../mods/toast-filter/main.js");
    host.props = { overlay: "o", level: "warning", title: "acme-api", body: "Draft the release post" };
    hides("A toast", new Toast().draw(gpui.context()));
    animates("A toast", (cx) => new Toast().render(cx));
    host.props = { overlay: "o", level: "warning", title: "vps", body: "vps needs login; run hc machine login vps" };
    const copied = [];
    const cx = gpui.context();
    cx.write_to_clipboard = (/** @type {string} */ text) => { copied.push(text); };
    const login = new Toast();
    click(login.draw(cx), "toast-login-copy", cx);
    expect("A login toast shows its machine masked, and Copy still copies the real command", [/vps/.test(gpui.text(login.draw(cx))), copied], [false, ["hc machine login vps"]]);
    /** @param {string} title */
    const toastTitle = (title) => { host.props = { overlay: "o", level: "error", title }; return gpui.text(new Toast().draw(gpui.context())); };
    expect("A toast title masks only the name, so an error still says what went wrong, and any other title is masked whole", [
      /^Can't pull •{4,10}$/.test(toastTitle("Can't pull acme-api")), /^•{4,10}: no command for claude$/.test(toastTitle("acme-api: no command for claude")),
      /^•{4,10} needs you$/.test(toastTitle("Draft the release post needs you")), /^•{4,10}$/.test(toastTitle("acme-api")),
      /^Can't restore •{4,10}$/.test(toastTitle("Can't restore acme-api")), /^Pulled •{4,10}$/.test(toastTitle("Pulled acme-api")), /^•{4,10} finished$/.test(toastTitle("acme-api finished")),
      /^•{4,10}: no command for claude$/.test(toastTitle("Review: no command for secret-project: no command for claude")), /^•{4,10} needs you$/.test(toastTitle("fix: no command for secret needs you")),
    ], [true, true, true, true, true, true, true, true, true]);
    host.props = { overlay: "o", level: "warning", title: "Done", body: "Draft the release post" };
    const tips = [...gpui.walk(new Toast().draw(gpui.context()))].map((el) => el.props?.tooltip).filter(Boolean);
    expect("A toast body's tooltip is masked too", [tips.length > 0, tips.some((tip) => secret.test(tip))], [true, false]);

    const { default: Agents } = await import("../mods/agent-list/main.js");
    host.agents = [
      { address: "vps/t1", space: "s1", space_name: "acme-api", status: "working", app: "claude-code", tab: "c1", seq: 1, title: "Draft the release post", program: { key: "claude", name: "Claude Code" } },
      { address: "t3", space: "s2", space_name: "blog", status: "blocked", app: "claude-code", tab: "c2", seq: 2, program: { key: "claude", name: "Claude Code" } },
    ];
    host.terminals = [{ address: "vps/t1", state: "live" }, { address: "t3", state: "live" }];
    host.spaces = [];
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    const list = Object.create(Agents.prototype);
    Object.assign(list, { listed: new Map(), folded: {}, changed: {}, active: new Set(), confirmed: new Set(), background: {}, workflows: { "vps/t1": [["login-review", "2/5"]] }, agentless: {}, ran: new Set(), hot: null, hovered: null });
    sharedState.set("agents.pins", []);
    for (const sort of ["priority", "grouped", "folder", "recent"]) {
      sharedState.set("agents.sort", sort);
      sharedState.set("space.folders", { order: ["acme"], of: { s1: "acme" } });
      hides(`The agents list by ${sort}`, list.draw(gpui.context()), sort === "priority" ? ["Needs you", "Working", "2/5"] : ["2/5"]);
    }
    animates("The agents list", (cx) => list.render(cx));
    const { default: Spaces } = await import(FOLDERS + "main.js");
    const { Sidebar } = await import(FOLDERS + "sidebar.js");
    const spaces = Object.create(Spaces.prototype);
    spaces.screen = Object.assign(Object.create(Sidebar.prototype), { view: () => gpui.div() });
    animates("The spaces sidebar", (cx) => spaces.render(cx));
    const sub = list.subRow(t, { k: { address: "t9", name: "acme-review", program: { key: "claude", name: "Claude Code" } }, depth: 0, lines: [] }, null);
    hides("A sub-agent row", sub);
    expect("A sub-agent row's screen reader label is masked", secret.test(gpui.byId(sub, "sub-t9")?.props.accessibility_label ?? "acme"), false);
    actions.splice(0);
    click(sub, "sub-t9", gpui.context());
    expect("Clicking a sub-agent row while names are hidden peeks at nothing, since its terminal would show over the cover", actions.splice(0), []);

    const bar2 = await sidebar({ space_git: "all" });
    const row = { w: { id: "s1", name: "acme-api", status: "blocked", tabs: [], active: false }, i: 0, g: { name: "blog", branch: "feat/login", ahead: 2, behind: 1, repo: "/r", linked: false }, tree: null, kids: 0, folder: null };
    hides("A space row", bar2.row(row, t), ["↑2", "↓1"]);
    hides("An archived row", bar2.archivedRow(null, { id: "a1", label: "acme-old", archived_at: 0 }, 8, t));
    const { DeleteDialog } = await import("../mods/folders/dialogs.js");
    sharedState.set("space-folders", { "": { version: 4, folder_by_space: {}, list: [{ id: "f1", name: "acme", folded: false }], archive: [{ id: "a1", label: "acme-old", archived_at: 0, tabs: [] }] } });
    hides("The delete question of a folder", new DeleteDialog({ folder: "f1", archived: null, machine: null, overlay: "o" }).view(t), ["Delete folder"]);
    hides("The delete question of an archived space", new DeleteDialog({ folder: null, archived: "a1", machine: null, overlay: "o" }).view(t), ["Delete space"]);
    const question = Object.create(Spaces.prototype);
    question.screen = Object.create(DeleteDialog.prototype);
    question.screen.view = () => gpui.div();
    animates("A folder's delete question", (cx) => question.render(cx));
    const tile = gpui.text(bar2.row(row, t)).split(" | ")[0];
    expect("A space's avatar shows a dot for its initial", tile, "•");
    hides("A folder's header", bar2.folderHead({ id: "f1", name: "acme", folded: false }, 1, null, [], t, false));
    Object.assign(bar2, { machines: [{ name: "vps", state: "connected" }], folded: new Set(["vps"]) });
    hides("A machine's header", bar2.machineSection("vps", [], t, false)[0]);
    host.layout = { id: "root", children: [{ id: "sidebar", size: { px: 60 } }] };
    hides("A space's tile in a narrow sidebar", bar2.row(row, t));
    host.layout = {};
  },

  async "privacy-frames"() {
    const { mask, maskInitial, animatePrivacy, ANIMATE_MS, FRAME_MS } = await import("../mods/tab-bar/privacy.js");
    const name = "Header mods: paths";
    const at = realNow();
    Date.now = () => at + shift;
    /** @param {boolean} on @param {number} share */
    const frame = (on, share) => {
      sharedState.set("privacy", { on, at });
      shift = share * ANIMATE_MS;
      return mask(name);
    };
    const dots = (() => { sharedState.set("privacy", { on: true, at: 0 }); return mask(name); })();
    const glyph = /[▖▗▘▙▚▛▜▝▞▟░▒▓]/;
    const onSweep = frame(true, 0.15), onRetype = frame(true, 0.75), onEnd = frame(true, 1);
    const offGrow = frame(false, 0.25), offSweep = frame(false, 0.85), offEnd = frame(false, 1);
    expect("On: glyphs cover the letters from the left at full length, then are retyped as dots from the left; off: the dots grow into glyphs, then the letters come back from the left", [
      onSweep.length === name.length && glyph.test(onSweep[0]) && onSweep.endsWith("paths"),
      onRetype.length < name.length && onRetype.length > dots.length && onRetype.startsWith("•") && glyph.test(onRetype.at(-1) ?? ""),
      onEnd,
      offGrow.length > dots.length && offGrow.length < name.length && glyph.test(offGrow),
      offSweep.length === name.length && offSweep.startsWith("Header") && glyph.test(offSweep.at(-1) ?? ""),
      offEnd,
    ], [true, true, dots, true, true, name]);
    frame(false, 0.5);
    const offInitial = maskInitial("H");
    frame(false, 1);
    expect("An avatar tile shows a dot while the names scramble back, and the letter once they are back", [offInitial, maskInitial("H")], ["•", "H"]);

    const view = {}, cx = gpui.context();
    frame(true, 0.5);
    animatePrivacy(view, cx);
    animatePrivacy(view, cx);
    const during = cx.timers.map((timer) => timer.ms);
    cx.fireTimers();
    frame(true, 0.6);
    animatePrivacy(view, cx);
    const next = cx.timers.map((timer) => timer.ms);
    cx.fireTimers();
    frame(true, 1.2);
    animatePrivacy(view, cx);
    expect("While a scramble runs a render asks for one frame 40ms on, once, and for the next after that one fired; after it, none", [during, next, cx.notified, cx.timers.length], [[FRAME_MS], [FRAME_MS], 2, 0]);
    shift = 0;
  },

  async "privacy-cover"() {
    const { default: Privacy, COVER } = await import("../mods/privacy/main.js");
    const stack = { id: "privacy-view", type: "stack", active: "view", children: [{ id: "view", type: "stack", active: "main", children: [{ id: "main" }, { id: "agent" }] }, { id: COVER }] };
    host.layout = { id: "root", children: [stack] };
    host.props = {};
    host.agents = [{ address: "t1", status: "blocked" }, { address: "t2", status: "working" }, { address: "t3", status: "working" }];
    const eye = new Privacy();
    const cx = gpui.context();
    sharedState.set("privacy.worktree-dialog", "overlay-7");
    host.commands.push("toggle");
    eye.init({}, cx);
    await tick();
    const state = /** @type {any} */ (sharedState.get("privacy"));
    expect("The toggle key turns names to dots, closes a sub-agent's peeked terminal and an open worktree dialog, and puts the cover in the terminal's place at once", [state.on, state.at > 0, opened.splice(0), actions.splice(0), sharedState.get("privacy.worktree-dialog")], [
      true, true, [], [["overlay.close", { id: "terminal-peek" }], ["overlay.close", { id: "overlay-7" }], ["layout.select", { stack: "privacy-view", child: COVER }]], null,
    ]);
    stack.active = COVER;
    host.props = { cover: true };
    const drawn = gpui.text(new Privacy().render(cx));
    expect("The cover says what is hidden and counts the agents by status, with no key named while none is bound", ["Privacy mode", "need you", "working", "Show everything", "or hold the eye to peek"].every((s) => drawn.includes(s)) && drawn.includes("2") && !drawn.includes("peek ·"), true);
    host.keys = [{ section: "layout:other", keys: "ctrl-alt-j", action: "privacy.toggle" }, { section: "global", keys: "ctrl-alt-g", action: "privacy.toggle" }, { section: "layout:herdr-kai", keys: "ctrl-alt-h", action: "privacy.toggle" }];
    const named = () => { const text = gpui.text(new Privacy().render(cx)); return text.slice(text.indexOf("or hold the eye")); };
    host.platform = "macos";
    const mac = named();
    host.platform = "linux";
    expect("The cover names the key keys.json binds to privacy.toggle in its layout, as a menu shows it", [named(), mac], ["or hold the eye to peek · Ctrl+Alt+H", "or hold the eye to peek · ⌃⌥H"]);
    host.keys = host.keys.filter((k) => k.section !== "layout:herdr-kai");
    expect("and a global key when the layout binds none", named(), "or hold the eye to peek · Ctrl+Alt+G");
    host.keys = [];
    host.agents = [{ address: "t1", status: "working" }];
    const counted = gpui.text(new Privacy().render(cx));
    host.agents = [{ address: "t1", status: "blocked" }, { address: "t2", status: "working" }, { address: "t3", status: "working" }];
    expect("The cover counts only the statuses some agent has", ["working", "need you", "done", "idle"].map((word) => counted.includes(word)), [true, false, false, false]);

    // Off: the same one step back.
    click(new Privacy().render(cx), "privacy-show", cx);
    host.props = {};
    expect("Show everything turns it off and brings the terminal back", [/** @type {any} */ (sharedState.get("privacy")).on, opened.splice(0), actions.splice(0)], [
      false, [], [["layout.select", { stack: "privacy-view", child: "view" }]],
    ]);
    stack.active = "view";

    // A restart while on: the layout came back with the terminal showing.
    eye.pressed = 1;
    eye.release();
    actions.splice(0);
    new Privacy().init({}, gpui.context());
    expect("A start while on puts the cover back", actions.splice(0), [["layout.select", { stack: "privacy-view", child: COVER }]]);
  },

  async "privacy-window-buttons"() {
    const { default: Privacy } = await import("../mods/privacy/main.js");
    const { default: TabBar } = await import("../mods/tab-bar/main.js");
    const block = { id: "privacy", size: { px: 34 } };
    host.layout = { id: "root", children: [{ id: "view", active: "main" }, block] };
    host.props = {};
    host.spaces = [{ id: "s1", name: "web", active: true, tabs: [{ id: "a", active: true }] }];
    host.panes = [];
    host.agents = [];
    host.terminals = [];
    const cx = gpui.context();
    /** @param {unknown} tree */
    const ids = (tree) => ["privacy-eye", "minimize", "maximize", "close-window"].filter((id) => gpui.byId(tree, id));
    host.window = {};
    const alone = ids(new Privacy().render(cx));
    expect("Without window buttons the eye is alone and its block keeps its width", [alone, actions.splice(0)], [["privacy-eye"], []]);
    host.window = { buttons: true };
    const eye = new Privacy().render(cx);
    const order = [...gpui.walk(eye)].map((el) => el.props?.id).filter((id) => ids(eye).includes(id));
    expect("With window buttons the eye draws Minimize, Maximize and Close after itself, 4px apart as the width counts, and widens its block to hold them", [order, eye.props.gap, actions.splice(0)], [
      ["privacy-eye", "minimize", "maximize", "close-window"], 4, [["layout.resize", { id: "privacy", px: 124 }]],
    ]);
    block.size.px = 124;
    new Privacy().render(cx);
    expect("and resizes nothing once the block is that wide", actions.splice(0), []);
    const bar = new TabBar();
    bar.init({}, gpui.context());
    expect("The tab bar leaves the window buttons to the eye when the layout holds it", ids(bar.render()), []);
    block.hidden = true;
    expect("and keeps them, with no room for the eye, when its block is hidden", [ids(bar.render()), bar.render().props.pr], [["minimize", "maximize", "close-window"], undefined]);
  },

  async "privacy-worktree"() {
    const { spaceMenuView } = await import(FOLDERS + "menus.js");
    host.spaces = [{ id: "s1", name: "acme-api", active: true, tabs: [{ id: "a", active: true }] }];
    const ids = ["space-worktree-new", "space-worktree-open", "space-worktree-remove"];
    const menu = () => spaceMenuView(t, { id: "s1", machine: null, git: "linked", folder: "/w/acme-api", overlay: "o" });
    /** @param {object} state */
    const opens = (state) => {
      sharedState.set("privacy", state);
      opened.splice(0);
      for (const id of ids) click(menu(), id);
      return opened.splice(0).map((o) => o.props.action);
    };
    expect("Herdr's worktree dialogs, which name the repository, the space and each worktree, open nothing while names are hidden, and open while shown or peeked at", [
      opens({ on: true, at: 0 }), opens({ on: true, at: 0, peek: true }), opens({ on: false, at: 0 }),
    ], [[], ["new", "open", "remove"], ["new", "open", "remove"]]);
    sharedState.set("privacy", { on: false, at: 0 });
    click(menu(), "space-worktree-open");
    expect("An open worktree dialog's id is kept for turning privacy on to close", sharedState.get("privacy.worktree-dialog"), `overlay-${opened.length}`);
    opened.splice(0);
  },

  async "privacy-peek"() {
    const { default: Privacy, COVER, HOLD_MS } = await import("../mods/privacy/main.js");
    const { mask } = await import("../mods/privacy/privacy.js");
    const stack = { id: "privacy-view", type: "stack", active: COVER, children: [{ id: "view" }, { id: COVER }] };
    host.layout = { id: "root", children: [stack] };
    host.props = {};
    sharedState.set("privacy", { on: true, at: 0 });
    const eye = new Privacy();
    const cx = gpui.context();
    eye.init({}, cx);
    const button = () => gpui.byId(eye.render(cx), "privacy-eye");
    button().handlers["on_mouse_down:left"]({}, cx);
    const waits = cx.timers.map((timer) => timer.ms);
    cx.fireTimers();
    const held = [mask("acme-api"), actions.splice(0)];
    button().handlers["on_mouse_up:left"]({}, cx);
    await tick();
    expect("Holding the eye 350ms while on shows the names and the terminal until it lets go, and letting go toggles nothing", [waits, held, mask("acme-api") === "acme-api", actions.splice(0), /** @type {any} */ (sharedState.get("privacy")).on], [
      [HOLD_MS], ["acme-api", [["layout.select", { stack: "privacy-view", child: "view" }]]], false, [["layout.select", { stack: "privacy-view", child: COVER }]], true,
    ]);
    button().handlers["on_mouse_down:left"]({}, cx);
    button().handlers["on_mouse_up:left"]({}, cx);
    await tick();
    cx.fireTimers();
    expect("A short press toggles instead", /** @type {any} */ (sharedState.get("privacy")).on, false);
    button().handlers["on_mouse_down:left"]({}, cx);
    const offWaits = cx.timers.length;
    cx.fireTimers();
    button().handlers["on_mouse_up:left"]({}, cx);
    await tick();
    expect("A long press while off turns privacy on, as a click does, and peeks at nothing", [offWaits, /** @type {any} */ (sharedState.get("privacy")).on, /** @type {any} */ (sharedState.get("privacy")).peek ?? false], [0, true, false]);
    sharedState.set("privacy", { on: false, at: 0 });
    actions.splice(0);

    // Sliding off the eye during a peek ends it, and a press that slid off toggles nothing.
    sharedState.set("privacy", { on: true, at: 0 });
    actions.splice(0);
    button().handlers["on_mouse_down:left"]({}, cx);
    cx.fireTimers();
    button().handlers.on_hover(false, cx);
    expect("Sliding off the eye ends the peek with the cover back", [/** @type {any} */ (sharedState.get("privacy")).peek, actions.splice(0).at(-1)], [false, ["layout.select", { stack: "privacy-view", child: COVER }]]);
    button().handlers["on_mouse_down:left"]({}, cx);
    button().handlers.on_hover(false, cx);
    button().handlers["on_mouse_up:left"]({}, cx);
    cx.fireTimers();
    expect("A press that slid off toggles nothing", [/** @type {any} */ (sharedState.get("privacy")).on, actions.splice(0)], [true, []]);

    // Herdr can drop the leave after a press, so window-wide moves end a peek it never reached.
    /** @param {number} x @param {string} [pressed_button] */
    const move = (x, pressed_button) => button().handlers.on_window_mouse_move({ local_position: { x, y: 5 }, bounds: { width: 26, height: 26 }, pressed_button }, cx);
    const peeking = () => /** @type {any} */ (sharedState.get("privacy")).peek;
    button().handlers["on_mouse_down:left"]({}, cx);
    cx.fireTimers();
    actions.splice(0);
    move(10, "left");
    const inside = peeking();
    move(60, "left");
    const outside = [peeking(), actions.splice(0)];
    button().handlers["on_mouse_down:left"]({}, cx);
    cx.fireTimers();
    move(10);
    expect("A window move outside the eye, or with the button let go, ends a peek; one inside with the button held keeps it", [inside, outside, peeking()],
      [true, [false, [["layout.select", { stack: "privacy-view", child: COVER }]]], false]);
    actions.splice(0);

    // The key turns it off during a hold: letting go leaves the terminal showing.
    button().handlers["on_mouse_down:left"]({}, cx);
    cx.fireTimers();
    actions.splice(0);
    sharedState.set("privacy", { ...(/** @type {any} */ (sharedState.get("privacy"))), on: false });
    button().handlers["on_mouse_up:left"]({}, cx);
    expect("A peek ending after the key turned privacy off leaves the terminal", [/** @type {any} */ (sharedState.get("privacy")).peek, actions.splice(0)], [false, []]);

    // A quit during a peek: the next start hides the names again.
    sharedState.set("privacy", { on: true, at: 0, peek: true });
    stack.active = "view";
    new Privacy().init({}, gpui.context());
    expect("A start after a quit mid-peek hides the names and puts the cover back", [mask("acme-api") === "acme-api", actions.splice(0)], [false, [["layout.select", { stack: "privacy-view", child: COVER }]]]);

    // The cover is this mod too: its start leaves the state and the layout to the eye.
    sharedState.set("privacy", { on: true, at: 0, peek: true });
    stack.active = "view";
    host.props = { cover: true };
    new Privacy().init({ cover: true }, gpui.context());
    host.props = {};
    expect("The cover's start changes nothing", [/** @type {any} */ (sharedState.get("privacy")).peek, actions.splice(0)], [true, []]);

    // A peek right after turning it on ends on dots at once, not on the rest of the scramble.
    sharedState.set("privacy", { on: true, at: Date.now() });
    stack.active = COVER;
    button().handlers["on_mouse_down:left"]({}, cx);
    cx.fireTimers();
    button().handlers["on_mouse_up:left"]({}, cx);
    expect("A peek during the scramble ends on dots", /^•{4,10}$/.test(mask("acme-api")), true);
  },

  async "path-variables-dialog"() {
    const { FOLDERS_FILE, remoteFiles } = herdr;
    const start = {
      version: 4, folder_by_space: {}, archive: [],
      list: [{ id: "f1", name: "web", folded: false, path: "{PROJECTS_DIR}/web", match: "{PROJECTS_DIR}/web, api" }],
      path_vars: { PROJECTS_DIR: "~/Projects", CLIENTS_DIR: "{PROJECTS_DIR}/clients" },
    };
    files.set(FOLDERS_FILE, JSON.stringify(start));
    sharedState.set("space-folders", { "": start });
    const { dialog, cx } = await settingsDialog({ version: 2 });
    const written = async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const { list, path_vars: vars } = json(FOLDERS_FILE);
      return { path: list[0].path, match: list[0].match, vars };
    };
    dialog.section = "Path variables";
    expect("With no machine picked, the section is this computer's, null", dialog.variableMachineOf(), null);
    expect("Path variables lists each variable, {HOME_DIR} last, and which file it is saved to", gpui.text(dialog.view(t)).includes("{CLIENTS_DIR} | {PROJECTS_DIR}/clients | {PROJECTS_DIR} | ~/Projects | {HOME_DIR} | ~ | always your home | Saved to ~/.config/herdr-kai/folders.json."), true);

    click(dialog.view(t), "variable-add", cx);
    dialog.variableName.set_value("{WORK}");
    dialog.variableFolder.set_value("{HOME_DIR}/work/");
    click(dialog.view(t), "variable-save", cx);
    expect("A new variable is saved without its braces and its trailing /, and the form closes", [(await written()).vars.WORK, dialog.variableEditing], ["{HOME_DIR}/work", null]);

    click(dialog.view(t), "variable-PROJECTS_DIR", cx);
    dialog.variableName.set_value("CODE");
    click(dialog.view(t), "variable-save", cx);
    expect("A rename is written into the folder's start folder and rules and into the variable that used it", await written(), {
      path: "{CODE}/web", match: "{CODE}/web, api", vars: { CLIENTS_DIR: "{CODE}/clients", WORK: "{HOME_DIR}/work", CODE: "~/Projects" },
    });

    const before = files.get(FOLDERS_FILE);
    /** @param {string} name @param {string} folder */
    const refused = (name, folder) => {
      dialog.editVariable(name, cx);
      dialog.variableFolder.set_value(folder);
      click(dialog.view(t), "variable-save", cx);
      return dialog.variableProblem;
    };
    expect("A folder that uses its own variable, one that loops through another, or an unknown variable is refused, and nothing is saved", [
      refused("CODE", "{CODE}/x"), refused("CODE", "{CLIENTS_DIR}/x"), refused("WORK", "{NOPE}/x"), refused("WORK", " "), (await written(), files.get(FOLDERS_FILE) === before),
    ], ["{CODE} leads back to itself, so it has no folder.", "{CODE} leads back to itself, so it has no folder.",
      "{NOPE} is not a path variable: add it in Mod settings, Path variables.", "Give the variable its folder, e.g. ~/Projects.", true]);
    dialog.variableName.set_value("CODE");
    click(dialog.view(t), "variable-save", cx);
    expect("A name already in the list is refused", dialog.variableProblem, "{CODE} is already a variable; pick it in the list.");

    dialog.editVariable("CODE", cx);
    click(dialog.view(t), "variable-delete", cx);
    expect("Delete asks first, naming the folders and variables that use it", gpui.text(dialog.view(t)),
      'Delete the variable {CODE}? | Its folder, ~/Projects, is written in its place in the folder "web", {CLIENTS_DIR}. | Keep the variable | Delete variable');
    click(dialog.view(t), "variable-delete-confirm", cx);
    expect("A deleted variable's folder is written where it was used", await written(), {
      path: "~/Projects/web", match: "~/Projects/web, api", vars: { CLIENTS_DIR: "~/Projects/clients", WORK: "{HOME_DIR}/work" },
    });

    const typed = json(FOLDERS_FILE);
    files.set(FOLDERS_FILE, JSON.stringify({ ...typed, path_vars: { ...typed.path_vars, SLASHED: "/srv/", BUILD: "{SLASHED}/build" } }));
    sharedState.set("space-folders", { "": json(FOLDERS_FILE) });
    dialog.editVariable("SLASHED", cx);
    click(dialog.view(t), "variable-delete", cx);
    click(dialog.view(t), "variable-delete-confirm", cx);
    expect("A deleted variable written by hand with a trailing / leaves no // where it was used", (await written()).vars.BUILD, "/srv/build");

    /** @param {string} name */
    const named = (name) => {
      dialog.editVariable(null, cx);
      dialog.variableName.set_value(name);
      dialog.variableFolder.set_value("/x");
      click(dialog.view(t), "variable-save", cx);
      return dialog.variableProblem;
    };
    const kept = files.get(FOLDERS_FILE);
    const form = "Start the folder with ~/, / and a name, or another variable, with no * or stray brace, e.g. ~/Projects.";
    expect("A name that is not one, {HOME_DIR}, a relative folder, $HOME or a * is refused, and nothing is saved", [
      named("1BAD"), named("{HOME_DIR}"), refused("WORK", "work"), refused("WORK", "$HOME/work"), refused("WORK", "~/w*"),
      refused("WORK", "~work"), refused("WORK", "{my-dir}/x"), refused("WORK", "{"), refused("WORK", "/"), refused("WORK", "{HOME_DIR}x"), refused("WORK", "/a/{b"),
      (await written(), files.get(FOLDERS_FILE) === kept),
    ], ["Give the variable a name: letters, digits and _, not starting with a digit.", "{HOME_DIR} is always your home; pick another name.", ...Array(9).fill(form), true]);
    const middle = "Use a variable only at the start of the folder, e.g. {CODE}/web.";
    expect("A variable past the start of a folder is refused, glued or not, and a name only JavaScript objects carry is unknown", [
      refused("WORK", "/srv/{CLIENTS_DIR}"), refused("WORK", "/srv{HOME_DIR}"), refused("WORK", "{CODE}/x{HOME_DIR}"), refused("WORK", "{constructor}/x"), (await written(), files.get(FOLDERS_FILE) === kept),
    ], [middle, middle, middle,
      "{constructor} is not a path variable: add it in Mod settings, Path variables.", true]);
    const plain = [];
    for (const folder of ["~/~backup", "/srv/~old", "/srv//web//"]) {
      plain.push(refused("WORK", folder), (await written()).vars.WORK);
    }
    expect("A plain folder with ~ inside a name or a doubled / is saved, the / made single", plain, [null, "~/~backup", null, "/srv/~old", null, "/srv/web"]);

    /** @param {(data: any) => any} edit */
    const handEdit = (edit) => {
      files.set(FOLDERS_FILE, JSON.stringify(edit(json(FOLDERS_FILE))));
      sharedState.set("space-folders", { "": json(FOLDERS_FILE) });
    };
    handEdit((data) => ({ ...data, list: [{ ...data.list[0], match: "{WORK}/a, {WORK}/b" }] }));
    dialog.editVariable("WORK", cx);
    dialog.variableName.set_value("JOB");
    click(dialog.view(t), "variable-save", cx);
    expect("A rename reaches every use of the variable in one rule", (await written()).match, "{JOB}/a, {JOB}/b");

    dialog.editVariable(null, cx);
    dialog.variableName.set_value("KEYED");
    dialog.variableFolder.set_value("/keyed");
    press(gpui.byId(dialog.view(t), "variable-edit"), "enter", cx);
    const entered = (await written()).vars.KEYED;
    dialog.editVariable(null, cx);
    dialog.variableName.set_value("ESCAPED");
    dialog.variableFolder.set_value("/escaped");
    press(gpui.byId(dialog.view(t), "variable-edit"), "escape", cx);
    expect("Enter in the form saves it, and Escape closes it with nothing saved", [entered, dialog.variableEditing, Object.hasOwn((await written()).vars, "ESCAPED")], ["/keyed", null, false]);

    handEdit((data) => ({ ...data, list: [{ ...data.list[0], path: "{KEYED}/a", match: "api" }] }));
    dialog.editVariable("KEYED", cx);
    click(dialog.view(t), "variable-delete", cx);
    expect("The delete question names a folder that uses the variable only in its start folder", gpui.text(dialog.view(t)).includes('the folder "web"'), true);
    dialog.variableDeleting = null;
    handEdit((data) => ({ ...data, list: [{ ...data.list[0], path: "/elsewhere", match: "{KEYED}/a" }] }));
    dialog.editVariable("KEYED", cx);
    click(dialog.view(t), "variable-delete", cx);
    expect("The delete question names a folder that uses the variable only in its rules", gpui.text(dialog.view(t)).includes('the folder "web"'), true);
    click(dialog.view(t), "variable-delete-confirm", cx);
    await written();

    handEdit((data) => ({ ...data, path_vars: { ...data.path_vars, LOOP: "{LOOP}/x" } }));
    dialog.editVariable("LOOP", cx);
    click(dialog.view(t), "variable-delete", cx);
    const loopQuestion = gpui.text(dialog.view(t));
    dialog.variableDeleting = null;
    handEdit(({ path_vars: { LOOP: _loop, ...others }, ...data }) => ({ ...data, path_vars: others }));
    expect("A variable written by hand to name itself is not listed as its own user", loopQuestion.includes("{LOOP}."), false);

    handEdit((data) => ({ ...data, list: [{ ...data.list[0], path: "{GHOST}/a" }], path_vars: { ...data.path_vars, GHOST: "/ghost" } }));
    const { GHOST: _, ...withoutGhost } = json(FOLDERS_FILE).path_vars;
    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), path_vars: withoutGhost }));
    dialog.editVariable("GHOST", cx);
    click(dialog.view(t), "variable-delete", cx);
    click(dialog.view(t), "variable-delete-confirm", cx);
    expect("Deleting a variable already removed from the file by hand leaves its uses as they are", (await written()).path, "{GHOST}/a");

    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), path_vars: { ...json(FOLDERS_FILE).path_vars, HAND: "/hand" } }));
    dialog.editVariable(null, cx);
    dialog.variableName.set_value("HAND");
    dialog.variableFolder.set_value("/mine");
    click(dialog.view(t), "variable-save", cx);
    expect("A variable of the same name written by hand after the list was read is kept, and a toast says the typed one was not saved",
      [(await written()).vars.HAND, notified.at(-1)?.title, notified.at(-1)?.body], ["/hand", "Variable not saved", "{HAND} is already in ~/.config/herdr-kai/folders.json, so it was kept as it is there."]);

    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), path_vars: { ...json(FOLDERS_FILE).path_vars, SAME: "/same" } }));
    const toasts = notified.length;
    dialog.editVariable(null, cx);
    dialog.variableName.set_value("SAME");
    dialog.variableFolder.set_value("/same");
    click(dialog.view(t), "variable-save", cx);
    expect("A variable already in the file with the very value typed, as a retried save leaves it, is saved with no toast", [(await written()).vars.SAME, notified.length], ["/same", toasts]);

    dialog.editVariable("SAME", cx);
    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), path_vars: { ...json(FOLDERS_FILE).path_vars, SAME: "/edited" } }));
    dialog.variableFolder.set_value("/edited");
    click(dialog.view(t), "variable-save", cx);
    expect("An edit the file already holds, as a retried save leaves it, is saved with no toast", [(await written()).vars.SAME, notified.length], ["/edited", toasts]);

    dialog.editVariable("SAME", cx);
    const { SAME: _same, ...withoutSame } = json(FOLDERS_FILE).path_vars;
    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), path_vars: { ...withoutSame, RENAMED: "/edited" } }));
    dialog.variableName.set_value("RENAMED");
    click(dialog.view(t), "variable-save", cx);
    expect("A rename the file already holds, as a retried save leaves it, is saved with no toast", [(await written()).vars.RENAMED, Object.hasOwn((await written()).vars, "SAME"), notified.length], ["/edited", false, toasts]);

    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), path_vars: { ...json(FOLDERS_FILE).path_vars, NUMBER: 1 } }));
    sharedState.set("space-folders", { "": json(FOLDERS_FILE) });
    dialog.editVariable(null, cx);
    dialog.variableName.set_value("NUMBER");
    dialog.variableFolder.set_value("/number");
    click(dialog.view(t), "variable-save", cx);
    expect("A name whose hand-written value is not text can be added, and the text replaces it", [dialog.variableProblem, (await written()).vars.NUMBER], [null, "/number"]);

    handEdit((data) => ({ ...data, list: [{ ...data.list[0], match: "{COMMA}/web" }], path_vars: { ...data.path_vars, COMMA: "/srv/a,b" } }));
    dialog.editVariable("COMMA", cx);
    click(dialog.view(t), "variable-delete", cx);
    click(dialog.view(t), "variable-delete-confirm", cx);
    expect("A variable whose folder holds a comma is kept when a rule uses it, since the comma would split that rule in two", [(await written()).match, notified.at(-1)?.body],
      ["{COMMA}/web", '{COMMA} is kept: its folder, /srv/a,b, holds a comma, and written into the rules of the folder "web" it would split them in two. Take it out of those rules first.']);

    handEdit((data) => ({ ...data, list: [{ ...data.list[0], match: "api" }], path_vars: { ...data.path_vars, FIRST: "/first", SECOND: "/second" } }));
    dialog.editVariable("FIRST", cx);
    dialog.variableFolder.set_value("{SECOND}/x");
    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), path_vars: { ...json(FOLDERS_FILE).path_vars, SECOND: "{FIRST}/y" } }));
    click(dialog.view(t), "variable-save", cx);
    expect("A save that a variable changed in the file since would make loop is not stored, and a toast says why", [(await written()).vars.FIRST, notified.at(-1)?.title, notified.at(-1)?.body],
      ["/first", "Variable not saved", "{FIRST} leads back to itself, so it has no folder."]);

    sharedState.set("space-folders", { "": json(FOLDERS_FILE) });
    dialog.editVariable("FIRST", cx);
    dialog.variableFolder.set_value("/mine");
    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), path_vars: { ...json(FOLDERS_FILE).path_vars, FIRST: "/theirs" } }));
    click(dialog.view(t), "variable-save", cx);
    expect("An edit of a variable changed in the file since the form opened keeps the file's value, and a toast says so", [(await written()).vars.FIRST, notified.at(-1)?.body],
      ["/theirs", "{FIRST} changed in ~/.config/herdr-kai/folders.json since you opened it, so it was kept as it is there."]);

    sharedState.set("space-folders", { "": json(FOLDERS_FILE) });
    dialog.editVariable("FIRST", cx);
    click(dialog.view(t), "variable-delete", cx);
    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), list: [{ ...json(FOLDERS_FILE).list[0], path: "{FIRST}/new" }] }));
    click(dialog.view(t), "variable-delete-confirm", cx);
    expect("A delete confirmed after the variable's uses changed in the file is not done, and a toast says so", [(await written()).vars.FIRST, notified.at(-1)?.title, notified.at(-1)?.body],
      ["/theirs", "Variable not deleted", "{FIRST} changed in ~/.config/herdr-kai/folders.json since you were asked, so it was kept; delete it again."]);

    handEdit((data) => ({ ...data, list: [{ ...data.list[0], path: "/elsewhere" }] }));
    dialog.editVariable("FIRST", cx);
    click(dialog.view(t), "variable-delete", cx);
    files.set(FOLDERS_FILE, JSON.stringify({ ...json(FOLDERS_FILE), path_vars: { ...json(FOLDERS_FILE).path_vars, FIRST: "/moved" } }));
    click(dialog.view(t), "variable-delete-confirm", cx);
    expect("A delete confirmed after the variable's folder changed in the file is not done, and a toast says so", [(await written()).vars.FIRST, notified.at(-1)?.body],
      ["/moved", "{FIRST} changed in ~/.config/herdr-kai/folders.json since you were asked, so it was kept; delete it again."]);

    handEdit((data) => ({ ...data, path_vars: { ...data.path_vars, LONE: "/srv/c,d" } }));
    dialog.editVariable("LONE", cx);
    click(dialog.view(t), "variable-delete", cx);
    click(dialog.view(t), "variable-delete-confirm", cx);
    expect("A variable whose folder holds a comma is deleted when no rule uses it", Object.hasOwn((await written()).vars, "LONE"), false);

    handEdit((data) => ({ ...data, path_vars: { ...data.path_vars, ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`DEEP${i}`, i ? `{DEEP${i - 1}}/d` : "/d"])) } }));
    expect("A variable nested past the limit is refused as too deep, not as a loop", refused("JOB", "{DEEP8}/x"), "{JOB} goes through more than 8 variables, so it has no folder.");
    expect("A folder that pushes a variable built on it past the limit is refused, and one already past it is not counted", refused("DEEP0", "{FIRST}/d"),
      "With {DEEP0} as {FIRST}/d, {DEEP7} goes through more than 8 variables, so it has no folder.");

    handEdit((data) => ({ ...data, path_vars: { ...data.path_vars, ...Object.fromEntries(Array.from({ length: 29 }, (_, i) => [`TWICE${i}`, i < 28 ? `{TWICE${i + 1}}{TWICE${i + 1}}` : "/end"])) } }));
    const timed = Date.now();
    expect("A variable naming the next one twice, 28 deep, is refused at once", [refused("JOB", "{TWICE0}/x"), Date.now() - timed < 1000],
      ["{JOB} goes through more than 8 variables, so it has no folder.", true]);

    handEdit((data) => ({ ...data, path_vars: { ...data.path_vars, BAD: "{BAD}".repeat(10) } }));
    const repeated = Date.now();
    expect("A hand-written variable naming itself ten times slows no other save", [refused("JOB", "/job"), (await written()).vars.JOB, Date.now() - repeated < 1000], [null, "/job", true]);
    handEdit((data) => { const { BAD: _bad, ...rest } = data.path_vars ?? {}; return { ...data, path_vars: rest }; });

    /** @type {(path: string) => void} */
    let answer = () => {};
    herdr.host.pick = () => new Promise((resolve) => { answer = resolve; });
    dialog.editVariable("JOB", cx);
    click(dialog.view(t), "variable-choose", cx);
    await new Promise((resolve) => setTimeout(resolve, 10));
    answer(`${herdr.HOME}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const homeShown = dialog.variableFolder.value();
    click(dialog.view(t), "variable-choose", cx);
    await new Promise((resolve) => setTimeout(resolve, 10));
    dialog.editVariable("HAND", cx);
    answer("/late");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect("Choose… shows your home as ~, and an answer that comes after the form changed is dropped", [homeShown, dialog.variableFolder.value()], ["~", "/hand"]);
    herdr.host.pick = null;
    dialog.closeVariable();

    files.set(SETTINGS, JSON.stringify({ version: 2, folder_delete: "now" }));
    await (await import(FOLDERS + "handoff.js")).readSettings();
    dialog.editVariable("HAND", cx);
    click(dialog.view(t), "variable-delete", cx);
    expect("With deleting set to not ask, Delete deletes at once", [dialog.variableDeleting ?? null, Object.hasOwn((await written()).vars, "HAND")], [null, false]);
    files.set(SETTINGS, JSON.stringify({ version: 2 }));
    await (await import(FOLDERS + "handoff.js")).readSettings();

    const box = { version: 4, list: [{ name: "shop", path: "{SITES}/shop", match: "" }], folder_by_space: {}, archive: [], path_vars: { SITES: "/srv/sites" } };
    remoteFiles.set("box", JSON.stringify(box));
    herdr.host.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
    sharedState.set("space-folders", { ...sharedState.get("space-folders"), box });
    handEdit((data) => ({ ...data, path_vars: { ...data.path_vars, SITES: "/local/sites" } }));
    sharedState.set("space-folders", { ...sharedState.get("space-folders"), box });
    const local = files.get(FOLDERS_FILE);
    click(dialog.view(t), "variable-machine-box", cx);
    dialog.editVariable("SITES", cx);
    const boxForm = dialog.variableFolder.value();
    dialog.closeVariable();
    expect("With another machine picked, its list and its form show that machine's variable, not this computer's of the same name",
      [boxForm, gpui.text(dialog.view(t)).includes("/srv/sites"), gpui.text(dialog.view(t)).includes("/local/sites")], ["/srv/sites", true, false]);
    click(dialog.view(t), "variable-add", cx);
    dialog.variableName.set_value("SHOP");
    dialog.variableFolder.set_value("{SITES}/shop");
    click(dialog.view(t), "variable-save", cx);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect("Another machine's variable is checked against that machine's variables and saved to its file alone",
      [JSON.parse(remoteFiles.get("box") ?? "null")?.path_vars, files.get(FOLDERS_FILE) === local, gpui.text(dialog.view(t)).includes("Saved to ~/.config/herdr-kai/folders.json on box.")],
      [{ SITES: "/srv/sites", SHOP: "{SITES}/shop" }, true, true]);
    dialog.editVariable(null, cx);
    dialog.variableName.set_value("NOPE_HERE");
    dialog.variableFolder.set_value("{NOPE}/x");
    click(dialog.view(t), "variable-save", cx);
    expect("An unknown variable on another machine is named with that machine", dialog.variableProblem, "{NOPE} is not a path variable on box: add it in Mod settings, Path variables.");
    dialog.closeVariable();

    click(dialog.view(t), "variable-add", cx);
    const remoteForm = gpui.text(dialog.view(t)).includes("Choose…");
    dialog.closeVariable();
    dialog.editVariable("SITES", cx);
    click(dialog.view(t), "variable-delete", cx);
    const boxQuestion = gpui.text(dialog.view(t)).startsWith('Delete the variable {SITES} on box? | Its folder, /srv/sites, is written in its place in the folder "shop", {SHOP}.');
    click(dialog.view(t), "variable-delete-confirm", cx);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect("Another machine's form has no Choose…, its delete question names the machine, and deleting there changes that machine's file alone",
      [remoteForm, boxQuestion, JSON.parse(remoteFiles.get("box") ?? "null")?.path_vars, files.get(FOLDERS_FILE) === local], [false, true, { SHOP: "/srv/sites/shop" }, true]);

    const boxFile = remoteFiles.get("box");
    dialog.editVariable("SHOP", cx);
    herdr.host.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "unavailable" }];
    dialog.variableFolder.set_value("/elsewhere");
    click(dialog.view(t), "variable-save", cx);
    const gone = dialog.variableProblem;
    click(dialog.view(t), "variable-delete", cx);
    click(dialog.view(t), "variable-delete-confirm", cx);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect("A form or delete question opened for a machine that then disconnects saves and deletes nothing, on that machine or here",
      [gone, notified.at(-1)?.body, remoteFiles.get("box") === boxFile, files.get(FOLDERS_FILE) === local],
      ["box is no longer connected, so nothing was saved.", "box is no longer connected, so {SHOP} was kept.", true, true]);

    herdr.host.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "unavailable" }];
    expect("A machine that is no longer connected is not offered, and the section goes back to this computer",
      [gpui.text(dialog.view(t)).includes("Machine"), gpui.text(dialog.view(t)).includes("Saved to ~/.config/herdr-kai/folders.json.")], [false, true]);

    files.set(FOLDERS_FILE, "{ broken");
    await (await import(FOLDERS + "store.js")).readFolders(null).catch(() => null);
    click(dialog.view(t), "variable-add", cx);
    dialog.variableName.set_value("LOST");
    dialog.variableFolder.set_value("/lost");
    click(dialog.view(t), "variable-save", cx);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const refusal = dialog.variableProblem;
    dialog.closeVariable();
    const brokenText = gpui.text(dialog.view(t));
    expect("A folders file that does not parse is not written over, Save says why, and the section says it instead of where it saves",
      [files.get(FOLDERS_FILE), refusal?.endsWith("Until it is fixed, changes made here are not saved."), brokenText.includes("Saved to"), brokenText.includes(refusal ?? "?"), brokenText.includes("{LOST}")], ["{ broken", true, false, true, false]);

    dialog.editVariable("JOB", cx);
    click(dialog.view(t), "variable-delete", cx);
    const deleteRefusal = [dialog.variableProblem === refusal, dialog.variableDeleting];
    dialog.dropVariable("JOB", null);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect("While the folders file does not parse, Delete is refused with the same note, and a delete already asked says so in a toast",
      [...deleteRefusal, notified.at(-1)?.title, notified.at(-1)?.body === refusal, files.get(FOLDERS_FILE)], [true, null, "Variable not deleted", true, "{ broken"]);
    dialog.closeVariable();

    const { readFolders, foldersProblem } = await import(FOLDERS + "store.js");
    sharedState.set("space-folders.problems", { "": "Broken in the sidebar." });
    dialog.editVariable("JOB", cx);
    click(dialog.view(t), "variable-save", cx);
    const elsewhere = [dialog.variableProblem, gpui.text(dialog.view(t)).includes("Saved to")];
    dialog.closeVariable();
    sharedState.set("space-folders.problems", {});
    expect("A broken file another window's copy of the mod read refuses Save here, and the section says so", elsewhere, ["Broken in the sidebar.", false]);
    const good = JSON.stringify(sharedState.get("space-folders")[""]);
    files.set(FOLDERS_FILE, good);
    await readFolders(null);
    const mended = [foldersProblem(null), gpui.text(dialog.view(t)).includes("Saved to ~/.config/herdr-kai/folders.json.")];
    files.set(FOLDERS_FILE, "{ broken");
    await readFolders(null).catch(() => null);
    files.delete(FOLDERS_FILE);
    await readFolders(null);
    const removed = foldersProblem(null);
    hooks.exec = (command, args) => (command === "sh" && /cat \S+folders\.json$/.test(args[1]) ? { code: 1, stdout: "", stderr: "Permission denied" } : null);
    await readFolders(null).catch(() => null);
    hooks.exec = null;
    const unreadable = foldersProblem(null);
    files.set(FOLDERS_FILE, good);
    await readFolders(null);
    expect("The broken note goes once the file is mended or deleted, and a file that cannot be read gets one too",
      [...mended, removed, unreadable], [null, true, null, "~/.config/herdr-kai/folders.json: it could not be read: Permission denied. Until it is fixed, changes made here are not saved."]);
    hooks.exec = (command, args) => {
      if (command !== "sh" || !/cat \S+folders\.json$/.test(args[1])) return null;

      hooks.exec = null;
      return new Promise((resolve) => setTimeout(() => resolve({ code: 1, stdout: "", stderr: "Permission denied" }), 30));
    };
    const late = readFolders(null).catch(() => null);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await readFolders(null);
    await late;
    expect("A failed read that ends after a newer read succeeded leaves no broken note", foldersProblem(null), null);

    const vars = Object.keys(JSON.parse(good).path_vars ?? {});
    hooks.exec = (command, args) => {
      if (command === "sh" && args[1].includes("$HOME")) return { code: 0, stdout: HOME, stderr: "" };
      if (command === "sh" && args[1].startsWith("ls -d")) return { code: 0, stdout: args[3] === `${HOME}/Projects/w` ? `${HOME}/Projects/web/\n` : "", stderr: "" };
      return command === "sh" ? null : { code: 1, stdout: "", stderr: "" };
    };
    dialog.editVariable(vars[0], cx);
    dialog.variableFolder.type("{", cx);
    const others = dialog.variableHints;
    press(dialog.view(t), "down", cx);
    const moved = dialog.variableHintAt;
    dialog.variableFolder.type("~/Projects/w", cx);
    await cx.settle();
    const folders = dialog.variableHints;
    dialog.view(t).handlers.on_key_down({ key: "tab", modifiers: { shift: true } }, cx);
    const backTab = dialog.variableFolder.value();
    press(dialog.view(t), "tab", cx);
    await cx.settle();
    const taken = dialog.variableFolder.value();
    dialog.variableFolder.type("~/Projects/w", cx);
    await cx.settle();
    click(dialog.view(t), "variable-hints-0", cx);
    const clicked = dialog.variableFolder.value();
    dialog.variableFolder.type("{", cx);
    press(dialog.view(t), "escape", cx);
    const escaped = [dialog.variableHints, Boolean(dialog.variableEditing)];
    dialog.variableFolder.type("~/Projects/w", cx);
    await cx.settle();
    dialog.variableName.emit("focus", cx);
    const leftFolder = dialog.variableHints;
    dialog.variableFolder.type("~/Projects/w", cx);
    await cx.settle();
    herdr.host.pick = async () => `${HOME}/Music`;
    click(dialog.view(t), "variable-choose", cx);
    await cx.settle();
    delete herdr.host.pick;
    const chosen = [dialog.variableFolder.value(), dialog.variableHints];
    /** @type {(value: unknown) => void} */
    let lsReply = () => {};
    let lsAsked = false;
    const slow = hooks.exec;
    hooks.exec = (command, args, options) => command === "sh" && args[1].startsWith("ls -d") ? new Promise((resolve) => { lsAsked = true; lsReply = resolve; }) : slow(command, args, options);
    dialog.variableFolder.type("{", cx);
    dialog.variableFolder.type("~/Projects/w", cx);
    while (!lsAsked) await new Promise((resolve) => setTimeout(resolve, 0));
    const pending = dialog.variableHints;
    dialog.closeVariable();
    dialog.editVariable(vars[0], cx);
    lsReply({ code: 0, stdout: `${HOME}/Projects/web/\n`, stderr: "" });
    await cx.settle();
    const lateLs = dialog.variableHints;
    lsAsked = false;
    dialog.variableFolder.type("~/Projects/w", cx);
    while (!lsAsked) await new Promise((resolve) => setTimeout(resolve, 0));
    lsReply({ code: 0, stdout: `${HOME}/Projects/web/\n`, stderr: "" });
    await cx.settle();
    lsAsked = false;
    dialog.variableFolder.type("~/Projects/we", cx);
    while (!lsAsked) await new Promise((resolve) => setTimeout(resolve, 0));
    const stillFit = dialog.variableHints;
    lsReply({ code: 0, stdout: `${HOME}/Projects/web/\n`, stderr: "" });
    await cx.settle();
    lsAsked = false;
    dialog.variableFolder.type("~/Projects/w", cx);
    while (!lsAsked) await new Promise((resolve) => setTimeout(resolve, 0));
    press(dialog.view(t), "escape", cx);
    lsReply({ code: 0, stdout: `${HOME}/Projects/web/\n`, stderr: "" });
    await cx.settle();
    const escapedLate = [dialog.variableHints, Boolean(dialog.variableEditing)];
    const cleared = [];
    for (const blank of ["", "  "]) {
      lsAsked = false;
      dialog.variableFolder.type("~/Projects/w", cx);
      while (!lsAsked) await new Promise((resolve) => setTimeout(resolve, 0));
      lsReply({ code: 0, stdout: `${HOME}/Projects/web/\n`, stderr: "" });
      await cx.settle();
      dialog.variableFolder.type(blank, cx);
      cleared.push(dialog.variableHints);
    }
    hooks.exec = slow;
    dialog.closeVariable();
    hooks.exec = null;
    expect("The variable form's Folder lists the other variables on {, never the one edited, and Down moves along them; it lists folders under a typed path, takes one with Tab or a click but not Shift+Tab, Escape closes the list first and for good, and the list closes when Name takes the focus, after Choose…, and while a path waits for its folders, but for the hints that still fit, and once the field is emptied, and for a folder list answering a form since closed",
      [others, moved, folders, backTab, taken, clicked, escaped, leftFolder, chosen, pending, stillFit, escapedLate, cleared, lateLs],
      [[...vars.slice(1), "HOME_DIR"].map((n) => `{${n}}`), 1, ["~/Projects/web"], "~/Projects/w", "~/Projects/web", "~/Projects/web", [[], true], [], ["~/Music", []], [], ["~/Projects/web"], [[], true], [[], []], []]);

    herdr.host.machines = [{ name: null, layout: "ready" }, { name: "fresh", layout: "ready" }, { name: "asleep", layout: "unavailable" }, { name: "booting", layout: "loading" }];
    click(dialog.view(t), "variable-machine-fresh", cx);
    click(dialog.view(t), "variable-add", cx);
    dialog.variableName.set_value("CODE");
    dialog.variableFolder.set_value("~/code");
    click(dialog.view(t), "variable-save", cx);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect("A connected machine with no folders file yet is offered under Machine, an unavailable or loading one is not, and its first variable makes its file",
      [JSON.parse(remoteFiles.get("fresh") ?? "null")?.path_vars, gpui.text(dialog.view(t)).includes("asleep"), gpui.text(dialog.view(t)).includes("booting")], [{ CODE: "~/code" }, false, false]);
    /** @type {(string | null)[]} */
    const asked = [];
    hooks.exec = (command, args, options) => {
      if (command === "sh" && args[1].includes("$HOME")) return { code: 0, stdout: HOME, stderr: "" };
      if (command === "sh" && args[1].startsWith("ls -d")) asked.push(options?.on ?? null);
      return command === "sh" && args[1].startsWith("ls -d") ? { code: 0, stdout: "", stderr: "" } : null;
    };
    dialog.editVariable("CODE", cx);
    dialog.variableFolder.type("{", cx);
    const remoteVars = dialog.variableHints;
    dialog.variableFolder.type("~/w", cx);
    await cx.settle();
    dialog.closeVariable();
    hooks.exec = null;
    expect("A variable of another machine lists that machine's variables and asks that machine for its folders", [remoteVars, asked], [["{HOME_DIR}"], ["fresh"]]);
    herdr.host.machines = [];
  },

  async "newline-value"() {
    // Another variable whose value holds a line starting with `CLAUDE_CONFIG_DIR=`, placed before the real one.
    const { found, home } = await agentUnder((home) => `bash -c 'f() ( exec env -i PATH="$PATH" NOTE="$(printf "x\\nCLAUDE_CONFIG_DIR=/spoof")" CLAUDE_CONFIG_DIR="$0/acct" sleep 30 ); f' '${home}'`, "acct");
    expect("The agent's own CLAUDE_CONFIG_DIR is read, not a line inside another value", [found?.session, found?.env], ["chat-1", { CLAUDE_CONFIG_DIR: `${home}/acct` }]);
  },

  async "waiting-follows-agent"() {
    const { default: Agents } = await import("../mods/agent-list/main.js");
    /** @param {string} address @param {string} [app] */
    const agent = (address, app = "claude-code") => ({ address, space: "s1", space_name: "s1", status: "idle", app, tab: `c-${address}`, seq: 1 });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    sharedState.set("agents.sort", "priority");
    sharedState.set("agents.pins", []);
    const list = Object.create(Agents.prototype);
    Object.assign(list, { listed: new Map(), folded: {}, changed: {}, active: new Set(), confirmed: new Set(), background: {}, workflows: {}, agentless: {}, ran: new Set(), hot: null, hovered: null });
    const cx = gpui.context();
    const marked = () => Object.keys(sharedState.get("agents.waiting") ?? {}).sort();
    /** Draws the list after `ms` more, its terminal t1 running `app` (null: back to its shell). @param {number} ms @param {string | null} app */
    const after = (ms, app) => {
      shift += ms;
      host.agents = [...(app ? [agent("t1", app)] : []), agent("t2")];
      host.terminals = [{ address: "t1", state: "live" }, { address: "t2", state: "live" }];
      list.draw(cx);
    };

    sharedState.set("agents.waiting", { t1: 1, t2: 1 });
    after(0, "claude-code");
    after(1000, null);
    expect("An agent marked Waiting that just quit to its shell keeps its mark for a moment", marked(), ["t1", "t2"]);
    after(1000, "codex");
    after(5000, "codex");
    expect("An agent back in its terminal within the moment keeps the mark, whichever agent it is", marked(), ["t1", "t2"]);

    after(0, null);
    shift += 2000;
    list.draw(cx);
    expect("A terminal left without an agent for the moment loses its mark, the other agent's mark stays", marked(), ["t2"]);
    after(1000, "opencode");
    expect("The next agent started in that terminal is not waiting", marked(), ["t2"]);

    sharedState.set("agents.waiting", { t1: 1, t2: 1 });
    after(0, null);
    after(3000, "claude-code");
    expect("An agent started after the moment, with nothing drawn in between, finds the mark gone", marked(), ["t2"]);
    sharedState.set("agents.waiting", {});
    shift = 0;
  },

  async "waiting-quit-unseen"() {
    const { default: Agents } = await import("../mods/agent-list/main.js");
    /** @param {string} address */
    const agent = (address) => ({ address, space: "s1", space_name: "s1", status: "idle", app: "claude-code", tab: `c-${address}`, seq: 1 });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    sharedState.set("agents.sort", "priority");
    sharedState.set("agents.pins", []);
    const marked = () => Object.keys(sharedState.get("agents.waiting") ?? {}).sort();
    /** A fresh list, as after a start of Herdr, and its every-second check. */
    const start = () => {
      const cx = gpui.context();
      /** @type {((cx: any) => void)[]} */
      const every = [];
      cx.timer.every = (/** @type {number} */ _ms, /** @type {(cx: any) => void} */ fn) => { every.push(fn); return { cancel() {} }; };
      const list = new Agents();
      list.init(null, cx);
      const check = every.find((fn) => String(fn).includes("prune"));
      return { list, cx, check: () => check?.(cx) };
    };
    /** Sets terminal t1 to run an agent or not (`program`: Herdr knows it runs one, though it reports no status yet). @param {"listed" | "program" | null} t1 */
    const set = (t1) => {
      host.agents = [...(t1 === "listed" ? [agent("t1")] : []), agent("t2")];
      host.terminals = [{ address: "t1", state: "live", ...(t1 === "program" ? { program: { agent: true } } : {}) }, { address: "t2", state: "live" }];
    };

    sharedState.set("agents.waiting", { t1: 1, t2: 1 });
    let { check } = start();
    set("listed");
    check();
    set(null);
    for (let n = 0; n < 3; n++) { shift += 1000; check(); }
    expect("An agent that quit while the list was not drawn loses its mark, the other agent's mark stays", marked(), ["t2"]);

    sharedState.set("agents.waiting", { t1: 1, t2: 1 });
    ({ check } = start());
    set("listed");
    check();
    set(null);
    for (let n = 0; n < 6; n++) { shift += 500; check(); }
    expect("A mark goes once its grace ends, however often the list looks in between", marked(), ["t2"]);

    sharedState.set("agents.waiting", { t1: 1, t2: 1 });
    ({ check } = start());
    set("listed");
    check();
    set("program");
    for (let n = 0; n < 4; n++) { shift += 1000; check(); }
    expect("A terminal Herdr knows runs an agent keeps its mark before the agent reports a status", marked(), ["t1", "t2"]);

    sharedState.set("agents.waiting", { t1: 1, t2: 1 });
    ({ check } = start());
    set(null);
    for (let n = 0; n < 5; n++) { shift += 1000; check(); }
    set("listed");
    shift += 1000;
    check();
    expect("After a restart a chat brought back into its terminal's bare shell some seconds later keeps its mark", marked(), ["t1", "t2"]);
    sharedState.set("agents.waiting", {});
    shift = 0;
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
    expect("A marked agent leaves Pinned, comes last in the agent order and counts from the mark; its opened group stays open, and a machine not heard from keeps its marks", [groups(parked), host.order, gpui.text(gpui.byId(parked, "when-t1")), Object.keys(sharedState.get("agents.waiting") ?? {})], [["sec-1", "waiting"], ["t2", "t1"], "2h", ["t1", "box/t9"]]);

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

  async "agent-waiting-folder"() {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    const { default: Agents } = await import("../mods/agent-list/main.js");
    const agent = (/** @type {string} */ address, /** @type {string} */ space) => ({ address, space, space_name: `${space}-name`, status: "idle", app: "claude-code", tab: `c-${address}`, seq: 1 });
    host.agents = [agent("t1", "s1"), agent("t2", "s1"), agent("t3", "s2")];
    host.terminals = host.agents.map(({ address }) => ({ address, state: "live" }));
    host.layout = {};
    sharedState.set("space.folders", { order: ["work", "home"], of: { s1: "work", s2: "home" } });
    sharedState.set("agents.sort", "folder");
    sharedState.set("agents.pins", []);
    sharedState.set("agents.waiting", { t2: Date.now() - 2 * 3600000 });
    const list = Object.create(Agents.prototype);
    // Waiting opened by hand, home folded: both keys must outlive `prune`.
    Object.assign(list, { listed: new Map(), folded: { waiting: false, "fo-home": true, gone: true }, changed: {}, active: new Set(), confirmed: new Set(), background: {}, workflows: {}, agentless: {}, ran: new Set(), hot: null, hovered: null });
    const root = list.draw(gpui.context());
    // Each row under the group header drawn above it.
    /** @type {Record<string, string[]>} */
    const under = {};
    let head = "";
    for (const element of gpui.walk(root)) {
      const id = element.props?.id ?? "";
      if (/^(fo-|waiting$|pinned$)/.test(id)) under[(head = id)] = [];
      else if (/^ag-/.test(id) && head) under[head].push(id.slice(3));
    }
    expect("Grouped by folder, a waiting agent leaves its folder's group for Waiting at the bottom, comes last in the agent order, and the fold keys of both stay",
      [under, host.order, list.folded], [{ "fo-work": ["t1"], "fo-home": [], waiting: ["t2"] }, ["t1", "t3", "t2"], { waiting: false, "fo-home": true }]);
    expect("Grouped by folder, a waiting row names its space and counts from the mark", [gpui.text(gpui.byId(root, "ag-t2")).includes("s1-name"), gpui.text(gpui.byId(root, "when-t2"))], [true, "2h"]);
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
    expect("The sort button shows Recent activity's icon and opens a menu tall enough for four sorts and the Priority inside groups switch; Active now is in the working color", [buttonIcon, /** @type {any} */ (opened.at(-1)).height, nowColor], ["mods/agent-list/history.svg", 175, "theme.working"]);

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

    // Herdr starts with t1 still named busy and its sub-agent t8 working; t8 finishes before the first read of the footers.
    stored.changed = JSON.stringify({ t1: { s: "idle", at: noon - 2 * 1440 * minute } });
    sharedState.set("agents.busy", ["t1"]);
    host.terminals = [{ address: "t1", state: "live" }, { address: "t8", parent: "t1", state: "live", status: "working" }];
    const started = new Agents();
    started.init(null, gpui.context());
    started.draw(cx);
    host.terminals = [{ address: "t1", state: "live" }, { address: "t8", parent: "t1", state: "live", status: "done" }];
    /** @type {Promise<void>[]} */
    const firstRead = [];
    started.readBackground(/** @type {any} */ ({ spawn: (/** @type {any} */ job) => firstRead.push(job(cx)) }));
    await Promise.all(firstRead);
    expect("Work seen after the start that ends before the first read of the footers is dated", heads(started.draw(cx)), ["rec-hour"]);

    // t1 was last seen asking two days ago; it has since worked and asks again, with a later `since`.
    stored.changed = JSON.stringify({ t1: { s: "blocked", since: 5, at: noon - 2 * 1440 * minute } });
    sharedState.set("agents.busy", []);
    host.agents = [{ ...agent("t1", "blocked", 4), since: 9 }];
    host.terminals = [{ address: "t1", state: "live" }];
    const askedAgain = new Agents();
    askedAgain.init(null, gpui.context());
    expect("An agent that worked unseen and asks again is dated by its new question, not its old one", heads(askedAgain.draw(cx)), ["rec-hour"]);
    stored.changed = JSON.stringify({ t1: { s: "idle", since: 5, at: noon - 2 * 1440 * minute } });
    host.agents = [{ ...agent("t1", "done", 4), since: 9 }];
    const finishedAgain = new Agents();
    finishedAgain.init(null, gpui.context());
    expect("An agent that worked unseen and finished again is dated by its new finish", heads(finishedAgain.draw(cx)), ["rec-hour"]);
  },

  async "sort-inner"() {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
    const { default: Agents } = await import("../mods/agent-list/main.js");
    /**
     * @param {string} address
     * @param {string} space
     * @param {string} status
     * @param {number} seq
     */
    const agent = (address, space, status, seq) => ({ address, space, space_name: space, tab: address, status, seq, app: "x", program: { key: "x", name: "X" }, title: "", focused: false });
    host.agents = [agent("a1", "s1", "idle", 1), agent("a2", "s1", "working", 2), agent("a3", "s1", "blocked", 3), agent("a4", "s1", "idle", 4), agent("b1", "s2", "idle", 5), agent("b2", "s2", "done", 6)];
    host.terminals = host.agents.map((a) => ({ address: a.address, state: "live", labels: {} }));
    const list = Object.create(Agents.prototype);
    // a4 changed state after a1, so it comes first among the idle ones.
    const changed = Object.fromEntries(host.agents.map((a) => [a.address, { s: a.status, at: a.address === "a4" ? 2000 : 1000 }]));
    Object.assign(list, { listed: new Map(), hot: null, hovered: null, background: {}, workflows: {}, agentless: {}, ran: new Set(), folded: {}, changed, active: new Set(), confirmed: new Set() });
    const order = () => [...gpui.walk(list.draw(gpui.context()))].map((el) => el.props?.id ?? "").filter((id) => /^(ag-[ab][0-9]$|sp-|fo-)/.test(id)).map((id) => id.replace(/^ag-/, "")).join(" ");
    sharedState.set("agents.sort", "grouped");
    const off = order();
    sharedState.set("agents.sort.inner", "priority");
    expect("Grouped by space keeps each space's section and orders its agents by priority only with the switch on", [off, order()], ["sp-s1 a1 a2 a3 a4 sp-s2 b1 b2", "sp-s1 a3 a2 a4 a1 sp-s2 b2 b1"]);
    sharedState.set("agents.sort", "folder");
    sharedState.set("space.folders", { order: ["work"], of: { s1: "work", s2: "work" } });
    const folderOn = order();
    const walked = host.order.join(" ");
    sharedState.set("agents.sort.inner", null);
    expect("Grouped by folder orders a folder's agents across its spaces by priority only with the switch on", [order(), folderOn], ["fo-work a1 a2 a3 a4 b1 b2", "fo-work a3 b2 a2 a4 b1 a1"]);
    expect("The next and previous agent keys walk the folder view in the order it draws", walked, "a3 b2 a2 a4 b1 a1");

    host.props = { sortMenu: true, overlay: "o" };
    const row = () => gpui.byId(list.draw(gpui.context()), "sort-inner");
    const marked = () => [...gpui.walk(row())].some((el) => el.props?.icon === "mods/workspace-chrome/check.svg");
    sharedState.set("agents.sort.inner", null);
    click(list.draw(gpui.context()), "sort-inner");
    const on = sharedState.get("agents.sort.inner");
    const said = row().props.accessibility_label;
    const markedOn = marked();
    click(list.draw(gpui.context()), "sort-inner");
    const markedOff = marked();
    sharedState.set("agents.sort", "priority");
    expect("The switch shows its check mark only while it is on", [markedOn, markedOff], [true, false]);
    expect("The switch turns on and off and keeps the popup open; under Priority it is dim and does nothing", [on, sharedState.get("agents.sort.inner"), closed, row().props.text_color, Boolean(row().handlers.on_click)], ["priority", null, [], "theme.dim", false]);
    expect("A screen reader hears whether the switch is on, and under Priority that it is unavailable", [said, row().props.accessibility_label], ["Priority inside groups: on", "Priority inside groups: off, unavailable while sorting by Priority"]);
    sharedState.set("agents.sort.inner", "priority");
    const mark = [...gpui.walk(row())].find((el) => el.props?.icon === "mods/workspace-chrome/check.svg");
    expect("Under Priority the check mark is dim too", mark?.props.text_color, "theme.dim");
    sharedState.set("agents.sort", "recent");
    const recentMark = [...gpui.walk(row())].find((el) => el.props?.icon === "mods/workspace-chrome/check.svg");
    expect("Under Recent activity the switch is dim and does nothing too, since it has no groups to order inside", [row().props.text_color, Boolean(row().handlers.on_click), row().props.accessibility_label, recentMark?.props.text_color], ["theme.dim", false, "Priority inside groups: on, unavailable while sorting by Recent activity", "theme.dim"]);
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
