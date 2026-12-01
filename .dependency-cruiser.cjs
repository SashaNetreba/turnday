/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'domain-must-stay-pure',
      comment:
        'packages/domain is pure TypeScript (ADR 0001): no apps, no Prisma, no NestJS, no React, ' +
        'no Node built-ins. Talk to the outside world through ports. Do not weaken this rule.',
      severity: 'error',
      from: { path: '^packages/domain/' },
      to: {
        path: [
          '^apps/',
          '(^|node_modules/)@turnday/(api|web)($|/)',
          '(^|node_modules/)(@prisma|@nestjs)/',
          '(^|node_modules/)(prisma|react|react-dom)($|/)',
        ],
      },
    },
    {
      name: 'domain-no-node-builtins',
      comment: 'packages/domain must not use Node built-ins (fs, http, path, node:*, …).',
      severity: 'error',
      from: { path: '^packages/domain/' },
      to: { dependencyTypes: ['core'] },
    },
    // Domain folders depend one way (ADR 0005): time ← tasks, staff ← plan ← assign.
    {
      name: 'domain-time-is-bottom',
      comment: 'src/time/ is the lowest step: it imports no other domain folder (ADR 0005).',
      severity: 'error',
      from: { path: '^packages/domain/src/time/' },
      to: { path: '^packages/domain/src/(tasks|staff|plan|assign)/' },
    },
    {
      name: 'domain-tasks-staff-not-up',
      comment: 'src/tasks/ and src/staff/ must not import plan/ or assign/ (ADR 0005).',
      severity: 'error',
      from: { path: '^packages/domain/src/(tasks|staff)/' },
      to: { path: '^packages/domain/src/(plan|assign)/' },
    },
    {
      name: 'domain-tasks-staff-siblings',
      comment: 'src/tasks/ and src/staff/ are siblings and never import each other (ADR 0005).',
      severity: 'error',
      from: { path: '^packages/domain/src/(tasks|staff)/' },
      to: { path: '^packages/domain/src/(tasks|staff)/', pathNot: '^packages/domain/src/$1/' },
    },
    {
      name: 'domain-plan-not-to-assign',
      comment: 'src/plan/ must not import assign/: days are planned before people (ADR 0004/0005).',
      severity: 'error',
      from: { path: '^packages/domain/src/plan/' },
      to: { path: '^packages/domain/src/assign/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)dist/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.cjs', '.mjs', '.json'],
    },
  },
};
