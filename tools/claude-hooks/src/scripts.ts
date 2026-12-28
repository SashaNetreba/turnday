// Finds the files that node or python code writes. It looks for the usual write calls and reads their path argument; it
// doesn't run or fully parse the code. A path counts as known if it is plain text in the call, or a variable that is
// set exactly once, to plain text. Not seen: modules the script imports, and write calls under another name.

/** What a script writes: `paths` it names itself, and `unknown`: why the guard can't tell what else it writes. */
export interface ScriptWrites {
  paths: string[];
  unknown: string[];
}

export type Language = 'node' | 'python';

/** `call` ends with the opening parenthesis. `path`: which argument is the file, or the object before the dot. */
interface WriteCall {
  call: RegExp;
  path: number | 'receiver';
  /** Which argument is the mode; the call only writes with a mode like `w` or `r+`. */
  mode?: number;
  /** Only counts on a `Path(…)`: strings have a `replace` too. */
  onPath?: true;
}

const NODE_FS = String.raw`\b(?:fs|fsp|fsPromises|promises)\.`;
const WRITE_CALLS: Record<Language, WriteCall[]> = {
  node: [
    {
      call: /\b(?:writeFile|appendFile|writeFileSync|appendFileSync|createWriteStream|truncateSync)\s*\(/g,
      path: 0,
    },
    { call: /\b(?:copyFile|copyFileSync|cpSync|renameSync)\s*\(/g, path: 1 },
    { call: /\bopenSync\s*\(/g, path: 0, mode: 1 },
    // Short names that other code uses too: only as a method of fs.
    { call: new RegExp(String.raw`${NODE_FS}truncate\s*\(`, 'g'), path: 0 },
    { call: new RegExp(String.raw`${NODE_FS}(?:cp|rename)\s*\(`, 'g'), path: 1 },
    { call: new RegExp(String.raw`${NODE_FS}open\s*\(`, 'g'), path: 0, mode: 1 },
  ],
  python: [
    { call: /(?<![\w.])open\s*\(|\b(?:io|codecs|os)\.open\s*\(/g, path: 0, mode: 1 },
    { call: /(?<!\b(?:io|codecs|os))\.open\s*\(/g, path: 'receiver', mode: 0 },
    { call: /\.(?:write_text|write_bytes)\s*\(/g, path: 'receiver' },
    { call: /\bshutil\.(?:copy|copy2|copyfile|copytree|move)\s*\(/g, path: 1 },
    { call: /\bos\.(?:rename|replace)\s*\(/g, path: 1 },
    { call: /\.(?:rename|replace)\s*\(/g, path: 0, onPath: true },
  ],
};

/** Calls that delete a file or move it away. `path` is the file that is gone afterwards. */
const REMOVE_CALLS: Record<Language, WriteCall[]> = {
  node: [
    { call: /\b(?:rmSync|unlinkSync|rmdirSync|renameSync)\s*\(/g, path: 0 },
    // Short names: as a method of fs, or imported from fs/promises.
    { call: /(?<![\w.$])(?:rm|unlink|rmdir|rename)\s*\(/g, path: 0 },
    { call: new RegExp(String.raw`${NODE_FS}(?:rm|unlink|rmdir|rename)\s*\(`, 'g'), path: 0 },
  ],
  python: [
    {
      call: /\bos\.(?:remove|unlink|rmdir|removedirs|rename|renames|replace)\s*\(/g,
      path: 0,
    },
    { call: /\bshutil\.(?:rmtree|move)\s*\(/g, path: 0 },
    { call: /(?<!\bos)\.(?:unlink|rmdir)\s*\(/g, path: 'receiver' },
    { call: /\.(?:rename|replace)\s*\(/g, path: 'receiver', onPath: true },
  ],
};

/** Code that starts other programs or edits files in place: what it writes isn't in the code. */
const OPAQUE: Record<Language, RegExp> = {
  node: /\bchild_process\b/,
  python: /\bsubprocess\b|\bos\.(?:system|popen|exec\w+|spawn\w+)\b|\bfileinput\.[^\n]*\binplace\b/,
};

export function findWrites(code: string, language: Language): ScriptWrites {
  const result = findCalls(code, WRITE_CALLS[language]);
  const opaque = OPAQUE[language].exec(code);
  if (opaque) result.unknown.push(opaque[0]);
  return result;
}

/** The files the code deletes or moves away. */
export function findRemovals(code: string, language: Language): ScriptWrites {
  return findCalls(code, REMOVE_CALLS[language]);
}

function findCalls(code: string, calls: WriteCall[]): ScriptWrites {
  const result: ScriptWrites = { paths: [], unknown: [] };
  const changesDirectory = /\bchdir\s*\(/.test(code);
  for (const { call, path, mode, onPath } of calls) {
    for (const match of code.matchAll(call)) {
      if (onPath && !isPathObject(receiverBefore(code, match.index), code)) continue;
      const args = splitArguments(code, match.index + match[0].length);
      const writes = mode === undefined ? true : writesWithMode(args, mode, path === 'receiver');
      if (writes === false) continue;
      const source =
        path === 'receiver' ? receiverBefore(code, match.index) : positional(args, path);
      const file = writes === true ? readPath(source ?? '', code) : undefined;
      if (file === undefined || (changesDirectory && !file.startsWith('/'))) {
        result.unknown.push(match[0].replace(/\s*\($/, ''));
      } else {
        result.paths.push(file);
      }
    }
  }
  return result;
}

/** The arguments from just after the opening parenthesis, split at the commas between them. */
function splitArguments(code: string, from: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = from;
  let i = from;
  for (; i < code.length; i++) {
    const c = code.charAt(i);
    if (c === '\\') i++;
    else if (c === "'" || c === '"' || c === '`') i = endOfString(code, i);
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (depth === 0) break;
      depth--;
    } else if (c === ',' && depth === 0) {
      args.push(code.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = code.slice(start, i).trim();
  return last === '' ? args : [...args, last];
}

/** The index of the quote that closes the one at `from`, or the end of the code. */
function endOfString(code: string, from: number): number {
  const quote = code.charAt(from);
  for (let i = from + 1; i < code.length; i++) {
    if (code.charAt(i) === '\\') i++;
    else if (code.charAt(i) === quote) return i;
  }
  return code.length;
}

const KEYWORD_ARGUMENT = /^([A-Za-z_]\w*)\s*=(?![=>])\s*/;

/** The argument at `index`, or python's `file=…`; other keyword arguments don't count. */
function positional(args: string[], index: number): string | undefined {
  const named = args.find((arg) => KEYWORD_ARGUMENT.exec(arg)?.[1] === 'file');
  if (named !== undefined) return named.replace(KEYWORD_ARGUMENT, '');
  const arg = args[index];
  return arg === undefined || KEYWORD_ARGUMENT.test(arg) ? undefined : arg;
}

/** Whether an open call writes, or undefined if the mode is computed. */
function writesWithMode(args: string[], index: number, isMethod: boolean): boolean | undefined {
  const named = args.find((arg) => KEYWORD_ARGUMENT.exec(arg)?.[1] === 'mode');
  const mode = named?.replace(KEYWORD_ARGUMENT, '') ?? positional(args, index);
  if (mode === undefined) return false; // the default is reading
  const text = readString(mode);
  if (text !== undefined) return /^[rwaxsbtU+]+$/.test(text) && /[wax+]/.test(text);
  if (/\bO_\w+/.test(mode)) return /\bO_(?:WRONLY|RDWR|CREAT|APPEND|TRUNC)\b/.test(mode);
  // `.open(x)` belongs to many python objects, and x is rarely a mode.
  return isMethod ? false : undefined;
}

/** The object before `.write_text(`: `Path('x')` or a name; undefined for anything longer. */
function receiverBefore(code: string, dot: number): string | undefined {
  return /(?:(?:pathlib\.)?\bPath\([^()]*\)|(?<![\w.)\]])[A-Za-z_]\w*)\s*$/.exec(
    code.slice(0, dot),
  )?.[0];
}

/** The path an expression stands for, if it is plain text, `Path('…')` or a variable set once to one of them. */
function readPath(expression: string, code: string): string | undefined {
  const value = isName(expression) ? onlyValueOf(expression, code) : expression;
  if (value === undefined) return undefined;
  return readString(/^(?:pathlib\.)?Path\((.*)\)$/s.exec(value.trim())?.[1] ?? value);
}

/** True for `Path(…)`, or a variable set once to it. */
function isPathObject(expression: string | undefined, code: string): boolean {
  if (expression === undefined) return false;
  const value = isName(expression) ? onlyValueOf(expression, code) : expression;
  return /^(?:pathlib\.)?Path\(/.test(value?.trim() ?? '');
}

function isName(expression: string): boolean {
  return /^[A-Za-z_]\w*$/.test(expression.trim());
}

/** What the variable is set to, if that happens exactly once and it is no parameter or loop variable. */
function onlyValueOf(variable: string, code: string): string | undefined {
  const name = variable.trim();
  const assignments = code.match(
    new RegExp(String.raw`\b${name}\s*(?:[-+*/%|&?]{1,2})?=(?![=>])`, 'g'),
  );
  if (assignments?.length !== 1) return undefined;
  const isParameter = new RegExp(
    String.raw`\b(?:def|function)\b[^(]*\([^)]*\b${name}\b|\b${name}\s*=>|\([^()]*\b${name}\b[^()]*\)\s*=>`,
  );
  const isLoopVariable = new RegExp(String.raw`\bfor\b[^\n]*\b${name}\s+(?:in|of)\b`);
  if (isParameter.test(code) || isLoopVariable.test(code)) return undefined;
  return new RegExp(String.raw`(?:^|[;\n{]|\b(?:const|let|var)\s)\s*${name}\s*=\s*([^;\n]*)`).exec(
    code,
  )?.[1];
}

/** The text of a string literal; undefined for any other expression. `${x}` and `{x}` in it become `$_`. */
function readString(expression: string): string | undefined {
  const literal = /^([rbuf]{0,2})(['"`])((?:\\.|(?!\2)[^\\])*)\2$/is.exec(expression.trim());
  if (!literal) return undefined;
  const [, prefix = '', quote = '', body = ''] = literal;
  let text = body;
  if (quote === '`') text = text.replace(/\$\{[^}]*\}/g, () => '$_');
  else if (/f/i.test(prefix)) text = text.replace(/\{[^}]*\}/g, () => '$_');
  return text.replace(/\\(.)/gs, '$1');
}
