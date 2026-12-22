// Gemini CLI. Its commands: https://github.com/google-gemini/gemini-cli/blob/1ae374fd57f77d95d0860c506b7e0c235cc0e085/packages/cli/src/config/config.ts#L415-L430

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["gemini"],
  resume: ["gemini", "--resume", "{session}"],
  continue: ["gemini", "--resume", "latest"],
  env: ["GEMINI_CLI_HOME"],
};
