// Fails when `layouts/herdr-kai.json` names a mod that is neither in `mods/` nor shipped with Herdr, when a key of
//  `keys.json` sends a command no mod of ours handles, when an icon path into one of our mods names no file, or when `scripts/move-from-my-t3.sh`, which `just deploy` runs, does not carry a 2.x install on `my-t3` over to
//  `herdr-kai` whole (keys with their commands renamed, layout state, inbox state, the switch), writes over a layout or inbox state already set on `herdr-kai`, changes anything on a
//  second run, leaves a run that failed halfway for the next run to finish, or switches a person who went back to `my-t3`. Each case runs it on a made-up herdr-app home, with a
//  `herdr-app` stand-in on `PATH` that records its arguments and fails as when no app runs, or succeeds as when one does.

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, failures } from "./gate.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SHIPPED = ["workspace-status"];

/** @param {unknown} node @returns {string[]} */
const modsIn = (node) => {
  if (Array.isArray(node)) return node.flatMap(modsIn);
  if (!node || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]) => (key === "mod" && typeof value === "string" ? [value] : modsIn(value)));
};
const missing = [...new Set(modsIn(JSON.parse(readFileSync(`${ROOT}layouts/herdr-kai.json`, "utf8"))))].filter((mod) => !SHIPPED.includes(mod) && !existsSync(`${ROOT}mods/${mod}/mod.json`));
expect("every mod the layout names exists", missing, []);

/** @param {string} mod */
const sources = (mod) => readdirSync(`${ROOT}mods/${mod}`).filter((file) => file.endsWith(".js")).map((file) => readFileSync(`${ROOT}mods/${mod}/${file}`, "utf8")).join("\n");
const ours = readdirSync(`${ROOT}mods`);
const unhandled = Object.values(JSON.parse(readFileSync(`${ROOT}keys.json`, "utf8"))["layout:herdr-kai"]).filter((command) => {
  const [mod, name] = command.split(".");
  return !ours.includes(mod) || !new RegExp(String.raw`(?:nextCommand\(\)|\bc) === "${name}"`).test(sources(mod));
});
expect("every key sends a command one of our mods handles", unhandled, []);

const icons = ours.flatMap((mod) => [...sources(mod).matchAll(/mods\/([a-z-]+)\/([\w.-]+\.svg)/g)].map((hit) => hit[0]).filter((path) => ours.includes(path.split("/")[1])));
expect("every icon path into one of our mods names a file", [...new Set(icons)].filter((path) => !existsSync(`${ROOT}${path}`)), []);

const SCRIPT = fileURLToPath(new URL("move-from-my-t3.sh", import.meta.url));
const scratch = fileURLToPath(new URL("../node_modules/.cache/check-move/", import.meta.url));
mkdirSync(scratch, { recursive: true });

/** @param {string} path @param {unknown} data */
function writeJson(path, data) {
  mkdirSync(path.replace(/\/[^/]*$/, ""), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
}

/** @param {string} path */
const readJson = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null);

/** @param {{ keys?: unknown, layout?: string, state?: unknown, inbox?: unknown }} files */
function homeWith({ keys, layout, state, inbox }) {
  const home = mkdtempSync(scratch);
  if (keys) writeJson(`${home}/app/keys.json`, keys);
  if (layout) writeJson(`${home}/app/shared.json`, { layout, theme: "ink" });
  if (state) writeJson(`${home}/app/layouts/.state/my-t3.json`, state);
  if (inbox) {
    writeJson(`${home}/app/data/t3-inbox/store-00.json`, { "working-open": false });
    utimesSync(`${home}/app/data/t3-inbox/store-00.json`, 1, 1);
    writeJson(`${home}/app/data/t3-inbox/store-1a2b.json`, inbox);
  }
  return home;
}

