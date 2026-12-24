// Fails when `MIGRATIONS` in `mods/folders/migrations.js` does not carry the stored files of the last release without
//  migrations (1.5.0) over, gives a different result run twice, or a save stores a version its data never reached,
//  replaces a file that does not parse, drops a hand edit or fails to write without a toast, so `just lint` checks
//  what `AGENTS.md` asks of stored data. It also fails when a remote agent is looked up by an address other than the
//  one Herdr gave it, or an update check installs a release `update_install` and `update_check` do not ask for.

import { expect, failures } from "./gate.mjs";

const { FOLDERS_FILE, HOME, asked, files, hooks, logged, notified, remoteFiles, setChecking, sharedState } = await import("herdr");
const { MIGRATIONS, migrate, unusable, upgradeFiles, writeJson } = await import("../mods/folders/migrations.js");
const { readFolders, readSettled, saveFolders } = await import("../mods/folders/store.js");
const { readSettings, settingsProblem } = await import("../mods/folders/handoff.js");
const { STATE, checkUpdate } = await import("../mods/folders/update.js");
const { VERSION } = await import("../mods/folders/version.js");
const { agentSession } = await import("../mods/folders/sessions.js");

const SETTINGS = `${HOME}/.config/herdr-kai/settings.json`;
const OLD_FOLDERS = {
  list: [{ id: "f1", name: "work" }, { id: "f2", name: "home", restore: "resume" }],
  of: {},
  restore: "new",
  archive: [{ id: "a1", folder: "f1", tabs: [{ name: "claude", cwd: "/w", live: "/w", session: "s1" }, { name: "opencode", cwd: "/w", session: "s2", agent: "opencode" }] }],
  at: 1,
};

/** @param {Record<string, string>} start */
function reset(start) {
  files.clear();
  remoteFiles.clear();
  sharedState.clear();
  hooks.afterRead = null;
  notified.length = 0;
  for (const [path, text] of Object.entries(start)) files.set(path, text);
}

const settings = () => JSON.parse(files.get(SETTINGS) ?? "null");
const stored = () => JSON.parse(files.get(FOLDERS_FILE) ?? "null");
const box = () => JSON.parse(remoteFiles.get("box") ?? "null");
const shownHere = () => /** @type {any} */ (sharedState.get("space-folders"))?.[""];
// A save of this computer's folders by a fresh start of the mods, which has read no file yet.
let starts = 0;
/** @param {(data: any) => any} change */
const firstSave = async (change) => (await import(`../mods/folders/store.js?start=${++starts}`)).saveFolders(null, change);

// Each step below has its cases; a new step adds its own and raises its count here.
expect("steps with a case here", Object.fromEntries(Object.entries(MIGRATIONS).map(([kind, steps]) => [kind, steps.length])), { folders: 2, settings: 1, agents: 0 });

reset({ [FOLDERS_FILE]: JSON.stringify(OLD_FOLDERS) });
const read = await readFolders(null);
expect("this computer's folders: version", read?.version, 3);
expect("this computer's folders: no restore left", read && "restore" in read, false);
expect("this computer's folders: archived tab agents", read?.archive[0].tabs.map((/** @type {any} */ tab) => tab.agent), ["claude", "opencode"]);
expect("this computer's folders: restore_chat setting", settings()?.restore_chat, "new");
expect("this computer's folders: read twice", await readFolders(null), read);

reset({ [FOLDERS_FILE]: JSON.stringify(OLD_FOLDERS), [SETTINGS]: "{ \"finish_wait\": 7," });
const stuck = await readFolders(null);
expect("a broken settings file: stopped at", stuck?.version, 2);
expect("a broken settings file: restore kept for the next read", stuck?.restore, "new");
expect("a broken settings file: archived tab agent", stuck?.archive[0].tabs[0].agent, "claude");
expect("a broken settings file: left as it was", files.get(SETTINGS), "{ \"finish_wait\": 7,");
await saveFolders(null, (data) => data);
expect("a broken settings file: the save stores the version reached", [stored()?.version, stored()?.restore], [2, "new"]);

reset({ [SETTINGS]: "" });
await upgradeFiles();
expect("an empty settings file: read as no settings", settings(), { version: 2 });
files.set(SETTINGS, " ");
expect("an empty settings file: not said to be broken", [await readSettings().then(settingsProblem), unusable(" ")], [null, null]);

