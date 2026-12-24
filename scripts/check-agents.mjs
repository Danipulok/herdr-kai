// Fails when a provider in `providers/` has a shape the folders mod would skip, a key a provider does not have, or a
//  file `providers/index.js` does not list, so `just lint` never passes an agent left unknown or a command misspelled.
//  A user's own `agents.json` may carry extra keys; only the providers are held to these.

import { readdirSync } from "node:fs";
import { valid } from "../mods/folders/agent-shape.js";
import { PROVIDERS, STOCK } from "../providers/index.js";

const KEYS = ["match", "fresh", "resume", "continue", "env", "find", "background", "title", "sessionLabel"];
const FIND_KEYS = ["run", "session", "folder", "title", "title_prefix", "pick", "where"];

/** @param {Record<string, any>} provider */
const unknown = (provider) => [
  ...Object.keys(provider).filter((key) => !KEYS.includes(key)),
  ...Object.keys(provider.find ?? {}).filter((key) => !FIND_KEYS.includes(key)).map((key) => `find.${key}`),
];

/** @param {string} message */
function fail(message) {
  console.error(`providers/: ${message}; see Agent commands in the README`);
  process.exit(1);
}

const files = readdirSync(new URL("../providers/", import.meta.url)).filter((file) => file.endsWith(".js") && file !== "index.js");
const unlisted = files.filter((file) => !Object.hasOwn(PROVIDERS, file.slice(0, -3)));
if (unlisted.length) fail(`${unlisted.join(", ")} not listed in index.js`);

const broken = Object.keys(STOCK).filter((id) => !valid(STOCK[id]));
if (broken.length) fail(`${broken.join(", ")} would be skipped`);

const misspelled = Object.entries(PROVIDERS).filter(([, provider]) => unknown(provider).length).map(([id, provider]) => `${id} (${unknown(provider).join(", ")})`);
if (misspelled.length) fail(`unknown keys: ${misspelled.join(", ")}`);

console.log(`providers/: ${Object.keys(PROVIDERS).length} agents valid`);
