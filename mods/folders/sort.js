// How the Spaces list orders its folders and the spaces in each, as its sort button sets it (shared state `space.sort`):
//  by hand (Herdr's order of spaces, the folders file's order of folders), by name either way, or by recent activity.
//  A tie keeps the order by hand, so the list never jumps between two equal names.

import { agents, shared, spaces } from "./store.js";

/** @typedef {import("./sort-menu.js").Sort} Sort */

export const SPACE_SORT = "space.sort";
/** @type {Sort[]} */
export const SPACE_SORTS = [
  { id: "custom", label: "Custom", icon: "mods/folders/sort-custom.svg" },
  { id: "name", label: "Name A→Z", icon: "mods/folders/sort-az.svg" },
  { id: "name-desc", label: "Name Z→A", icon: "mods/folders/sort-za.svg" },
  { id: "recent", label: "Recent activity", icon: "mods/workspace-chrome/clock.svg" },
];
export const spaceSort = () => SPACE_SORTS.find((s) => s.id === shared(SPACE_SORT)) ?? SPACE_SORTS[0];

// A name for comparing: lower case, accents dropped, cut into runs of digits and of everything else.
/** @param {string} name */
const chunks = (name) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/\d+|\D+/g) ?? [];

// Names in the order a person reads them: case and accents aside, and a number as a number, so `api-2` comes before
//  `api-10`. Herdr runs mods on QuickJS-ng, which has no `Intl.Collator` to do this.
/**
 * @param {string} a
 * @param {string} b
 */
export function compareNames(a, b) {
  const x = chunks(a), y = chunks(b);
  for (let n = 0; n < Math.min(x.length, y.length); n++) {
    const p = x[n], q = y[n];
    if (p === q) continue;
    if (/^\d/.test(p) && /^\d/.test(q)) {
      // Leading zeros aside, a longer number is the bigger one; `007` and `7` tie.
      const u = p.replace(/^0+/, ""), v = q.replace(/^0+/, "");
      if (u.length !== v.length) return u.length - v.length;
      if (u !== v) return u < v ? -1 : 1;
      continue;
    }
    return p < q ? -1 : 1;
  }
  return x.length - y.length;
}

// When each space last saw activity: the latest change of state of an agent or a tab in it. A space with none since
//  Herdr started is missing.
export function lastChanges() {
  /** @type {Map<string, number>} */
  const at = new Map();
  /**
   * @param {string} id
   * @param {number | null | undefined} ms
   */
  const bump = (id, ms) => { if (ms && ms > (at.get(id) ?? 0)) at.set(id, ms); };
  for (const s of spaces()) for (const tab of s.tabs ?? []) bump(s.id, tab.changed_at);
  for (const a of agents()) bump(a.space, a.since);
  return at;
}

// `items` in the sort in use, given in the order by hand: `name` reads an item's name, `at` its latest activity
//  (0: none, which goes last).
/**
 * @template T
 * @param {T[]} items
 * @param {(item: T) => string} name
 * @param {(item: T) => number} at
 * @returns {T[]}
 */
export function sortItems(items, name, at) {
  const sort = spaceSort().id;
  if (sort === "custom") return items;

  const keyed = items.map((item, i) => ({ item, i, name: sort === "recent" ? "" : name(item), at: sort === "recent" ? at(item) : 0 }));
  const sign = sort === "name-desc" ? -1 : 1;
  keyed.sort((a, b) => (sort === "recent" ? b.at - a.at : sign * compareNames(a.name, b.name)) || a.i - b.i);
  return keyed.map((k) => k.item);
}