reset({ [SETTINGS]: "{ \"finish_wait\": 7," });
await readSettings();
expect("a settings file that does not parse: said why", [settingsProblem()?.startsWith("it is not valid JSON: "), unusable("[]")], [true, "it holds no object"]);

reset({});
const remote = await migrate("folders", OLD_FOLDERS, "box");
expect("a remote machine's folders: wait at 2 for that machine", [remote.version, remote.restore, remote.list], [2, "new", OLD_FOLDERS.list]);
expect("a remote machine's folders: settings untouched", files.has(SETTINGS), false);
expect("a remote machine's folders: run twice", await migrate("folders", OLD_FOLDERS, "box"), remote);

reset({ [FOLDERS_FILE]: JSON.stringify(OLD_FOLDERS) });
sharedState.set("space-folders", { "": OLD_FOLDERS });
expect("a shared copy 1.5.0 left: the sidebar takes the file", (await readSettled(null))?.version, 3);

reset({ [FOLDERS_FILE]: "{ \"list\": [{ \"id\": \"f1\", \"name\": \"work\" }], }" });
await saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }));
expect("a folders file that does not parse: no save replaces it", files.get(FOLDERS_FILE), "{ \"list\": [{ \"id\": \"f1\", \"name\": \"work\" }], }");
await saveFolders(null, (data) => data);
expect("a folders file that does not parse: one toast says so", notified.map((/** @type {any} */ toast) => toast.title), ["Folders not saved"]);
files.set(FOLDERS_FILE, "{}");
await readFolders(null);
files.set(FOLDERS_FILE, "{ \"list\": [{ \"id\": \"f1\", \"name\": \"work\" }], }");
await readFolders(null).catch(() => null);
expect("the same typo again after a fix: a second toast", notified.length, 2);

reset({ [FOLDERS_FILE]: JSON.stringify({ list: [], of: {}, archive: { a1: {} }, at: 5, version: 3 }) });
await saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }));
expect("a folders file of the wrong shape: left as it was, a toast names the key", [stored()?.pins, notified.map((/** @type {any} */ toast) => toast.body)], [undefined, ["~/.config/herdr-space-folders.json: its \"archive\" is not a list. Until it is fixed, changes made here are not saved."]]);

/** @type {[string, unknown, string][]} */
const WRONG = [
  ["a version 1 file whose archive is not a list", { list: [], of: {}, archive: { a1: {} }, at: 5 }, "its \"archive\" is not a list"],
  ["a folders file whose of is a list", { list: [], of: [], archive: [], at: 5, version: 3 }, "its \"of\" is not an object"],
  ["a folders file whose path_vars is a list", { list: [], of: {}, archive: [], at: 5, version: 3, path_vars: ["~/Projects"] }, "its \"path_vars\" is not an object"],
  ["a folders file with an archived entry that is not an object", { list: [], of: {}, archive: [1], at: 5, version: 3 }, "its \"archive\" holds an entry that is not an object"],
  ["a folders file with an archived entry whose tabs are not a list", { list: [], of: {}, archive: [{ id: "a1", tabs: {} }], at: 5, version: 3 }, "an entry of its \"archive\" has \"tabs\" that is not a list"],
];
for (const [name, data, why] of WRONG) {
  // A good read first clears the toast an earlier case left, which `report` does not show twice.
  reset({ [FOLDERS_FILE]: "{}" });
  await readFolders(null);
  reset({ [FOLDERS_FILE]: JSON.stringify(data) });
  await saveFolders(null, (folders) => ({ ...folders, pins: { s1: "/w" } }));
  expect(`${name}: left as it was, a toast says why`, [files.get(FOLDERS_FILE), notified.map((/** @type {any} */ toast) => toast.body)], [JSON.stringify(data), [`~/.config/herdr-space-folders.json: ${why}. Until it is fixed, changes made here are not saved.`]]);
}

