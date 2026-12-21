// Kilo. Its commands: https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/src/agent_resume.rs#L266-L268

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["kilo"],
  resume: ["kilo", "--session", "{session}"],
};
