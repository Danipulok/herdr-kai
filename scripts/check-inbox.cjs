const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const root = path.join(__dirname, "..");

function element() {
  const node = { key: null, items: [], handlers: {}, style: {} };
  const proxy = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "when") { if (args[0]) args[1](proxy); }
      else if (["child", "content", "trigger"].includes(key)) node.items.push(args[0]);
      else if (key === "children") node.items.push(...args[0]);
      else if (key === "id") node.key = args[0];
      else if (key === "on_mouse_down" || key === "on_mouse_up") node.handlers[`${key}:${args[0]}`] = args[1];
      else if (key.startsWith("on_")) node.handlers[key] = args[0];
      else node.style[key] = args;
      return proxy;
    };
  } });
  return proxy;
}

function find(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.key === id) return node;
  for (const child of node.items) { const hit = find(child, id); if (hit) return hit; }
  return null;
}

function cards(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (node.key?.startsWith("card-")) out.push(node.key.slice(5));
  else for (const child of node.items) cards(child, out);
  return out;
}

function texts(node) {
  if (typeof node === "string") return [node];
  return node && typeof node === "object" ? node.items.flatMap(texts) : [];
}

function fixture() {
  const f = { now: 1000, rows: [], terms: [], order: [], calls: [], jobs: [], timers: [], data: new Map(), pins: [], mode: "inbox", notifications: [], commands: [] };
  const cx = {
    notify() { f.notified = true; }, stop_propagation() {},
    focus_handle: () => ({ focus() { f.keys = true; } }),
    spawn: (fn) => f.jobs.push(fn),
    timer: {
      every: () => ({}),
      after(ms, fn) {
        const timer = { at: f.now + ms, fn, cancelled: false, cancel() { this.cancelled = true; } };
        f.timers.push(timer);
        return timer;
      },
    },
  };
  const env = {
    View: class {}, div: element, image: element, svg: element, v_flex: element, h_flex: element,
    Popover: { new: element }, Input: { new: element }, Button: { new: element },
    InputState: { new: () => ({ on() {}, value: () => "", set_value() {}, focus() {} }) },
    namer: () => (a) => a.address, Date: { now: () => f.now },
    localStorage: { getItem: (k) => f.data.get(k) ?? null, setItem: (k, v) => f.data.set(k, v) },
    // A fresh list on every call, as Herdr gives: `tree.js` indexes each list once.
    agents: () => f.rows, terminals: () => [...f.terms], panes: () => [],
    spaces: () => [{ id: "s1", name: "One", tabs: [] }, { id: "s2", name: "Two", tabs: [] }],
    focused: () => ({ agent: f.rows.find((a) => a.focused)?.address }),
    theme: () => ({}), settings: () => ({}), props: () => ({}),
    layout: () => ({ id: "sidebar-lists", active: f.mode }),
    shared: (k) => k === "agents.pins" ? f.pins : null,
    setShared: (k, v) => { if (k === "agents.pins") f.pins = Array.from(v); },
    setAgentOrder: (xs) => { f.order = Array.from(xs); },
    run: (...args) => f.calls.push(args), notify: (n) => f.notifications.push(n), openOverlay() {}, closeOverlay() {},
    hc: async () => ({ code: 0 }), nextCommand: () => f.commands.length ? Promise.resolve(f.commands.shift()) : new Promise(() => {}),
  };
  // The shared files the inbox imports (`tree.js`, the status rule, `colors.js`, `hover.js` and `privacy.js`) are inlined, as each mod's own copy is.
  const tree = ["tree.js", "colors.js", "hover.js", "privacy.js"].map((f) => fs.readFileSync(path.join(root, "shared", f), "utf8")).join("\n")
    .replace(/^import .*;\r?\n/gm, "").replace(/export (function|const) /g, "$1 ");
  const src = tree + fs.readFileSync(path.join(root, "mods/inbox/main.js"), "utf8")
    .replace(/^import .*;\r?\n/gm, "").replace("export default class", "globalThis.Mod = class");
  const context = vm.createContext(env);
  vm.runInContext(src, context, { filename: "mods/inbox/main.js" });
  f.mod = new context.Mod(); f.mod.init({}, cx);
  f.add = (address, status = "idle", ms = 100) => {
    const row = { address, status, seq: f.rows.length + 1, space: "s1", space_name: "One", pane: address, program: {}, focused: false };
    f.rows.push(row);
    f.terms.push({ address, status, status_ms: ms, state: "live", turn: 0, labels: {} });
    return row;
  };
  f.render = (now = f.now) => {
    f.now = now;
    for (const timer of f.timers) if (!timer.cancelled && timer.at <= now) { timer.cancel(); timer.fn(cx); }
    f.tree = f.mod.render(cx);
    return f.tree;
  };
  f.working = () => cards(find(f.tree, "shelves"));
  f.active = () => cards(find(f.tree, "inbox-list")).filter((a) => !f.working().includes(a) && !f.pins.includes(a));
  f.event = (id, name, e = {}) => {
    const node = find(f.tree, id);
    assert.ok(node, `missing ${id}`);
    assert.ok(node.handlers[name], `missing ${name} on ${id}`);
    node.handlers[name]({ position: { x: 20, y: 100 }, local_position: { x: 20, y: 100 }, bounds: { height: 82 }, modifiers: {}, ...e }, cx);
  };
  f.settle = () => f.mod.settleKey(cx);
  f.cx = cx;
  f.env = env;
  return f;
}

