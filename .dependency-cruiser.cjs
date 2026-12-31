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
          // Adapters depend on the domain, never the other way round (ADR 0001, 0006).
          '^packages/rezlynx-csv/',
          '(^|node_modules/)@turnday/(api|web|rezlynx-csv)($|/)',
          '(^|node_modules/)(@prisma|@nestjs)/',
          '(^|node_modules/)(prisma|react|react-dom)($|/)',
        ],
      },
    },
    {
      name: 'apps-use-domain-entry',
      comment:
        'Apps and adapters reach the domain only through its public entry (@turnday/domain → src/index.ts), never ' +
        'by a path into packages/domain/src (ADR 0005, 0006).',
      severity: 'error',
      from: { path: '^(apps|packages/rezlynx-csv)/' },
      to: { path: '^packages/domain/src/' },
    },
    {
      name: 'web-types-only-from-domain',
      comment:
        'The web page imports only types from the domain: scheduling runs on the server, one source of truth ' +
        '(ADR 0001, 0006).',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: {
        path: ['^packages/domain/', '(^|node_modules/)@turnday/domain($|/)'],
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'adapters-not-to-apps',
      comment:
        'Packages (domain and adapters) never import an app; apps depend on packages (ADR 0005).',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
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
    // src/access/ stands beside the pipeline (ADR 0005). One rule, two directions.
    {
      name: 'domain-access-is-separate',
      comment: 'src/access/ imports no other domain folder (ADR 0005).',
      severity: 'error',
      from: { path: '^packages/domain/src/access/' },
      to: { path: '^packages/domain/src/(time|tasks|staff|plan|assign)/' },
    },
    {
      name: 'domain-access-is-separate',
      comment:
        'No pipeline folder imports src/access/: planning knows nothing of users (ADR 0005).',
      severity: 'error',
      from: { path: '^packages/domain/src/(time|tasks|staff|plan|assign)/' },
      to: { path: '^packages/domain/src/access/' },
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
    // dist/ is a leaf, not excluded: workspace packages resolve to their dist/ through `exports`, and excluding it
    // dropped every app → domain dependency from the graph, so no rule could see them (found in TURN-38).
    doNotFollow: { path: ['node_modules', '(^|/)dist/'] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.cjs', '.mjs', '.json'],
    },
  },
};
