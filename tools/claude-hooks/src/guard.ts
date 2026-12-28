// Decides whether a Bash command Claude Code wants to run must be blocked: git push (the user pushes), any way
// of bypassing the git hooks (CLAUDE.md: hooks are never bypassed), and git commands that discard work
// (reset, restore, checkout, switch -f, clean, stash drop/clear, branch -D: the user runs those), and Bash writes
// into .git/ or into the files that guard the workflow (those go through the Edit tool, which asks the user).
//
// Claude Code permission rules match the command text only, so `git -C . push` slips past `Bash(git push *)`.
// This module parses the shell command instead: it splits it into simple commands (also inside $(…), `…`, <(…),
// sh -c "…", bash <<EOF, find -exec and eval), strips prefixes (VAR=x, env, timeout, pnpm exec, …), and reads git's subcommand after its
// global options. It parses, it doesn't execute: commands built at runtime are not seen.

import { posix } from 'node:path';

export type GuardResult = { block: false } | { block: true; reason: string };

const ALLOW: GuardResult = { block: false };
const MAX_DEPTH = 5;

function block(reason: string): GuardResult {
  return { block: true, reason };
}

const pushBlocked = (how: string) =>
  block(
    `git push is blocked (${how}): the user pushes. Hand over the PR text instead (CLAUDE.md).`,
  );
const bypassBlocked = (how: string) =>
  block(`git hooks are never bypassed (${how}). Fix what the hook reports instead (CLAUDE.md).`);

/** Where the command runs: the project root and the shell's working directory (absolute paths). */
export interface GuardContext {
  projectDir?: string | undefined;
  cwd?: string | undefined;
}

/** What one subshell level knows: its working directory and the variables assigned so far. */
interface Frame {
  dir: string;
  vars: Map<string, string>;
}

/** `frames[n]` is subshell level n. Without a project dir, the cwd (or a placeholder) stands for the root. */
interface ScanState {
  root: string;
  frames: Frame[];
}

export function checkBashCommand(command: string, context: GuardContext = {}): GuardResult {
  const root = trimSlash(context.projectDir ?? context.cwd ?? '/project');
  const dir = trimSlash(context.cwd ?? root);
  return checkScript(command, 0, { root, frames: [{ dir, vars: new Map() }] });
}

function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

function topFrame(state: ScanState): Frame {
  const frame = state.frames[state.frames.length - 1];
  if (frame === undefined) throw new Error('guard: no shell frame');
  return frame;
}

function copyFrame(frame: Frame): Frame {
  return { dir: frame.dir, vars: new Map(frame.vars) };
}

/** Enters or leaves subshells so that `cd` and variables inside `( … )` don't leak out. */
function enterLevel(state: ScanState, level: number): void {
  while (state.frames.length - 1 > level) state.frames.pop();
  while (state.frames.length - 1 < level) state.frames.push(copyFrame(topFrame(state)));
}

/** A `bash -c` / eval script starts where its caller is, in a shell of its own. */
function childState(state: ScanState): ScanState {
  return { root: state.root, frames: [copyFrame(topFrame(state))] };
}

/** Substitutes `$NAME` / `${NAME}` assigned earlier in the same command line; others stay as written. */
function expand(text: string, vars: ReadonlyMap<string, string>): string {
  return text.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (match, braced?: string, bare?: string) => vars.get(braced ?? bare ?? '') ?? match,
  );
}

function checkScript(source: string, depth: number, state: ScanState): GuardResult {
  if (depth > MAX_DEPTH)
    return block('the command nests shells too deeply to check; blocked to be safe');
  let commands: Command[];
  try {
    commands = parse(source);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return block(`the command could not be parsed (${detail}); blocked to be safe`);
  }
  for (const { words, heredocs, level } of commands) {
    enterLevel(state, level);
    const vars = topFrame(state).vars;
    const expanded = words.map((word) => ({ ...word, text: expand(word.text, vars) }));
    const { args, writes, hereStrings } = splitRedirections(expanded);
    for (const target of writes) {
      const result = checkWritePath(target, state, false);
      if (result.block) return result;
    }
    const result = checkArgs(args, depth, state, [...heredocs, ...hereStrings]);
    if (result.block) return result;
  }
  return ALLOW;
}

// ---------------------------------------------------------------------------------------------------------------
// Shell parsing: just enough of POSIX sh / bash to find the simple commands.

/** `operator`: an unquoted redirection such as `>` or `2>&`; its target is the next word. */
interface Word {
  text: string;
  operator: boolean;
}

/** One simple command, its heredoc bodies, and how many subshells deep it runs (`( … )`, `$( … )`, `` `…` ``). */
interface Command {
  words: Word[];
  heredocs: string[];
  level: number;
}