test("a quick continuation keeps its Working place, showing its real state meanwhile", () => {
  const f = fixture(), a = f.add("A", "working", 100); f.add("B", "working", 200); f.mod.workOpen = true;
  f.render(); assert.deepEqual(f.working(), ["B", "A"]);
  a.status = "done"; f.render(1100);
  assert.deepEqual(f.working(), ["B", "A"]);
  assert.ok(texts(find(f.tree, "state-A")).includes("Done"));
  a.status = "working"; f.render(1300);
  assert.deepEqual(f.working(), ["B", "A"]);
});

test("a finished run moves to Active once the grace is out; blocked moves at once", () => {
  const f = fixture(), a = f.add("A", "working"), b = f.add("B", "working"); f.mod.workOpen = true;
  f.render(); a.status = "idle"; f.render(1100);
  f.terms[0].turn++; f.render(2000); // the turn's end arriving late doesn't restart the grace
  f.render(3099); assert.deepEqual(f.working(), ["A", "B"]);
  assert.ok(f.timers.some((t) => !t.cancelled && t.at === 3100)); // on time, not on the next second's tick
  f.render(3100); assert.deepEqual(f.active(), ["A"]);
  b.status = "blocked"; f.render(3200); assert.deepEqual(f.active(), ["B", "A"]);
  f.terms.push({ address: "kid", parent: "A", state: "live", status: "error" });
  a.status = "working"; f.render(3300); assert.deepEqual(f.active(), ["A", "B"]);
});

test("a failed turn needs the person: the terminal's error, which agents() can't say", () => {
  const f = fixture(); f.add("A", "done"); f.add("B", "done");
  f.terms[0].status = "error";
  f.render();
  assert.ok(texts(find(f.tree, "state-A")).includes("Needs you"));
  assert.ok(texts(find(f.tree, "state-B")).includes("Done"));
  // A sub-agent with its own pane is in agents() too, where its error reads as something else.
  f.add("kid", "done"); f.terms.at(-1).parent = "B"; f.terms.at(-1).status = "error";
  f.render();
  assert.ok(texts(find(f.tree, "state-B")).includes("Needs you"));
});

test("Needs you is drawn in the blocked colour", () => {
  const f = fixture(); f.add("A", "blocked");
  f.env.theme = () => ({ blocked: "#ff0000", working: "#00ff00" });
  f.render();
  assert.equal(find(f.tree, "state-A").style.text_color[0], "#ff0000");
});

