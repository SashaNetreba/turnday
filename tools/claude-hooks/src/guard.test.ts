import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { checkBashCommand, PROTECTED_DIRS, PROTECTED_FILES } from './guard.ts';
import type { GuardContext } from './guard.ts';

/** The commands that the dependencies of every workspace package install (the `bin` field of each). */
function installedTools(): string[] {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const readJson = (path: string) =>
    JSON.parse(readFileSync(path, 'utf8')) as {
      bin?: string | Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
  const packages = ['apps', 'packages', 'tools', 'tests']
    .flatMap((parent) => readdirSync(join(root, parent)).map((name) => join(root, parent, name)))
    .filter((dir) => existsSync(join(dir, 'package.json')));
  const tools = [root, ...packages].flatMap((dir) => {
    const { dependencies, devDependencies } = readJson(join(dir, 'package.json'));
    return Object.keys({ ...dependencies, ...devDependencies }).flatMap((name) => {
      const { bin } = readJson(join(dir, 'node_modules', name, 'package.json'));
      if (bin === undefined) return [];
      return typeof bin === 'string' ? [basename(name)] : Object.keys(bin);
    });
  });
  return [...new Set(tools)].sort();
}

describe('.claude/settings.json — permission rules', () => {
  const settingsPath = fileURLToPath(new URL('../../../.claude/settings.json', import.meta.url));
  const { permissions } = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
    permissions: { allow: string[]; ask: string[]; deny: string[] };
  };

  it('asks before an Edit/Write of every protected path', () => {
    const expected = [
      ...PROTECTED_DIRS.map((dir) => `Edit(/${dir}/**)`),
      ...PROTECTED_FILES.map((file) => `Edit(/${file})`),
    ];
    const asked = permissions.ask.filter((rule) => rule.startsWith('Edit('));
    expect([...asked].sort()).toEqual([...expected].sort());
  });

  it('denies an Edit/Write inside .git', () => {
    expect(permissions.deny).toContain('Edit(/.git/**)');
  });

  // A pnpm script is the usual way to run a tool (CLAUDE.md); every other way asks, wherever the options stand.
  // `node` and `cowsay` on purpose: a tool from node_modules would also match its own ask rule below and hide a gap.
  it.each([
    'pnpm exec node x.js',
    'pnpm --filter @turnday/domain exec node x.js',
    'pnpm --filter=@turnday/domain exec node x.js',
    'pnpm -F @turnday/domain exec node x.js',
    'pnpm -r exec node x.js',
    'pnpm --recursive exec node x.js',
    'pnpm --dir packages/domain exec node x.js',
    'pnpm --dir=packages/domain exec node x.js',
    'pnpm -C packages/domain exec node x.js',
    'pnpm -C packages/domain --silent exec node x.js',
    'pnpm dlx cowsay',
    'pnpm --dir packages/domain dlx cowsay',
    'pnpm --dir=packages/domain dlx cowsay',
    'pnpm -C packages/domain dlx cowsay',
    'pnpx cowsay',
    'npx cowsay',
  ])('asks before a tool runs outside a pnpm script: %s', (command) => {
    expect(permissions.ask.filter((rule) => matches(rule, command))).not.toEqual([]);
  });

  it('asks before pnpm runs an installed tool by its bare name (`pnpm prettier` works like `pnpm exec prettier`)', () => {
    const tools = installedTools();
    expect(tools).toEqual(expect.arrayContaining(['prettier', 'vitest', 'playwright', 'tsc']));
    const commands = tools.flatMap((tool) => [
      `pnpm ${tool}`,
      `pnpm ${tool} --write .`,
      `pnpm --filter @turnday/domain ${tool}`,
      `pnpm -C packages/domain ${tool} --write .`,
    ]);
    const silent = commands.filter((command) => !permissions.ask.some((r) => matches(r, command)));
    expect(silent).toEqual([]);
  });

  it('has no allow rule for pnpm exec', () => {
    // `pnpm exec vitest *` and `pnpm exec playwright *` were allowed once. Claude Code checks ask before allow, however
    // specific the allow rule is, so next to the ask rules above they did nothing and only looked like an exception.
    expect(permissions.allow.filter((rule) => /\bexec\b/.test(rule))).toEqual([]);
  });

  it.each([
    'Bash(pnpm --filter @turnday/domain test)',
    'Bash(pnpm --filter @turnday/domain test *)',
    'Bash(pnpm --filter @turnday/rezlynx-csv test)',
    'Bash(pnpm --filter @turnday/rezlynx-csv test *)',
    'Bash(pnpm --filter @turnday/claude-hooks test)',
    'Bash(pnpm --filter @turnday/claude-hooks test *)',
    'Bash(pnpm --filter @turnday/traceability test)',
    'Bash(pnpm --filter @turnday/traceability test *)',
    'Bash(pnpm --filter @turnday/api test:api)',
    'Bash(pnpm --filter @turnday/api test:api *)',
  ])('allows the tests of one package: %s', (rule) => {
    expect(permissions.allow).toContain(rule);
  });

  it('allows file edits (and so output redirects) in the Claude Code scratchpad, and nowhere else', () => {
    const edits = permissions.allow.filter((rule) => /^(Edit|Write)\b/.test(rule));
    expect(edits).toEqual(['Edit(//private/tmp/claude-*/**)']);
  });

  it.each(['Bash(mv *)', 'Bash(cp *)', 'Bash(rm *)'])(
    'asks before files are moved, copied or removed: %s',
    (rule) => {
      // accept-edits mode runs mv and cp inside the repo without asking, unless an ask rule matches.
      expect(permissions.ask).toContain(rule);
    },
  );

  // `git diff *` and `git log *` are allowed, and git writes their output to the file in --output.
  it.each([
    'git diff --output=x.diff',
    'git diff HEAD~1 --output x.diff',
    'git log -p --output=x.diff',
  ])('asks before git writes its output to a file: %s', (command) => {
    expect(permissions.ask.filter((rule) => matches(rule, command))).not.toEqual([]);
  });

  it.each(['git diff', 'git diff --stat', 'git log --oneline -5'])(
    'still allows reading with git without a prompt: %s',
    (command) => {
      const { allow, ask, deny } = permissions;
      expect([...ask, ...deny].filter((rule) => matches(rule, command))).toEqual([]);
      expect(allow.filter((rule) => matches(rule, command))).not.toEqual([]);
    },
  );

  // As Claude Code matches them: `*` is any text, spaces included; the rest is literal. A ` *` at the end that is the
  // rule's only wildcard also matches the command without arguments.
  const matches = (rule: string, command: string): boolean => {
    const pattern = /^Bash\((.*)\)$/.exec(rule)?.[1];
    if (pattern === undefined) return false;
    if (pattern.indexOf('*') === pattern.length - 1 && pattern === `${command} *`) return true;
    const literal = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`^${literal.join('.*')}$`).test(command);
  };

  it('has no allow rule that an ask or deny rule shadows (those are checked first)', () => {
    const shadowed = permissions.allow
      .filter((rule) => rule.startsWith('Bash('))
      .flatMap((rule) => {
        const command = rule.slice('Bash('.length, -1).replaceAll('*', 'x');
        const by = [...permissions.deny, ...permissions.ask].filter((r) => matches(r, command));
        return by.map((other) => `${rule} is shadowed by ${other}`);
      });
    expect(shadowed).toEqual([]);
  });

  it.each([
    'rm /private/tmp/claude-501/x README.md',
    'mv README.md docs/README.md',
    'cp /private/tmp/claude-501/x README.md',
    'git commit -m x',
    'git push',
    'git reset --hard',
    'git restore README.md',
    'pnpm add left-pad',
    'pnpm exec prettier --write .',
    'pnpm --filter @turnday/domain exec vitest run',
    'npx cowsay',
    'node /private/tmp/claude-501/x.mjs',
    'bash -c "pnpm test"',
  ])('has no allow rule that matches: %s', (command) => {
    expect(permissions.allow.filter((rule) => matches(rule, command))).toEqual([]);
  });
});