reset({ [FOLDERS_FILE]: JSON.stringify({ list: [{ id: "f1", name: "work" }], of: {}, archive: [], at: 5, version: 3 }) });
sharedState.set("space-folders", { "": { list: [], of: {}, archive: [], at: 5, version: 3 } });
await saveFolders(null, (folders) => {
  if (folders.list.length) throw new Error("a change that cannot apply");
  return folders;
});
expect("a change that throws on the file as read: a toast names the file", notified.map((/** @type {any} */ toast) => toast.body), ["~/.config/herdr-space-folders.json: a change that cannot apply"]);

reset({});
hooks.afterRead = () => {
  hooks.afterRead = null;
  remoteFiles.set("box", JSON.stringify({ list: [{ id: "f9", name: "made there" }], of: {}, archive: [], at: 5, version: 3 }));
};
await saveFolders("box", (folders) => ({ ...folders, pins: { s1: "/w" } }));
expect("a remote file made after a read found none: kept under the change", [box()?.list, box()?.pins], [[{ id: "f9", name: "made there" }], { s1: "/w" }]);

reset({ [SETTINGS]: JSON.stringify({ finish_wait: 7, version: 2 }) });
expect("a settings file changed since it was read: refused in the mods' words", await writeJson("settings", JSON.stringify({ version: 2 }), (values) => ({ ...values, finish_wait: 3 })), "it changed since it was read");
expect("a settings file changed since it was read: left as it was", settings()?.finish_wait, 7);

const SAVED = { list: [{ id: "f1", name: "work" }], of: {}, archive: [], at: 5, version: 3 };
reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
sharedState.set("space-folders", { "": await readFolders(null) });
files.set(FOLDERS_FILE, JSON.stringify({ ...SAVED, list: [{ id: "f1", name: "clients" }] }));
await saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }));
expect("a hand edit that keeps its at: the next save keeps it", [stored()?.list, stored()?.pins], [[{ id: "f1", name: "clients" }], { s1: "/w" }]);
expect("a hand edit that keeps its at: shown here", shownHere()?.list, [{ id: "f1", name: "clients" }]);
files.set(FOLDERS_FILE, "{ \"list\": [{ \"id\": \"f1\", \"name\": \"home\" }], }");
await saveFolders(null, (data) => data);
files.set(FOLDERS_FILE, JSON.stringify({ ...SAVED, list: [{ id: "f1", name: "home" }] }));
await saveFolders(null, (data) => data);
expect("a hand edit with a typo, then fixed: the next save keeps it", stored()?.list, [{ id: "f1", name: "home" }]);

// Herdr keeps shared state across a restart, so after an edit made while it was closed the copy here has the file's `at`.
reset({ [FOLDERS_FILE]: JSON.stringify({ ...SAVED, list: [{ id: "f1", name: "clients" }] }) });
sharedState.set("space-folders", { "": SAVED });
expect("a hand edit made while Herdr was closed: the sidebar takes it", (await readSettled(null))?.list, [{ id: "f1", name: "clients" }]);
await saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }));
expect("a hand edit made while Herdr was closed: the first save keeps it", [stored()?.list, stored()?.pins], [[{ id: "f1", name: "clients" }], { s1: "/w" }]);

reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
sharedState.set("space-folders", { "": SAVED });
/** @type {Promise<unknown> | null} */
let racing = null;
hooks.afterRead = () => {
  hooks.afterRead = null;
  racing = saveFolders(null, (data) => ({ ...data, list: [{ id: "f1", name: "clients" }] }));
  return racing;
};
expect("a read a save overlapped: not shown", await readSettled(null), undefined);
await racing;
expect("a read a save overlapped: the save stored", stored()?.list, [{ id: "f1", name: "clients" }]);
// The first read to start pauses a moment, long enough for a save to finish meanwhile.
hooks.afterRead = () => {
  hooks.afterRead = null;
  return new Promise((resolve) => setTimeout(resolve, 0));
};
const running = saveFolders(null, (data) => ({ ...data, list: [{ id: "f1", name: "work" }] }));
expect("a read started while a save runs: not shown", await readSettled(null), undefined);
await running;

reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
sharedState.set("space-folders", { "": SAVED });
hooks.afterRead = () => {
  hooks.afterRead = null;
  files.set(FOLDERS_FILE, JSON.stringify({ ...SAVED, list: [{ id: "f1", name: "clients" }] }));
};
await saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }));
expect("a file written between a save's read and its write: both changes stored", [stored()?.list, stored()?.pins], [[{ id: "f1", name: "clients" }], { s1: "/w" }]);
expect("a file written between a save's read and its write: no toast", notified.length, 0);

