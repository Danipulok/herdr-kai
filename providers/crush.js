// Crush. Its commands: https://github.com/charmbracelet/crush/blob/52c06828830cc2f16acc9aa3956e664570587c0f/internal/cmd/root.go#L85-L86

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["crush"],
  resume: ["crush", "--session", "{session}"],
  continue: ["crush", "--continue"],
};