describe('pnpm-workspace.yaml', () => {
  it('makes pnpm fail before a script when node_modules is out of date, instead of installing by itself', () => {
    const path = fileURLToPath(new URL('../../../pnpm-workspace.yaml', import.meta.url));
    // The pnpm 12 default is `install`: on 26.12 it put versions outside the lockfile into node_modules (TURN-16).
    expect(readFileSync(path, 'utf8')).toMatch(/^verifyDepsBeforeRun: error$/m);
  });
});

describe('checkBashCommand — blocked', () => {
  it.each([
    // git push, however it is written
    'git push',
    'git push origin main',
    'git -C . push',
    'git -c x=y push origin main',
    'cd x && git push',
    'git --git-dir=.git push',
    'git --git-dir .git --work-tree . push',
    'git status; git push',
    'git status | cat\ngit push',
    '/usr/bin/git push',
    'env GIT_TRACE=1 git push',
    'bash -c "git push"',
    'echo $(git push)',
    'eval "git push"',
    '{ git push; }',
    'if true; then git push; fi',
    'timeout 60 git push',
    'echo main | xargs git push origin',
    'pnpm --filter x exec git push',
    'git -C . push --dry-run',
    'bash <<EOF\ngit push\nEOF',
    "bash -s arg <<'EOF'\ngit push\nEOF",
    'sh <<-EOF\n\tgit push\n\tEOF',
    'bash <<< "git push"',
    'find . -name x -exec git push \\;',
    'echo $((1 + $(git push)))',
    'echo $((1 + `git push`))',
    '((git push); echo a)',
    // the shell runs $(…) and `…` in the body of an unquoted heredoc, whatever the command is
    'cat <<EOF\n$(git push)\nEOF',
    'cat <<EOF\ntext `git push` text\nEOF',
    'cat <<-EOF\n\tit\'s "$(git push)"\n\tEOF',
    'git commit -F - <<EOF\nfix: x\n\n$(git push)\nEOF',
    '[[ -n $(git push) ]]',
    'diff <(git push) x',
    // hook bypass
    'git commit --no-verify -m x',
    'git commit -n -m x',
    'git commit -nm x',
    'git commit -am x -n',
    'git commit --no-veri -m x',
    'git push --no-verify',
    'git merge --no-verify feature',
    'LEFTHOOK=0 git commit -m x',
    'FOO=1 LEFTHOOK=0 git commit -m x',
    'LEFTHOOK_SKIP=pre-commit git commit -m x',
    'env LEFTHOOK=0 git commit -m x',
    'export LEFTHOOK=0',
    'git -c core.hooksPath=/dev/null commit -m x',
    'git -c CORE.HOOKSPATH=/dev/null commit -m x',
    'git config core.hooksPath /dev/null',
    'git config --local core.hooksPath x',
    'git config --file .git/config core.hooksPath x',
    'git config set core.hooksPath x',
    'git config alias.p push',
    'git -c alias.p=push p',
    'git config --global alias.x "commit -n"',
    'lefthook uninstall',
    'pnpm exec lefthook uninstall',
    'pnpm lefthook uninstall',
    'npx lefthook uninstall',
    // git reads settings from the environment too
    'GIT_CONFIG_COUNT=1 git commit -m x',
    'GIT_CONFIG_KEY_0=core.hooksPath git commit -m x',
    'GIT_CONFIG_VALUE_12=/dev/null git commit -m x',
    'env GIT_CONFIG_COUNT=1 git commit -m x',
    'export GIT_CONFIG_COUNT=1',
    // wrappers that take the command as text, or run the rest of the line
    "env -S 'git push'",
    "env -S'git push'",
    "env -iS 'git push'",
    "env -u X -S 'git push' origin",
    'env -uSHELL git push', // not -S HELL
    "env --split-string='git push'",
    "env --split-string 'git push'",
    'env -S "git \'push\'"',
    "env -S 'LEFTHOOK=0 git commit -m x'",
    'stdbuf -o0 git push',
    'stdbuf -o L -e 0 git push',
    'stdbuf --output=L git push',
    'stdbuf --output L git push',
    'stdbuf -i 0 git push',
    'stdbuf --input 0 git push',
    'stdbuf --error 0 git push',
    "trap 'git push' EXIT",
    "trap -- 'git push' EXIT",
    // unparseable → fail closed
    'git commit -m "unterminated',
  ])('blocks %j', (command) => {
    expect(checkBashCommand(command).block).toBe(true);
  });
});

describe('checkBashCommand — commands that discard work are blocked', () => {
  it.each([
    // git reset, every form
    'git reset',
    'git reset --soft HEAD~1',
    'git reset --mixed',
    'git reset --hard',
    'git reset --hard origin/main',
    'git reset --keep HEAD',
    'git reset --merge',
    'git reset -- src/x.ts',
    'git reset HEAD src/x.ts',
    // git restore that touches the working tree
    'git restore src/x.ts',
    'git restore .',
    'git restore --worktree src/x.ts',
    'git restore -W src/x.ts',
    'git restore --staged --worktree src/x.ts',
    'git restore -SW src/x.ts',
    'git restore --source=HEAD~1 src/x.ts',
    'git restore -p src/x.ts',
    // git checkout: everything except -b (switch branches with git switch)
    'git checkout -- docs/traceability.md',
    'git checkout .',
    'git checkout main -- src/x.ts',
    'git checkout -f',
    'git checkout -f main',
    'git checkout --force main',
    'git checkout main',
    'git checkout src/x.ts',
    'git checkout -p',
    'git checkout --ours src/x.ts',
    'git checkout -m src/x.ts',
    'git checkout -B main',
    // git switch with force
    'git switch --discard-changes main',
    'git switch -f main',
    'git switch --force main',
    'git switch -C main',
    'git switch --force-create main',
    // git clean, except a dry run
    'git clean',
    'git clean -f',
    'git clean -fd',
    'git clean -fdx',
    'git clean -i',
    'git clean -ni',
    // git stash drop / clear
    'git stash drop',
    'git stash drop stash@{1}',
    'git stash clear',
    // git branch force-delete / force-overwrite
    'git branch -D x',
    'git branch -d -f x',
    'git branch -df x',
    'git branch --delete --force x',
    'git branch -M a b',
    'git branch -C a b',
    'git branch -m --force a b',
    // bypass forms
    'git -C . reset --soft HEAD',
    'git --no-pager reset --hard',
    'env FOO=1 git restore src/x.ts',
    'FOO=1 git clean -fd',
    'git status && git clean -fd',
    'git status; git stash drop',
    '(git branch -D x)',
    'bash -c "git checkout -- ."',
    'echo $(git reset)',
    'timeout 5 git reset --hard',
    'pnpm exec git restore .',
    'git -c alias.r=reset r',
  ])('blocks %j', (command) => {
    expect(checkBashCommand(command).block).toBe(true);
  });

  it('tells Claude to ask the user to run it in their own terminal', () => {
    const result = checkBashCommand('git reset --hard');
    expect(result.block && result.reason).toContain('own terminal');
  });
});