reset({});
remoteFiles.set("box", JSON.stringify(SAVED));
hooks.afterRead = () => {
  hooks.afterRead = null;
  remoteFiles.set("box", JSON.stringify({ ...SAVED, list: [{ id: "f1", name: "clients" }] }));
};
await saveFolders("box", (data) => ({ ...data, pins: { s1: "/w" } }));
expect("a remote file written between a save's read and its write: both changes stored", [box()?.list, box()?.pins], [[{ id: "f1", name: "clients" }], { s1: "/w" }]);

reset({});
remoteFiles.set("box", JSON.stringify(SAVED));
hooks.afterRead = () => {
  hooks.afterRead = null;
  throw new Error("box did not answer");
};
await saveFolders("box", (data) => ({ ...data, pins: { s1: "/w" } }));
expect("a machine that does not answer: its file stays, a toast says so", [box(), notified.length], [SAVED, 1]);

reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
await readSettled(null);
files.delete(FOLDERS_FILE);
expect("a folders file deleted by hand: the sidebar shows no folders", (await readSettled(null))?.list, []);
await saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }));
expect("a folders file deleted by hand: the next save writes only its change", [stored()?.list, stored()?.pins], [[], { s1: "/w" }]);

reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
sharedState.set("space-folders", { "": SAVED });
/** @type {any} */
let during = null;
let readsSeen = 0;
hooks.afterRead = () => {
  if (++readsSeen < 2) return;

  hooks.afterRead = null;
  during = shownHere();
};
await Promise.all([saveFolders(null, (data) => ({ ...data, list: [{ id: "f1", name: "clients" }] })), saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }))]);
expect("two changes in a row: both shown while the first is written", [during?.list, during?.pins], [[{ id: "f1", name: "clients" }], { s1: "/w" }]);
expect("two changes in a row: both stored", [stored()?.list, stored()?.pins], [[{ id: "f1", name: "clients" }], { s1: "/w" }]);

// A reload leaves the first save's read unsettled for good; the next save past STUCK starts over.
reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
sharedState.set("space-folders", { "": SAVED });
hooks.afterRead = () => {
  hooks.afterRead = null;
  return new Promise(() => {});
};
saveFolders(null, (data) => ({ ...data, list: [{ id: "f1", name: "clients" }] }));
saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }));
const clock = Date.now;
Date.now = () => clock() + 60_000;
await saveFolders(null, (data) => ({ ...data, colors: { f1: "red" } }));
Date.now = clock;
expect("a save stranded by a reload: the changes after it stored", [stored()?.pins, stored()?.colors], [{ s1: "/w" }, { f1: "red" }]);
expect("a save stranded by a reload: a toast says so", notified.length, 1);

reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
hooks.afterRead = () => {
  hooks.afterRead = null;
  return new Promise(() => {});
};
saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }));
files.set(FOLDERS_FILE, JSON.stringify({ ...SAVED, list: [{ id: "f1", name: "clients" }] }));
Date.now = () => clock() + 60_000;
expect("a save stranded by a reload: a read past it shows the file", (await readSettled(null))?.list, [{ id: "f1", name: "clients" }]);
await saveFolders(null, (data) => data);
Date.now = clock;

reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
/** @type {(value?: unknown) => void} */
let resume = () => {};
hooks.afterRead = () => {
  hooks.afterRead = null;
  return new Promise((resolve) => { resume = resolve; });
};
const older = readSettled(null);
files.set(FOLDERS_FILE, JSON.stringify({ ...SAVED, list: [{ id: "f1", name: "clients" }] }));
await readSettled(null);
resume();
expect("two reads landing out of order: the older is not shown", [await older, shownHere()?.list], [undefined, [{ id: "f1", name: "clients" }]]);

