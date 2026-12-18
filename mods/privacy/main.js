// Privacy: an eye beside the tab bar that hides names in the other mods, for a screen others can see (a coworking
// space, a call, a talk). Click: names turn into dots, statuses stay. Hold it: names show while held. The shared state
// `privacy` ({ on, at, peek, back }) carries it; the folders, agent-list and toast-filter mods mask through privacy.js.
// "privacy.toggle" in keys.json flips it from the keyboard.
//
// Herdr swaps a stack's child at once and draws the terminal itself, so it can't fade. So each swap happens under a
// crossfade: a shot of the window (`herdr-app shot`) shown over everything in a frameless overlay window, which fades out
// once the stacks have swapped beneath it. Herdr loads images only from its own folder, so the shot is a hidden file in
// this mod's folder, readable by this user only, and removed when the fade ends.
//
// The terminal shows what it shows, so while on, the stack holding the layout's `privacy-cover` block shows that block
// (this mod with `cover`: what is hidden, and the agents' statuses) in place of the terminal, and the stack holding
// `privacy-tabs` shows that one (this mod with `tabs`: the same tabs, their names masked) in place of the tab bar.
// The cover's stack wraps the terminal's own: Herdr brings the focused terminal's block back in its nearest stack,
// so a cover beside it would last a moment. Nothing stops: the terminals and agents run on, and off brings back what
// each stack showed before.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, appHome, closeOverlay, exec, layout, nextCommand, openOverlay, panes, props, run, setShared, shared, spaces, theme } from "herdr";
import { recordFailures } from "./handoff.js";
import { ANIMATE_MS, PRIVACY, animatePrivacy, ease, mask } from "./privacy.js";
import { namer } from "./name.js";

// Held this long, a press peeks instead of toggling.
const HOLD_MS = 350;
// Each stack's stand-in, and what it shows otherwise when the layout says nothing.
const STANDINS = [["privacy-cover", "back"], ["privacy-tabs", "backTabs"]];
const COVER = "privacy-cover";
// What t3-tabs sizes a tab by (Lists): its name plus TAB_CHROME, at least TAB_MIN, at most TAB_ACTIVE / TAB_FLOOR.
const TAB_MIN = 96, TAB_FLOOR = 144, TAB_ACTIVE = 240;
// The crossfade: the shot holds this long at full strength (it may still be loading) before the stacks swap under
// it, then fades over FADE_MS; the names scramble from the moment the shot is taken.
const HOLD_SHOT_MS = 80;
const FADE_MS = 480;
// The shot, as a path under the app's folder (where image() reads from): a new hidden file each time, readable by this
// user only (umask 077), removed after the fade. $1 is the app's folder.
const SHOT = 'umask 077 && f=$(mktemp "$1/mods/privacy/.shot-XXXXXX") && mv "$f" "$f.png" && herdr-app shot "$f.png" >/dev/null && echo "${f#"$1/"}.png"';
// Shots left behind (a quit mid-fade) go on the next start.
const SWEEP = 'rm -f "$1"/mods/privacy/.shot-*';
const COUNTED = [["blocked", "need you"], ["working", "working"], ["done", "done"], ["idle", "idle"]];

const state = () => shared(PRIVACY) ?? {};

// The layout's stack that holds `child`, as the live layout has it: { id, active, first }, or null without one.
function stackOf(child) {
  const walk = (node) => {
    if (!node || typeof node !== "object") return null;
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.type === "stack" && kids.some((c) => c?.id === child)) {
      return { id: node.id, active: node.active ?? kids[0]?.id, first: kids.find((c) => c?.id !== child)?.id };
    }
    for (const c of kids) {
      const found = walk(c);
      if (found) return found;
    }
    return null;
  };
  return walk(layout());
}

// Shows the stand-ins (`hide`), or what their stacks showed before.
function cover(hide, only) {
  for (const [child, key] of STANDINS) {
    if (only && child !== only) continue;
    const stack = stackOf(child);
    if (!stack) continue;
    if (hide && stack.active !== child) setShared(PRIVACY, { ...state(), [key]: stack.active });
    run("layout.select", { stack: stack.id, child: hide ? child : state()[key] ?? stack.first });
  }
}

// Swaps the stand-ins in (`hide`) or out under a crossfade: a shot of the window over everything, fading out once the
// stacks have swapped beneath it. `start()` runs once the shot is taken, so the shot holds the window as it was; the
// names start scrambling then too, in the same moment as the fade. Without a shot (the CLI missing, a failure) the
// swap just happens.
let switching = false;
async function crossfade(hide, cx, start, swap = () => cover(hide)) {
  switching = true;
  const r = await exec("sh", ["-c", SHOT, "sh", appHome()], { timeout: 5000 }).catch(() => null);
  const path = r?.code === 0 ? r.stdout.trim() : "";
  start();
  if (!path) { swap(); switching = false; return; }
  openOverlay({ mod: "privacy", kind: "window", frame: "none", at: { x: 0, y: 0 }, width: 1, height: 1, props: { shot: path, at: Date.now() } });
  cx.timer.after(HOLD_SHOT_MS, () => { swap(); switching = false; });
}