/** A heredoc whose body is still to come; `sink` is the command's `heredocs`. */
interface PendingHeredoc {
  delimiter: string;
  stripTabs: boolean;
  sink: string[];
}

interface Scanner {
  src: string;
  pos: number;
  level: number;
  out: Command[];
}

function parse(src: string): Command[] {
  const scanner: Scanner = { src, pos: 0, level: 0, out: [] };
  parseList(scanner, null);
  return scanner.out;
}

/** Parses a $( … ) or `…` body one subshell level down. */
function parseSubshell(s: Scanner, stop: ')' | '`'): void {
  s.level++;
  parseList(s, stop);
  s.level--;
}

// `>`, `>>`, `<>`, `<<<`, `&>`, …; a trailing `&` duplicates a descriptor, `|` and zsh's `!` overwrite in any case.
const REDIRECTION = /&?(?:<<<|<>|<&|<|>>?[&|!]*)/y;

/** Parses commands until `stop` (the end of a $(…) or `…`) or the end of the input. */
function parseList(s: Scanner, stop: ')' | '`' | null): void {
  let words: Word[] = [];
  let heredocs: string[] = [];
  let text = '';
  let quoted = false;
  let inWord = false;
  let parens = 0;
  // Inside `[[ … ]]`, `<`, `>`, `&`, `|` and parentheses belong to the expression.
  let inTest = false as boolean; // set in endWord, which TypeScript's narrowing doesn't see
  const pending: PendingHeredoc[] = [];

  const endWord = () => {
    if (inWord) {
      const atStart = words.every((word) => RESERVED_WORDS.has(word.text));
      if (!quoted && text === '[[' && atStart) inTest = true;
      if (!quoted && text === ']]') inTest = false;
      words.push({ text, operator: false });
    }
    text = '';
    quoted = false;
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) s.out.push({ words, heredocs, level: s.level });
    words = [];
    heredocs = [];
    inTest = false;
  };

  while (s.pos < s.src.length) {
    const c = s.src.charAt(s.pos);
    const next = s.src.charAt(s.pos + 1);

    if (stop === '`' && c === '`') {
      endCommand();
      s.pos++;
      return;
    }
    if ((c === '<' || c === '>') && next === '(') {
      s.pos += 2;
      parseSubshell(s, ')'); // process substitution: the command gets a /dev/fd path
      text += '/dev/fd/(…)';
      inWord = true;
      continue;
    }
    if (inTest && '<>&|()'.includes(c)) {
      if (!quoted && text === ']]') {
        endWord(); // `]]>file`, `]]&&`: the test ends here
        continue;
      }
      text += c;
      inWord = true;
      s.pos++;
      continue;
    }
    if (c === '(' && next === '(') {
      const end = arithmeticEnd(s.src, s.pos);
      if (end !== undefined) {
        parseArithmetic(s, end);
        text += '((…))';
        inWord = true;
        continue;
      }
    }
    if (c === ')') {
      endCommand();
      s.pos++;
      if (parens === 0 && stop === ')') return;
      if (parens > 0) {
        parens--;
        s.level--;
      }
      continue;
    }
    if (c === '(') {
      endCommand();
      parens++;
      s.level++;
      s.pos++;
      continue;
    }
    if (c === ' ' || c === '\t') {
      endWord();
      s.pos++;
      continue;
    }
    if (c === '\n') {
      endCommand();
      s.pos++;
      readHeredocBodies(s, pending.splice(0));
      continue;
    }
    if (c === '#' && !inWord) {
      while (s.pos < s.src.length && s.src.charAt(s.pos) !== '\n') s.pos++;
      continue;
    }
    if (c === '\\') {
      if (next !== '\n') {
        text += next;
        quoted = true;
        inWord = true;
      }
      s.pos += 2;
      continue;
    }
    if (c === "'") {
      const end = s.src.indexOf("'", s.pos + 1);
      if (end < 0) throw new Error('unterminated single quote');
      text += s.src.slice(s.pos + 1, end);
      quoted = true;
      inWord = true;
      s.pos = end + 1;
      continue;
    }
    if (c === '"') {
      s.pos++;
      text += readDoubleQuoted(s);
      quoted = true;
      inWord = true;
      continue;
    }
    if (c === '$' && next === '(') {
      parseDollarParen(s);
      text += '$(…)';
      inWord = true;
      continue;
    }
    if (c === '`') {
      s.pos++;
      parseSubshell(s, '`');
      text += '`…`';
      inWord = true;
      continue;
    }
    if (c === '<' && next === '<' && s.src.charAt(s.pos + 2) !== '<') {
      endWord();
      s.pos += 2;
      const stripTabs = s.src.charAt(s.pos) === '-';
      if (stripTabs) s.pos++;
      while (s.src.charAt(s.pos) === ' ' || s.src.charAt(s.pos) === '\t') s.pos++;
      pending.push({ delimiter: readHeredocDelimiter(s), stripTabs, sink: heredocs });
      continue;
    }
    if (c === '<' || c === '>' || (c === '&' && next === '>')) {
      if (!quoted && /^\d+$/.test(text)) {
        text = ''; // the descriptor of `2>file`
        inWord = false;
      }
      endWord();
      REDIRECTION.lastIndex = s.pos;
      const operator = REDIRECTION.exec(s.src)?.[0] ?? c;
      words.push({ text: operator, operator: true });
      s.pos += operator.length;
      continue;
    }
    if (c === '&' || c === '|' || c === ';') {
      endCommand();
      s.pos++;
      continue;
    }
    text += c;
    inWord = true;
    s.pos++;
  }

  if (stop !== null) throw new Error(`unterminated ${stop === ')' ? '$(' : '`'}`);
  endCommand();
}