const BIG = { ...SAVED, archive: Array.from({ length: 1000 }, (_, n) => ({ id: `a${n}`, folder: "f1", tabs: [{ name: "claude", cwd: "/home/user/code/a-long-project-name", session: "0".repeat(36) }, { name: "shell", cwd: "/home/user/code/a-long-project-name" }] })) };
reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
await saveFolders(null, () => BIG);
expect("a folders file past 128 KiB on this computer: stored", stored()?.archive.length, 1000);
reset({ [FOLDERS_FILE]: JSON.stringify(SAVED) });
await saveFolders("box", () => BIG);
expect("a write that fails: a toast says so", notified.map((/** @type {any} */ toast) => toast.title), ["Folders not saved"]);
await saveFolders("box", () => SAVED);
expect("a remote write: lands on that machine only", [JSON.parse(remoteFiles.get("box") ?? "null")?.list, stored()?.list], [SAVED.list, SAVED.list]);
await saveFolders("box", () => BIG);
expect("a write that fails again after a good one: a second toast", notified.length, 2);

reset({ [FOLDERS_FILE]: JSON.stringify(OLD_FOLDERS), [SETTINGS]: JSON.stringify({ restore_chat: "resume" }) });
await readFolders(null);
expect("a restore_chat of the user's: kept", settings()?.restore_chat, "resume");

reset({ [FOLDERS_FILE]: JSON.stringify(OLD_FOLDERS) });
setChecking(true);
await saveFolders(null, (data) => ({ ...data, pins: { s1: "/w" } }));
setChecking(false);
expect("under herdr-app check: no save", files.get(FOLDERS_FILE), JSON.stringify(OLD_FOLDERS));

reset({ [SETTINGS]: JSON.stringify({ restore_chat: "resume" }) });
setChecking(true);
await upgradeFiles();
setChecking(false);
expect("under herdr-app check: an old settings file left as it was", files.get(SETTINGS), JSON.stringify({ restore_chat: "resume" }));

reset({ [FOLDERS_FILE]: "" });
sharedState.set("space-folders", { "": OLD_FOLDERS });
await firstSave((data) => data);
expect("an empty folders file: the save writes the shared copy", stored()?.list, OLD_FOLDERS.list);

reset({});
sharedState.set("space-folders", { "": OLD_FOLDERS });
await firstSave((data) => data);
expect("a shared copy 1.5.0 left, no file: stored at its own version", [stored()?.version, stored()?.restore], [1, "new"]);

reset({ [FOLDERS_FILE]: JSON.stringify(OLD_FOLDERS) });
sharedState.set("space-folders", { "": OLD_FOLDERS });
await firstSave((data) => data);
expect("a shared copy 1.5.0 left: the save stores the file upgraded", [stored()?.version, "restore" in stored(), stored()?.archive[0].tabs[0].agent], [3, false, "claude"]);

reset({});
sharedState.set(STATE, { off: true, checked: 5 });
expect("Stop checking of 1.5.0: run twice", await migrate("settings", {}), await migrate("settings", {}));
await upgradeFiles();
expect("Stop checking of 1.5.0: update_check", settings()?.update_check, 0);
expect("Stop checking of 1.5.0: the flag goes once stored", sharedState.get(STATE), { checked: 5 });
files.delete(SETTINGS);
await upgradeFiles();
expect("Stop checking of 1.5.0: a settings file made later keeps the default", "update_check" in settings(), false);

reset({ [SETTINGS]: JSON.stringify({ update_check: 12 }) });
sharedState.set(STATE, { off: true });
await upgradeFiles();
expect("Stop checking of 1.5.0: a value of the user's kept", settings()?.update_check, 12);

reset({ [SETTINGS]: JSON.stringify({ update_check: 0, version: 2 }) });
await readSettings();
let fetched = 0;
globalThis.fetch = async () => { fetched++; return /** @type {Response} */ (/** @type {unknown} */ ({ ok: false, status: 503 })); };
await checkUpdate();
expect("Update check Off: the timer's check sends nothing", fetched, 0);
await checkUpdate({ now: true });
expect("Update check Off: folders.check-updates checks once", [fetched, logged.length], [1, 1]);