test("looking, seq and data order don't reshuffle; equal times go by address", () => {
  const f = fixture(), a = f.add("B", "done"); f.add("A", "done");
  f.render(); assert.deepEqual(f.order, ["A", "B"]);
  a.status = "idle"; a.focused = true; a.seq = 99; f.rows.reverse(); f.render(1500);
  assert.deepEqual(f.order, ["A", "B"]);
  for (const k of f.terms) k.labels.settled = "500:0";
  f.render(1600); f.rows.reverse(); f.render(1700); assert.deepEqual(f.order, ["A", "B"]);
});

test("a short absence and a restart keep each agent's place", () => {
  const f = fixture(), a = f.add("A", "working"), b = f.add("B"), c = f.add("C", "idle", 1500);
  f.render(1600); a.status = "done"; f.render(2000); f.render(4100);
  assert.deepEqual(f.order, ["A", "C", "B"]);
  f.rows = [b, c]; b.status = "working"; f.render(4200);
  f.rows = [a, b, c]; f.render(4300); assert.deepEqual(f.order, ["A", "C", "B"]);
  const g = fixture(); g.data = f.data; g.rows = f.rows; g.terms = f.terms; g.mod.init({}, g.cx);
  g.render(4400); assert.deepEqual(g.order, f.order);
  f.terms[0].state = "exited"; f.rows = [b, c]; c.status = "working"; f.render(4500);
  assert.equal(f.mod.changed.A, undefined);
});

test("a turn that ended unseen is news; unsettling doesn't land on Working", () => {
  const f = fixture(), a = f.add("A", "idle", 200); f.add("B", "idle", 100);
  f.render(); assert.deepEqual(f.order, ["A", "B"]);
  f.terms[1].turn++; f.render(1500); assert.deepEqual(f.order, ["B", "A"]);
  f.terms[0].labels.settled = "1000:0"; f.render(1600);
  a.focused = true; f.settle(); f.render(1700);
  assert.deepEqual(f.working(), []); assert.deepEqual(f.order, ["A", "B"]);
});

test("the inbox sets agent.next order only while it shows", () => {
  const f = fixture(); f.add("A", "working"); f.add("B", "idle", 200);
  f.mode = "lists"; f.render(); assert.deepEqual(f.order, []);
  f.mode = "inbox"; f.render(1500); assert.deepEqual(f.order, ["B", "A"]);
});

test("a pause for the person keeps the run's Working place", () => {
  const f = fixture(), a = f.add("A", "working", 100); f.add("B", "working", 200); f.mod.workOpen = true;
  f.render(); a.status = "blocked"; f.render(1100); assert.deepEqual(f.active(), ["A"]);
  a.status = "working"; f.render(9000); assert.deepEqual(f.working(), ["B", "A"]);
});

test("a reply while sub-agents work comes to Active; read, the run goes on from its start", () => {
  const f = fixture(), a = f.add("A", "idle"); f.mod.workOpen = true;
  f.render(1000); f.terms.push({ address: "kid", parent: "A", state: "live", status: "working" });
  f.render(2000); assert.deepEqual(f.working(), ["A"]);
  a.status = "done"; f.render(3000); assert.deepEqual([f.active(), f.working()], [["A"], []]);
  a.status = "idle"; f.render(4000); assert.deepEqual(f.working(), ["A"]);
  assert.equal(f.mod.changed.A.at, 2000);
});

test("a run out of its grace lands on top of Active, over one that came back meanwhile", () => {
  const f = fixture(), a = f.add("A", "working"), b = f.add("B", "working"); f.mod.workOpen = true;
  f.render(); a.status = "idle"; f.render(1100);
  b.status = "blocked"; f.render(2000); assert.deepEqual(f.active(), ["B"]);
  f.render(3100); assert.deepEqual(f.active(), ["A", "B"]);
});

test("pinned agents skip the grace: unpinned right after stopping, it's in Active", () => {
  const f = fixture(), a = f.add("A", "working"); f.pins = ["A"]; f.mod.workOpen = true;
  f.render(); a.status = "idle"; f.render(1100);
  f.pins = []; f.render(1200);
  assert.deepEqual(f.active(), ["A"]); assert.deepEqual(f.working(), []);
});

