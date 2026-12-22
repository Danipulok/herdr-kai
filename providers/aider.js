// Aider. Its commands: https://aider.chat/docs/config/options.html#--restore-chat-history

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["aider"],
  continue: ["aider", "--restore-chat-history"],
};
