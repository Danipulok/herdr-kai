// Qwen Code. Its commands: https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/src/agent_resume.rs#L263-L265

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["qwen"],
  resume: ["qwen", "--resume", "{session}"],
  env: ["QWEN_HOME"],
};