/** Parses `$( … )` or `$(( … ))` from the `$`. */
function parseDollarParen(s: Scanner): void {
  const end = arithmeticEnd(s.src, s.pos + 1);
  s.pos += 1;
  if (end !== undefined) {
    parseArithmetic(s, end);
    return;
  }
  s.pos += 1;
  parseSubshell(s, ')');
}

/**
 * Where the `(( … ))` that opens at `from` ends, or undefined if this isn't arithmetic. The shells decide the same way:
 * it is arithmetic if both parentheses close together, else a subshell in a subshell, like `((a); b)`.
 */
function arithmeticEnd(src: string, from: number): number | undefined {
  if (!src.startsWith('((', from)) return undefined;
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    const c = src.charAt(i);
    if (c === '\\') i++;
    else if (c === "'" || c === '"') {
      const close = src.indexOf(c, i + 1);
      if (close < 0) return undefined;
      i = close;
    } else if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 1) return src.charAt(i + 1) === ')' ? i + 2 : undefined;
    }
  }
  return undefined;
}

/** Skips arithmetic up to `end`, but parses the command substitutions in it: those run. */
function parseArithmetic(s: Scanner, end: number): void {
  while (s.pos < end) {
    if (s.src.startsWith('$(', s.pos)) parseDollarParen(s);
    else if (s.src.charAt(s.pos) === '`') {
      s.pos++;
      parseSubshell(s, '`');
    } else s.pos++;
  }
}

function readDoubleQuoted(s: Scanner): string {
  let text = '';
  while (s.pos < s.src.length) {
    const c = s.src.charAt(s.pos);
    const next = s.src.charAt(s.pos + 1);
    if (c === '"') {
      s.pos++;
      return text;
    }
    if (c === '\\' && next !== '' && '$`"\\\n'.includes(next)) {
      if (next !== '\n') text += next;
      s.pos += 2;
      continue;
    }
    if (c === '$' && next === '(') {
      parseDollarParen(s);
      text += '$(…)';
      continue;
    }
    if (c === '`') {
      s.pos++;
      parseSubshell(s, '`');
      text += '`…`';
      continue;
    }
    text += c;
    s.pos++;
  }
  throw new Error('unterminated double quote');
}

function readHeredocDelimiter(s: Scanner): string {
  let delimiter = '';
  while (s.pos < s.src.length) {
    const c = s.src.charAt(s.pos);
    if (' \t\n;|&<>()'.includes(c)) break;
    if (c === "'" || c === '"') {
      const end = s.src.indexOf(c, s.pos + 1);
      if (end < 0) throw new Error('unterminated quote in a heredoc delimiter');
      delimiter += s.src.slice(s.pos + 1, end);
      s.pos = end + 1;
      continue;
    }
    if (c === '\\') {
      delimiter += s.src.charAt(s.pos + 1);
      s.pos += 2;
      continue;
    }
    delimiter += c;
    s.pos++;
  }
  if (delimiter === '') throw new Error('heredoc without a delimiter');
  return delimiter;
}

/**
 * Heredoc bodies are data (a commit message, a file), not commands: they go to the command they belong to, which
 * only reads them as a script if it is a shell (`bash <<EOF`).
 */
function readHeredocBodies(s: Scanner, pending: PendingHeredoc[]): void {
  for (const { delimiter, stripTabs, sink } of pending) {
    const body: string[] = [];
    while (s.pos < s.src.length) {
      const newline = s.src.indexOf('\n', s.pos);
      const end = newline < 0 ? s.src.length : newline;
      const raw = s.src.slice(s.pos, end);
      const line = stripTabs ? raw.replace(/^\t+/, '') : raw;
      s.pos = newline < 0 ? s.src.length : newline + 1;
      if (line === delimiter) break;
      body.push(line);
    }
    sink.push(body.join('\n'));
  }
}