describe('checkBashCommand — Bash writes into .git/ and protected files are blocked', () => {
  const repo = { projectDir: '/repo', cwd: '/repo' };

  it.each([
    // .git, however the path is reached
    'mv x .git/hooks/pre-commit',
    'cp x ./.git/config',
    'sed -i s/a/b/ .git/config',
    "sed -i '' -e s/a/b/ .git/config",
    'perl -pi -e s/a/b/ .git/config',
    'echo x > .git/hooks/pre-commit',
    'echo x >> .git/info/exclude',
    'echo x &> .git/x',
    'cd a && tee .git/x',
    'bash -c "rm .git/index"',
    'env A=1 touch .git/x',
    'rm -rf .git',
    'mkdir .git/x',
    'touch /repo/.git/x',
    'touch /elsewhere/.git/x',
    'dd if=/dev/zero of=.git/index',
    'cd .git && touch x',
    'cd .git/hooks; cp ../../x pre-commit',
    'D=.git; touch $D/x',
    'D=.git; touch "${D}/x"',
    'export D=.git; echo x > $D/x',
    // one per protected path
    "echo '{}' > .claude/settings.json",
    'sed -i s/a/b/ .claude/hooks/guard-bash.js',
    'cp x lefthook.yml',
    'tee .github/workflows/ci.yml',
    'cp a .github/workflows/x.yml',
    'rm tools/claude-hooks/src/guard.ts',
    'echo x >> .dependency-cruiser.cjs',
    'mv x package.json',
    'sed -i s/a/b/ pnpm-workspace.yaml',
    'truncate -s 0 eslint.config.js',
    'cp x tools/gitleaks/self-test.sh',
    'sed -i s/a/b/ .gitleaks.toml',
    'echo x >> .gitleaksignore',
    // forms that reach them
    'touch /repo/lefthook.yml',
    'cd tools && rm claude-hooks/src/guard.ts',
    'cd tools/claude-hooks && touch package.json',
    'cd packages/domain && cp x ../../package.json',
    'cd "$(git rev-parse --show-toplevel)" && echo x > lefthook.yml',
    '(cd docs); touch .claude/x',
    'git show HEAD:lefthook.yml > lefthook.yml',
    'mv .claude x',
    'rm -r tools',
    'rm -rf .',
    // `>` is an operator wherever it stands unquoted: no space needed, and the target may be quoted
    'echo x>lefthook.yml',
    'echo x >"lefthook.yml"',
    "echo x >'lefthook.yml'",
    'echo x 1>"lefthook.yml"',
    'echo x >| lefthook.yml',
    'echo x >& lefthook.yml',
    'echo x &>> lefthook.yml',
    'echo x <> lefthook.yml',
    'echo x > a > lefthook.yml',
    'cat <<EOF>lefthook.yml\nx\nEOF',
    // zsh (the shell on this machine): overwrite even with noclobber
    'echo x >! lefthook.yml',
    'echo x >!lefthook.yml',
    'echo x >>! lefthook.yml',
    'echo x >>| lefthook.yml',
    // around comparisons and process substitutions
    '[[ a ]]>lefthook.yml',
    'echo [[ > lefthook.yml',
    '[[ a > b ]] && echo x > lefthook.yml',
    '(( a > b )) && echo x > lefthook.yml',
    '((echo a); echo x > lefthook.yml)',
    'tee >(cat) lefthook.yml',
    'echo x > >(tee lefthook.yml)',
    // in-place flags
    "sed -i '' s/a/b/ lefthook.yml",
    "sed -I '' s/a/b/ lefthook.yml",
    'sed -I.bak s/a/b/ lefthook.yml',
    'sed -Ei s/a/b/ lefthook.yml',
    'sed -i -ne s/a/b/p lefthook.yml',
    'perl -0777 -i -pe s/a/b/ lefthook.yml',
    'perl -MList::Util -i.bak -pe s/a/b/ lefthook.yml',
    // the command behind find -exec
    'find .github -name x -exec sed -i s/a/b/ {} +',
    'find -L .github -type f -exec tee {} \\;',
    'find docs -name x -exec cp {} lefthook.yml \\;',
    'find .github -type f -execdir tee {} \\;',
    'find .github -type f -ok tee {} \\;',
    'find -path /tmp/x -o -exec rm {} \\;', // no start path: the current directory, not /tmp/x
    // a descriptor number isn't an argument: the destination is lefthook.yml, not 2
    'cp x lefthook.yml 2>/dev/null',
    'sed -i -es/a/b/ lefthook.yml',
    // a script on the shell's stdin
    'bash <<EOF\necho x > lefthook.yml\nEOF',
  ])('blocks %j', (command) => {
    expect(checkBashCommand(command, repo).block).toBe(true);
  });

  it('resolves relative paths from the cwd the hook reports', () => {
    const inDomain = { projectDir: '/repo', cwd: '/repo/packages/domain' };
    expect(checkBashCommand('touch ../../lefthook.yml', inDomain).block).toBe(true);
    expect(checkBashCommand('touch package.json', inDomain)).toEqual({ block: false });
  });

  it('points to the Edit tool for protected files', () => {
    const result = checkBashCommand('cp x lefthook.yml', repo);
    expect(result.block && result.reason).toContain('Edit tool');
  });

  it.each([
    'cat .claude/settings.json',
    'grep -n test lefthook.yml',
    'git diff lefthook.yml',
    'git diff -- .claude/settings.json',
    'head -5 .github/workflows/ci.yml',
    'sed -n 1,5p lefthook.yml',
    "sed 's/.git/x/' notes.md",
    'cp lefthook.yml /tmp/lefthook.yml',
    'ls .git',
    'cat .git/HEAD',
    'grep -r x .git',
    'D=.git; cat $D/HEAD',
    'echo D=.git',
    'touch packages/domain/package.json',
    'cd packages/domain && touch package.json',
    'grep x .gitignore', // starts with .git, but isn't in .git/
    'touch .gitattributes',
    'pnpm test > /dev/null',
    'git log 2>&1 | head',
    // not a redirection to the file
    'echo "x > lefthook.yml"',
    'echo x \\> lefthook.yml',
    'echo x # > lefthook.yml',
    'cat < lefthook.yml',
    'cat <<< lefthook.yml',
    'cat 2>&1 lefthook.yml',
    'cat 2>/dev/null lefthook.yml',
    'diff <(cat lefthook.yml) x',
    'cat <<EOF\necho x > lefthook.yml\nEOF',
    // `>` is a comparison here
    '[[ a > lefthook.yml ]]',
    'if [[ a && b > lefthook.yml ]]; then echo x; fi',
    '[[ a =~ ^(x|y)$ || b > lefthook.yml ]]',
    '(( a > lefthook.yml ))',
    'echo $(( a > lefthook.yml ))',
    // an `i` that isn't the in-place flag, and a sed script that isn't a file
    'perl -MList::Util -ne print lefthook.yml',
    'sed -n -es/i/x/p lefthook.yml',
    "sed -i '' lefthook.yml /tmp/x",
    'sed -i -ne lefthook.yml /tmp/x',
    'cd .github && ls 2>&1', // a copied descriptor, not a file named 1
    'find .github -name x -exec grep y {} +',
  ])('allows %j', (command) => {
    expect(checkBashCommand(command, repo)).toEqual({ block: false });
  });
});

