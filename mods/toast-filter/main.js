// Herdr's toast, but Herdr's own `<agent> finished` is closed at once and handed to
//  `agent-list`, which posts it again, `held`, once the agent stayed done (finish.js).

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, run, theme, setShared } from "herdr";
import { FINISHES, finishes, record, recordFailures, setting } from "./handoff.js";
import { animatePrivacy, mask } from "./privacy.js";

/** @type {Record<string, string>} */
const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };
// A finish is kept a minute past the longest wait listed, so every earlier finish still waiting finds it.
const KEPT_MS = 60000;
// Two 16 px body lines under the title fill Herdr's toast, fixed at 72 px high; the tooltip holds the rest.
const BODY_LINE_H = 16;
const BODY_MAX_H = 2 * BODY_LINE_H;

// A toast's props, which `props()` in `herdr.d.ts` declares as `any`.
/** @param {Record<string, any>} note */
const fromHerdrFinish = (note) => !note.held && note.level === "info" && note.action?.name === "agent.focus" && / finished$/.test(note.title ?? "");

// The titles that carry a name: Herdr's `<agent> finished` and `<agent> needs you`, and the folders mod's
//  `Pulled <space>`, `Can't pull <space>`, `Can't restore <space>` and `<space>: no command for <agents>`. Privacy mode
//  masks the name and keeps the words, so an error still says what went wrong; any other title may hold a name
//  (an agent's own notification), so it is masked whole.
//  Each pattern is the words before the name, the name, and the words after it; the name ends at the last such words, so a name holding them stays masked whole.
const NAMED = [/^(Pulled |Can't pull |Can't restore )(.+)()$/, /^()(.+)( finished| needs you|: no command for .+)$/];
/** @param {string | undefined} title */
const maskTitle = (title) => {
  for (const pattern of NAMED) {
    const m = pattern.exec(title ?? "");
    if (m) return `${m[1]}${mask(m[2])}${m[3]}`;
  }
  return mask(title ?? "");
};

export default class Toast extends View {
  init() {
    const note = props() ?? {};
    record({ kind: "toast", handedOver: fromHerdrFinish(note), ...note });
    if (!fromHerdrFinish(note)) return;

    closeOverlay(note.overlay);

    const now = Date.now();
    const wait = Number(setting("finish_wait")) * 1000;
    const listed = finishes();
    const longest = Math.max(wait, ...listed.map((finish) => finish.wait));
    const recent = listed.filter((finish) => now - finish.at < KEPT_MS + longest);
    setShared(FINISHES, [...recent, { id: note.overlay, at: now, wait, note }]);
  }

  /** @param {import("gpui-kit").Context} cx */
  render(cx) {
    animatePrivacy(this, cx);
    return recordFailures("toast-filter", () => this.draw(cx));
  }

  /** @param {import("gpui-kit").Context} cx */
  draw(cx) {
    const t = /** @type {Record<string, `#${string}`>} */ (theme());
    const p = props() ?? {};
    if (fromHerdrFinish(p)) return div();

    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "");
    const command = login ? `hc machine login ${login[1]}` : "";
    // Copy takes the real command; the toast shows the machine masked while privacy mode is on.
    const shownCommand = login ? `hc machine login ${mask(login[1])}` : "";
    return h_flex()
      .id("toast")
      .size_full()
      .px(18)
      .gap(12)
      .items_center()
      .bg(t.popover)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        if (p.action?.name) run(p.action.name, p.action.args ?? {});
        closeOverlay(p.overlay);
      })
      .child(p.icon ? image(p.icon).w(18).h(18).flex_none() : div().size(8).rounded(4).flex_none().bg(t[DOT[p.level] ?? "accent"]))
      .child(
        v_flex()
          .flex_1()
          .overflow_hidden()
          .child(div().truncate().font_semibold().text_size(13).text_color(t.foreground).child(login ? `${mask(login[1])} needs a login: run` : maskTitle(p.title)))
          .when(!login && Boolean(p.body), (el) => el.child(div().max_h(BODY_MAX_H).overflow_hidden().tooltip(mask(p.body)).text_size(12).line_height(`${BODY_LINE_H}px`).text_color(t.muted).child(mask(p.body) ?? "")))
          .when(Boolean(login), (el) => el.child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().tooltip(shownCommand).text_size(12).text_color(t.muted).child(shownCommand))
            .child(div().id("toast-login-copy").flex_none().px(6).py(3).rounded(4).bg(t.raised)
              .text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(command); this.copied = true; cx.notify(); })
              .child(this.copied ? "Copied" : "Copy")))),
      );
  }
}
