// Decides whether a Bash command Claude Code wants to run must be blocked or needs the user's OK. It looks for git push
// (the user pushes), the usual ways to bypass the git hooks (CLAUDE.md: hooks are never bypassed), git commands that
// discard work (reset, restore, checkout, switch -f, clean, stash drop/clear, branch -D: the user runs those), and Bash
// writes into .git/ or into repo files (those go through the Edit tool). It is no sandbox: see "Not detected" below.
//
// Claude Code permission rules match the command text only, so `git -C . push` slips past `Bash(git push *)`.
// This module parses the shell command instead: it splits it into simple commands (also inside $(…), `…`, <(…),
// sh -c "…", bash <<EOF, script files outside the repo, find -exec and eval), strips prefixes (VAR=x, env, timeout,
// pnpm exec, …), and reads git's subcommand after its global options. It parses, it doesn't execute: commands built at
// runtime are not seen.

import {
  closeSync,
  openSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { posix } from 'node:path';

import { findRemovals, findWrites } from './scripts.ts';
import type { Language } from './scripts.ts';

/** `ask`: why the user should decide; without it, Claude Code's own permission rules apply. */
export type GuardResult = { block: false; ask?: string } | { block: true; reason: string };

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

/** Where the command runs: the project root, the shell's working directory (absolute paths) and its environment. */
export interface GuardContext {
  projectDir?: string | undefined;
  cwd?: string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
}

/** The environment variables that paths are written with; any other one counts as unknown. */
const PATH_VARIABLES = ['HOME', 'TMPDIR', 'CLAUDE_PROJECT_DIR'];

/**
 * What one subshell level knows: its working directory and the variables assigned so far. `known` is false after a
 * `cd` to a directory that is missing or can't be read from the command; `dir` is then only the best guess.
 */
interface Frame {
  dir: string;
  known: boolean;
  vars: Map<string, string>;
}

/**
 * `frames[n]` is subshell level n. Without a project dir, the cwd (or a placeholder) stands for the root. `asks` collects
 * the reasons to ask the user; the scan goes on after one, because a block later in the command wins. `isRuleMatched`:
 * an ask rule for rm, mv or cp matches the command being checked, so the guard doesn't have to ask.
 */
interface ScanState {
  root: string;
  frames: Frame[];
  asks: string[];
  isRuleMatched: boolean;
}

export function checkBashCommand(command: string, context: GuardContext = {}): GuardResult {
  const root = trimSlash(context.projectDir ?? context.cwd ?? '/project');
  const dir = trimSlash(context.cwd ?? root);
  const vars = new Map([['PWD', dir]]);
  for (const name of PATH_VARIABLES) {
    const value = context.env?.[name];
    if (value !== undefined && value !== '') vars.set(name, value);
  }
  const frames = [{ dir, known: true, vars }];
  const state: ScanState = { root, frames, asks: [], isRuleMatched: false };
  const result = checkScript(command, 0, state);
  const ask = state.asks[0];
  return result.block || ask === undefined ? result : { block: false, ask };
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
  return { dir: frame.dir, known: frame.known, vars: new Map(frame.vars) };
}

/** Enters or leaves subshells so that `cd` and variables inside `( … )` don't leak out. */
function enterLevel(state: ScanState, level: number): void {
  while (state.frames.length - 1 > level) state.frames.pop();
  while (state.frames.length - 1 < level) state.frames.push(copyFrame(topFrame(state)));
}

/** A `bash -c` / eval script starts where its caller is, in a shell of its own. */
function childState(state: ScanState): ScanState {
  return { ...state, frames: [copyFrame(topFrame(state))] };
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
  for (const { words, heredocs, level, startsWithRule } of commands) {
    enterLevel(state, level);
    state.isRuleMatched = depth === 0 && level === 0 && startsWithRule;
    const vars = topFrame(state).vars;
    const expanded = words.map((word) => ({ ...word, text: expand(word.text, vars) }));
    const { args, writes, hereStrings } = splitRedirections(expanded);
    for (const target of writes) {
      const result = checkWritePath(target, state, 'content');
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

/**
 * One simple command, its heredoc bodies, and how many subshells deep it runs (`( … )`, `$( … )`, `` `…` ``).
 * `startsWithRule`: its text as written starts like the ask rules `Bash(rm *)`, `Bash(mv *)` and `Bash(cp *)`.
 */
interface Command {
  words: Word[];
  heredocs: string[];
  level: number;
  startsWithRule: boolean;
}

/** The ask rules in .claude/settings.json; a test in guard.test.ts fails if one of them is removed. */
const ASK_RULES = /(?:rm|mv|cp) /y;

/** A heredoc whose body is still to come; `sink` is the command's `heredocs`. `quoted`: the body is plain text. */
interface PendingHeredoc {
  delimiter: string;
  quoted: boolean;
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
  let start: number | undefined; // where the command's text starts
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
    ASK_RULES.lastIndex = start ?? 0;
    const startsWithRule = ASK_RULES.test(s.src);
    if (words.length > 0) s.out.push({ words, heredocs, level: s.level, startsWithRule });
    words = [];
    heredocs = [];
    start = undefined;
    inTest = false;
  };

  while (s.pos < s.src.length) {
    const c = s.src.charAt(s.pos);
    const next = s.src.charAt(s.pos + 1);
    if (!' \t\n;&|()#'.includes(c)) start ??= s.pos;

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
        parseSubstitutions(s, end);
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
      pending.push({ ...readHeredocDelimiter(s), stripTabs, sink: heredocs });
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
    parseSubstitutions(s, end);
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

/** Skips arithmetic or a heredoc body up to `end`, but parses the command substitutions in it: those run. */
function parseSubstitutions(s: Scanner, end: number): void {
  while (s.pos < end) {
    if (s.src.charAt(s.pos) === '\\') s.pos += 2;
    else if (s.src.startsWith('$(', s.pos)) parseDollarParen(s);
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

function readHeredocDelimiter(s: Scanner): { delimiter: string; quoted: boolean } {
  let delimiter = '';
  let quoted = false;
  while (s.pos < s.src.length) {
    const c = s.src.charAt(s.pos);
    if (' \t\n;|&<>()'.includes(c)) break;
    if (c === "'" || c === '"') {
      const end = s.src.indexOf(c, s.pos + 1);
      if (end < 0) throw new Error('unterminated quote in a heredoc delimiter');
      delimiter += s.src.slice(s.pos + 1, end);
      quoted = true;
      s.pos = end + 1;
      continue;
    }
    if (c === '\\') {
      quoted = true;
      delimiter += s.src.charAt(s.pos + 1);
      s.pos += 2;
      continue;
    }
    delimiter += c;
    s.pos++;
  }
  if (delimiter === '') throw new Error('heredoc without a delimiter');
  return { delimiter, quoted };
}

/**
 * Heredoc bodies are data (a commit message, a file), not commands: they go to the command they belong to, which
 * only reads them as a script if it is a shell (`bash <<EOF`). In an unquoted heredoc, though, the shell itself runs
 * every `$( … )` and `` `…` `` to build the text.
 */
function readHeredocBodies(s: Scanner, pending: PendingHeredoc[]): void {
  for (const { delimiter, quoted, stripTabs, sink } of pending) {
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
    const text = body.join('\n');
    sink.push(text);
    if (!quoted) parseSubstitutions({ src: text, pos: 0, level: s.level, out: s.out }, text.length);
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
  ['env', new Set(['-u', '--unset', '-C', '--chdir'])], // -S: see splitString
  ['stdbuf', new Set(['-i', '--input', '-o', '--output', '-e', '--error'])],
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

/** The command that `env -S 'git push' …` runs: env splits the text into words and adds the rest of the line. */
function splitString(args: string[], valueOptions: ReadonlySet<string>): string | undefined {
  for (let i = 0; args[i]?.startsWith('-'); i++) {
    const arg = args[i] ?? '';
    const text = /^(?:-[0iv]*S|--split-string(?:=|$))(.*)$/s.exec(arg)?.[1];
    if (text !== undefined) return [text, ...args.slice(i + 1)].join(' ');
    if (valueOptions.has(arg)) i++;
  }
  return undefined;
}

/** `stdin`: the heredocs and here-strings the command reads. */
function checkArgs(args: string[], depth: number, state: ScanState, stdin: string[]): GuardResult {
  // `D=.git` on its own sets a shell variable that later words may use (`touch $D/x`).
  const onlyAssignments = args.length > 0 && args.every((arg) => ASSIGNMENT.test(arg));
  let viaXargs = false;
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
      const text = name === 'env' ? splitString(args.slice(i + 1), wrapperOptions) : undefined;
      if (text !== undefined) return checkScript(text, depth + 1, childState(state));
      i = skipOptions(args, i + 1, wrapperOptions);
      if (name === 'timeout') i++; // the duration
      if (name === 'xargs') viaXargs = true;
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
    for (const source of shellCode(rest, state, stdin)) {
      const result = checkScript(source, depth + 1, childState(state));
      if (result.block) return result;
    }
    return ALLOW;
  }
  if (command === 'source' || command === '.') {
    for (const source of readScriptFile(rest[0] ?? '', state, stdin)) {
      // It runs in the current shell, so its `cd` and variables stay.
      const child = childState(state);
      const result = checkScript(source, depth + 1, child);
      if (result.block) return result;
      Object.assign(topFrame(state), child.frames[0]);
    }
    return ALLOW;
  }
  if (command === 'find') {
    for (const start of findStarts(rest)) {
      for (const action of findActions(rest, start, state)) {
        const result = checkArgs(action.args, depth, action.state, []);
        if (result.block) return result;
      }
    }
    for (const start of rest.includes('-delete') ? findStarts(rest) : []) {
      const result = checkWritePath(start, state, 'remove', 'find -delete');
      if (result.block) return result;
    }
    return ALLOW;
  }
  if (command === 'eval') return checkScript(rest.join(' '), depth + 1, childState(state));
  if (command === 'trap') {
    const code = rest[0] === '--' ? rest[1] : rest[0];
    return checkScript(code ?? '', depth + 1, childState(state));
  }
  if (command === 'cd' || command === 'pushd' || command === 'popd') {
    changeDirectory(command, rest, state);
    return ALLOW;
  }
  if (command === 'for' || command === 'read') {
    // These set variables to values the guard doesn't know.
    const names = command === 'for' ? rest.slice(0, 1) : positionalArgs(rest);
    for (const name of names) topFrame(state).vars.delete(name);
    return ALLOW;
  }
  const isHidden = CHANGES_FILES.has(command) && !state.isRuleMatched;
  for (const { path, effect } of writtenPaths(command, rest)) {
    const result = checkWritePath(path, state, effect, isHidden ? command : undefined);
    if (result.block) return result;
  }
  if (viaXargs && (CHANGES_FILES.has(command) || writesContent(command, rest))) {
    state.asks.push(
      `xargs passes files to ${command}, which changes or deletes them, and the guard can't tell which files.`,
    );
  }
  const script = checkInterpreter(command, rest, state, stdin);
  if (script.block) return script;
  const program = args[i] ?? '';
  if (program.includes('/') && interpreterOf(command) === undefined) {
    const result = checkProgramFile(program, rest, depth, state);
    if (result.block) return result;
  }
  if (command === 'git') return checkGit(rest, state);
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
  if (/^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+)$/.test(name)) {
    return bypassBlocked(`${name} sets git config, which can point git away from the hooks`);
  }
  return ALLOW;
}

// ---------------------------------------------------------------------------------------------------------------
// Writes into .git/ and into the files that guard the workflow. Claude changes the protected files with the
// Edit tool, which asks the user (.claude/settings.json); a Bash write would skip that prompt. A heuristic: it
// knows the common writing commands, redirections and scripts. If content goes to a file that can't be known from the
// command (`> $X`, files from xargs), the user is asked.
//
// A perl, ruby or awk script file outside the repo asks as well, because the guard doesn't read those languages.
//
// Content for any other repo file is blocked as well: in TURN-51 a heredoc changed styles.css without a review.
// rm, mv, cp and unlink ask: by an ask rule in .claude/settings.json, or by the guard where no rule matches.
//
// Not detected. The guard only sees the command's text, so this list can't be complete. For these commands only Claude
// Code's own permission rules and prompts apply. TURN-55 evaluates a sandbox (limits set by the OS) for them.
//
// - Commands put together at run time: `git $(echo push)`, `$'git' push`, `bash -c "$X"`, `echo push | xargs git`,
//   `alias g='git push'; g`. Their text exists only when they run.
// - Code from a pipe: `cat x | bash`. The guard doesn't know what the pipe carries.
// - Languages it doesn't read: osascript, php, deno, bun, fish, tcsh; perl and ruby on stdin. In perl, ruby and awk
//   one-liners it knows a few write calls, but not `unlink`, backticks or a pipe to another command.
// - What a program does by itself: compiled programs, make, package scripts, modules a script loads (import,
//   `node -r`), git aliases and git settings that run a command (`git -c core.pager=…`).
// - Unusual calls in node and python: `pty.spawn`, `os.posix_spawn`, `process.binding`, or a call under another name.
// - Wrappers it doesn't know: setsid, watch, parallel, script, caffeinate, coproc, doas, su -c, ssh, gtimeout, and in
//   git `submodule foreach`, `rebase --exec` and `bisect run`. Each one needs its own parsing.
// - Other ways to publish or to skip the hooks: gh, `git send-pack`, `git commit-tree`, GIT_CONFIG_PARAMETERS,
//   GIT_CONFIG_GLOBAL, GIT_DIR, `npm exec lefthook uninstall`. There is no end to such a list.
// - Programs with their own way to write or delete: sed's `w file`, `sort -o`, `curl -o`, `find -fprint`, tar, unzip,
//   zip -m, gzip, split, ditto, editors (ed, vim -c), `git archive -o`, `git format-patch -o`, and files named to
//   `git rm` as `:/path` or with --pathspec-from-file. Each program has its own options.
// - A file system that changes while the command runs: a symlink made and then used, or a `cd` that never takes effect
//   (`false && cd /tmp; echo x > f`). The guard looks before the command starts and assumes that every part runs.
// - Reading and the network: `cat .env`, `bash -c "curl …"`, `bash -c "rm -rf …"` outside the repo. The guard is about
//   changes to the repo; the deny rules match only the text at the start of a command.
//
// Allowed, for files that aren't protected: touch, mkdir, rmdir, chmod and ln (they write no content, but `ln -sf` can
// replace a file), and deleting with `git rm` or a script (git has the committed version, not uncommitted changes).
// Also allowed: git commands that bring in commits or stashes (merge, pull, rebase, cherry-pick, revert, stash pop).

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

const repoWriteBlocked = (path: string) =>
  block(
    `the shell would write to ${path}, which is in the repo. Change repo files with the Edit or Write tool, so that ` +
      'the user reviews the change, or run a package script (pnpm format, pnpm test:matrix). Send output to the scratchpad.',
  );

function recordAssignments(args: string[], state: ScanState): void {
  const vars = topFrame(state).vars;
  for (const arg of args) {
    const assignment = ASSIGNMENT.exec(arg);
    if (assignment) vars.set(assignment[1] ?? '', assignment[2] ?? '');
  }
}

/**
 * Follows `cd <dir>`. A target it can't know (`cd -`, `$X`, `$(…)`, popd) counts as the root, so that protected files
 * stay blocked. A missing directory isn't known either: `cd` fails there, and the shell stays where it was.
 */
function changeDirectory(command: string, args: string[], state: ScanState): void {
  const frame = topFrame(state);
  const named = args.find((arg) => !arg.startsWith('-') || arg === '-');
  // `-` is the previous directory; popd and a bare pushd also go to one the guard doesn't track.
  const target = command === 'popd' ? '-' : (named ?? (command === 'cd' ? '~' : '-'));
  const { path, dynamic, unknown } = locate(target, state);
  const isUnknown = target === '-' || unknown || dynamic;
  frame.dir = isUnknown ? state.root : trimSlash(posix.normalize(path));
  frame.known = !isUnknown && isDirectory(frame.dir);
  if (isUnknown) frame.vars.delete('PWD');
  else frame.vars.set('PWD', frame.dir);
}

function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/**
 * `path`: absolute, `..` not yet resolved. `dynamic`: a part of it is only known when the command runs. `unknown`: it
 * could be inside or outside the project (`docs/$X` is dynamic, but inside).
 */
interface Location {
  path: string;
  dynamic: boolean;
  unknown: boolean;
}

/** Where a path in the command points. */
function locate(raw: string, state: ScanState): Location {
  const { dir, known, vars } = topFrame(state);
  const home = vars.get('HOME');
  const text = home !== undefined && /^~(?:\/|$)/.test(raw) ? home + raw.slice(1) : raw;
  const absolute = (path: string) => (path.startsWith('/') ? path : `${dir}/${path}`);
  const isKnown = (path: string) => path.startsWith('/') || known;

  // A variable, a substitution, a glob, `{a,b}`, or the `{}` of xargs.
  const firstDynamic = text.search(/[$`*?[]|\{[^}]*,|\{\}/);
  if (firstDynamic < 0) {
    const unknown = text.startsWith('~') || !isKnown(text);
    return { path: absolute(text), dynamic: false, unknown };
  }
  const fixed = text.slice(0, text.lastIndexOf('/', firstDynamic) + 1);
  const rest = text.slice(fixed.length);
  const start = trimSlash(posix.normalize(absolute(fixed)));
  const isAboveRoot = rootsOf(state).some((root) => start !== root && contains(start, root));
  const unknown =
    !isKnown(text) ||
    isAboveRoot ||
    rest.split('/').includes('..') ||
    (fixed === '' && /^[$`{~]/.test(rest));
  return { path: absolute(text), dynamic: true, unknown };
}

/** The project root as given, and its real path if that differs. */
function rootsOf(state: ScanState): string[] {
  return [...new Set([state.root, realPath(state.root)])];
}

/**
 * The path with every symlink resolved, the way the OS does it (`link/..` is the parent of the link's target). The
 * parts that don't exist yet stay as written. On macOS this also gives the true letter case.
 */
function realPath(path: string, depth = 0): string {
  let real = '/';
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      real = posix.dirname(real);
      continue;
    }
    const next = posix.join(real, part);
    try {
      real = realpathSync.native(next);
    } catch {
      const link = depth < MAX_DEPTH ? danglingLink(next) : undefined;
      real = link === undefined ? next : realPath(posix.resolve(real, link), depth + 1);
    }
  }
  return real;
}

/** The target of a symlink whose target doesn't exist: writing to the link creates that file. */
function danglingLink(path: string): string | undefined {
  try {
    return readlinkSync(path);
  } catch {
    return undefined;
  }
}

/** True if `dir` is `path` or one of its parents. */
function contains(dir: string, path: string): boolean {
  return dir === path || dir === '/' || path.startsWith(`${dir}/`);
}

/** What a command does to a path: writes content, removes or moves it, or only touches it (touch, mkdir, cp, …). */
type Effect = 'content' | 'remove' | 'touch';

/**
 * Blocks or asks about a write to `raw`. `hidden`: the command's name if it needs the user's OK but no ask rule in
 * .claude/settings.json matches it, so that the guard has to ask.
 */
function checkWritePath(
  raw: string,
  state: ScanState,
  effect: Effect,
  hidden?: string,
): GuardResult {
  if (raw === '' || raw === '-') return ALLOW;
  const { path, unknown } = locate(raw, state);
  // As written and as the real path: a link in a protected folder is protected, wherever it points.
  const places = [trimSlash(posix.normalize(path)), realPath(path)];
  for (const place of places) {
    if (place.split('/').includes('.git')) return gitWriteBlocked(raw);
    if (rootsOf(state).some((root) => isProtected(place, root, effect === 'remove'))) {
      return protectedWriteBlocked(raw);
    }
  }
  const inRepo = places.some((place) => rootsOf(state).some((root) => contains(root, place)));
  if (effect !== 'content') {
    // Without `hidden`, an ask rule matches (rm, mv, cp), or the command writes no content (touch, mkdir).
    if (hidden !== undefined && (unknown || inRepo)) {
      state.asks.push(`${hidden} would change or delete ${raw}, and no ask rule matches it here.`);
    }
    return ALLOW;
  }
  if (unknown) {
    state.asks.push(`the command writes to ${raw}, and the guard can't tell which file that is.`);
    return ALLOW;
  }
  return inRepo ? repoWriteBlocked(raw) : ALLOW;
}

function isProtected(path: string, root: string, removes: boolean): boolean {
  // Outside the project; removing or moving a parent of it would take the project with it.
  if (!contains(root, path)) return removes && contains(path, root);
  const rel = path === root ? '' : path.slice(root.length + 1);
  const guarded = PROTECTED_FILES.includes(rel) || PROTECTED_DIRS.some((dir) => contains(dir, rel));
  if (guarded) return true;
  // Removing or moving a parent directory (`rm -r tools`, `rm -rf .`) removes what it holds.
  return (
    removes && (rel === '' || [...PROTECTED_DIRS, '.git'].some((dir) => dir.startsWith(`${rel}/`)))
  );
}

/** Commands that write every path they are given, and those that write only the destination. */
const WRITES_ALL = new Set(['touch', 'tee', 'truncate', 'chmod', 'chown', 'mkdir']);
const REMOVES_ALL = new Set(['rm', 'rmdir', 'unlink', 'mv']);
/** Those that need the user's OK for a repo file: by an ask rule, or by the guard where no rule matches. */
const CHANGES_FILES = new Set(['rm', 'mv', 'cp', 'unlink']);
const WRITES_DESTINATION = new Set(['cp', 'ln', 'install', 'rsync']);
/** Those of them that put new content into the file, and have no ask rule in .claude/settings.json. */
const WRITES_CONTENT = new Set(['tee', 'truncate', 'install', 'rsync']);

/** True if the command writes content to the files it is given (sed and perl: only in place). */
function writesContent(command: string, args: string[]): boolean {
  if (command === 'sed') return sedInPlaceFiles(args) !== undefined;
  if (command === 'perl') return perlInPlaceFiles(args) !== undefined;
  return WRITES_CONTENT.has(command);
}

/** The paths a command writes, or none if it only reads. */
function writtenPaths(command: string, args: string[]): { path: string; effect: Effect }[] {
  if (command === 'patch') return patchTargets(args).map((path) => ({ path, effect: 'content' }));
  const positionals = positionalArgs(command === 'truncate' ? withoutSize(args) : args);
  const effect = WRITES_CONTENT.has(command) ? 'content' : 'touch';
  const paths = (list: string[], effect: Effect) => list.map((path) => ({ path, effect }));
  if (WRITES_ALL.has(command)) return paths(positionals, effect);
  const target = command === 'rsync' ? undefined : targetDirectory(args); // rsync's -t keeps the times
  if (REMOVES_ALL.has(command)) {
    const isMoveInto = command === 'mv' && target !== undefined;
    return paths(isMoveInto ? [...positionals, target] : positionals, 'remove');
  }
  if (WRITES_DESTINATION.has(command)) {
    const destination = target ?? positionals[positionals.length - 1];
    const isRemote = command === 'rsync' && /^[^/]+:/.test(destination ?? ''); // host:path
    return destination === undefined || isRemote ? [] : paths([destination], effect);
  }
  if (command === 'dd') {
    const outputs = args.filter((arg) => arg.startsWith('of=')).map((arg) => arg.slice(3));
    return paths(outputs, 'content');
  }
  if (command === 'sed') return paths(sedInPlaceFiles(args) ?? [], 'content');
  if (command === 'perl') return paths(perlInPlaceFiles(args) ?? [], 'content');
  return [];
}

function positionalArgs(args: string[]): string[] {
  const end = args.indexOf('--');
  const before = end < 0 ? args : args.slice(0, end);
  const after = end < 0 ? [] : args.slice(end + 1);
  return [...before.filter((arg) => !arg.startsWith('-')), ...after];
}

/** The arguments of truncate without `-s SIZE` and `-r FILE`, whose values aren't files it writes. */
function withoutSize(args: string[]): string[] {
  return args.filter((_, i) => !/^(?:-[sr]|--size|--reference)$/.test(args[i - 1] ?? ''));
}

const PATCH_VALUE_OPTIONS = /^(?:-[BDdFgioprVYz]|--(?:directory|input|output))$/;

/**
 * What `patch` changes: the -o file, else the file it is given, else files named in the patch, which are below -d or
 * the current directory. None for a dry run, in its long forms only: `-C` means different things in BSD and GNU patch.
 */
function patchTargets(args: string[]): string[] {
  if (args.some((arg) => arg === '--check' || arg === '--dry-run')) return [];
  const files: string[] = [];
  let directory = '.';
  let output: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    const value = PATCH_VALUE_OPTIONS.test(arg)
      ? args[++i]
      : /^(?:-[do]|--\w+=)(.+)$/s.exec(arg)?.[1];
    if (/^(?:-d|--directory)/.test(arg)) directory = value ?? directory;
    else if (/^(?:-o|--output)/.test(arg)) output = value;
    else if (!arg.startsWith('-')) files.push(arg);
  }
  return [below(directory, output ?? files[0] ?? '.')];
}

/** `path` as seen from `directory`; one that starts with `/`, `~` or a variable doesn't depend on it. */
function below(directory: string, path: string): string {
  return directory === '.' || /^[/~$`]/.test(path) ? path : `${directory}/${path}`;
}

/** `-t DIR`, `-tDIR`, `-rt DIR` or `--target-directory=DIR` of cp, mv, ln, install. */
function targetDirectory(args: string[]): string | undefined {
  for (const [i, arg] of args.entries()) {
    // The letters before the t are options without a value, so that `-oroot` of install isn't read as -t.
    const value = /^(?:-[abdfilnpruvxHLPRT]*t|--target-directory(?:=|$))(.*)$/s.exec(arg)?.[1];
    if (value !== undefined) return value === '' ? args[i + 1] : value;
  }
  return undefined;
}

/**
 * The commands that `find … -exec` (-execdir, -ok, -okdir) runs for one start path. `{}` becomes that path: the files
 * it stands for aren't known, but they are below it. -execdir and -okdir run in the folder of the file, so the path is
 * made absolute, and the start path stands for that folder.
 */
function findActions(
  args: string[],
  start: string,
  state: ScanState,
): { args: string[]; state: ScanState }[] {
  const { path, unknown } = locate(start, state);
  const actions: { args: string[]; state: ScanState }[] = [];
  for (let i = 0; i < args.length; i++) {
    const form = /^-(?:exec|ok)(dir)?$/.exec(args[i] ?? '');
    if (!form) continue;
    const child = childState(state);
    const isInFolder = form[1] !== undefined;
    if (isInFolder) {
      const frame = topFrame(child);
      frame.known = !unknown;
      if (!unknown) frame.dir = isDirectory(path) ? trimSlash(path) : posix.dirname(path);
    }
    const found = isInFolder && !unknown ? path : start;
    const action: string[] = [];
    for (i++; i < args.length && args[i] !== ';' && args[i] !== '+'; i++) {
      action.push((args[i] ?? '').replaceAll('{}', found));
    }
    actions.push({ args: action, state: child });
  }
  return actions;
}

/**
 * All paths `find` starts from: the words before its first test or action, or the current directory. Only the options
 * skipped here come before the paths.
 */
function findStarts(args: string[]): string[] {
  const from = args.findIndex((arg) => !/^-[HLPEXdsx]+$/.test(arg));
  const paths = args.slice(from);
  const end = paths.findIndex((arg) => /^[-(!]/.test(arg));
  const starts = end < 0 ? paths : paths.slice(0, end);
  return starts.length > 0 ? starts : ['.'];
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
 * The files `sed -i` (macOS also: `-I`) edits; undefined without it. Without -e/-f, the first positional is the
 * script. The empty word in the macOS form `sed -i '' …` is the backup suffix.
 */
function sedInPlaceFiles(args: string[]): string[] | undefined {
  const isInPlace = (arg: string) => arg.startsWith('--in-place') || clusterHas(arg, 'iI', 'ef');
  if (!args.some(isInPlace)) return undefined;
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

/** The files `perl -i` edits; undefined without -i. A cluster ending in e/E takes the code as the next word. */
function perlInPlaceFiles(args: string[]): string[] | undefined {
  if (!args.some((arg) => clusterHas(arg, 'i', 'eEmMIxDFV'))) return undefined;
  const files: string[] = [];
  let hasCode = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (/^-[^-]*[eE]$/.test(arg)) {
      hasCode = true;
      i++;
    } else if (!arg.startsWith('-')) files.push(arg);
  }
  return hasCode ? files : files.slice(1); // without -e, the first one is the script
}

// ---------------------------------------------------------------------------------------------------------------
// Scripts that write files: node and python code (scripts.ts finds the paths), and one-liners in perl, ruby and awk,
// where the guard only sees that they write.

/** `code`: the options that take code. `value`: other options whose value isn't the script file. */
interface Interpreter {
  language: Language;
  code: RegExp;
  value: RegExp;
}

const NODE: Interpreter = {
  language: 'node',
  code: /^(?:-e|-p|-pe|--eval|--print)$/,
  value: /^(?:-r|--require|--import|--loader|-C|--conditions)$/,
};
const PYTHON: Interpreter = {
  language: 'python',
  code: /^-[A-Za-z]*c$/,
  value: /^-[WX]$/,
};

function interpreterOf(command: string): Interpreter | undefined {
  if (command === 'node') return NODE;
  return /^python[\d.]*$/.test(command) ? PYTHON : undefined;
}

function checkInterpreter(
  command: string,
  args: string[],
  state: ScanState,
  stdin: string[],
): GuardResult {
  const interpreter = interpreterOf(command);
  if (interpreter === undefined) {
    if (oneLinerWrites(command, args)) {
      state.asks.push(`the ${command} code writes a file, and the guard can't tell which one.`);
    }
    for (const file of unreadScripts(command, args)) {
      const { path, unknown } = locate(file, state);
      const real = realPath(path);
      const isReviewed = !unknown && rootsOf(state).some((root) => contains(root, real));
      if (!isReviewed) {
        state.asks.push(
          `the guard can't read ${command} code, so it can't tell what ${file} does.`,
        );
      }
    }
    return ALLOW;
  }
  for (const code of scriptCode(interpreter, args, state, stdin)) {
    const { paths, unknown } = findWrites(code, interpreter.language);
    for (const path of paths) {
      const result = checkWritePath(path, state, 'content');
      if (result.block) return result;
    }
    const removals = findRemovals(code, interpreter.language);
    for (const path of removals.paths) {
      const result = checkRemoval(path, state, `the ${interpreter.language} script`);
      if (result.block) return result;
    }
    for (const call of [...unknown, ...removals.unknown]) {
      state.asks.push(
        `the ${interpreter.language} script uses ${call}, and the guard can't tell which files it writes or deletes.`,
      );
    }
  }
  return ALLOW;
}

/**
 * A file that a script, `git rm` or `git mv` deletes or moves: blocked if it is protected, asked if it could be
 * (`$X`, `*.yml`). Other repo files are allowed.
 */
function checkRemoval(path: string, state: ScanState, by: string): GuardResult {
  const { dynamic, unknown } = locate(path, state);
  return checkWritePath(path, state, 'remove', dynamic || unknown ? by : undefined);
}

/** The code an interpreter will run: from its option, a script file outside the repo, or stdin. */
function scriptCode(
  { code, value }: Interpreter,
  args: string[],
  state: ScanState,
  stdin: string[],
): string[] {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (code.test(arg)) return [args[i + 1] ?? ''];
    if (arg.startsWith('--eval=')) return [arg.slice('--eval='.length)];
    if (arg === '-m') return []; // an installed python module
    if (arg === '-') return stdin;
    if (value.test(arg)) i++;
    else if (!arg.startsWith('-')) return readScriptFile(arg, state, stdin);
  }
  return stdin;
}

/** Shell options whose value is the next word. */
const SHELL_VALUE_OPTIONS = /^(?:[-+][A-Za-z]*[oO]|--rcfile|--init-file)$/;

/** The code a shell will run: after -c, from a script file outside the repo, or from stdin. */
function shellCode(args: string[], state: ScanState, stdin: string[]): string[] {
  let isCode = false;
  let readsStdin = false;
  let i = 0;
  for (let arg = args[i]; arg !== undefined && /^[-+]/.test(arg); arg = args[i]) {
    i += SHELL_VALUE_OPTIONS.test(arg) ? 2 : 1;
    if (arg === '-' || arg === '--') break;
    if (/^-[A-Za-z]*c/.test(arg)) isCode = true;
    if (/^-[A-Za-z]*s/.test(arg)) readsStdin = true;
  }
  const operand = args[i];
  if (isCode) return operand === undefined ? [] : [operand];
  // Without a script file, or with -s, the shell runs what it reads on stdin.
  return operand === undefined || readsStdin ? stdin : readScriptFile(operand, state, stdin);
}

/** A script run by its path (`/tmp/x.sh`): its first line names the interpreter; without one, the shell runs it. */
function checkProgramFile(
  program: string,
  args: string[],
  depth: number,
  state: ScanState,
): GuardResult {
  if (depth > MAX_DEPTH) return block('the script runs itself; blocked to be safe');
  for (const source of readScriptFile(program, state, [])) {
    const interpreter = /^#!(.*)/.exec(source)?.[1];
    if (interpreter === undefined) return checkScript(source, depth + 1, childState(state));
    const words = interpreter.split(/\s+/).filter((word) => word !== '');
    return checkArgs([...words, program, ...args], depth + 1, state, []);
  }
  return ALLOW;
}

/**
 * The content of a script file, or `stdin` for /dev/stdin. A script in the repo isn't read (its code went through
 * review), and neither is a compiled program. Only regular files are opened: a pipe or device could block the guard.
 */
function readScriptFile(raw: string, state: ScanState, stdin: string[]): string[] {
  if (raw === '/dev/stdin' || raw === '/dev/fd/0') return stdin;
  const { path, unknown } = locate(raw, state);
  const real = realPath(path);
  if (!unknown && rootsOf(state).some((root) => contains(root, real))) return [];
  try {
    if (!unknown && statSync(real).isFile()) {
      return isCompiled(real) ? [] : [readFileSync(real, 'utf8')];
    }
  } catch {
    // missing or unreadable: ask below
  }
  state.asks.push(`the guard can't read the script ${raw}, so it can't tell what it does.`);
  return [];
}

/** True if the file starts like a binary (it has a NUL byte). Reads only the start: programs can be large. */
function isCompiled(file: string): boolean {
  const descriptor = openSync(file, 'r');
  try {
    const head = new Uint8Array(1024);
    return head.subarray(0, readSync(descriptor, head)).includes(0);
  } finally {
    closeSync(descriptor);
  }
}

/** The script files that perl, ruby or awk runs: languages the guard doesn't read. None if the code is in the command. */
function unreadScripts(command: string, args: string[]): string[] {
  if (/^[gmn]?awk$/.test(command)) {
    return args.flatMap((arg, i) => {
      if (/^(?:-f|--file)$/.test(args[i - 1] ?? '')) return [arg];
      const attached = /^(?:-f|--file=)(.+)$/s.exec(arg)?.[1];
      return attached === undefined ? [] : [attached];
    });
  }
  if (command !== 'perl' && command !== 'ruby') return [];
  // Letters whose value is the rest of the word, so that `-MList::Util` and `-rjson` aren't read as `-e`.
  const attachedValue = command === 'perl' ? 'iImMxDFV' : 'iIrCEFKTWx';
  const nextValue = command === 'perl' ? /^-I$/ : /^-[IrCE]$/;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (clusterHas(arg, command === 'perl' ? 'eE' : 'e', attachedValue)) return [];
    if (nextValue.test(arg)) i++;
    else if (!arg.startsWith('-')) return [arg];
  }
  return [];
}

/** True if perl -e, ruby -e or awk code writes a file or starts a program. */
function oneLinerWrites(command: string, args: string[]): boolean {
  if (command === 'perl' || command === 'ruby') {
    const code = args.filter((_, i) => /^-[^-]*[eE]$/.test(args[i - 1] ?? '')).join('\n');
    return command === 'perl'
      ? /\bopen\b[^;]*>|\b(?:system|exec)\b/.test(code)
      : /\b(?:File|IO)\.(?:bin)?write\b|\bFile\.open\([^)]*,\s*['"][^'"]*[wa+]|\b(?:system|exec)\b/.test(
          code,
        );
  }
  return /^[gmn]?awk$/.test(command) && args.some((arg) => /\bprintf?\b[^;}]*>\s*"/.test(arg));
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

function checkGit(args: string[], state: ScanState): GuardResult {
  const configs: string[] = [];
  let directory = '.';
  let i = 0;
  for (let arg = args[i]; arg?.startsWith('-'); arg = args[i]) {
    if (GIT_VALUE_OPTIONS.has(arg)) {
      if (arg === '-c' || arg === '--config-env') configs.push(args[i + 1] ?? '');
      if (arg === '-C') directory = below(directory, args[i + 1] ?? '.'); // each one starts from the one before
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
  if (subcommand === 'apply') {
    // These only report on the patch, unless --apply is there too. The files are named in the patch.
    const reports = ['--check', '--stat', '--numstat', '--summary'];
    const onlyReports =
      subArgs.some((arg) => reports.includes(arg)) && !subArgs.includes('--apply');
    return onlyReports ? ALLOW : checkWritePath(directory, state, 'content');
  }
  if (subcommand === 'rm' || subcommand === 'mv') {
    for (const path of positionalArgs(args.slice(i + 1))) {
      const result = checkRemoval(below(directory, path), state, `git ${subcommand}`);
      if (result.block) return result;
    }
    return ALLOW;
  }
  // diff, log, show and others write what they print to this file.
  for (const [k, arg] of subArgs.entries()) {
    const file = /^--output(?:=|$)(.*)$/s.exec(arg)?.[1];
    if (file === undefined) continue;
    const target = file === '' ? (subArgs[k + 1] ?? '') : file;
    const result = checkWritePath(below(directory, target), state, 'content');
    if (result.block) return result;
  }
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
