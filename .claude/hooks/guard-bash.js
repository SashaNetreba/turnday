// Claude Code PreToolUse hook for Bash (wired in .claude/settings.json). No dependencies; Node >= 22.18.
// Blocks git push, git hook bypasses, git commands that discard work, and Bash writes into .git/ or protected
// files. Permission rules match text only, so `git -C . push` would slip past `Bash(git push *)`; this parses
// the command instead. Logic and tests: tools/claude-hooks/src/guard.ts.
// Exit 2 = block (stderr is shown to Claude). Exit 0 = no objection: the permission rules decide, or, with an "ask"
// decision on stdout, the user. Unreadable input and errors in the guard are blocked (fail closed).
import { readFileSync } from 'node:fs';
import process from 'node:process';

import { checkBashCommand } from '../../tools/claude-hooks/src/guard.ts';

// In auto mode an "ask" didn't prompt: the command just ran (tried on 28.12.2026, TURN-54). bypassPermissions is here
// to be safe; it wasn't tried.
const NEVER_PROMPTS = new Set(['auto', 'bypassPermissions']);

let command;
let cwd;
let permissionMode;
try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  permissionMode = input.permission_mode;
  command = input.tool_input.command;
  cwd = typeof input.cwd === 'string' ? input.cwd : undefined;
} catch {
  command = undefined;
}

if (typeof command !== 'string') {
  process.stderr.write('guard-bash: could not read tool_input.command from the hook input; blocked (fail closed).\n');
  process.exit(2);
}

let result;
try {
  const { env } = process;
  result = checkBashCommand(command, { projectDir: env.CLAUDE_PROJECT_DIR, cwd, env });
  if (!result.block && result.ask !== undefined && NEVER_PROMPTS.has(permissionMode)) {
    result = { block: true, reason: `${result.ask} In ${permissionMode} mode nobody is asked, so it is blocked.` };
  }
} catch (error) {
  // Uncaught, this would exit 1, and Claude Code runs the command after any exit code but 2.
  result = { block: true, reason: `internal error (${String(error)}); blocked (fail closed).` };
}
if (result.block) {
  process.stderr.write(`guard-bash: ${result.reason}\n`);
  process.exit(2);
}
if (result.ask !== undefined) {
  const decision = {
    hookEventName: 'PreToolUse',
    permissionDecision: 'ask',
    permissionDecisionReason: `guard-bash: ${result.ask}`,
  };
  process.stdout.write(JSON.stringify({ hookSpecificOutput: decision }));
}