/** @param {string} home @param {{ appRuns?: boolean, copyFails?: boolean }} [how] */
function move(home, { appRuns = false, copyFails = false } = {}) {
  mkdirSync(`${home}/bin`, { recursive: true });
  writeFileSync(`${home}/bin/herdr-app`, `#!/bin/sh\necho "$*" >> "${home}/calls"\nexit ${appRuns ? 0 : 1}\n`);
  chmodSync(`${home}/bin/herdr-app`, 0o755);
  rmSync(`${home}/bin/cp`, { force: true });
  if (copyFails) {
    writeFileSync(`${home}/bin/cp`, "#!/bin/sh\necho 'cp: No space left on device' >&2\nexit 1\n");
    chmodSync(`${home}/bin/cp`, 0o755);
  }
  const run = spawnSync("bash", [SCRIPT, `${home}/app`], { encoding: "utf8", env: { ...process.env, PATH: `${home}/bin:${process.env.PATH}` } });
  if (run.status !== 0 && !copyFails) failures.push(`move-from-my-t3.sh exited ${run.status}: ${run.stderr}`);
}

/** @param {string} home */
const snapshot = (home) => ({
  keys: readJson(`${home}/app/keys.json`),
  shared: readJson(`${home}/app/shared.json`),
  state: readJson(`${home}/app/layouts/.state/herdr-kai.json`),
  inbox: readJson(`${home}/app/data/inbox/store.json`),
  calls: existsSync(`${home}/calls`) ? readFileSync(`${home}/calls`, "utf8") : "",
});

const OLD_KEYS = {
  global: { "ctrl-9": "t3-tabs.view" },
  "layout:my-t3": { f9: "t3-inbox.settle", f10: "t3-chrome.sidebar", f11: { command: "t3-tabs.view" }, f12: "tab.new" },
};
const STATE = { sizes: { sidebar: 333 }, hidden: ["inbox"] };
const INBOX = { "working-open": true };

const stopped = homeWith({ keys: OLD_KEYS, layout: "my-t3", state: STATE, inbox: INBOX });
move(stopped);
const moved = snapshot(stopped);
expect("the person's keys, renamed into layout:herdr-kai", moved.keys["layout:herdr-kai"], { f9: "inbox.settle", f10: "sidebar-head.sidebar", f11: { command: "tab-bar.view" }, f12: "tab.new" });
expect("the old layout's keys and other sections kept", [moved.keys["layout:my-t3"], moved.keys.global], [OLD_KEYS["layout:my-t3"], OLD_KEYS.global]);
expect("the sizes, theme and hidden parts set on my-t3", moved.state, STATE);
expect("the inbox's newest saved state", moved.inbox, INBOX);
expect("a stopped app switched in shared.json, the rest of it kept", moved.shared, { layout: "herdr-kai", theme: "ink" });

move(stopped);
expect("a second run changes nothing", snapshot(stopped), moved);

writeJson(`${stopped}/app/shared.json`, { layout: "my-t3", theme: "ink" });
move(stopped);
expect("a person who went back to my-t3 stays there", readJson(`${stopped}/app/shared.json`).layout, "my-t3");

const running = homeWith({ keys: OLD_KEYS, layout: "my-t3" });
move(running, { appRuns: true });
expect("a running app switched through its CLI, its file left to it", [snapshot(running).calls, snapshot(running).shared.layout], ["do layout.switch --name herdr-kai\n", "my-t3"]);

const halfway = homeWith({ keys: OLD_KEYS, layout: "my-t3", state: STATE, inbox: INBOX });
move(halfway, { copyFails: true });
move(halfway);
expect("a run that failed halfway is finished by the next", snapshot(halfway), moved);

const own = homeWith({ keys: OLD_KEYS, layout: "my-t3", state: STATE, inbox: INBOX });
writeJson(`${own}/app/layouts/.state/herdr-kai.json`, { sizes: { sidebar: 200 } });
writeJson(`${own}/app/data/inbox/store.json`, { "working-open": false });
move(own);
expect("a layout state and inbox state already set on herdr-kai are kept", [snapshot(own).state, snapshot(own).inbox], [{ sizes: { sidebar: 200 } }, { "working-open": false }]);

const fresh = homeWith({});
move(fresh);
expect("a new install gets nothing", snapshot(fresh), { keys: null, shared: null, state: null, inbox: null, calls: "" });

rmSync(scratch, { recursive: true, force: true });

if (failures.length) {
  console.error(`layouts/herdr-kai.json, keys.json, scripts/move-from-my-t3.sh: ${failures.length} check(s) failed\n${failures.join("\n")}`);
  process.exit(1);
}

console.log("layouts/herdr-kai.json: its mods exist, its keys are handled, its icons exist, and a my-t3 install moves over whole, once, finishing a run that failed halfway, and stays where its person goes back to");
