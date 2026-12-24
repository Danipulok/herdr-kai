// OpenCode. Its commands: https://opencode.ai/docs/cli/

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["opencode"],
  resume: ["opencode", "--session", "{session}"],
  continue: ["opencode", "--continue"],
  env: ["XDG_DATA_HOME", "OPENCODE_CONFIG_DIR"],
  find: {
    run: `cd -- "$FOLDER" && exec opencode session list --format json`,
    session: "id",
    folder: "directory",
    title: "title",
    title_prefix: "OC | ",
    pick: "title",
  },
  // OpenCode's title is "OC | <session>".
  title: { mark: /^OC \| /, strip: (title) => title.replace(/^OC \| /, "") },
};
