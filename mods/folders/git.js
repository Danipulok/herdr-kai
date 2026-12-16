// Each place's git, as the sidebar shows it: branch, ahead and behind, and which repo it is, looked at only when it could have changed.

import { exec, notify, watchFolder, window } from "herdr";
import { machines, panes } from "./store.js";
import { place, where } from "./rules.js";
import { setting } from "./handoff.js";

// `--ff-only`: a branch that moved apart is left to a person, and git says why.
/** @param {import("herdr").SpaceInfo} s */
export async function pull(s) {
  const r = await exec("git", ["pull", "--ff-only"], { cwd: place(s, panes()), on: s.machine ?? null }).catch((er) => ({ code: 1, stdout: "", stderr: String(er) }));
  const said = (r.code === 0 ? r.stdout : r.stderr || r.stdout).trim().split("\n").at(-1) ?? "";
  notify({ title: r.code === 0 ? `Pulled ${s.name}` : `Can't pull ${s.name}`, body: said, level: r.code === 0 ? "success" : "error" });
}

/** @param {string} path */
const base = (path) => path.replace(/\/+$/, "").split("/").pop() ?? "";
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
/** @param {string} common */
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked for as often as the `git_refresh`
//  setting says, in repos the list shows, while the window is in front.
const fallback = () => Number(setting("git_refresh")) * 1000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for the next `fallback()`.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
/**
 * @template A, B
 * @param {Promise<A>} a
 * @param {Promise<B>} b
 * @returns {Promise<[A, B]>}
 */
async function both(a, b) {
  const [first, second] = await Promise.allSettled([a, b]);
  if (first.status === "rejected") throw first.reason;
  if (second.status === "rejected") throw second.reason;
  return [first.value, second.value];
}

/** @typedef {{ name: string, branch: string, ahead: number, behind: number, repo: string, linked: boolean }} Git */
/** @typedef {import("gpui-kit").AsyncContext} AsyncContext */

export class Repos {
  constructor() {
    /** @type {Record<string, Git | null>} */
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    /** @type {Record<string, number>} */
    this.checked = {}; // where() -> when it was last looked at
    /** @type {Set<string>} */
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    /** @type {Set<string>} */
    this.pending = new Set(); // where()s to look at next
    /** @type {Record<string, boolean>} */
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    /** @type {Record<string, boolean>} */
    this.ready = {}; // machine -> its layout was readable at the last look
    /** @type {Record<string, string>} */
    this.at = {}; // space -> its where() at the last look
    /** @type {Map<string, import("herdr").FolderWatch>} */
    this.watching = new Map();
    this.refreshing = false; // local repos' pending folder watches
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  /**
   * @param {number} now
   * @param {import("herdr").SpaceInfo[]} sp
   * @param {import("herdr").PaneInfo[]} ps
   * @param {Set<string | null>} folded
   */
  due(now, sp, ps, folded) {
    // Moved there: what it knew of that place may be old.
    /** @type {Record<string, string>} */
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter((g) => g !== null).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    /** @type {Record<string, import("herdr").SpaceInfo>} */
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    /** @type {Record<string, boolean>} */
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name ?? ""] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name ?? ""] = ready;
    }
    if (window()?.active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > fallback()) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  /**
   * @param {string} key
   * @param {Set<string>} keys
   */
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  /**
   * @param {Iterable<string>} keys
   * @param {AsyncContext} cx
   */
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  /**
   * @param {string} key
   * @param {AsyncContext} cx
   */
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      // The C locale: in another, git's "not a git repository" below is translated. Windows has no `env`
      //  program, so there git runs alone.
      /** @param {string[]} args */
      const english = (args) => (!on && window()?.platform === "windows" ? exec("git", args, { cwd }) : exec("env", ["LC_ALL=C", "git", ...args], { cwd, on }));
      const [r, common] = await both(
        english(["rev-parse", "--path-format=absolute", "--show-toplevel"]),
        english(["rev-parse", "--path-format=absolute", "--git-common-dir"]),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  /**
   * @param {string} repo
   * @param {AsyncContext} cx
   */
  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }
}
