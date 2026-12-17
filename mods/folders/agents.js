// The agents the mod knows: their names, the commands that start, resume or continue a chat, and how to find the chat a
//  terminal runs. `agents.json` beside this file is the stock table; the user's file adds agents or changes them field by
//  field (and `find` key by key), and `null` removes an agent or a field. Both are read again at most every few seconds,
//  so an edit needs no restart.

import { appHome, home, notify, readTextFile } from "herdr";
import { object, valid } from "./agent-shape.js";

/** @typedef {import("./types.js").Agent} Agent */
/** @typedef {Record<string, Agent>} Agents */

export const STOCK = `${appHome()}/mods/folders/agents.json`;
export const CUSTOM = `${home()}/.config/herdr-mods/agents.json`;
const KEPT_FOR = 5000;

/** @type {Agents | null} */
let table = null;
let readAt = 0;
/** @type {Map<string, string>} */
const reported = new Map();

// Posts `body` once while it stays the same, and forgets it once it is gone.
/**
 * @param {string} key
 * @param {string} title
 * @param {string | null} body
 */
export function report(key, title, body) {
  if (body && reported.get(key) !== body) notify({ title, body, level: "error" });
  if (body) reported.set(key, body);
  else reported.delete(key);
}

// The agents of the file at `path`, or none, with a toast when it is unreadable, or missing while `required`.
/**
 * @param {string} path
 * @returns {Promise<Record<string, any>>}
 */
async function read(path, { required = false } = {}) {
  const shown = path.replace(home(), "~");
  const text = await readTextFile(path).catch(() => null);
  if (text === null) {
    report(path, "Agents file not used", required ? `${shown} is missing, so no agent is known; installing the mods again brings it back` : null);
    return {};
  }

  let parsed = null;
  let why = null;
  try {
    parsed = JSON.parse(text.trim() || "{}");
  } catch (er) {
    why = `it is not valid JSON: ${er instanceof Error ? er.message : String(er)}`;
  }

  if (!why && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))) why = "it is not an object of agents";
  report(path, "Agents file not used", why && `${shown}: ${why}. Until it is fixed, ${required ? "no agent is known" : "only the built-in agents are used"}.`);
  return why ? {} : parsed;
}

// `over` merged into `agent`, `find` one level down, a `null` dropping its field.
/**
 * @param {Record<string, any> | undefined} agent
 * @param {Record<string, any>} over
 */
export function mergeAgent(agent, over) {
  const find = object(over.find) && object(agent?.find) ? { ...agent.find, ...over.find } : over.find;
  const merged = { ...agent, ...over, ...(over.find === undefined ? {} : { find }) };
  return JSON.parse(JSON.stringify(merged, (key, value) => (value === null ? undefined : value)));
}

// Every agent by its Herdr program id, the user's file merged over the stock one. An agent the merge leaves broken is
//  skipped, with a toast naming it, and every other agent still works.
export async function agentTable() {
  if (table && Date.now() - readAt < KEPT_FOR) return table;

  const [stock, { version: _, ...custom }] = await Promise.all([read(STOCK, { required: true }), read(CUSTOM)]);
  const merged = { ...stock };
  for (const [id, agent] of Object.entries(custom)) {
    if (agent === null) delete merged[id];
    else merged[id] = object(agent) ? mergeAgent(merged[id], agent) : agent;
  }

  for (const [id, agent] of Object.entries(merged)) {
    const base = object(agent) && typeof agent.type === "string" ? merged[agent.type] : null;
    if (base && !base.type) merged[id] = { ...aliasOf(base, id), ...agent };
  }

  const broken = Object.keys(merged).filter((id) => !valid(merged[id]));
  for (const id of broken) delete merged[id];

  const names = broken.map((id) => `"${id}" in ${Object.hasOwn(custom, id) ? CUSTOM : STOCK}`).join(", ");
  const why = "each needs a fresh command, or a type naming an agent it works like; match, resume and continue, where given, are non-empty lists of strings, resume holding {session}; a find needs run and session, and title where pick is title, as Agent commands in the README says";
  report("broken", "Agents skipped", broken.length ? `${names}: ${why}` : null);

  table = merged;
  readAt = Date.now();
  return table;
}

// `base`'s commands run as `id`: an alias such as `"claudew": { "type": "claude" }` starts, resumes and finds its chats as
//  `claude` does, under its own name.
/**
 * @param {Record<string, any>} base
 * @param {string} id
 */
export function aliasOf(base, id) {
  const { match: _, ...rest } = base;
  const renamed = Object.fromEntries((/** @type {const} */ (["fresh", "resume", "continue"])).flatMap((key) => (base[key] ? [[key, [id, ...base[key].slice(1)]]] : [])));
  return { ...rest, ...renamed };
}

// Makes the next `agentTable` read both files again, after the Agents dialog wrote the user's.
export const rereadAgents = () => { readAt = 0; };

// The id of the agent known by any of `names` (its id, or a name in its `match`), or null.
/**
 * @param {Agents} agents
 * @param {(string | null | undefined)[]} names
 */
export const agentNamed = (agents, names) =>
  Object.keys(agents).find((id) => names.some((name) => name && (name === id || agents[id].match?.includes(name)))) ?? null;

// How to bring a chat back: by its id with `resume`, or with no id the folder's latest chat with `continue`; else null,
//  so a known chat never opens as the folder's latest one.
/**
 * @param {Agent | undefined} agent
 * @param {string | null | undefined} session
 */
export function chatArgv(agent, session) {
  if (session) return agent?.resume?.map((part) => part.replaceAll("{session}", () => session)) ?? null;

  return agent?.continue ?? null;
}