describe('checkBashCommand — where a write lands', () => {
  // A real directory tree: symlinks and missing directories can't be checked on invented paths.
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'guard-test-')));
  const root = join(base, 'repo');
  const outside = join(base, 'outside');
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(root, 'lefthook.yml'), '');
  symlinkSync(root, join(outside, 'to-repo'));
  symlinkSync(join(root, '.github/workflows'), join(outside, 'to-workflows'));
  symlinkSync(join(root, '.gitleaksignore'), join(outside, 'dangling')); // the target doesn't exist
  symlinkSync(outside, join(root, '.github/to-outside'));
  symlinkSync(outside, join(root, 'docs/to-outside'));
  afterAll(() => {
    rmSync(base, { recursive: true });
  });

  const decide = (command: string, context: GuardContext = {}): 'allow' | 'ask' | 'block' => {
    const env = { HOME: base, TMPDIR: `${outside}/` };
    const result = checkBashCommand(command.replaceAll('BASE', base), {
      projectDir: root,
      cwd: root,
      env,
      ...context,
    });
    if (result.block) return 'block';
    return result.ask === undefined ? 'allow' : 'ask';
  };

  it.each([
    // the home directory and known variables
    'echo x > ~/repo/lefthook.yml',
    'echo x > $HOME/repo/lefthook.yml',
    'echo x > "${HOME}/repo/lefthook.yml"',
    'echo x > $TMPDIR/../repo/lefthook.yml',
    'echo x > $PWD/lefthook.yml',
    'cd .github && echo x > $PWD/ci.yml',
    'cd ~/repo && echo x > lefthook.yml',
    // symlinks into the repo
    'echo x > BASE/outside/to-repo/lefthook.yml',
    'echo x > BASE/outside/to-workflows/new.yml',
    'echo x > BASE/outside/to-workflows/../dependabot.yml', // `..` leaves the link's target
    'echo x > BASE/outside/dangling',
    'cd BASE/outside/to-repo && echo x > lefthook.yml',
    // a link in a protected folder counts as protected, wherever it points
    'echo x > .github/to-outside/x',
    // a partly unknown path: the fixed part is enough
    'echo x > .github/workflows/$NAME.yml',
    'echo x > .github/*.yml',
    // a block wins over an ask, before or after it
    'echo x > $UNKNOWN; echo x > lefthook.yml',
    'echo x > lefthook.yml; echo x > $UNKNOWN',
    'cd $UNKNOWN && echo x > lefthook.yml',
    'cd - && echo x > lefthook.yml',
    'cd BASE/outside/to-re* && echo x > lefthook.yml',
  ])('blocks %j', (command) => {
    expect(decide(command)).toBe('block');
  });

  it('finds the repo when the project path itself is a symlink', () => {
    const viaLink = { projectDir: join(outside, 'to-repo'), cwd: join(outside, 'to-repo') };
    expect(decide('echo x > BASE/repo/lefthook.yml', viaLink)).toBe('block');
    expect(decide('echo x > lefthook.yml', viaLink)).toBe('block');
  });

  it.runIf(process.platform === 'darwin')('ignores letter case, like the macOS file system', () => {
    expect(decide('echo x > LEFTHOOK.yml')).toBe('block');
    expect(decide('echo x > BASE/REPO/lefthook.yml')).toBe('block');
  });

  it.each([
    'echo x > $UNKNOWN',
    'echo x > "$UNKNOWN/x.txt"',
    'echo x > $(mktemp)',
    'echo x > `mktemp`',
    'echo x > "$1"',
    'echo x > ~someone/x',
    'echo x > /*/x', // could be the repo
    'echo x > BASE/outside/$DIR/../x',
    'echo x | tee $UNKNOWN',
    'patch $UNKNOWN < x.patch',
    'patch -d $UNKNOWN -p1 < x.patch',
    'patch -d docs $UNKNOWN < x.patch', // $UNKNOWN could be an absolute path
    'git -C $UNKNOWN apply x.patch',
    'sed -i s/a/b/ $UNKNOWN',
    'perl -i -pe s/a/b/ $UNKNOWN',
    'bash -c "echo x > \\$UNKNOWN"',
    'X=$(mktemp); echo x > $X',
    // a variable that a loop or read sets again
    'F=/tmp/x; for F in a b; do echo x > $F; done',
    'F=/tmp/x; read -r F; echo x > $F',
    // the files come from xargs' input
    'ls | xargs sed -i s/a/b/',
    'ls | xargs perl -pi -e s/a/b/',
    'ls | xargs tee',
    'ls | xargs -I{} sed -i s/a/b/ {}',
    'ls | xargs -I{} sh -c "echo x > {}"',
    // a relative path in a directory the guard can't know
    'cd $UNKNOWN && echo x > x.txt',
    'cd - && echo x > x.txt',
    'popd; echo x > x.txt',
    'cd BASE/outside/missing; echo x > x.txt', // cd fails, so this would write into the repo
    'cd $UNKNOWN && cd sub && echo x > x.txt',
    'cd $UNKNOWN && (echo x > x.txt)',
  ])('asks about %j', (command) => {
    expect(decide(command)).toBe('ask');
  });

  it('says what the user should decide about', () => {
    const target = checkBashCommand('echo x > $UNKNOWN', { projectDir: root });
    expect(!target.block && target.ask).toContain('$UNKNOWN');
    const input = checkBashCommand('ls | xargs sed -i s/a/b/', { projectDir: root });
    expect(!input.block && input.ask).toContain('xargs');
  });

  it.each([
    'echo x > /dev/null',
    'echo x > /dev/stdout',
    'echo x > ~/notes.txt',
    'echo x > $TMPDIR/x.txt',
    'echo x > BASE/outside/lefthook.yml',
    'echo x > BASE/outside/$NAME.txt',
    'echo x > BASE/outside/{a,b}.txt',
    'cd BASE/outside && echo x > lefthook.yml',
    'cd $UNKNOWN && echo x > BASE/outside/x.txt',
    'cd $UNKNOWN && cd BASE/outside && echo x > lefthook.yml',
    '(cd $UNKNOWN); echo x > ../outside/x.txt', // the `cd` ends with the subshell
    'cat < $UNKNOWN',
    'sed -n 1p $UNKNOWN',
    'ls | xargs sed -n 1p',
    'ls | xargs grep x',
    'mkdir -p $UNKNOWN', // writes no content
  ])('allows %j', (command) => {
    expect(decide(command)).toBe('allow');
  });

  it.each([
    // TURN-51: this skipped the review of a file edit
    "cat >> apps/web/src/styles.css <<'EOF'\n.badge { color: red; }\nEOF",
    // redirections
    'echo x > docs/x.md',
    'echo x >> docs/x.md',
    'echo x >| docs/x.md',
    'echo x >! docs/x.md',
    'echo x &> docs/x.md',
    'echo x <> docs/x.md',
    'cat > docs/x.md <<EOF\nx\nEOF',
    'pnpm test > reports/x.txt', // git-ignored folders too: output goes to the scratchpad
    'pnpm verify > verify.log 2>&1',
    'echo x > .gitignore',
    'echo x > $PWD/x.md',
    'echo x > docs/$NAME.md',
    'echo x > *.md',
    // commands that write content
    'echo x | tee docs/x.md',
    'echo x | tee -a docs/x.md',
    'echo x | tee BASE/outside/x docs/x.md',
    "sed -i '' s/a/b/ docs/x.md",
    'sed -i.bak -e s/a/b/ docs/x.md',
    'perl -pi -e s/a/b/ docs/x.md',
    'dd if=/dev/zero of=docs/x.md',
    'truncate -s 0 docs/x.md',
    'install -m 644 BASE/outside/x docs/x.md',
    'rsync -a BASE/outside/x docs/',
    // patches
    'patch docs/x.md < BASE/outside/x.patch',
    'patch -p1 < BASE/outside/x.patch',
    'patch -p1 -i BASE/outside/x.patch',
    // -C means different things in BSD and GNU patch, so it doesn't count as a dry run
    'patch -C docs/x.md < BASE/outside/x.patch',
    'patch -C -p1 < BASE/outside/x.patch',
    'patch -d docs -p1 < BASE/outside/x.patch',
    'patch -o docs/x.md BASE/outside/x BASE/outside/x.patch',
    'cd BASE/outside && patch -d BASE/repo -p1 < x.patch',
    'git apply BASE/outside/x.patch',
    'git apply --cached BASE/outside/x.patch',
    'git apply --stat --apply BASE/outside/x.patch',
    'cd BASE/outside && git -C BASE/repo apply x.patch',
    // however the file is reached
    'echo x > BASE/repo/docs/x.md',
    'cd docs && echo x > x.md',
    'cd BASE/outside && echo x > ../repo/docs/x.md',
    'echo x > BASE/outside/to-repo/docs/x.md',
    'echo x > docs/to-outside/x.md', // a path in the repo, although the link leads out
    'cd BASE && git -C repo -C docs apply x.patch',
    'bash -c "echo x > docs/x.md"',
    'bash <<EOF\necho x > docs/x.md\nEOF',
    'find . -name x -exec sed -i s/a/b/ {} +',
    'find docs -exec tee {} \\;',
    'for f in a b; do echo x > docs/$f; done',
    '(cd BASE/outside); echo x > x.md',
    'echo x > $UNKNOWN; echo x > docs/x.md',
  ])('blocks a shell write to a repo file: %j', (command) => {
    expect(decide(command)).toBe('block');
  });

  // Script files the guard reads before they run.
  writeFileSync(join(outside, 'to-docs.mjs'), "fs.writeFileSync('docs/x.md', 'x');");
  writeFileSync(join(outside, 'to-docs.py'), "open('docs/x.md', 'w').write('x')");
  writeFileSync(join(outside, 'computed.mjs'), 'fs.writeFileSync(process.argv[2], x);');
  writeFileSync(join(outside, 'harmless.mjs'), "console.log(fs.readFileSync('docs/x.md'));");
  writeFileSync(join(root, 'docs/generate.mjs'), "fs.writeFileSync('docs/x.md', 'x');");

  it.each([
    // node
    'node -e "fs.writeFileSync(\'docs/x.md\', 1)"',
    'node --eval "fs.writeFileSync(\'docs/x.md\', 1)"',
    'node --eval="fs.writeFileSync(\'docs/x.md\', 1)"',
    'node -p "fs.writeFileSync(\'docs/x.md\', 1)"',
    'node -pe "fs.writeFileSync(\'docs/x.md\', 1)"',
    'node --input-type=module -e "fs.writeFileSync(\'docs/x.md\', 1)"',
    "node <<'EOF'\nfs.writeFileSync('docs/x.md', 1)\nEOF",
    "node - <<'EOF'\nfs.writeFileSync('docs/x.md', 1)\nEOF",
    'node <<< "fs.writeFileSync(\'docs/x.md\', 1)"',
    'node BASE/outside/to-docs.mjs',
    'node --no-warnings BASE/outside/to-docs.mjs',
    'node -r ./docs/setup.js BASE/outside/to-docs.mjs',
    // python
    "python3 -c \"open('docs/x.md', 'w')\"",
    "python -c \"open('docs/x.md', 'w')\"",
    "python3.12 -Ic \"open('docs/x.md', 'w')\"",
    "python3 <<'EOF'\np = 'docs/x.md'\ns = open(p).read()\nopen(p, 'w').write(s)\nEOF",
    "python3 - <<'EOF'\nopen('docs/x.md', 'w')\nEOF",
    'python3 BASE/outside/to-docs.py',
    'python3 -W ignore BASE/outside/to-docs.py',
    // the path is checked like any other
    "python3 -c \"open('BASE/repo/docs/x.md', 'w')\"",
    "python3 -c \"open('BASE/outside/to-repo/docs/x.md', 'w')\"",
    "cd docs && python3 -c \"open('x.md', 'w')\"",
    "python3 -c \"open(f'docs/{name}.md', 'w')\"",
    "python3 -c \"open('lefthook.yml', 'w')\"",
    "env A=1 python3 -c \"open('docs/x.md', 'w')\"",
    'bash -c "python3 BASE/outside/to-docs.py"',
    "python3 -c \"open(x, 'w'); open('docs/x.md', 'w')\"", // a block wins over an ask
  ])('blocks a script that writes a repo file: %j', (command) => {
    expect(decide(command)).toBe('block');
  });

  it.each([
    'node -e "fs.writeFileSync(process.argv[1], 1)" docs/x.md',
    'node BASE/outside/computed.mjs docs/x.md',
    'python3 -c "import subprocess"',
    // the guard can't read the script
    'node BASE/outside/not-there-yet.mjs',
    "cat > BASE/outside/new.py <<'EOF'\nx\nEOF\npython3 BASE/outside/new.py",
    'node $UNKNOWN',
    // these languages: only that they write, not where
    'perl -e \'open(F, ">docs/x.md")\'',
    'perl -e \'open(my $f, ">>", $p)\'',
    'perl -e \'system("tee docs/x.md")\'',
    'ruby -e \'File.write("docs/x.md", "x")\'',
    'ruby -e \'File.open("docs/x.md", "w")\'',
    'ruby -e \'system("tee docs/x.md")\'',
    'awk \'{ print > "docs/x.md" }\' BASE/outside/x',
    'awk -F, \'{ print $1 >> "docs/x.md" }\' BASE/outside/x',
    'gawk \'{ printf "%s", $1 > "docs/x.md" }\' BASE/outside/x',
  ])('asks about a script: %j', (command) => {
    expect(decide(command)).toBe('ask');
  });

  it.each([
    'node -e "console.log(1)"',
    'node -e "fs.writeFileSync(\'BASE/outside/x\', 1)"',
    "python3 -c \"open('BASE/outside/x', 'w')\"",
    'python3 -c "print(open(\'docs/x.md\').read())"',
    "cd BASE/outside && python3 -c \"open('x.md', 'w')\"",
    'node BASE/outside/harmless.mjs docs/x.md',
    'node docs/generate.mjs', // a script in the repo: its code was reviewed
    'node --version',
    'python3 -m json.tool docs/x.json',
    'cd BASE/outside && python3 -m json.tool x.json', // json.tool isn't a script file here
    'cat BASE/outside/x | node -e "console.log(\'docs/x.md\')"',
    "node docs/generate.mjs <<'EOF'\nfs.writeFileSync('docs/x.md', 1)\nEOF", // stdin is its data
    "perl -ne 'print if /a > b/' docs/x.md",
    'perl -e \'open(F, "<docs/x.md")\'',
    'ruby -e \'puts File.read("docs/x.md")\'',
    "awk '$1 > 5' docs/x.md",
    "awk '{ print $1 }' docs/x.md",
  ])('allows a script: %j', (command) => {
    expect(decide(command)).toBe('allow');
  });

  // Shell scripts, and scripts run by their path: the first line names the interpreter.
  writeFileSync(join(outside, 'push.sh'), '#!/bin/bash\nset -e\ngit push\n');
  writeFileSync(join(outside, 'to-docs.sh'), 'echo x > docs/x.md\n');
  writeFileSync(join(outside, 'harmless.sh'), `git status\necho x > ${outside}/x\n`);
  writeFileSync(join(outside, 'argument.sh'), 'echo x > "$1"\n');
  writeFileSync(join(outside, 'moves.sh'), `OUT=${outside}/x\ncd ${outside}\n`);
  writeFileSync(join(outside, 'loop'), `#!${outside}/loop\n`);
  writeFileSync(join(outside, 'loop.sh'), `bash ${outside}/loop.sh\n`);
  writeFileSync(join(outside, 'calls-push.sh'), `bash ${outside}/push.sh\n`);
  writeFileSync(
    join(outside, 'node-script'),
    "#!/usr/bin/env node\nfs.writeFileSync('docs/x.md');",
  );
  writeFileSync(
    join(outside, 'python-script'),
    "#!/usr/bin/env -S python3 -I\nopen('docs/x.md', 'w')",
  );
  writeFileSync(join(outside, 'harmless-python'), '#!/usr/bin/env -S python3 -I\nprint(1)\n');
  writeFileSync(join(outside, 'compiled'), '\u007fELF\0\ngit push\n');
  writeFileSync(join(root, 'docs/build.sh'), 'echo x > docs/x.md\n');

  it.each([
    'bash BASE/outside/push.sh',
    'sh BASE/outside/to-docs.sh',
    'zsh BASE/outside/to-docs.sh',
    'bash -x BASE/outside/to-docs.sh',
    'bash -o pipefail BASE/outside/to-docs.sh',
    'bash +e BASE/outside/to-docs.sh',
    'bash --rcfile docs/rc BASE/outside/to-docs.sh',
    'cd BASE/outside && bash push.sh',
    'timeout 5 bash BASE/outside/push.sh',
    'bash BASE/outside/calls-push.sh',
    // in the current shell
    'source BASE/outside/push.sh',
    '. BASE/outside/push.sh',
    '(source BASE/outside/moves.sh); echo x > x.md', // its cd ends with the subshell
    'bash BASE/outside/moves.sh; echo x > x.md',
    // the script's own arguments aren't options of the shell
    'bash BASE/outside/push.sh -c "git status"',
    "bash /dev/stdin <<'EOF'\ngit push\nEOF",
    "source /dev/stdin <<'EOF'\ngit push\nEOF",
    "bash /dev/fd/0 <<'EOF'\ngit push\nEOF",
    "python3 /dev/stdin <<'EOF'\nopen('docs/x.md', 'w')\nEOF",
    // runs itself: too deep to check
    'bash BASE/outside/loop.sh',
    'BASE/outside/loop',
    // by its path
    'BASE/outside/push.sh',
    'cd BASE/outside && ./push.sh',
    'BASE/outside/to-docs.sh', // without a first line, the shell runs it itself
    'BASE/outside/node-script',
    'BASE/outside/python-script',
  ])('blocks a script file: %j', (command) => {
    expect(decide(command)).toBe('block');
  });

  it.each([
    'bash BASE/outside/argument.sh docs/x.md',
    'bash BASE/outside/not-there-yet.sh',
    'source BASE/outside/not-there-yet.sh',
    'BASE/outside/not-there-yet.sh',
    'bash $UNKNOWN',
    'BASE/outside/to-repo/../missing.sh',
    'python3 /dev/null', // a device, which could make the guard wait forever
  ])('asks about a script file: %j', (command) => {
    expect(decide(command)).toBe('ask');
  });

  it.each([
    'bash BASE/outside/harmless.sh',
    'source BASE/outside/harmless.sh',
    'BASE/outside/harmless.sh',
    'bash BASE/outside/harmless.sh -c "git push"', // an argument of the script
    'source BASE/outside/moves.sh; echo x > x.md', // its cd counts in this shell
    '(source BASE/outside/moves.sh; echo x > "$OUT")',
    'cat BASE/outside/push.sh', // reading it isn't running it
    'BASE/outside/harmless-python',
    'BASE/outside/compiled',
    '/bin/ls docs',
    // in the repo: its code was reviewed
    'bash docs/build.sh',
    'source docs/build.sh',
    './docs/build.sh',
    'bash --version',
  ])('allows a script file: %j', (command) => {
    expect(decide(command)).toBe('allow');
  });

  // Languages the guard can't read: a script file outside the repo asks, whatever it does.
  writeFileSync(join(outside, 'perl-script'), '#!/usr/bin/perl\nprint 1;\n');

  it.each([
    'perl BASE/outside/x.pl',
    'perl -w -I lib BASE/outside/x.pl docs/x.md',
    'perl -MFile::Slurp BASE/outside/x.pl', // the e in the module name isn't -e
    'perl BASE/outside/x.pl -e 1', // -e is an argument of the script
    'perl -- BASE/outside/x.pl',
    'ruby BASE/outside/x.rb',
    'ruby -r json BASE/outside/x.rb',
    'awk -f BASE/outside/x.awk docs/x.md',
    'awk -F , -v a=1 -f BASE/outside/x.awk docs/x.md',
    'awk -fBASE/outside/x.awk docs/x.md',
    'gawk --file=BASE/outside/x.awk docs/x.md',
    'gawk --file BASE/outside/x.awk docs/x.md',
    'awk -f docs/x.awk -f BASE/outside/x.awk docs/x.md',
    'perl $UNKNOWN',
    'cd BASE/outside && perl x.pl',
    'BASE/outside/perl-script',
  ])('asks about a script it cannot read: %j', (command) => {
    expect(decide(command)).toBe('ask');
  });

  it.each([
    'perl docs/x.pl BASE/outside/x', // in the repo: its code was reviewed
    'ruby docs/x.rb',
    'awk -f docs/x.awk BASE/outside/x',
    'perl -ne print BASE/outside/x', // the file is data
    'cd BASE/outside && perl -lne print x', // the word after -e is code, not a file
    'ruby -ne print BASE/outside/x',
    "awk '{ print $1 }' BASE/outside/x",
    'awk -F , "{ print }" BASE/outside/x',
    'perl --version',
  ])('allows a perl, ruby or awk command: %j', (command) => {
    expect(decide(command)).toBe('allow');
  });

  it.each([
    'find .claude -name x -delete',
    'find lefthook.yml -delete',
    'find .git -name x -delete',
    'find -L .github -name x -delete',
    'find . -name x -delete', // the start path contains protected files
    'find -name x -delete',
    'find BASE -name x -delete',
    'find docs .claude -name x -delete', // every start path counts
    'find BASE/outside/to-repo/.claude -delete',
  ])('blocks find -delete: %j', (command) => {
    expect(decide(command)).toBe('block');
  });

  it.each([
    'find docs -name x -delete',
    'find docs/x.md -delete',
    'find BASE/outside docs -name x -delete',
    'cd docs && find . -name x -delete',
    'find $UNKNOWN -name x -delete',
    'find -L docs -name x -delete', // starts in docs, not in the current directory
    'cd BASE/outside/missing; find . -name x -delete', // the cd fails, so it runs in the repo
  ])('asks about find -delete, like rm: %j', (command) => {
    expect(decide(command)).toBe('ask');
  });

  it.each([
    'find BASE/outside -name x -delete',
    'cd BASE/outside && find . -name x -delete',
    'find .claude -name x -print',
  ])('allows find outside the repo, or without -delete: %j', (command) => {
    expect(decide(command)).toBe('allow');
  });

  writeFileSync(join(outside, 'deletes.sh'), 'rm "$1"\n');

  // The command behind find, for each form and every start path.
  const forms = ['-exec', '-execdir', '-ok', '-okdir'];
  const behindFind = [
    ['docs .claude', 'rm', 'block'],
    ['BASE/outside docs', 'sed -i s/a/b/', 'block'],
    ['BASE/outside .claude', 'touch', 'block'],
    ['docs', 'rm', 'ask'],
    ['BASE/outside docs', 'rm', 'ask'],
    ['BASE/outside', 'rm', 'allow'],
    ['BASE/outside', 'sed -i s/a/b/', 'allow'],
    ['docs', 'grep y', 'allow'],
  ].flatMap(([starts = '', command = '', expected = '']) =>
    forms.map((form) => [`find ${starts} -name x ${form} ${command} {} \\;`, expected]),
  );
  it.each(behindFind)('checks every start path: %j → %s', (command, expected) => {
    expect(decide(command)).toBe(expected);
  });

  it.each([
    // -execdir runs in the folder of the file it found
    'cd BASE/outside; find BASE/repo/docs -type f -execdir tee x.md \\;',
    'cd BASE/outside; find BASE/repo/docs/x.md -execdir tee y.md \\;',
    'cd BASE/outside; find BASE/repo/lefthook.yml -execdir rm {} \\;',
    'cd BASE/outside; find BASE/repo -execdir touch lefthook.yml \\;',
    'cd docs; find ../lefthook.yml -execdir rm {} \\;',
    'find BASE/outside -exec tee x.md \\;', // -exec stays where find was started
    'ls | xargs rm .claude/x',
  ])('blocks a command behind find or xargs: %j', (command) => {
    expect(decide(command)).toBe('block');
  });

  it.each([
    'find $UNKNOWN -name x -exec rm {} +',
    'find $UNKNOWN -name x -execdir rm {} +',
    'find $UNKNOWN -name x -execdir tee {} \\;',
    'find $UNKNOWN -name x -execdir tee x.md \\;',
    'cd BASE/outside; find BASE/repo/docs -execdir rm x.md \\;',
    'find docs -name x -exec env rm {} +',
    'find docs -name x -exec sh -c \'rm "$1"\' _ {} \\;',
    'find docs -name x -exec BASE/outside/deletes.sh {} \\;',
    'ls | xargs rm',
    'ls | xargs -0 rm -f',
    'ls | xargs -I{} rm docs/{}',
    'ls | xargs -I{} sh -c "rm {}"',
  ])('asks about rm or an unknown path behind find or xargs: %j', (command) => {
    expect(decide(command)).toBe('ask');
  });

  it.each([
    'cd BASE/outside && find . -name x -exec rm {} +',
    'cd BASE/outside && find . -type f -execdir tee x.md \\;',
    'find BASE/outside -type f -execdir tee x.md \\;', // not in the repo, where find was started
    'find docs/x.md -execdir tee ../../outside/y.md \\;', // seen from docs, the folder of x.md
    'ls | xargs ls',
    'rm docs/x.md', // the ask rule in .claude/settings.json covers it
  ])('allows a command behind find or xargs: %j', (command) => {
    expect(decide(command)).toBe('allow');
  });

  // rm, mv and cp have ask rules in .claude/settings.json, but those only match a command whose text starts with the
  // name. Everywhere else the guard asks; unlink has no rule at all.
  const nestings = [
    'bash -c "CMD"',
    'sh -c "CMD"',
    'eval "CMD"',
    'bash <<EOF\nCMD\nEOF',
    'find docs -name x -exec CMD \\;',
    '(CMD)',
    'echo "$(CMD)"',
    'echo `CMD`',
    'if true; then CMD; fi',
    '{ CMD; }',
    'env CMD',
    'timeout 5 CMD',
    'A=1 CMD',
    '/bin/CMD',
    '\\CMD',
    '>/dev/null CMD',
  ];
  const nest = (commands: string[]) =>
    commands.flatMap((command) => nestings.map((nesting) => nesting.replace('CMD', () => command)));

  it.each([
    ...nest([
      'rm docs/x.md',
      'mv docs/x.md BASE/outside/y',
      'mv BASE/outside/x docs/y.md',
      'cp BASE/outside/x docs/x.md',
      'unlink docs/x.md',
    ]),
    'unlink docs/x.md',
    'R=rm; $R docs/x.md',
    '"rm" docs/x.md',
    'bash -c "rm $UNKNOWN"',
    'cd BASE/outside/missing; bash -c "rm x.md"', // the cd fails, so it runs in the repo
    'bash -c "mv -t docs BASE/outside/x"',
    'bash -c "mv --target-directory=docs BASE/outside/x"',
    'bash -c "cp -tdocs BASE/outside/x"',
    'ls | xargs mv -t docs',
    'ls | xargs cp -t docs',
    'ls | xargs unlink',
  ])('asks where the ask rules cannot see rm, mv, cp or unlink: %j', (command) => {
    expect(decide(command)).toBe('ask');
  });

  it.each([
    ['rm.sh', 'rm docs/x.md'],
    ['mv.sh', 'mv docs/x.md docs/y.md'],
    ['cp.sh', `cp ${outside}/x docs/x.md`],
    ['unlink.sh', 'unlink docs/x.md'],
  ])('asks about a script file outside the repo: %s', (file, code) => {
    writeFileSync(join(outside, file), `${code}\n`);
    expect(decide(`bash BASE/outside/${file}`)).toBe('ask');
    expect(decide(`source BASE/outside/${file}`)).toBe('ask');
    expect(decide(`BASE/outside/${file}`)).toBe('ask');
  });

  it.each([
    ...nest([
      'rm lefthook.yml',
      'mv lefthook.yml BASE/outside/y',
      'cp BASE/outside/x lefthook.yml',
      'unlink lefthook.yml',
    ]),
    'mv --target-directory=.claude BASE/outside/x',
    'mv -t.claude BASE/outside/x',
    'cp -t.claude BASE/outside/x',
    'cp -rt .claude BASE/outside/x',
    'rsync -t BASE/outside/x lefthook.yml', // for rsync, -t keeps the times
    'rsync -t BASE/outside/x docs/x.md', // not protected, but rsync writes content
  ])('blocks rm, mv, cp and unlink on protected files: %j', (command) => {
    expect(decide(command)).toBe('block');
  });

  it.each([
    ...nest([
      'rm BASE/outside/x',
      'mv BASE/outside/x BASE/outside/y',
      'cp docs/x.md BASE/outside/x', // only reads the repo file
      'unlink BASE/outside/x',
    ]),
    // here the ask rules match
    'rm docs/x.md',
    'cd docs && mv x.md y.md',
    'true; cp BASE/outside/x docs/x.md 2>/dev/null',
  ])('allows rm, mv, cp and unlink elsewhere: %j', (command) => {
    expect(decide(command)).toBe('allow');
  });

  it.each([
    // git's own commands that write, delete or move files
    'git diff --output=lefthook.yml',
    'git diff --output lefthook.yml',
    'git diff HEAD~1 --output=docs/x.md',
    'git log -p --output=lefthook.yml',
    'git show --output=lefthook.yml',
    'cd BASE/outside && git -C BASE/repo diff --output=docs/x.md',
    'git rm lefthook.yml',
    'git rm -r --cached .claude',
    'git rm -- lefthook.yml',
    'git rm -r .',
    'git mv lefthook.yml docs/x.yml',
    'git mv docs/x.md .claude/x.md',
    'cd BASE/outside && git -C BASE/repo rm lefthook.yml',
    // node and python
    'node -e "fs.rmSync(\'.claude\', { recursive: true })"',
    'python3 -c "os.remove(\'lefthook.yml\')"',
    'python3 -c "shutil.rmtree(\'.\')"',
    "python3 <<'EOF'\nos.rename('lefthook.yml', '/tmp/x')\nEOF",
  ])('blocks another way to reach a repo or protected file: %j', (command) => {
    expect(decide(command)).toBe('block');
  });

  it.each([
    'node -e "fs.rmSync(process.argv[1])" x',
    "node -e 'fs.rmSync(`${dir}/x`)'",
    'python3 -c "os.remove(x)"',
    'git rm $UNKNOWN',
    'git rm *.yml', // could match lefthook.yml
    'git mv $UNKNOWN docs/x.md',
    'git diff --output=$UNKNOWN',
  ])('asks if a script or git may change a protected file, but it is not known: %j', (command) => {
    expect(decide(command)).toBe('ask');
  });

  it.each([
    'git diff --stat',
    'git diff --output=BASE/outside/x.diff',
    'git diff -- --output=docs/x.md', // a file of that name, not the option
    'git rm docs/x.md',
    'git mv docs/x.md docs/y.md',
    'node -e "fs.rmSync(\'BASE/outside/x\')"',
    'python3 -c "os.remove(\'BASE/outside/x\')"',
    "env -S 'git status'",
    'stdbuf -o0 git status',
    "trap 'git status' EXIT",
    'trap - EXIT',
    'GIT_CONFIG_NOSYSTEM=1 git status',
  ])('allows the harmless form: %j', (command) => {
    expect(decide(command)).toBe('allow');
  });

  it('says what to use instead', () => {
    const result = checkBashCommand('echo x > docs/x.md', { projectDir: root });
    const reason = result.block ? result.reason : '';
    expect(reason).toContain('docs/x.md');
    expect(reason).toContain('Edit or Write tool');
    expect(reason).toContain('package script');
    expect(reason).toContain('scratchpad');
  });

  it.each([
    // outside the repo: the scratchpad, temp folders, a mutant copy
    'pnpm verify > BASE/outside/verify.log 2>&1',
    'pnpm test 2>&1 | tee BASE/outside/x.txt',
    "cat > BASE/outside/x.mjs <<'EOF'\nx\nEOF",
    'cat docs/x.md > BASE/outside/x.md',
    // read wrongly, these would seem to write into the repo: a file `!`, the start path `.`, the old $PWD
    'echo x >! BASE/outside/x',
    'find -L BASE/outside -type f -exec tee {} \\;',
    'cd BASE/outside && echo x > $PWD/x.md',
    'cd BASE/outside && echo x > docs.md',
    "sed -i '' s/a/b/ BASE/outside/x",
    'perl -pi -e s/a/b/ BASE/outside/x',
    'perl -i docs/script.pl BASE/outside/x',
    'truncate -s 0 BASE/outside/x',
    'dd if=docs/x.md of=BASE/outside/x',
    'install -m 644 docs/x.md BASE/outside/x',
    'rsync -a docs/ BASE/outside/docs/',
    'rsync -a docs/ host:docs/',
    'patch BASE/outside/x < docs/x.patch',
    'patch -d BASE/outside -p1 < docs/x.patch',
    'patch -d docs BASE/outside/x < docs/x.patch', // an absolute path doesn't depend on -d
    'cd BASE/outside && patch -p1 < x.patch',
    'patch -o BASE/outside/x docs/x.md BASE/outside/x.patch',
    'git -C BASE/outside apply x.patch',
    'cd BASE/outside && git apply x.patch',
    'find BASE/outside -name x -exec sed -i s/a/b/ {} +',
    // nothing is written
    'pnpm test 2>/dev/null',
    'pnpm test > /dev/null 2>&1',
    'patch --dry-run -p1 < BASE/outside/x.patch',
    'patch --check -p1 < BASE/outside/x.patch',
    'git apply --check BASE/outside/x.patch',
    'git apply --stat BASE/outside/x.patch',
    'git apply --numstat BASE/outside/x.patch',
    'git apply --summary BASE/outside/x.patch',
    'sed -n 1,5p docs/x.md',
    'perl -ne print docs/x.md',
    // package scripts, and commands with ask rules of their own or without content
    'pnpm format',
    'pnpm test:matrix',
    'cp BASE/outside/x docs/x.md',
    'mv docs/a.md docs/b.md',
    'rm docs/x.md',
    'mkdir -p docs/new',
    'touch docs/x.md',
  ])('allows next to the repo-write rule: %j', (command) => {
    expect(decide(command)).toBe('allow');
  });
});

