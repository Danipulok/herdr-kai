// Codex. Its commands: https://developers.openai.com/codex/cli/reference

/** @type {import("./index.js").Provider} */
export default {
  fresh: ["codex"],
  resume: ["codex", "resume", "{session}"],
  continue: ["codex", "resume", "--last"],
  env: ["CODEX_HOME"],
  find: {
    run: `d="\${CODEX_HOME:-$HOME/.codex}"
[ -n "$PID" ] || PID=$(ps -A -o pid=,ppid=,args= | awk -v shell="$SHELL_PID" '$2 == shell && / resume / { print $1; exit }')
line() { f=$(find "$d/sessions" -name "*-$1.jsonl" 2>/dev/null | head -n 1); [ -n "$f" ] && head -n 1 "$f"; }
id=$(ps -o args= -p "$PID" | awk '{ for (i = 1; i < NF; i++) if ($i == "resume" && $(i + 1) !~ /^-/) { print $(i + 1); exit } }')
age=$(ps -o etime= -p "$PID" | awk -F '[-:]' '{ s = 0; for (i = 1; i <= NF; i++) s = s * 60 + $i; if (NF == 4) s = $1 * 86400 + $2 * 3600 + $3 * 60 + $4; print s }')
[ -n "$id" ] && [ -n "$age" ] || exit 0
since=$(( $(date +%s) - age - 2 ))
cd -- "$d/thread-writer-locks" 2>/dev/null && for l in *.lock; do
  [ -e "$l" ] && [ "\${l%.lock}" != "$id" ] || continue
  t=$(stat -c %Y "$l" 2>/dev/null || stat -f %m "$l")
  [ "$t" -ge "$since" ] && line "\${l%.lock}" | grep -F "\\"cwd\\":\\"$FOLDER\\"" | grep -qF '"thread_source":"user"' && exit 0
done
line "$id"
true`,
    session: "payload.id",
    folder: "payload.cwd",
    where: { "payload.thread_source": "user" },
  },
};