// One step either way: the click takes the shot at once, then the names scramble (into dots, or back into letters)
// while the terminal and the tab bar crossfade to the stand-ins or back.
function toggle(cx) {
  if (switching) return;
  const on = !state().on;
  let at = 0;
  const start = () => { at = Date.now(); setShared(PRIVACY, { ...state(), on, at, peek: false }); };
  if (!cx?.spawn) { start(); return cover(on); }
  if (on) return cx.spawn(async (cx) => crossfade(true, cx, start));
  // Off: the terminal comes back under the crossfade, but the tab bar's stand-in stays until the names there have
  // uncovered, ANIMATE_MS later.
  cx.spawn(async (cx) => crossfade(false, cx, start, () => {
    cover(false, COVER);
    cx.timer.after(ANIMATE_MS, () => { if (!state().on && state().at === at) cover(false, "privacy-tabs"); });
  }));
}

function peek(on) {
  setShared(PRIVACY, { ...state(), at: 0, peek: on });
  cover(!on);
}

export default class Privacy extends View {
  init(_props, cx) {
    this.pressed = 0;
    this.peeking = false;
    if (props()?.shot) return this.fadeShot(cx);
    if (!props()?.cover && !props()?.tabs) exec("sh", ["-c", SWEEP, "sh", appHome()]).catch(() => null);
    if (props()?.cover || props()?.tabs) return;
    // On after a restart: the layout may have come back without the cover.
    if (state().on && stackOf(COVER)?.active !== COVER) cover(true);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand()).split(".").pop();
        if (c === "toggle") toggle(cx);
      }
    });
  }

  // A press held past HOLD_MS while on shows the names and the terminal until it lets go.
  press(cx) {
    const at = (this.pressed = Date.now());
    if (!state().on) return;
    cx.timer.after(HOLD_MS, () => {
      if (this.pressed !== at) return;
      this.peeking = true;
      peek(true);
    });
  }

  release(cx) {
    if (!this.pressed) return;
    this.pressed = 0;
    if (this.peeking) {
      this.peeking = false;
      peek(false);
    } else toggle(cx);
  }

  render(cx) {
    return recordFailures("privacy", () => (props()?.shot ? this.shot(cx) : props()?.cover ? this.cover(cx) : props()?.tabs ? this.tabs(cx) : this.eye(cx)));
  }

  eye(cx) {
    animatePrivacy(this, cx);
    const t = theme();
    const on = Boolean(state().on);
    const label = on ? "Show names (hold to peek)" : "Hide names";
    return h_flex()
      .size_full()
      .items_center()
      .justify_center()
      .child(div()
        .id("privacy-eye")
        .size(26)
        .flex()
        .items_center()
        .justify_center()
        .rounded(6)
        .cursor_pointer()
        .role("switch")
        .accessibility_label(label)
        .tooltip(label)
        .text_color(on ? t.accent : t.dim)
        .when(on, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover).text_color(on ? t.accent : t.foreground))
        .on_mouse_down("left", (_e, cx) => this.press(cx))
        .on_mouse_up("left", (_e, cx) => this.release(cx))
        .on_hover((over, cx) => { if (!over) this.release(cx); })
        .child(svg(`mods/privacy/${on ? "eye-off" : "eye"}.svg`).size(15)));
  }

  // In the tab bar's place, drawn as t3-tabs draws its tabs so the swap doesn't show: the shown space's tabs, each
  // with its program's icon, its name masked and the same status mark at its end.
  tabs(cx) {
    animatePrivacy(this, cx);
    const t = theme();
    const space = spaces().find((s) => s.active);
    const shown = (space?.tabs ?? []).filter((tab) => !tab.settled || tab.active);
    // As t3-tabs names a tab: its name if someone named it, else its lead pane, the agent in it or its first pane.
    const name = namer(), all = agents(), ps = panes();
    const lead = (tab) => all.find((a) => a.tab === tab.id) ?? ps.find((p) => p.tab === tab.id);
    const label = (tab) => (tab.named ? tab.name : lead(tab) ? name(lead(tab)) : "Terminal");
    const status = (tab) => {
      const words = all.filter((a) => a.tab === tab.id).map((a) => a.status);
      return words.includes("blocked") ? "blocked" : words.includes("done") ? "done" : words.includes("working") ? "working" : null;
    };
    const glyph = (tab) => {
      const p = all.find((a) => a.tab === tab.id)?.program;
      if (p?.icon) return p.tint ? svg(p.icon).size(12).flex_none().text_color(t.muted) : image(p.icon).w(12).h(12).flex_none();
      return svg("mods/t3-tabs/icons/terminal.svg").size(12).flex_none().text_color(t.muted);
    };
    const mark = (st) => {
      if (st === "working") return svg("mods/t3-tabs/icons/circle-dashed.svg").size(12).flex_none().text_color(t.working);
      if (st === "blocked") return div().size(14).flex_none().rounded(4).bg(`${t.blocked}26`).text_size(11).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
      return st === "done" ? div().size(6).flex_none().rounded_full().bg(t.done) : null;
    };
    const fill = (on) => `${t.foreground}${on ? "12" : "0a"}`;
    return h_flex()
      .id("privacy-tabs")
      .size_full()
      .pl(8)
      .gap(4)
      .items_center()
      .overflow_x_hidden()
      .children(shown.map((tab) => {
        const st = status(tab);
        return h_flex()
          .id(`privacy-tab-${tab.id}`)
          .h(24)
          .min_w(TAB_MIN)
          .max_w(tab.active ? TAB_ACTIVE : TAB_FLOOR)
          .pl(6)
          .pr(8)
          .gap(2)
          .flex_shrink(1)
          .items_center()
          .rounded(6)
          .text_size(12)
          .bg(tab.active ? fill(true) : t.chrome)
          .text_color(tab.active ? t.foreground : t.muted)
          .when(!tab.active, (el) => el.hover((s) => s.bg(fill(false))))
          .role("tab")
          .accessibility_label(`Tab ${tab.index}`)
          .on_click(() => run("tab.select", { id: tab.id }))
          .child(h_flex().size(16).flex_none().items_center().justify_center().child(glyph(tab)))
          .child(div().flex_1().min_w(0).truncate().whitespace_nowrap().child(mask(label(tab))))
          .child(div().size(16).flex_none().flex().items_center().justify_center().when(Boolean(mark(st)), (el) => el.child(mark(st))));
      }));
  }

  // In the terminal's place: that it is hidden, how to bring it back, and how the agents are doing.
  // The crossfade's overlay: the shot at full strength for HOLD_SHOT_MS, then fading out over FADE_MS; then it closes
  // itself and removes the shot's folder.
  fadeShot(cx) {
    const { shot, at, overlay } = props();
    const tick = (cx) => {
      cx.notify();
      if (Date.now() - at < HOLD_SHOT_MS + FADE_MS) return cx.timer.after(16, tick);
      closeOverlay(overlay);
      exec("rm", ["-f", `${appHome()}/${shot}`]).catch(() => null);
    };
    cx.timer.after(16, tick);
  }

  shot() {
    const { shot, at } = props();
    const fade = Math.min(1, Math.max(0, (Date.now() - at - HOLD_SHOT_MS) / FADE_MS));
    return div().id("privacy-shot").size_full().opacity(1 - ease(fade)).child(image(shot).size_full());
  }

  cover(cx) {
    const t = theme();
    const all = agents();
    const counts = COUNTED.map(([status, word]) => [status, word, all.filter((a) => a.status === status).length]).filter(([, , n]) => n > 0);
    const card = v_flex()
      .size_full()
      .items_center()
      .justify_center()
      .gap(14)
      .text_color(t.muted)
      .child(h_flex().size(64).items_center().justify_center().rounded_full().bg(t.raised).text_color(t.accent)
        .child(svg("mods/privacy/eye-off.svg").size(28)))
      .child(div().text_size(17).font_semibold().text_color(t.foreground).child("Privacy mode"))
      .child(div().max_w(380).text_center().text_size(13).child("The terminal and the names are hidden. Agents keep working, and their statuses stay in the sidebar."))
      .when(counts.length > 0, (el) => el.child(h_flex().pt(6).gap(16).text_size(12.5)
        .children(counts.map(([status, word, n]) => h_flex().id(`privacy-count-${status}`).gap(6).items_center()
          .child(div().size(7).rounded_full().bg(t[status] ?? t.dim))
          .child(div().text_color(t.foreground).child(String(n)))
          .child(div().child(word))))))
      .child(h_flex().pt(10).gap(10).items_center()
        .child(div().id("privacy-show").px(12).py(6).rounded(6).bg(t.raised).text_size(12.5).text_color(t.foreground).cursor_pointer()
          .hover((s) => s.bg(t.hover)).role("button").accessibility_label("Show everything")
          .on_click((_e, cx) => toggle(cx)).child("Show everything"))
        .child(div().text_size(12).text_color(t.dim).child("or hold the eye to peek · ⌘⇧H")));
    return div().id("privacy-cover").relative().size_full().bg(t.background).text_color(t.muted)
      .child(card);
  }
}
