// Snapshots of what is open in Herdr: every space with its tabs, and the Claude Code session each agent runs.
//  Herdr keeps spaces, tabs and kept terminals when its window closes, but a reboot, a logout or a crash of
//  herdr-core ends every program: the tabs come back as shells in their last folder and the agents are gone,
//  since Herdr never runs a terminal's program again. A snapshot is what it takes to bring them back.
//
// One JSON file each, a few KB, under `${XDG_STATE_HOME:-~/.local/state}/herdr-mods/snapshots/` on this
//  computer: { v, at, spaces: [{ id, machine, name, label, folder, place, tabs: [{ id, name, cwd, terminal, session,
//  config, title, status, background }] }] }. A tab with a `session` was an agent: `config` is the Claude config folder
//  that session lives in, `status` Herdr's word for it then, and `background` what still ran behind an idle or done
//  one ("1 shell, 2 monitors", a workflow), as the agents list reads it from the footer (`agents.busy`).
//  A snapshot is written every `every` minutes when something changed since the last one, and the newest
//  `keep / every` are kept: counted, not timed, so neither an idle evening nor a night with the computer off
//  wears the history away. A snapshot whose agents were found not running at start is copied aside (`lost/`),
//  out of that count, so the snapshots taken after it can't push it out.

import { agents, exec, hc, openOverlay, setShared, shared, spaces } from "herdr";
import { record } from "./handoff.js";

const DIR = '"${XDG_STATE_HOME:-$HOME/.local/state}/herdr-mods/snapshots"';
export const SNAPSHOTS = "folders.snapshots";
// Resumed agents whose turn a loss cut off: { address: { why, at } }, drawn by the agents list as needing the person.
export const CONTINUE = "agents.continue";
// What runs behind each idle or done agent, published by the agents list: { address: "1 shell, review 2/5" }.
const BUSY = "agents.busy";
// The dialog's choices: minutes between snapshots, and minutes of them to keep.
export const EVERY = [5, 15, 30];
export const KEEP = [60, 360, 1440];
// Copies aside of snapshots whose agents were lost, newest first.
const LOST_KEPT = 5;

export const snapshotSettings = () => ({ every: 5, keep: 60, ...(shared(SNAPSHOTS) ?? {}) });
export const setSnapshotSettings = (patch) => setShared(SNAPSHOTS, { ...snapshotSettings(), ...patch });
const kept = () => Math.max(2, Math.ceil(snapshotSettings().keep / snapshotSettings().every));

// Claude Code writes `<config folder>/sessions/<pid>.json` for each running process, with the session it is on.
//  Read for the pids given, on that machine, from every config folder in its home (`~/.claude`, `~/.claude-c`, …).
const READ_SESSIONS = 'for p; do for f in "$HOME"/.claude*/sessions/"$p".json; do '
  + '[ -f "$f" ] && printf "%s\\t%s\\n" "$f" "$(tr -d "\\n" < "$f")"; done; done; true';

const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

// address -> { session, config, cwd, title } for every agent that runs a Claude Code session now.
export async function runningSessions() {
  const byMachine = new Map();
  for (const a of agents()) {
    const reply = await hc(["get", a.address, "--json"]).catch(() => null);
    let terminal = null;
    try { terminal = JSON.parse(reply?.stdout ?? ""); } catch { continue; }
    const pid = terminal?.foreground?.pid;
    if (!pid) continue;
    const machine = machineOf(a.address);
    if (!byMachine.has(machine)) byMachine.set(machine, []);
    byMachine.get(machine).push({ address: a.address, pid: String(pid), title: terminal.title ?? null });
  }

  const found = {};
  for (const [machine, list] of byMachine) {
    const r = await exec("sh", ["-c", READ_SESSIONS, "sh", ...list.map((x) => x.pid)], { on: machine }).catch(() => null);
    for (const line of (r?.stdout ?? "").split("\n")) {
      const tab = line.indexOf("\t");
      if (tab < 0) continue;
      const file = line.slice(0, tab);
      let s = null;
      try { s = JSON.parse(line.slice(tab + 1)); } catch { continue; }
      const x = list.find((y) => y.pid === String(s?.pid));
      if (!x || !s.sessionId) continue;
      found[x.address] = { session: s.sessionId, config: file.replace(/\/sessions\/[^/]+$/, ""), cwd: s.cwd ?? null, title: s.name ?? x.title };
    }
  }
  return found;
}

