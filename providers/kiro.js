// Kiro CLI. Its commands: https://kiro.dev/docs/cli/chat/

/** @type {import("./index.js").Provider} */
export default {
  match: ["kiro-cli"],
  fresh: ["kiro-cli"],
  resume: ["kiro-cli", "chat", "--resume-id", "{session}"],
  continue: ["kiro-cli", "chat", "--resume"],
};
