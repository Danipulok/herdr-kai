// What both gate scripts share. The mods import `herdr` and `gpui-kit`, which only Herdr provides, so they are mapped
//  to the stand-ins beside this file.

import { register } from "node:module";
import { isDeepStrictEqual } from "node:util";

const STUBS = { herdr: "./herdr-stub.mjs", "gpui-kit": "./gpui-stub.mjs", "gpui-base": "./gpui-stub.mjs" };
register("data:text/javascript," + encodeURIComponent(`
const map = ${JSON.stringify(Object.fromEntries(Object.entries(STUBS).map(([name, path]) => [name, new URL(path, import.meta.url).href])))};
export async function resolve(specifier, context, next) {
  return map[specifier] ? { url: map[specifier], shortCircuit: true } : next(specifier, context);
}`));

/** @type {string[]} */
export const failures = [];

/**
 * @param {string} name
 * @param {unknown} actual
 * @param {unknown} expected
 */
export function expect(name, actual, expected) {
  if (!isDeepStrictEqual(actual, expected)) failures.push(`${name}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}