test("Settle in view moves down the cards, then from the top", () => {
  const go = (focus) => {
    const f = fixture(); f.add("A", "idle", 300); f.add("B", "idle", 200); f.add("P", "idle", 100); f.pins = ["P"];
    f.rows.find((a) => a.address === focus).focused = true; f.render(); assert.deepEqual(f.order, ["P", "A", "B"]);
    f.settle(); return f.calls.at(-1)[1].terminal;
  };
  assert.equal(go("A"), "B");
  assert.equal(go("B"), "P");
});

test("times read as T3's", () => {
  const f = fixture(), a = f.add("A", "working"), b = f.add("B", "working"); f.mod.workOpen = true;
  f.render(); f.render(1000 + 3720000);
  assert.deepEqual(texts(find(f.tree, "state-A")).slice(-2), ["1h", "2m"]);
  b.status = "idle"; f.render(4000000); f.render(4002000);
  assert.ok(texts(find(f.tree, "state-B")).includes("just now"));
  f.render(4002000 + 9 * 86400000); assert.ok(texts(find(f.tree, "state-B")).includes("9d"));
});

test("a new scope starts the settled tail over", () => {
  const f = fixture(); f.mod.limit = 35; f.mod.pick({ id: "s1" }, false, f.cx);
  assert.equal(f.mod.limit, 10);
});

test("a plain click on Settle leaves no sweep behind to swallow the next click", () => {
  const f = fixture(), a = f.add("A", "idle", 100); f.add("B", "idle", 50); f.add("C", "idle", 30); a.focused = true;
  f.render(); f.mod.hovered = "A"; f.render();
  f.event("settle-A", "on_mouse_down:left");
  // The button's click stops its release there: the sidebar's own mouse-up never comes.
  f.event("settle-A", "on_click"); f.render(1100);
  f.event("inbox-root", "on_mouse_move", { position: { x: 20, y: 300 } });
  assert.equal(f.keys, undefined, "the sidebar doesn't take the keyboard");
  f.event("card-C", "on_click");
  assert.deepEqual([f.calls.at(-1)[0], f.calls.at(-1)[1].terminal], ["agent.focus", "C"], "the next click opens the card at once");
});

test("a plain click on a settled row's undo leaves no sweep behind either", () => {
  const f = fixture(); f.add("A"); f.terms[0].labels.settled = "500:0"; f.mod.open = true;
  f.render(); f.mod.hovered = "A"; f.render();
  f.event("unsettle-A", "on_mouse_down:left"); f.event("unsettle-A", "on_click"); f.render(1100);
  f.event("inbox-root", "on_mouse_move", { position: { x: 20, y: 300 } });
  assert.equal(f.keys, undefined); assert.equal(f.mod.sweep, null);
});

test("the top row's New tab opens the new tab menu", () => {
  const f = fixture(); f.render();
  f.event("inbox-new-tab", "on_click");
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.at(-1))), ["mod.open", { name: "new-tab" }]);
});

test("the Settled shelf lists the last settled first", () => {
  const f = fixture(); f.add("A"); f.add("B"); f.terms[0].labels.settled = "500:0"; f.terms[1].labels.settled = "700:0"; f.mod.open = true;
  f.render();
  /** @type {(node: any, out?: string[]) => string[]} */
  const slims = (node, out = []) => {
    if (!node || typeof node !== "object") return out;
    if (node.key?.startsWith("slim-")) out.push(node.key.slice(5));
    else for (const child of node.items) slims(child, out);
    return out;
  };
  assert.deepEqual(slims(find(f.tree, "settled")), ["B", "A"]);
});

test("new work brings a settled agent back: working again, or a turn ended since", () => {
  const f = fixture(); f.add("A"); f.add("B"); f.add("C");
  for (const k of f.terms) k.labels.settled = "500:0";
  f.rows[0].status = "working"; f.terms[1].turn++;
  f.render();
  assert.deepEqual(JSON.parse(JSON.stringify(f.mod.pending)), { A: "", B: "" });
});

