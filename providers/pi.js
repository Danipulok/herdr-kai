// Pi. Its commands: https://github.com/badlogic/pi-mono/blob/77bd9026b6c4e48a8fd57c2167b78c8424746d12/packages/coding-agent/src/cli/args.ts#L155-L178

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["pi"],
  resume: ["pi", "--session", "{session}"],
  continue: ["pi", "--continue"],
  env: ["PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR"],
  // Pi's title is "π - <session> - <folder>"; the folder is what the space already says.
  title: {
    mark: /^π - /u,
    strip: (title, folder) => {
      const rest = title.replace(/^π - /u, "");
      return folder && rest.endsWith(` - ${folder}`) ? rest.slice(0, -folder.length - 3) : rest;
    },
  },
  // Pi names its session on the terminal as this label, which beats its title.
  sessionLabel: "pi.session",
};
