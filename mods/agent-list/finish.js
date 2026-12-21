// Herdr rings the moment an agent finishes, while Claude Code often starts its next turn at once
//  or finishes with a shell, monitor or workflow still running. So toast-filter closes Herdr's
//  finish toast and lists it under `FINISHES`; this posts it again, marked `held`, if the agent
//  is still done its `wait` later (the `finish_wait` when it was listed) with nothing running behind it. Herdr's own done sound is
//  silent.mp3 (the repo's settings.json), so this plays done.mp3 itself.

import { agents, hc, notify, playSound, settings, window } from "herdr";
import { providerOf } from "./providers/index.js";
import { finishes, record, setting } from "./handoff.js";

/** @typedef {ReturnType<typeof finishes>[number]} Finish */

const DONE_SOUND = "mods/agent-list/done.mp3";

export class FinishAlerts {
  // Finishes listed before this copy started were someone else's to ring.
  handled = new Set(finishes().map((finish) => finish.id));

  /** @param {import("gpui-kit").Context} cx */
  watch(cx) {
    for (const finish of finishes()) {
      if (this.handled.has(finish.id)) continue;

      this.handled.add(finish.id);
      cx.spawn(async (cx) => {
        await cx.sleep(Math.max(0, finish.at + finish.wait - Date.now()));
        const reason = await this.dropReason(finish);
        record({ kind: "finish", overlay: finish.id, terminal: finish.note.action.args.terminal, title: finish.note.title, body: finish.note.body, verdict: reason ? "dropped" : "rung", reason });
        if (!reason) this.ring(finish.note);
      });
    }
  }

  // Why this finish stays silent, or null when it rings.
  /** @param {Finish} finish */
  async dropReason(finish) {
    const address = finish.note.action.args.terminal;
    const later = finishes().some((other) => other.note.action.args.terminal === address && other.at > finish.at);
    if (later) return "a later finish";

    const agent = agents().find((each) => each.address === address);
    const status = agent?.status ?? "gone";
    if (status !== "done") return `agent ${status}`;
    const read = providerOf(agent?.app)?.background;
    if (!read) return null;

    const reply = await hc(["read", address]).catch(() => null);
    if (reply?.code !== 0) return null;

    const { background, workflows } = read(reply.stdout);
    if (background) return "background";

    return workflows.length > 0 ? "workflow" : null;
  }

  /** @param {Finish["note"]} note */
  ring({ overlay, ...note }) {
    if (/** @type {{ enabled?: boolean }} */ (settings().sounds)?.enabled !== false) playSound(DONE_SOUND);

    const when = setting("finish_toast");
    // `held` is ours: Herdr hands the whole object to the layout's toast mod, while its `notify` type lists only its own keys.
    if (when === "always" || (when === "background" && window()?.active !== true)) notify(/** @type {any} */ ({ ...note, held: true }));
  }
}
