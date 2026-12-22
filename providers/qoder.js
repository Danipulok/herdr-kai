// Qoder CLI. Its commands: https://docs.qoder.com/cli/sessions

/** @type {import("./index.js").Provider} */
export default {
  match: ["qodercli"],
  fresh: ["qodercli"],
  resume: ["qodercli", "--resume", "{session}"],
  continue: ["qodercli", "--continue"],
};
