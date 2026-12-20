// Fails when an agent of the stock `mods/folders/agents.json` has a shape the folders mod would skip, or a key an entry
//  does not have, so `just lint` never passes a table that leaves an agent unknown or a command misspelled. A user's own
//  file may carry extra keys; only the stock table is held to these.

import { readFileSync } from "node:fs";
import { valid } from "../mods/folders/agent-shape.js";

const path = new URL("../mods/folders/agents.json", import.meta.url);
const table = JSON.parse(readFileSync(path, "utf8"));
const KEYS = ["type", "match", "fresh", "resume", "continue", "env", "find", "source"];
const FIND_KEYS = ["run", "session", "folder", "title", "titlePrefix", "pick", "where"];

/** @param {Record<string, any>} agent */
const unknown = (agent) => [
  ...Object.keys(agent).filter((key) => !KEYS.includes(key)),
  ...Object.keys(agent.find ?? {}).filter((key) => !FIND_KEYS.includes(key)).map((key) => `find.${key}`),
];

const broken = Object.keys(table).filter((id) => !valid(table[id]));
if (broken.length) {
  console.error(`mods/folders/agents.json: ${broken.join(", ")} would be skipped; see Agent commands in the README`);
  process.exit(1);
}

const misspelled = Object.entries(table).filter(([, agent]) => unknown(agent).length).map(([id, agent]) => `${id} (${unknown(agent).join(", ")})`);
if (misspelled.length) {
  console.error(`mods/folders/agents.json: unknown keys: ${misspelled.join(", ")}; see Agent commands in the README`);
  process.exit(1);
}

console.log(`mods/folders/agents.json: ${Object.keys(table).length} agents valid`);