describe('checkBashCommand — allowed', () => {
  it.each([
    'git status',
    'git log --grep=push',
    'git log -n 5',
    'git clean -n',
    'pnpm verify',
    'pnpm test:matrix',
    'git commit -m "no push here"',
    'git commit -m "fix -n flag"',
    'git commit -m -n',
    'git commit -F msg.txt',
    'echo git push',
    'grep -rn "git push" docs',
    'git diff -- push.ts',
    'git add src/push.ts',
    'git config user.email',
    'git config --get core.hooksPath',
    'git config --get-regexp alias',
    'git config get core.hooksPath',
    'lefthook install',
    'pnpm exec lefthook run pre-push',
    'git log --oneline 2>&1 | head -5',
    // keeps work: unstage, stash, switch, safe delete, dry run, new branch
    'git restore --staged src/x.ts',
    'git restore -S src/x.ts',
    'git restore --staged .',
    'git stash',
    'git stash push -m wip',
    'git stash pop',
    'git stash list',
    'git stash show -p',
    'git stash apply',
    'git switch main',
    'git switch -c feat',
    'git switch -',
    'git branch',
    'git branch feat',
    'git branch -d x',
    'git branch -m old new',
    'git clean -nd',
    'git clean --dry-run -fd',
    'git checkout -b feat',
    'git checkout -b feat origin/main',
    'git reflog',
    'echo git reset --hard',
    'git log --grep=reset',
    "git commit -m \"$(cat <<'EOF'\nfix: explain why\n\nnever git reset --hard, it can't be undone\nEOF\n)\"",
    "git commit -m \"$(cat <<'EOF'\nfix: don't push yet\n\ngit push comes later\nEOF\n)\"",
    'cat <<EOF > /tmp/notes.md\ngit push\nEOF',
    'bash x.sh <<EOF\ngit push\nEOF', // the script file is the program; stdin is its data
    // a quoted delimiter or a backslash makes $(…) and `…` in a heredoc plain text
    "cat <<'EOF'\n$(git push)\nEOF",
    'cat <<"EOF"\n$(git push)\nEOF',
    'cat <<\\EOF\n$(git push)\nEOF',
    "cat <<'EOF'\n`git push`\nEOF",
    'cat <<"EOF"\n`git push`\nEOF',
    'cat <<EOF\n\\$(git push) \\`git push\\`\nEOF',
    'LEFTHOOK_VERBOSE=1 git commit -m x',
  ])('allows %j', (command) => {
    expect(checkBashCommand(command)).toEqual({ block: false });
  });
});