// Update install at `start`: the check on load installs, the hourly ones never do, a release that failed or left the
//  old version running, was cut short or still runs is not started again, and a release of the next major waits for a click.
const MAJOR = Number(VERSION.split(".")[0]), MINOR = `${MAJOR}.99.0`, NEXT_MAJOR = `${MAJOR + 1}.0.0`;
let offered = MINOR;
globalThis.fetch = async () => { fetched++; return /** @type {Response} */ (/** @type {unknown} */ ({ ok: true, status: 200, json: async () => ({ tag_name: `v${offered}`, html_url: "u" }) })); };
let installCode = 0;
/** @type {string[]} */
const installed = [];
hooks.exec = (_command, args) => args[1]?.includes("just deploy") ? (installed.push(args[3]), { code: installCode, stdout: "", stderr: "curl: 404\ntar: exiting now" }) : null;
/** @param {Record<string, unknown>} values */
const startWith = async (values) => {
  reset({ [SETTINGS]: JSON.stringify({ version: 2, ...values }) });
  sharedState.set(STATE, { checked: Date.now(), notified: Date.now() });
  installed.length = 0;
  fetched = 0;
  await readSettings();
};
const levels = () => notified.map((toast) => /** @type {any} */ (toast).level);

await startWith({ update_install: "start" });
await checkUpdate();
expect("Update install at start: an hourly check within the wait sends nothing", [fetched, installed], [0, []]);
await checkUpdate({ start: true });
expect("Update install at start: the check on load installs at once", [installed, levels()], [[MINOR], ["info"]]);

await startWith({});
await checkUpdate({ start: true });
expect("Update install on a click (default): the check on load within the wait installs nothing", [fetched, installed], [0, []]);

await startWith({ update_install: "start", update_check: 0 });
await checkUpdate({ start: true });
expect("Update install at start, Update check Off: nothing is checked or installed", [fetched, installed], [0, []]);

await startWith({ update_install: "start" });
installCode = 1;
await checkUpdate({ start: true });
const failedToast = /** @type {any} */ (notified.at(-1));
expect("Update install at start, a failed install: an error toast opening the update dialog", [failedToast?.level, failedToast?.action?.name, failedToast?.body], ["error", "folders.update", "curl: 404\ntar: exiting now"]);
await checkUpdate({ start: true });
expect("Update install at start, a failed install: not tried again at the next start", installed, [MINOR]);

await startWith({ update_install: "start" });
sharedState.set(STATE, { checked: Date.now(), notified: Date.now(), failed: `${MAJOR}.98.0` });
await checkUpdate({ start: true });
expect("Update install at start, an older release failed: the next one still installs", installed, [MINOR]);

await startWith({ update_install: "start" });
installCode = 0;
await checkUpdate({ start: true });
await checkUpdate({ start: true });
expect("Update install at start, an install that left the old version running: not run again, no error", [installed, levels()], [[MINOR], ["info"]]);

await startWith({ update_install: "start" });
sharedState.set(STATE, { checked: Date.now(), notified: Date.now(), installing: MINOR });
await checkUpdate({ start: true });
expect("Update install at start, an install cut short or still running: not started again, nothing said installed", [installed, notified], [[], []]);

await startWith({ update_install: "start" });
sharedState.set(STATE, { checked: Date.now(), notified: Date.now(), installing: `${MAJOR}.98.0` });
await checkUpdate({ start: true });
expect("Update install at start, an older install cut short: the next release still installs", installed, [MINOR]);

await startWith({ update_install: "start" });
sharedState.set(STATE, { checked: Date.now() });
installCode = 1;
await checkUpdate({ start: true });
await checkUpdate({ start: true });
expect("Update install at start, a failed install: its error toast is not followed by the click one", levels(), ["info", "error"]);
installCode = 0;

await startWith({ update_install: "start" });
sharedState.set(STATE, { checked: Date.now() });
offered = NEXT_MAJOR;
await checkUpdate({ start: true });
expect("Update install at start, a new major version: only its toast asks for a click", [installed, notified.map((toast) => /** @type {any} */ (toast).title)], [[], [`herdr-kai ${NEXT_MAJOR} is out`]]);
offered = MINOR;
hooks.exec = null;

await agentSession("box", "box/t7");
expect("A remote agent is asked for by the address Herdr gave it", asked, [["get", "box/t7"]]);

if (failures.length) {
  console.error(`mods/folders/migrations.js: ${failures.length} check(s) failed; see Stored data in AGENTS.md\n${failures.join("\n")}`);
  process.exit(1);
}

console.log("mods/folders/migrations.js: the stored files of 1.5.0 migrate and save, and twice gives the same result");