test("a settle the core refuses says so and takes the card back", async () => {
  const f = fixture(); f.add("A"); f.add("B"); f.env.hc = async () => ({ code: 1, stderr: "no such terminal\n" });
  f.render(); f.mod.hovered = "A"; f.render();
  const before = f.jobs.length;
  f.event("settle-A", "on_click");
  for (const job of f.jobs.slice(before)) await job(f.cx);
  assert.deepEqual(JSON.parse(JSON.stringify(f.notifications)), [{ title: "Couldn't update the agent", body: "no such terminal", level: "error" }]);
  f.render(); assert.ok(f.active().includes("A"));
});

test("Clear asks, then closes the settled panes outside the tab in view and comes back to it", () => {
  const f = fixture(), a = f.add("A"), b = f.add("B");
  a.tab = "t1"; b.tab = "t2"; f.terms[0].labels.settled = "500:0"; f.terms[1].labels.settled = "600:0";
  f.env.spaces = () => [{ id: "s1", name: "One", active: true, tabs: [{ id: "t1" }, { id: "t2", active: true }] }];
  f.env.panes = () => [{ pane: "A", tab: "t1" }, { pane: "B", tab: "t2" }];
  f.render();
  f.event("settled-clear", "on_click"); f.render();
  assert.deepEqual(f.calls, [], "the first click only asks");
  f.event("settled-clear", "on_click");
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls)), [["pane.close", { pane: "A" }], ["space.select", { id: "s1" }], ["tab.select", { id: "t2" }]]);
});

test("Clear opens a fresh tab first in a space it would leave with no pane", () => {
  const f = fixture(), a = f.add("A"), c = f.add("C");
  a.tab = "t2"; c.tab = "t3"; c.space = "s2"; f.terms[1].labels.settled = "500:0";
  f.env.spaces = () => [{ id: "s1", name: "One", active: true, tabs: [{ id: "t2", active: true }] }, { id: "s2", name: "Two", folder: "/start", tabs: [{ id: "t3" }] }];
  f.env.panes = () => [{ pane: "A", tab: "t2" }, { pane: "C", tab: "t3", cwd: "/now" }];
  f.render();
  f.event("settled-clear", "on_click"); f.render();
  f.event("settled-clear", "on_click");
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls)), [["tab.new", { space: "s2", folder: "/now" }], ["pane.close", { pane: "C" }], ["space.select", { id: "s1" }], ["tab.select", { id: "t2" }]]);
});

test("the Settled shelf remembers whether it is open", () => {
  const f = fixture(); f.add("A"); f.terms[0].labels.settled = "500:0";
  f.render();
  f.event("settled-header", "on_click");
  f.mod = new f.mod.constructor(); f.mod.init({}, f.cx);
  assert.equal(f.mod.open, true, "open again after a restart");
});

test("a card dragged onto the Pinned label is pinned", () => {
  const f = fixture(); f.add("A", "idle", 300); f.add("B", "idle", 200);
  f.render();
  f.event("card-A", "on_mouse_down:left");
  f.event("inbox-root", "on_mouse_move", { position: { x: 20, y: 120 } });
  f.render();
  f.event("pinned", "on_mouse_move");
  f.render();
  f.event("inbox-root", "on_mouse_up:left");
  assert.deepEqual(f.pins, ["A"]);
});

test("a card dragged onto the Settled shelf is settled", () => {
  const f = fixture(); f.add("A", "idle", 300); f.add("B", "idle", 200);
  f.render();
  f.event("card-A", "on_mouse_down:left");
  f.event("inbox-root", "on_mouse_move", { position: { x: 20, y: 120 } });
  f.render();
  f.event("settled-header", "on_mouse_move");
  f.render();
  f.event("inbox-root", "on_mouse_up:left");
  assert.match(f.mod.pending.A ?? "", /^\d+:0$/);
  assert.equal(f.pins.length, 0);
});

test("a pinned card dragged onto the Active label is unpinned", () => {
  const f = fixture(); f.add("A", "idle", 300); f.add("B", "idle", 200); f.pins = ["A"];
  f.render();
  f.event("card-A", "on_mouse_down:left");
  f.event("inbox-root", "on_mouse_move", { position: { x: 20, y: 120 } });
  f.render();
  f.event("active", "on_mouse_move");
  f.render();
  f.event("inbox-root", "on_mouse_up:left");
  assert.deepEqual(f.pins, []);
});