describe('.claude/hooks/guard-bash.js — the entry Claude Code runs', () => {
  const entry = fileURLToPath(new URL('../../../.claude/hooks/guard-bash.js', import.meta.url));
  const repo = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '');
  const run = (stdin: string) =>
    spawnSync(process.execPath, [entry], {
      input: stdin,
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    });
  const hookInput = (command: string, permissionMode = 'default') =>
    JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      cwd: repo,
      permission_mode: permissionMode,
      tool_input: { command },
    });

  it('exits 2 and points to the Edit tool for a Bash write to lefthook.yml', () => {
    const result = run(hookInput('echo x >> lefthook.yml'));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Edit tool');
  });

  it('exits 2 and says what to use instead for a shell write to an ordinary repo file', () => {
    const result = run(hookInput('echo x >> docs/turn-54-not-a-real-file.md'));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Edit or Write tool');
  });

  it('exits 2 with a reason for git -C . push', () => {
    const result = run(hookInput('git -C . push'));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('push');
  });

  it('exits 2 with a reason for git -C . reset --hard', () => {
    const result = run(hookInput('git -C . reset --hard'));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('discards work');
  });

  it('exits 0 for git status, without a decision: the normal permission rules apply', () => {
    const result = run(hookInput('git status'));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
  });

  it('asks the user when the target of a write is unknown', () => {
    const result = run(hookInput('echo x > "$TURN_54_UNSET"'));
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: expect.stringContaining('$TURN_54_UNSET') as string,
      },
    });
  });

  // Seen on 28.12.2026: in auto mode the command ran without a prompt although the hook answered "ask".
  it.each(['auto', 'bypassPermissions'])('blocks instead of asking in %s mode', (mode) => {
    const result = run(hookInput('echo x > "$TURN_54_UNSET"', mode));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('$TURN_54_UNSET');
    expect(result.stdout).toBe('');
  });

  it('exits 2 when the input is not valid hook JSON (fail closed)', () => {
    expect(run('not json').status).toBe(2);
  });

  it('exits 2 when the guard itself fails (fail closed)', () => {
    // The entry imports the guard by a relative path, so a copy of it runs next to a guard that throws.
    const dir = mkdtempSync(join(tmpdir(), 'guard-entry-'));
    try {
      mkdirSync(join(dir, '.claude/hooks'), { recursive: true });
      mkdirSync(join(dir, 'tools/claude-hooks/src'), { recursive: true });
      writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
      copyFileSync(entry, join(dir, '.claude/hooks/guard-bash.js'));
      writeFileSync(
        join(dir, 'tools/claude-hooks/src/guard.ts'),
        "export function checkBashCommand() { throw new Error('boom'); }",
      );
      const result = spawnSync(process.execPath, [join(dir, '.claude/hooks/guard-bash.js')], {
        input: hookInput('git status'),
        encoding: 'utf8',
      });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('boom');
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