// What is open now. `place(space, panes)` and `folderOf(space)` come from the sidebar.
export async function takeSnapshot({ panes, place, folderOf }) {
  const running = await runningSessions();
  const ps = panes(), mine = agents(), busy = shared(BUSY) ?? {};
  const out = [];
  for (const s of spaces()) {
    const tabs = (s.tabs ?? []).map((c) => {
      const agent = mine.find((a) => a.space === s.id && a.tab === c.id);
      const terminal = agent?.address ?? ps.find((p) => p.tab === c.id && p.terminal)?.terminal ?? null;
      const cwd = ps.find((p) => p.tab === c.id && p.cwd)?.cwd ?? s.folder ?? null;
      const run = terminal ? running[terminal] : null;
      const behind = run && busy[terminal] ? { background: busy[terminal] } : {};
      return { id: c.id, name: c.named ? c.name : null, cwd: run?.cwd ?? cwd, terminal,
        ...(run ? { session: run.session, config: run.config, title: run.title, status: agent?.status ?? null, ...behind } : {}) };
    });
    out.push({ id: s.id, machine: s.machine ?? null, name: s.named ? s.name : null, label: s.name, folder: folderOf(s), place: place(s, ps) ?? null, tabs });
  }
  return { v: 1, at: Date.now(), spaces: out };
}

// "8 spaces · 12 agents", for toasts and the dialog.
export function counts(snapshot) {
  const sp = snapshot?.spaces ?? [], agentCount = sp.reduce((n, s) => n + s.tabs.filter((c) => c.session).length, 0);
  return { spaces: sp.length, agents: agentCount, text: `${sp.length} ${sp.length === 1 ? "space" : "spaces"} · ${agentCount} ${agentCount === 1 ? "agent" : "agents"}` };
}

// Every snapshot on disk, newest first, the copies kept aside included (`lost: true`).
export async function listSnapshots() {
  const script = `mkdir -p ${DIR}/lost && cd ${DIR} && for f in $(ls -t *.json lost/*.json 2>/dev/null); do printf "%s\\t%s\\n" "$f" "$(tr -d "\\n" < "$f")"; done; true`;
  const r = await exec("sh", ["-c", script]).catch(() => null);
  const out = [];
  for (const line of (r?.stdout ?? "").split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    try { out.push({ ...JSON.parse(line.slice(tab + 1)), file: line.slice(0, tab), lost: line.startsWith("lost/") }); } catch { /* a torn file */ }
  }
  return out.sort((x, y) => y.at - x.at);
}

// Written through a `.tmp` and `mv`, then the oldest beyond the count removed.
async function writeSnapshot(snapshot) {
  const script = `mkdir -p ${DIR} && cd ${DIR} && printf '%s\\n' "$1" > "$2.tmp" && mv "$2.tmp" "$2.json" `
    + `&& ls -t *.json | tail -n +$(( $3 + 1 )) | while read -r f; do rm -f -- "$f"; done; true`;
  await exec("sh", ["-c", script, "sh", JSON.stringify(snapshot), String(snapshot.at), String(kept())]).catch(() => null);
}

async function keepAside(snapshot) {
  const script = `mkdir -p ${DIR}/lost && cd ${DIR}/lost && printf '%s\\n' "$1" > "$2.json" `
    + `&& ls -t *.json | tail -n +$(( $3 + 1 )) | while read -r f; do rm -f -- "$f"; done; true`;
  await exec("sh", ["-c", script, "sh", JSON.stringify(snapshot), String(snapshot.at), String(LOST_KEPT)]).catch(() => null);
}