test("a settled row dragged onto the Active label comes back", () => {
  const f = fixture(); f.add("A"); f.add("B", "idle", 200); f.terms[0].labels.settled = "500:0"; f.mod.open = true;
  f.render();
  f.event("slim-A", "on_mouse_down:left");
  f.event("inbox-root", "on_mouse_move", { position: { x: 20, y: 120 } });
  f.render();
  f.event("active", "on_mouse_move");
  f.render();
  f.event("inbox-root", "on_mouse_up:left");
  assert.equal(f.mod.pending.A, "");
});

test("Settle pressed and moved over more cards settles every card it passed", () => {
  const f = fixture(); f.add("A", "idle", 300); f.add("B", "idle", 200); f.add("C", "idle", 100);
  f.render(); f.mod.hovered = "A"; f.render();
  f.event("settle-A", "on_mouse_down:left");
  f.event("inbox-root", "on_mouse_move", { position: { x: 20, y: 200 } });
  f.render();
  f.event("card-B", "on_mouse_move");
  f.event("inbox-root", "on_mouse_up:left");
  assert.deepEqual(["A", "B", "C"].map((x) => f.mod.pending[x] !== undefined), [true, true, false]);
});

test("a hovered card lets go when the pointer moves anywhere outside it, as when it left the window from the card", () => {
  const f = fixture(); f.add("A", "idle", 300);
  f.render(); f.event("card-A", "on_hover", true); f.render();
  const bounds = { x: 0, y: 0, width: 200, height: 50 };
  f.event("card-A", "on_window_mouse_move", { local_position: { x: 20, y: 20 }, bounds });
  const held = f.mod.hovered;
  f.render();
  f.event("card-A", "on_window_mouse_move", { local_position: { x: 20, y: 300 }, bounds });
  assert.deepEqual([held, f.mod.hovered], ["A", null]);
});

test("a card's listener from an older frame leaves the hover another card took since", () => {
  const f = fixture(); f.add("A", "idle", 300);
  f.render(); f.event("card-A", "on_hover", true); f.render();
  f.mod.hovered = "B";
  f.event("card-A", "on_window_mouse_move", { local_position: { x: 20, y: 300 }, bounds: { x: 0, y: 0, width: 200, height: 50 } });
  assert.equal(f.mod.hovered, "B");
});

test("a lit button lets go when the pointer moves anywhere outside it", () => {
  const f = fixture(), a = f.add("A", "idle", 300), b = f.add("B"); f.terms[1].labels.settled = "500:0"; f.mod.open = true;
  a.tab = "t2"; b.tab = "t1";
  f.env.spaces = () => [{ id: "s1", name: "One", active: true, tabs: [{ id: "t1" }, { id: "t2", active: true }] }];
  f.env.panes = () => [{ pane: "A", tab: "t2" }, { pane: "B", tab: "t1" }];
  const bounds = { x: 0, y: 0, width: 26, height: 26 };
  const ids = ["settle-A", "unsettle-B", "settled-clear", "inbox-scope", "inbox-search", "inbox-new-space", "inbox-new-tab"];
  const after = ids.map((id) => {
    f.mod.hot = id; f.mod.hovered = id === "settle-A" ? "A" : id === "unsettle-B" ? "B" : null; f.render();
    f.event(id, "on_window_mouse_move", { local_position: { x: 10, y: 10 }, bounds });
    const held = f.mod.hot;
    f.render();
    f.event(id, "on_window_mouse_move", { local_position: { x: 10, y: 40 }, bounds });
    return [id, held, f.mod.hot];
  });
  assert.deepEqual(after, ids.map((id) => [id, id, null]));
});

