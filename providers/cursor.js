// Cursor Agent. Its commands: https://github.com/herdrdev/herdr/blob/ee5bfb5041bb3e4a49d591c72308aae3c81ecdde/src/agent_resume.rs#L269-L280

/** @type {import("./index.js").Provider} */
export default {
  match: ["agent", "cursor-agent"],
  fresh: ["cursor-agent"],
  resume: ["cursor-agent", "--resume", "{session}"],
};
