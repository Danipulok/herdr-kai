// Every agent the mods know, one file per agent: its commands, the variables that pick its account, how to find the
//  chat a terminal runs, and anything else the mods read differently for it. `just` copies this folder into each mod that
//  uses it, since a mod loads only files inside its own folder. Nothing here imports anything outside this folder, so `just lint` reads it
//  outside Herdr too.

import claude from "./claude.js";
import codex from "./codex.js";
import opencode from "./opencode.js";
import gemini from "./gemini.js";
import antigravity from "./antigravity.js";
import cursor from "./cursor.js";
import copilot from "./copilot.js";
import amp from "./amp.js";
import grok from "./grok.js";
import kimi from "./kimi.js";
import kiro from "./kiro.js";
import qoder from "./qoder.js";
import crush from "./crush.js";
import pi from "./pi.js";
import hermes from "./hermes.js";
import qwen from "./qwen.js";
import droid from "./droid.js";
import devin from "./devin.js";
import kilo from "./kilo.js";
import omp from "./omp.js";
import mastracode from "./mastracode.js";
import letta from "./letta.js";
import aider from "./aider.js";

/**
 * @typedef {{ run: string, session: string, folder?: string, title?: string, title_prefix?: string,
 *   pick?: "title", where?: Record<string, unknown> }} Find
 * @typedef {{ background: string, workflows: string[][] }} Background
 * @typedef {{ match?: string[], fresh: string[], resume?: string[], continue?: string[], env?: string[], find?: Find,
 *   background?: (screen: string) => Background, title?: { mark: RegExp, strip: (title: string, folder: string | undefined) => string },
 *   sessionLabel?: string }} Provider
 */

// Every provider by its Herdr program id.
/** @type {Record<string, Provider>} */
export const PROVIDERS = { claude, codex, opencode, gemini, antigravity, cursor, copilot, amp, grok, kimi, kiro, qoder, crush, pi, hermes, qwen, droid, devin, kilo, omp, mastracode, letta, aider };

// The fields an agent of the user's `agents.json` can also set; the rest of a provider is code, which only a file here holds.
const DATA = ["match", "fresh", "resume", "continue", "env", "find"];

// The providers as the agent table holds them: their data fields, with no code.
export const STOCK = Object.fromEntries(Object.entries(PROVIDERS).map(([id, provider]) => [id, Object.fromEntries(DATA.filter((key) => key in provider).map((key) => [key, /** @type {Record<string, unknown>} */ (provider)[key]]))]));

// The provider Herdr names `program` (its program id, or an app its `match` lists), or none.
/** @param {string | null | undefined} program */
export const providerOf = (program) => (program ? PROVIDERS[program] ?? Object.values(PROVIDERS).find((provider) => provider.match?.includes(program)) : undefined);
