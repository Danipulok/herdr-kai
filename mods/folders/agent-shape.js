// The shape an agent entry must have, in `providers/` or the user's `agents.json`, as Agent commands in the README
//  says. It imports nothing, so `just lint` checks the providers with it outside Herdr.

const ARGV = ["match", "fresh", "resume", "continue"];
const PATHS = ["folder", "title", "title_prefix"];
/** The keys a `find` can hold. */
export const FIND_KEYS = ["run", "session", "folder", "title", "title_prefix", "pick", "where"];

/** @param {unknown} value */
const list = (value) => Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === "string" && part);
/** @param {unknown} value */
const strings = (value) => value === undefined || list(value);

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
export const object = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
/** @param {unknown} value */
const script = (value) => (typeof value === "string" ? value !== "" : list(value));

/** @param {unknown} agent */
export function valid(agent) {
  if (!object(agent) || (agent.type !== undefined && typeof agent.type !== "string")) return false;
  if (!list(agent.fresh) || !ARGV.every((field) => strings(agent[field]))) return false;
  if (agent.resume && !agent.resume.some((/** @type {string} */ part) => part.includes("{session}"))) return false;
  if (agent.env !== undefined && !(list(agent.env) && agent.env.every((/** @type {string} */ name) => /^[A-Za-z_]\w*$/.test(name)))) return false;

  const find = agent.find;
  if (find === undefined) return true;
  if (!object(find) || !script(find.run) || typeof find.session !== "string") return false;

  const paths = PATHS.every((key) => find[key] === undefined || typeof find[key] === "string");
  const pick = find.pick === undefined || (find.pick === "title" && typeof find.title === "string");
  return paths && pick && (find.where === undefined || object(find.where));
}