/**
 * Separates the redirections and their targets from the arguments. `writes` are the files they write to (`>`, `>>`,
 * `>|`, `<>`, `&>`; not `<`, and not descriptor copies like `>&2`), `hereStrings` the text after `<<<`.
 */
function splitRedirections(words: Word[]): {
  args: string[];
  writes: string[];
  hereStrings: string[];
} {
  const args: string[] = [];
  const writes: string[] = [];
  const hereStrings: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === undefined) continue;
    if (!word.operator) {
      args.push(word.text);
      continue;
    }
    const next = words[i + 1];
    if (next === undefined || next.operator) continue; // a syntax error in the shell
    i++;
    if (word.text === '<<<') hereStrings.push(next.text);
    const isFdCopy = word.text.endsWith('&') && /^(?:\d+|-)$/.test(next.text);
    if (word.text.includes('>') && !isFdCopy && next.text !== '') writes.push(next.text);
  }
  return { args, writes, hereStrings };
}

// ---------------------------------------------------------------------------------------------------------------
// One simple command.

const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
const RESERVED_WORDS = new Set([
  '{',
  '}',
  '!',
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'do',
  'done',
  'while',
  'until',
]);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const DECLARATIONS = new Set(['export', 'declare', 'typeset', 'readonly', 'local']);

/** Wrappers that run the rest of the line as a command, and their options that take a value. */
const WRAPPERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['env', new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string'])],
  ['command', new Set<string>()],
  ['builtin', new Set<string>()],
  ['exec', new Set(['-a'])],
  ['nohup', new Set<string>()],
  ['time', new Set(['-f', '-o'])],
  ['nice', new Set(['-n'])],
  ['sudo', new Set(['-u', '-g', '-C', '-D', '-h', '-p', '-U'])],
  ['xargs', new Set(['-I', '-n', '-L', '-P', '-d', '-E', '-s', '-a'])],
  ['npx', new Set(['-p', '--package'])],
  ['timeout', new Set(['-s', '--signal', '-k', '--kill-after'])],
]);
const PNPM_VALUE_OPTIONS = new Set([
  '-C',
  '--dir',
  '-F',
  '--filter',
  '--filter-prod',
  '-w',
  '--workspace-dir',
]);

function basename(word: string): string {
  return word.slice(word.lastIndexOf('/') + 1);
}

/** Index of the first argument at or after `from` that isn't an option (skipping option values). */
function skipOptions(args: string[], from: number, valueOptions: ReadonlySet<string>): number {
  let i = from;
  for (let arg = args[i]; arg?.startsWith('-') && arg !== '-'; arg = args[i]) {
    i += valueOptions.has(arg) ? 2 : 1;
  }
  return i;
}

