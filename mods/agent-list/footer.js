// Claude Code's lines under its last rule: the footer, as in `⏵⏵ auto mode on · 1 shell · ↓ to manage`,
//  then one line per running workflow, as in `◯ harness-review-round  ░░░░  0/8 · 8m29s · ↓ 1.4m tokens`,
//  and one per running sub-agent, as in `◯ general-purpose  Trimming axis headings in s1.md`, which the footer does not count.
const WORKFLOW = /^\S\s+(\S+)\s+[░▒▓█]+\s+(\d+\/\d+)/;
const SUB_AGENT = /^◯\s+\S+\s{2,}\S/;

/** @param {string} screen */
export function bottom(screen) {
  const lines = screen.trimEnd().split("\n").map((line) => line.trim());
  let rule = lines.length - 1;
  while (rule >= 0 && !/^─+$/.test(lines[rule])) rule -= 1;
  return lines.slice(rule + 1).filter(Boolean);
}

// What still runs behind an agent: the footer's counts, then its running sub-agents.
/** @param {string[]} lines */
export function background(lines) {
  const counts = lines.flatMap((line) => line.split(/ · |, /)).map((part) => part.trim()).filter((part) => /^\d+ [a-z][a-z ]*$/.test(part));
  const subAgents = lines.filter((line) => SUB_AGENT.test(line) && !WORKFLOW.test(line)).length;
  if (subAgents) counts.push(`${subAgents} ${subAgents === 1 ? "agent" : "agents"}`);
  return counts.join(", ");
}

// Each running workflow's name and the steps done, `["harness-review-round", "0/8"]`.
/** @param {string[]} lines */
export function workflows(lines) {
  return lines.map((line) => WORKFLOW.exec(line)).filter((match) => match !== null).map(([, name, done]) => [name, done]);
}
