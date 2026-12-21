// Oh My Pi. Its commands: https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/src/agent_resume.rs#L237-L241

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["omp"],
  resume: ["omp", "--resume={session}"],
};
