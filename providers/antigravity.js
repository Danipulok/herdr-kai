// Antigravity. Its commands: https://antigravity.google/docs/cli/reference/

/** @type {import("./index.js").Provider} */
export default {
  match: ["agy"],
  fresh: ["agy"],
  resume: ["agy", "--conversation", "{session}"],
  continue: ["agy", "--continue"],
};
