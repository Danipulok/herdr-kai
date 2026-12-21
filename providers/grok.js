// Grok CLI. Its commands: https://docs.grok.com/build/cli/reference

/** @type {import("./index.js").Provider} */
export default {
  match: ["grok-build"],
  fresh: ["grok"],
  resume: ["grok", "--resume", "{session}"],
  continue: ["grok", "--continue"],
};