/** `stdin`: the heredocs and here-strings the command reads. */
function checkArgs(args: string[], depth: number, state: ScanState, stdin: string[]): GuardResult {
  // `D=.git` on its own sets a shell variable that later words may use (`touch $D/x`).
  const onlyAssignments = args.length > 0 && args.every((arg) => ASSIGNMENT.test(arg));
  let i = 0;
  // Strip everything that only prefixes the real command.
  for (;;) {
    const word = args[i];
    if (word === undefined) {
      if (onlyAssignments) recordAssignments(args, state);
      return ALLOW;
    }
    const assignment = ASSIGNMENT.exec(word);
    if (assignment) {
      const result = checkAssignment(assignment[1] ?? '', assignment[2] ?? '');
      if (result.block) return result;
      i++;
      continue;
    }
    if (RESERVED_WORDS.has(word)) {
      i++;
      continue;
    }
    const name = basename(word);
    const wrapperOptions = WRAPPERS.get(name);
    if (wrapperOptions) {
      i = skipOptions(args, i + 1, wrapperOptions);
      if (name === 'timeout') i++; // the duration
      continue;
    }
    if (name === 'pnpm' || name === 'yarn') {
      const sub = skipOptions(args, i + 1, PNPM_VALUE_OPTIONS);
      const subcommand = args[sub];
      if (subcommand === 'exec' || subcommand === 'dlx') {
        i = skipOptions(args, sub + 1, new Set());
        continue;
      }
      if (subcommand === 'lefthook') {
        i = sub;
        continue;
      }
      return ALLOW;
    }
    break;
  }

  const command = basename(args[i] ?? '');
  const rest = args.slice(i + 1);

  if (DECLARATIONS.has(command)) {
    for (const arg of rest) {
      const assignment = ASSIGNMENT.exec(arg);
      if (!assignment) continue;
      const result = checkAssignment(assignment[1] ?? '', assignment[2] ?? '');
      if (result.block) return result;
    }
    recordAssignments(rest, state);
    return ALLOW;
  }
  if (SHELLS.has(command)) {
    const flag = rest.findIndex((arg) => /^-[a-z]*c[a-z]*$/.test(arg));
    const script = flag < 0 ? undefined : rest.slice(flag + 1).find((arg) => !arg.startsWith('-'));
    if (script !== undefined) return checkScript(script, depth + 1, childState(state));
    // Without -c and without a script file, or with -s, the shell runs what it reads on stdin.
    const readsStdin = rest.includes('-s') || rest.every((arg) => arg.startsWith('-'));
    for (const source of readsStdin ? stdin : []) {
      const result = checkScript(source, depth + 1, childState(state));
      if (result.block) return result;
    }
    return ALLOW;
  }
  if (command === 'find') {
    for (const action of findActions(rest)) {
      const result = checkArgs(action, depth, state, []);
      if (result.block) return result;
    }
    return ALLOW;
  }
  if (command === 'eval') return checkScript(rest.join(' '), depth + 1, childState(state));
  if (command === 'cd' || command === 'pushd' || command === 'popd') {
    changeDirectory(command === 'popd' ? undefined : rest, state);
    return ALLOW;
  }
  for (const { path, removes } of writtenPaths(command, rest)) {
    const result = checkWritePath(path, state, removes);
    if (result.block) return result;
  }
  if (command === 'git') return checkGit(rest);
  if (command === 'lefthook') {
    return rest[skipOptions(rest, 0, new Set())] === 'uninstall'
      ? bypassBlocked('lefthook uninstall removes the hooks')
      : ALLOW;
  }
  return ALLOW;
}

function checkAssignment(name: string, value: string): GuardResult {
  if (name === 'LEFTHOOK' && value !== '1' && value.toLowerCase() !== 'true') {
    return bypassBlocked(`${name}=${value} disables lefthook`);
  }
  if (name === 'LEFTHOOK_SKIP' || name === 'LEFTHOOK_EXCLUDE') {
    return bypassBlocked(`${name} skips lefthook commands`);
  }
  return ALLOW;
}

// ---------------------------------------------------------------------------------------------------------------
// Writes into .git/ and into the files that guard the workflow. Claude changes the protected files with the
// Edit tool, which asks the user (.claude/settings.json); a Bash write would skip that prompt. A heuristic: it
// knows the common writing commands and redirections, not interpreters (node -e, python -c) or xargs input.

// Kept in step with the Edit ask rules in .claude/settings.json by a test in guard.test.ts.
export const PROTECTED_DIRS = ['.claude', '.github', 'tools/claude-hooks', 'tools/gitleaks'];
export const PROTECTED_FILES = [
  'lefthook.yml',
  '.gitleaks.toml',
  '.gitleaksignore', // doesn't exist; creating one would switch findings off
  '.dependency-cruiser.cjs',
  'package.json',
  'pnpm-workspace.yaml',
  'eslint.config.js',
];

const gitWriteBlocked = (path: string) =>
  block(
    `writing into .git (${path}) is blocked: git's own files change only through git commands.`,
  );
const protectedWriteBlocked = (path: string) =>
  block(
    `${path} is protected: change it with the Edit tool, which asks the user. ` +
      'To delete or move it, ask the user. Bash writes there are blocked.',
  );

function recordAssignments(args: string[], state: ScanState): void {
  const vars = topFrame(state).vars;
  for (const arg of args) {
    const assignment = ASSIGNMENT.exec(arg);
    if (assignment) vars.set(assignment[1] ?? '', assignment[2] ?? '');
  }
}

