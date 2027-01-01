// A stand-in for Herdr's `gpui-kit` and `gpui-base`, for `check-mods.mjs`: an element records its id, colours, screen reader label, handlers
//  and children, and every other builder call returns it unchanged, so a case reads a view as a tree.

const RECORDED = new Set(["id", "text_color", "bg", "tooltip", "anchor", "accessibility_label", "opacity", "top", "bottom"]);
const HANDLERS = new Set(["on_click", "on_key_down", "on_mouse_down_out", "on_hover", "on_mouse_move", "on_window_mouse_move", "on_scroll_wheel"]);

export class Element {
  constructor(kind) {
    this.kind = kind;
    this.props = {};
    this.handlers = {};
    this.kids = [];
    return new Proxy(this, {
      get(target, name) {
        if (name in target || typeof name === "symbol") return target[name];
        return (...args) => {
          if (RECORDED.has(name)) target.props[name] = args[0];
          else if (HANDLERS.has(name)) target.handlers[name] = args[0];
          else if (name === "on_mouse_down" || name === "on_mouse_up") target.handlers[`${name}:${args[0]}`] = args[1];
          else if (name === "content") target.kids.push(args[0]);
          return target.proxy;
        };
      },
    });
  }
  child(c) { this.kids.push(c); return this.proxy; }
  children(list) { this.kids.push(...list); return this.proxy; }
  when(cond, f) { return cond ? f(this.proxy) : this.proxy; }
}

// The element's proxy, which every builder call returns.
const element = (kind, ...kids) => {
  const el = new Element(kind);
  el.proxy = el;
  el.kids.push(...kids);
  return el;
};

export const div = () => element("div");
export const svg = (path) => { const el = element("svg"); el.props.icon = path; return el; };
export const image = () => element("image");
export const v_flex = () => element("v_flex");
export const h_flex = () => element("h_flex");
export const Input = { new: (state) => { const el = element("input"); el.props.state = state; return el; } };
export const Textarea = { new: (state) => { const el = element("textarea"); el.props.state = state; return el; } };
export const Popup = { new: (id, trigger) => { const el = element("popup", trigger); el.props.id = id; return el; } };
const slider = () => ({ new: () => element("slider") });
export const Slider = slider(), SliderTrack = slider(), SliderIndicator = slider(), SliderThumb = slider();
export class View {}

// A stroked path records its width, start and arcs; `window.paint_path` draws it as an element holding the path and its
//  colour, so a case reads the arcs a ring draws.
export const PathBuilder = {
  stroke(width) {
    const path = { width, from: null, arcs: [] };
    const builder = {
      move_to(x, y) { path.from = [x, y]; return builder; },
      arc_to(_rx, _ry, _rotation, large, sweep, x, y) { path.arcs.push({ large, sweep, to: [x, y] }); return builder; },
      build() { return path; },
    };
    return builder;
  },
};
globalThis.window = { paint_path(path, color) { const el = element("path"); el.props.path = path; el.props.bg = color; return el; } };

export class InputState {
  static new({ value = "", placeholder = "" } = {}) { return new InputState(value, placeholder); }
  constructor(value, placeholder) { this.text = value; this.placeholder = placeholder; this.listeners = {}; }
  value() { return this.text; }
  set_value(v) { this.text = v; }
  on(event, fn) { (this.listeners[event] ??= []).push(fn); }
  emit(event, cx) { for (const fn of this.listeners[event] ?? []) fn({}, cx); }
  // What typing does: the text changes and `change` fires.
  type(text, cx) { this.text = text; this.emit("change", cx); }
  focus() {}
  set_selected_range() {}
}
// A text area is a text field of several lines, which grows between two row counts.
export class TextareaState extends InputState {
  static new({ value = "", placeholder = "" } = {}) { return new TextareaState(value, placeholder); }
  set_auto_grow(min, max) { this.rows = [min, max]; }
}
export class SliderState {
  static new({ value = 0 } = {}) { const s = new SliderState(); s.v = value; return s; }
  value() { return this.v; }
  set_value(v) { this.v = v; }
  on() {}
}

// Every element of a tree, depth first.
export function* walk(el) {
  if (!el || typeof el !== "object") return;
  yield el;
  for (const k of el.kids ?? []) yield* walk(k);
}
export const byId = (root, id) => [...walk(root)].find((el) => el.props?.id === id) ?? null;
export const text = (root) => [...walk(root)].flatMap((el) => (el.kids ?? []).filter((k) => typeof k === "string")).join(" | ");

// A context: spawned tasks and timers are kept, so a case runs them when it likes.
export function context() {
  const cx = {
    tasks: [],
    timers: [],
    notified: 0,
    notify() { cx.notified++; },
    spawn(body) { const p = Promise.resolve().then(() => body(cx)); cx.tasks.push(p); return { cancel() {}, is_done: () => false }; },
    timer: {
      after(ms, fn) { const t = { ms, fn, cancelled: false, cancel() { t.cancelled = true; }, is_done: () => t.cancelled }; cx.timers.push(t); return t; },
      every() { return { cancel() {} }; },
    },
    stop_propagation() {},
    write_to_clipboard() {},
    async settle() { for (let n = 0; n < 50; n++) { await Promise.all(cx.tasks); await new Promise((r) => setTimeout(r, 0)); } },
    fireTimers() { const due = cx.timers.filter((t) => !t.cancelled); cx.timers = []; for (const t of due) t.fn(cx); },
  };
  return cx;
}
