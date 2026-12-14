// The agents the mod knows: their names, the commands that start, resume or continue a chat, and how to find the chat a
//  terminal runs. `agents.json` beside this file is the stock table; the user's file adds agents or changes them field by
//  field (and `find` key by key), and `null` removes an agent or a field. Both are read again at most every few seconds,
//  so an edit needs no restart.

import { appHome, home, notify, readTextFile } from "herdr";
import { object, valid } from "./agent-shape.js";

const STOCK = `${appHome()}/mods/folders/agents.json`;
export const CUSTOM = `${home()}/.config/herdr-mods/agents.json`;
const KEPT_FOR = 5000;

let table = null;
let readAt = 0;
const reported = new Map();

// Posts `body` once while it stays the same, and forgets it once it is gone.
function report(key, title, body) {
  if (body && reported.get(key) !== body) notify({ title, body, level: "error" });
  if (body) reported.set(key, body);
  else reported.delete(key);
}

// The agents of the file at `path`, or none, with a toast when it is unreadable, or missing while `required`.
async function read(path, { required = false } = {}) {
  const text = await readTextFile(path).catch(() => null);
  if (text === null) {
    report(path, "Agents file not used", required ? `${path} is missing, so no agent is known; installing the mods again brings it back` : null);
    return {};
  }

  let parsed = null;
  let why = null;
  try {
    parsed = JSON.parse(text);
  } catch (er) {
    why = er.message;
  }

  if (!why && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))) why = "it is not an object of agents";
  report(path, "Agents file not used", why && `${path}: ${why}`);
  return why ? {} : parsed;
}

// `over` merged into `agent`, `find` one level down, a `null` dropping its field.
function merge(agent, over) {
  const find = object(over.find) && object(agent?.find) ? { ...agent.find, ...over.find } : over.find;
  const merged = { ...agent, ...over, ...(over.find === undefined ? {} : { find }) };
  return JSON.parse(JSON.stringify(merged, (key, value) => (value === null ? undefined : value)));
}

// Every agent by its Herdr program id, the user's file merged over the stock one. An agent the merge leaves broken is
//  skipped, with a toast naming it, and every other agent still works.
export async function agentTable() {
  if (table && Date.now() - readAt < KEPT_FOR) return table;

  const [stock, custom] = await Promise.all([read(STOCK, { required: true }), read(CUSTOM)]);
  const merged = { ...stock };
  for (const [id, agent] of Object.entries(custom)) {
    if (agent === null) delete merged[id];
    else merged[id] = object(agent) ? merge(merged[id], agent) : agent;
  }

  const broken = Object.keys(merged).filter((id) => !valid(merged[id]));
  for (const id of broken) delete merged[id];

  const names = broken.map((id) => `"${id}" in ${id in custom ? CUSTOM : STOCK}`).join(", ");
  const why = "each needs a fresh command; match, resume and continue, where given, are non-empty lists of strings, resume holding {session}; a find needs run and session, and title where pick is title, as Agent commands in the README says";
  report("broken", "Agents skipped", broken.length ? `${names}: ${why}` : null);

  table = merged;
  readAt = Date.now();
  return table;
}

// The id of the agent known by any of `names` (its id, or a name in its `match`), or null.
export const agentNamed = (agents, names) =>
  Object.keys(agents).find((id) => names.some((name) => name && (name === id || agents[id].match?.includes(name)))) ?? null;

// How to bring a chat back: by its id with `resume`, or with no id the folder's latest chat with `continue`; else null,
//  so a known chat never opens as the folder's latest one.
export function chatArgv(agent, session) {
  if (session) return agent?.resume?.map((part) => part.replaceAll("{session}", () => session)) ?? null;

  return agent?.continue ?? null;
}