/** Follows `cd <dir>`. A target it can't know (`cd`, `cd -`, `~`, `$X`, `$(…)`, popd) counts as the root. */
function changeDirectory(args: string[] | undefined, state: ScanState): void {
  const frame = topFrame(state);
  const target = args?.find((arg) => !arg.startsWith('-') || arg === '-');
  const unknown =
    target === undefined || target === '-' || target.startsWith('~') || /[$`]/.test(target);
  frame.dir = unknown ? state.root : resolvePath(target, frame.dir);
}

function resolvePath(path: string, dir: string): string {
  return trimSlash(posix.normalize(path.startsWith('/') ? path : posix.join(dir, path)));
}

/** True if `dir` is `path` or one of its parents. */
function contains(dir: string, path: string): boolean {
  return dir === path || dir === '/' || path.startsWith(`${dir}/`);
}

function checkWritePath(raw: string, state: ScanState, removes: boolean): GuardResult {
  if (raw === '' || raw === '-' || raw.startsWith('~')) return ALLOW;
  const path = resolvePath(raw, topFrame(state).dir);
  if (path.split('/').includes('.git')) return gitWriteBlocked(raw);
  if (!contains(state.root, path)) {
    // Outside the project; removing or moving a parent of it would take the project with it.
    return removes && contains(path, state.root) ? protectedWriteBlocked(raw) : ALLOW;
  }
  const rel = path === state.root ? '' : path.slice(state.root.length + 1);
  const guarded = PROTECTED_FILES.includes(rel) || PROTECTED_DIRS.some((dir) => contains(dir, rel));
  // Removing or moving a parent directory (`rm -r tools`, `rm -rf .`) removes what it holds.
  const holdsGuarded =
    removes && (rel === '' || [...PROTECTED_DIRS, '.git'].some((dir) => dir.startsWith(`${rel}/`)));
  return guarded || holdsGuarded ? protectedWriteBlocked(raw) : ALLOW;
}

/** Commands that write every path they are given, and those that write only the destination. */
const WRITES_ALL = new Set(['touch', 'tee', 'truncate', 'chmod', 'chown', 'mkdir']);
const REMOVES_ALL = new Set(['rm', 'rmdir', 'unlink', 'mv']);
const WRITES_DESTINATION = new Set(['cp', 'ln', 'install', 'rsync']);

/** The paths a command writes (`removes`: deletes or moves them), or none if it only reads. */
function writtenPaths(command: string, args: string[]): { path: string; removes: boolean }[] {
  const positionals = positionalArgs(args);
  const paths = (list: string[], removes: boolean) => list.map((path) => ({ path, removes }));
  if (WRITES_ALL.has(command)) return paths(positionals, false);
  if (REMOVES_ALL.has(command)) return paths(positionals, true);
  if (WRITES_DESTINATION.has(command)) {
    const target = targetDirectory(args);
    const destination = target ?? positionals[positionals.length - 1];
    return destination === undefined ? [] : paths([destination], false);
  }
  if (command === 'dd') {
    const outputs = args.filter((arg) => arg.startsWith('of=')).map((arg) => arg.slice(3));
    return paths(outputs, false);
  }
  if (command === 'sed') return paths(sedInPlaceFiles(args), false);
  if (command === 'perl') return paths(perlInPlaceFiles(args), false);
  return [];
}

function positionalArgs(args: string[]): string[] {
  const end = args.indexOf('--');
  const before = end < 0 ? args : args.slice(0, end);
  const after = end < 0 ? [] : args.slice(end + 1);
  return [...before.filter((arg) => !arg.startsWith('-')), ...after];
}

/** `-t DIR` / `--target-directory=DIR` of cp, mv, ln, install. */
function targetDirectory(args: string[]): string | undefined {
  const index = args.indexOf('-t');
  if (index >= 0) return args[index + 1];
  const long = args.find((arg) => arg.startsWith('--target-directory='));
  return long?.slice('--target-directory='.length);
}

/**
 * The commands that `find … -exec` (-execdir, -ok, -okdir) runs. `{}` becomes the start path: the files it stands for
 * aren't known, but they are below it.
 */
function findActions(args: string[]): string[][] {
  // Only these options come before the path; without a path, find starts in the current directory.
  const first = args.find((arg) => !/^-[HLPEXdsx]+$/.test(arg)) ?? '';
  const start = first === '' || /^[-(!]/.test(first) ? '.' : first;
  const actions: string[][] = [];
  for (let i = 0; i < args.length; i++) {
    if (!/^-(?:exec|ok)(?:dir)?$/.test(args[i] ?? '')) continue;
    const action: string[] = [];
    for (i++; i < args.length && args[i] !== ';' && args[i] !== '+'; i++) {
      action.push((args[i] ?? '').replaceAll('{}', start));
    }
    actions.push(action);
  }
  return actions;
}

/**
 * Reads a cluster of short options like `-ni.bak`: true if it holds one of `flags` before an option in `withValue`,
 * whose value is the rest of the word (`-es/i/x/`, `-MList::Util`).
 */
function clusterHas(arg: string, flags: string, withValue: string): boolean {
  if (!/^-[^-]/.test(arg)) return false;
  for (const letter of arg.slice(1)) {
    if (flags.includes(letter)) return true;
    if (withValue.includes(letter)) return false;
  }
  return false;
}

/**
 * The files `sed -i` (macOS also: `-I`) edits; none without it. Without -e/-f, the first positional is the script.
 * The empty word in the macOS form `sed -i '' …` is the backup suffix.
 */
function sedInPlaceFiles(args: string[]): string[] {
  const isInPlace = (arg: string) => arg.startsWith('--in-place') || clusterHas(arg, 'iI', 'ef');
  if (!args.some(isInPlace)) return [];
  const files: string[] = [];
  let hasScript = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (/^-[^-iI]*[ef]$/.test(arg) || arg === '--expression' || arg === '--file') {
      hasScript = true;
      i++;
    } else if (arg.startsWith('--expression=') || arg.startsWith('--file=')) {
      hasScript = true;
    } else if (isInPlace(arg) && args[i + 1] === '') {
      i++;
    } else if (!arg.startsWith('-')) {
      files.push(arg);
    } else if (clusterHas(arg, 'ef', 'iI')) {
      hasScript = true; // `-es/a/b/`: the script is in the same word
    }
  }
  return hasScript ? files : files.slice(1);
}

/** The files `perl -i` edits; none without -i. A cluster ending in e/E takes the code as the next word. */
function perlInPlaceFiles(args: string[]): string[] {
  if (!args.some((arg) => clusterHas(arg, 'i', 'eEmMIxDFV'))) return [];
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (/^-[^-]*[eE]$/.test(arg)) i++;
    else if (!arg.startsWith('-')) files.push(arg);
  }
  return files;
}

// ---------------------------------------------------------------------------------------------------------------
// git

const GIT_VALUE_OPTIONS = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
  '--super-prefix',
]);

function checkGit(args: string[]): GuardResult {
  const configs: string[] = [];
  let i = 0;
  for (let arg = args[i]; arg?.startsWith('-'); arg = args[i]) {
    if (GIT_VALUE_OPTIONS.has(arg)) {
      if (arg === '-c' || arg === '--config-env') configs.push(args[i + 1] ?? '');
      i += 2;
      continue;
    }
    if (arg.startsWith('--config-env=')) configs.push(arg.slice('--config-env='.length));
    i++;
  }
  for (const setting of configs) {
    const key = (setting.split('=')[0] ?? '').toLowerCase();
    if (key === 'core.hookspath')
      return bypassBlocked(`git -c ${setting} points git away from the hooks`);
    if (key.startsWith('alias.'))
      return bypassBlocked(`git -c ${setting} defines an alias the guard can't see through`);
  }

  const subcommand = args[i];
  if (subcommand === undefined) return ALLOW;
  const end = args.indexOf('--', i + 1);
  const subArgs = args.slice(i + 1, end < 0 ? undefined : end);

  if (subcommand === 'push') return pushBlocked(`git ${args.slice(0, i + 1).join(' ')}`);
  const noVerify = subArgs.find(
    (arg) => arg.length >= '--no-ver'.length && '--no-verify'.startsWith(arg),
  );
  if (noVerify !== undefined) return bypassBlocked(`git ${subcommand} ${noVerify}`);
  const discard = checkDiscard(subcommand, args.slice(i + 1));
  if (discard.block) return discard;
  if (subcommand === 'commit') return checkCommit(subArgs);
  if (subcommand === 'config') return checkConfig(subArgs);
  return ALLOW;
}

