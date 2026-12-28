import { describe, expect, it } from 'vitest';

import { findWrites } from './scripts.ts';

describe('findWrites — node', () => {
  it.each([
    ["fs.writeFileSync('a.txt', 'x')", 'a.txt'],
    ['fs.writeFileSync("a.txt", data)', 'a.txt'],
    ["await writeFile('a.txt', 'x')", 'a.txt'],
    ["appendFileSync('a.txt', 'x')", 'a.txt'],
    ["fs.appendFile('a.txt', 'x', cb)", 'a.txt'],
    ["fs.createWriteStream('a.txt')", 'a.txt'],
    ["fs.truncateSync('a.txt')", 'a.txt'],
    ["fs.copyFileSync('b.txt', 'a.txt')", 'a.txt'],
    ["fs.cpSync('b', 'a', { recursive: true })", 'a'],
    ["fs.renameSync('b.txt', 'a.txt')", 'a.txt'],
    ["fs.copyFile('b.txt', 'a.txt', cb)", 'a.txt'],
    ["fs.truncate('a.txt', cb)", 'a.txt'],
    ["fs.promises.cp('b.txt', 'a.txt')", 'a.txt'],
    ["fs.promises.rename('b.txt', 'a.txt')", 'a.txt'],
    // commas inside another argument
    ["fs.copyFileSync(join('b', 'c'), 'a.txt')", 'a.txt'],
    ["fs.copyFileSync('b,c.txt', 'a.txt')", 'a.txt'],
    ["fs.openSync('a.txt', 'w')", 'a.txt'],
    ["fs.openSync('a.txt', 'r+')", 'a.txt'],
    ["fs.promises.open('a.txt', 'a')", 'a.txt'],
    // a variable that is set once, to plain text
    ["const p = 'a.txt'; fs.writeFileSync(p, fs.readFileSync(p, 'utf8') + 'x')", 'a.txt'],
    // the part of a template before the first ${…} stays readable
    ['fs.writeFileSync(`docs/${name}.md`, x)', 'docs/$_.md'],
    ["fs.writeFileSync('it\\'s.txt', x)", "it's.txt"],
    ["writeFileSync(\n  'a.txt',\n  data,\n)", 'a.txt'],
    ["process.chdir(dir); fs.writeFileSync('/tmp/a.txt', x)", '/tmp/a.txt'],
  ])('finds the path in %s', (code, path) => {
    expect(findWrites(code, 'node')).toEqual({ paths: [path], unknown: [] });
  });

  it.each([
    'fs.writeFileSync(process.argv[2], x)',
    "fs.writeFileSync(path.join('docs', name), x)",
    'fs.writeFileSync(p, x)',
    "let p = 'a.txt'; p = other; fs.writeFileSync(p, x)",
    "let p = 'a.txt'; p += '.bak'; fs.writeFileSync(p, x)",
    "const p = 'a.txt'; const f = (p) => fs.writeFileSync(p, x); f('b.txt')",
    "const p = 'a.txt'; function f(p) { fs.writeFileSync(p, x) }",
    "const p = 'a.txt'; for (const p of files) fs.writeFileSync(p, x)",
    "process.chdir(dir); fs.writeFileSync('a.txt', x)",
    'fs.openSync("a.txt", flags)',
    "const a = 'a.txt', b = 'b.txt'; writeFileSync(b, x)",
    'writeFileSync(', // cut off
    "import { spawnSync } from 'node:child_process'; spawnSync('tee', ['a.txt'])",
  ])("can't tell the path in %s", (code) => {
    const { paths, unknown } = findWrites(code, 'node');
    expect(paths).toEqual([]);
    expect(unknown).toHaveLength(1);
  });

  it.each([
    "fs.readFileSync('a.txt', 'utf8')",
    "fs.openSync('a.txt', 'r')",
    "fs.openSync('a.txt')",
    "console.log('a.txt')",
    "/x/.exec('a.txt')", // a regular expression, not a program
    "open('a.txt', () => {})",
    "truncate('some text', 20)", // a helper of that name, not fs.truncate
  ])('finds no write in %s', (code) => {
    expect(findWrites(code, 'node')).toEqual({ paths: [], unknown: [] });
  });

  it('finds every write, not only the first', () => {
    const code = "writeFileSync('a', x); writeFileSync('b', x); writeFileSync(c, x)";
    const { paths, unknown } = findWrites(code, 'node');
    expect(paths).toEqual(['a', 'b']);
    expect(unknown).toHaveLength(1);
  });

  it('is fast on a large script: a hook that runs into its timeout blocks nothing', () => {
    const calls = 'f((x), (y));\n'.repeat(20_000) + 'fs.writeFileSync(p, 1);\n'.repeat(200);
    const start = performance.now();
    expect(findWrites(`const p = 'a';\n${calls}`, 'node').paths).toHaveLength(200);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('findWrites — python', () => {
  it.each([
    ["open('a.txt', 'w').write('x')", 'a.txt'],
    ["with open('a.txt', 'a') as f: f.write('x')", 'a.txt'],
    ["open('a.txt', 'x')", 'a.txt'],
    ["open('a.txt', 'r+')", 'a.txt'],
    ["open('a.txt', 'wb')", 'a.txt'],
    ["open('a.txt', mode='w')", 'a.txt'],
    ["open('a.txt', encoding='utf8', mode='w')", 'a.txt'],
    ["open(file='a.txt', mode='w')", 'a.txt'],
    ["io.open('a.txt', 'w')", 'a.txt'],
    ["os.open('a.txt', os.O_WRONLY | os.O_CREAT)", 'a.txt'],
    ["Path('a.txt').write_text('x')", 'a.txt'],
    ["pathlib.Path('a.txt').write_bytes(b'x')", 'a.txt'],
    ["Path('a.txt').open('w')", 'a.txt'],
    ["shutil.copy('b.txt', 'a.txt')", 'a.txt'],
    ["shutil.move('b.txt', 'a.txt')", 'a.txt'],
    ["os.replace('b.txt', 'a.txt')", 'a.txt'],
    ["codecs.open('a.txt', 'w')", 'a.txt'],
    ["shutil.copy2('b.txt', 'a.txt')", 'a.txt'],
    ["shutil.copyfile('b.txt', 'a.txt')", 'a.txt'],
    ["shutil.copytree('b', 'a.txt')", 'a.txt'],
    ["os.rename('b.txt', 'a.txt')", 'a.txt'],
    ["p = 'a.txt'\ns = open(p).read()\nopen(p, 'w').write(s)", 'a.txt'],
    ["p = Path('a.txt')\np.write_text(p.read_text() + 'x')", 'a.txt'],
    ["open(f'docs/{name}.md', 'w')", 'docs/$_.md'],
    ["open(r'a.txt', 'w')", 'a.txt'],
    ["open('a.txt', 'w', encoding='utf8').write('''it's''')", 'a.txt'],
  ])('finds the path in %j', (code, path) => {
    expect(findWrites(code, 'python')).toEqual({ paths: [path], unknown: [] });
  });

  it.each([
    "open(sys.argv[1], 'w')",
    "open(os.path.join('docs', x), 'w')",
    "(Path('docs') / name).write_text('x')",
    "p.write_text('x')",
    "p = 'a.txt'\nfor p in files:\n  open(p, 'w')",
    "p = 'a.txt'\ndef f(p):\n  open(p, 'w')",
    "os.chdir(d)\nopen('a.txt', 'w')",
    "open('a.txt', mode)",
    "subprocess.run(['tee', 'a.txt'])",
    "os.system('tee a.txt')",
    "os.popen('tee a.txt')",
    "os.execvp('tee', ['tee', 'a.txt'])",
    "os.spawnlp(os.P_WAIT, 'tee', 'tee', 'a.txt')",
    "p = 'a.txt'\nself.p.write_text('x')", // another p
    "fileinput.input('a.txt', inplace=True)",
  ])("can't tell the path in %j", (code) => {
    const { paths, unknown } = findWrites(code, 'python');
    expect(paths).toEqual([]);
    expect(unknown).toHaveLength(1);
  });

  it.each([
    "open('a.txt').read()",
    "open('a.txt', 'rb')",
    "open('a.txt', encoding='utf8')",
    "os.open('a.txt', os.O_RDONLY)",
    "Path('a.txt').read_text()",
    "Path('a.txt').open()",
    "Image.open('wax.png')", // a file name, not a mode
    'Image.open(name)',
    "print('a.txt')",
  ])('finds no write in %s', (code) => {
    expect(findWrites(code, 'python')).toEqual({ paths: [], unknown: [] });
  });
});
