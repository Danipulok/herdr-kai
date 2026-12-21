// Hermes. Its commands: https://herdr.dev/tui/docs/session-state/

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["hermes"],
  resume: ["hermes", "--resume", "{session}"],
};