const discardBlocked = (how: string) =>
  block(
    `${how} discards work; the user decides. Ask the user to run it in their own terminal (CLAUDE.md).`,
  );

/** True if any argument is one of `long` (or `long=…`), or a short cluster like `-fdx` holds one of `short`. */
function hasFlag(args: string[], short: string, long: readonly string[]): boolean {
  return args.some((arg) => {
    if (arg.startsWith('--')) return long.some((l) => arg === l || arg.startsWith(`${l}=`));
    if (!arg.startsWith('-')) return false;
    for (let k = 1; k < arg.length; k++) {
      if (short.includes(arg.charAt(k))) return true;
    }
    return false;
  });
}

/**
 * Commands that throw away work (uncommitted changes, stashes, branches). `args` are everything after the
 * subcommand, including what follows `--`. The guard can't tell a branch from a path (`git checkout x`), so
 * checkout is allowed only for creating a branch; switch branches with `git switch`.
 */
function checkDiscard(subcommand: string, args: string[]): GuardResult {
  const how = `git ${subcommand} ${args.join(' ')}`.trimEnd();
  switch (subcommand) {
    case 'reset':
      return discardBlocked(how);
    case 'restore': {
      // --staged alone only unstages; the working tree is untouched.
      const staged = hasFlag(args, 'S', ['--staged']);
      const worktree = hasFlag(args, 'W', ['--worktree']);
      return staged && !worktree ? ALLOW : discardBlocked(how);
    }
    case 'checkout': {
      const creates = hasFlag(args, 'b', []);
      const overwrites = ['--force', '--patch', '--merge', '--ours', '--theirs'];
      const risky = args.includes('--') || hasFlag(args, 'fBpm', overwrites);
      const hint = 'switch branches with git switch; create one with git checkout -b';
      return creates && !risky ? ALLOW : discardBlocked(`${how} (${hint})`);
    }
    case 'switch': {
      const force = ['--force', '--discard-changes', '--force-create'];
      return hasFlag(args, 'fC', force) ? discardBlocked(how) : ALLOW;
    }
    case 'clean': {
      const dryRun = hasFlag(args, 'n', ['--dry-run']);
      const interactive = hasFlag(args, 'i', ['--interactive']);
      return dryRun && !interactive ? ALLOW : discardBlocked(`${how} (git clean -n is allowed)`);
    }
    case 'stash': {
      const action = args[skipOptions(args, 0, new Set())];
      return action === 'drop' || action === 'clear' ? discardBlocked(how) : ALLOW;
    }
    case 'branch':
      // -D, -M, -C and any --force (-d -f, -m --force, -f <name> <start>) delete or overwrite a branch.
      return hasFlag(args, 'DMCf', ['--force']) ? discardBlocked(how) : ALLOW;
    default:
      return ALLOW;
  }
}

