// GitHub Copilot CLI. Its commands: https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli

/** @type {import("./index.js").Provider} */
export default {
  match: ["github-copilot"],
  fresh: ["copilot"],
  resume: ["copilot", "--resume={session}"],
  continue: ["copilot", "--continue"],
  env: ["COPILOT_HOME"],
};