// The agents of a snapshot whose session runs nowhere now.
export function notRunning(snapshot, running) {
  const live = new Set(Object.values(running).map((r) => r.session));
  return (snapshot?.spaces ?? []).flatMap((s) => s.tabs.filter((c) => c.session && !live.has(c.session)).map((c) => ({ space: s, tab: c })));
}

const same = (x, y) => JSON.stringify(x?.spaces ?? null) === JSON.stringify(y?.spaces ?? null);

// The snapshot a start offers to bring back: the newest that records an agent at all, the copies kept aside
//  included, and that was not waved away with Not now (`declined`, the `at` of the last one). Not simply the
//  newest file, because a start takes one of what the reboot left — the tabs as bare shells, every agent gone —
//  and such a snapshot can bring nothing back: read as the truth, it says nothing was lost. That is how a
//  restore at 03:48 and a shutdown before the next one left the morning silent, the eleven agents of the night
//  sitting in `lost/` unasked. A `lost/` copy counts, since the rolling count can push the original out.
const toOffer = (list) => {
  const declined = snapshotSettings().declined ?? 0;
  return list.find((x) => x.at > declined && counts(x).agents > 0) ?? null;
};

// At start: if no agent of the snapshot to offer (`toOffer`) runs any more, keep it aside and open the snapshots dialog
//  on its offer to restore. A toast would hide itself in seconds, and the look happens once, so a person who
//  was not watching the screen 20 seconds after Herdr started never learned its agents were gone. Then a snapshot every `every` minutes, when anything changed.
//  `sidebar` gives what takeSnapshot needs. Herdr lists its agents a little after it starts, so the first look waits.
export function startSnapshots(cx, sidebar) {
  let last = null, looked = 0;
  const tick = async () => {
    looked = Date.now();
    const now = await takeSnapshot(sidebar);
    if (same(now, last)) return;
    last = now;
    await writeSnapshot(now);
  };
  cx.timer.after(20000, (cx) => cx.spawn(async () => {
    const list = await listSnapshots();
    const offer = toOffer(list);
    const missing = offer ? notRunning(offer, await runningSessions()) : [];
    // Only when not one of that snapshot's agents is running. A chat closed while Herdr was up is a decision,
    //  and the others still running say so; what a reboot, a logout or a crash of herdr-core leaves behind is
    //  every one of them gone at once, and that is the only state worth an offer.
    if (missing.length && missing.length === counts(offer).agents) {
      await keepAside(offer);
      const c = counts(offer);
      record({ kind: "snapshot-lost", at: offer.at, spaces: c.spaces, agents: c.agents, missing: missing.length });
      openOverlay({ mod: "folders", kind: "dialog", width: 520, props: { snapshots: true, lost: offer.at, missing: missing.length } });
    }
    // What the next snapshot is compared against is the newest file, agents or none: the one on disk.
    last = list.find((x) => !x.lost) ?? null;
    await tick();
    cx.timer.every(60000, (cx) => {
      if (Date.now() - looked >= snapshotSettings().every * 60000 - 1000) cx.spawn(async () => tick());
    });
  }));
  return () => tick();
}

// An agent cut off mid-turn: working, waiting on the person, or still running something behind an idle prompt.
export const needsContinuing = (tab) => Boolean(tab.session) && (tab.status === "working" || tab.status === "blocked" || Boolean(tab.background));

// The shell line that resumes a tab's session in its folder, with its config folder when that isn't the default.
export function resumeLine(tab) {
  const quote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  const env = tab.config && !/\/\.claude$/.test(tab.config) ? `CLAUDE_CONFIG_DIR=${quote(tab.config)} ` : "";
  return `cd ${quote(tab.cwd)} && ${env}claude --resume ${quote(tab.session)}`;
}

export function resumeArgv(tab) {
  const env = tab.config && !/\/\.claude$/.test(tab.config) ? ["env", `CLAUDE_CONFIG_DIR=${tab.config}`] : [];
  return [...env, "claude", "--resume", tab.session];
}