test("Clear stops asking once the pointer moves outside it, as when it left the window from Clear", () => {
  const f = fixture(), a = f.add("A", "idle", 300), b = f.add("B"); f.terms[1].labels.settled = "500:0"; f.mod.open = true;
  a.tab = "t2"; b.tab = "t1";
  f.env.spaces = () => [{ id: "s1", name: "One", active: true, tabs: [{ id: "t1" }, { id: "t2", active: true }] }];
  f.env.panes = () => [{ pane: "A", tab: "t2" }, { pane: "B", tab: "t1" }];
  f.render(); f.event("settled-clear", "on_hover", true); f.render();
  f.event("settled-clear", "on_click"); f.render();
  const asked = f.mod.clearing;
  f.event("settled-clear", "on_window_mouse_move", { local_position: { x: 10, y: 40 }, bounds: { x: 0, y: 0, width: 60, height: 20 } });
  f.render(f.now + 500);
  assert.deepEqual([asked, f.mod.clearing], [true, false]);
});

test("the settle key settles the agent in view", async () => {
  const f = fixture(), a = f.add("A", "idle", 300); f.add("B", "idle", 200); a.focused = true;
  f.render(); f.commands.push("settle");
  for (const job of f.jobs) job(f.cx);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(f.mod.pending.A ?? "", /^\d+:0$/);
});

test("Search opens the picker and New space makes a space", () => {
  const f = fixture(); f.add("A");
  f.render();
  f.event("inbox-search", "on_click");
  f.event("inbox-new-space", "on_click");
  assert.equal(JSON.stringify(f.calls.slice(-2)), JSON.stringify([["mod.open", { name: "picker" }], ["space.new"]]));
});

test("privacy mode masks every card's name, space and avatar letter, and keeps its state", () => {
  const f = fixture(); f.add("Agent-A", "blocked"); f.add("Agent-B", "done");
  const shared = f.env.shared;
  f.env.shared = (k) => k === "privacy" ? { on: true, at: 0 } : shared(k);
  f.render();
  const drawn = texts(f.tree);
  assert.ok(!drawn.some((s) => /Agent-|One|^O$/.test(s)), drawn.join(" | "));
  assert.ok(drawn.includes("Needs you") && drawn.includes("Done"));
  f.env.shared = shared;
  f.render();
  assert.ok(texts(f.tree).some((s) => /Agent-A/.test(s)));
});

test("privacy mode masks a card's branch and machine and the space filter, its screen reader labels included", () => {
  const f = fixture(); f.add("Agent-A", "blocked"); f.add("vps/Agent-C", "done");
  f.env.panes = () => [{ pane: "Agent-A", branch: "feat/login-limit" }];
  f.mod.scope = ["s1"];
  const shared = f.env.shared;
  f.env.shared = (k) => k === "privacy" ? { on: true, at: 0 } : shared(k);
  f.render();
  const labels = (node) => node && typeof node === "object" ? [...(node.style.accessibility_label ?? []), ...node.items.flatMap(labels)] : [];
  const said = [...texts(f.tree), ...labels(f.tree)];
  assert.deepEqual(said.filter((x) => /Agent-|One|Two|vps|login/.test(x)), []);
  f.env.shared = shared;
  f.render();
  const shown = [...texts(f.tree), ...labels(f.tree)].join(" | ");
  assert.ok(["feat/login-limit", "vps", "Filter by space: One"].every((x) => shown.includes(x)), shown);
});

test("the inbox asks for the next frame while names scramble, and for none once they are hidden", () => {
  const f = fixture(); f.add("Agent-A", "blocked");
  const shared = f.env.shared;
  f.env.shared = (k) => k === "privacy" ? { on: true, at: f.now } : shared(k);
  f.render();
  assert.equal(f.timers.filter((t) => !t.cancelled && t.at === f.now + 40).length, 1);
  f.timers.splice(0);
  f.env.shared = (k) => k === "privacy" ? { on: true, at: 0 } : shared(k);
  f.render();
  assert.equal(f.timers.filter((t) => !t.cancelled && t.at === f.now + 40).length, 0);
});

test("Search opens nothing while names are hidden, since Herdr's picker would list them", () => {
  const f = fixture(); f.add("A");
  const shared = f.env.shared;
  f.env.shared = (k) => k === "privacy" ? { on: true, at: 0 } : shared(k);
  f.render();
  f.event("inbox-search", "on_click");
  assert.deepEqual(f.calls.filter(([name]) => name === "mod.open"), []);
});