const COMMIT_SHORT_WITH_VALUE = 'mFCct';
const COMMIT_SHORT_ATTACHED_VALUE = 'Su';
const COMMIT_LONG_WITH_VALUE = new Set([
  '--message',
  '--file',
  '--reuse-message',
  '--reedit-message',
  '--template',
  '--author',
  '--date',
  '--fixup',
  '--squash',
  '--trailer',
  '--cleanup',
  '--pathspec-from-file',
]);

/** `git commit -n` is --no-verify; also inside a cluster like `-nm`, but not as the value of `-m`. */
function checkCommit(args: string[]): GuardResult {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (arg.startsWith('--')) {
      if (COMMIT_LONG_WITH_VALUE.has(arg)) i++;
      continue;
    }
    if (!arg.startsWith('-') || arg === '-') continue;
    for (let k = 1; k < arg.length; k++) {
      const flag = arg.charAt(k);
      if (flag === 'n') return bypassBlocked(`git commit ${arg} (-n is --no-verify)`);
      if (COMMIT_SHORT_ATTACHED_VALUE.includes(flag)) break;
      if (COMMIT_SHORT_WITH_VALUE.includes(flag)) {
        if (k === arg.length - 1) i++; // the value is the next argument
        break;
      }
    }
  }
  return ALLOW;
}

const CONFIG_VALUE_OPTIONS = new Set([
  '-f',
  '--file',
  '--blob',
  '-t',
  '--type',
  '--default',
  '--comment',
  '--value',
]);
const CONFIG_WRITE_OPTIONS = new Set(['--add', '--replace-all']);
const CONFIG_OTHER_ACTIONS = new Set([
  '--get',
  '--get-all',
  '--get-regexp',
  '--get-urlmatch',
  '--get-color',
  '--get-colorbool',
  '-l',
  '--list',
  '--unset',
  '--unset-all',
  '--rename-section',
  '--remove-section',
  '-e',
  '--edit',
]);
const CONFIG_OTHER_SUBCOMMANDS = new Set([
  'get',
  'list',
  'unset',
  'rename-section',
  'remove-section',
  'edit',
]);

/** Writing core.hooksPath or an alias is blocked; reading config is fine. */
function checkConfig(args: string[]): GuardResult {
  let action: 'write' | 'other' | 'auto' = 'auto';
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (!arg.startsWith('-')) {
      positionals.push(arg);
      continue;
    }
    if (arg.includes('=')) continue;
    if (CONFIG_VALUE_OPTIONS.has(arg)) i++;
    else if (CONFIG_WRITE_OPTIONS.has(arg)) action = 'write';
    else if (CONFIG_OTHER_ACTIONS.has(arg)) action = 'other';
  }
  if (action === 'auto' && positionals[0] === 'set') {
    action = 'write';
    positionals.shift();
  } else if (action === 'auto' && CONFIG_OTHER_SUBCOMMANDS.has(positionals[0] ?? '')) {
    action = 'other';
  }
  const key = (positionals[0] ?? '').toLowerCase();
  const writes = action === 'write' || (action === 'auto' && positionals.length >= 2);
  if (!writes) return ALLOW;
  if (key === 'core.hookspath')
    return bypassBlocked(`git config ${positionals.join(' ')} points git away from the hooks`);
  if (key.startsWith('alias.')) {
    return bypassBlocked(
      `git config ${positionals.join(' ')} defines an alias the guard can't see through`,
    );
  }
  return ALLOW;
}
