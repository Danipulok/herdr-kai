// Kimi CLI. Its commands: https://github.com/MoonshotAI/kimi-cli/blob/9ab1286b8fe4e6bcd116949a27ce5e0ac3389c82/src/kimi_cli/cli/__init__.py#L133-L153

/** @type {import("./index.js").Provider} */
export default {
  match: ["kimi-code", "kimicodecli"],
  fresh: ["kimi"],
  resume: ["kimi", "--session", "{session}"],
  continue: ["kimi", "--continue"],
};
