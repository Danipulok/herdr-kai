// The shape an agent entry of `agents.json` must have, as Agent commands in the README says. It imports nothing, so
//  `just lint` checks the stock table with it outside Herdr.

const ARGV = ["match", "fresh", "resume", "continue"];
const PATHS = ["folder", "title", "titlePrefix"];

const list = (value) => Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === "string" && part);
const strings = (value) => value === undefined || list(value);

export const object = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const script = (value) => (typeof value === "string" ? value !== "" : list(value));

export function valid(agent) {
  if (!object(agent) || (agent.type !== undefined && typeof agent.type !== "string")) return false;
  if (!list(agent.fresh) || !ARGV.every((field) => strings(agent[field]))) return false;
  if (agent.resume && !agent.resume.some((part) => part.includes("{session}"))) return false;

  const find = agent.find;
  if (find === undefined) return true;
  if (!object(find) || !script(find.run) || typeof find.session !== "string") return false;

  const paths = PATHS.every((key) => find[key] === undefined || typeof find[key] === "string");
  const pick = find.pick === undefined || (find.pick === "title" && typeof find.title === "string");
  return paths && pick && (find.where === undefined || object(find.where));
}
