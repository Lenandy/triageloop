import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(scriptDir, '..');
const projectRoot = path.resolve(serverRoot, '..');
const srcRoot = path.join(serverRoot, 'src');
const evalsRoot = path.join(projectRoot, 'evals');

const CORE_MODULES = new Set([
  'contracts',
  'agent',
  'llm',
  'tools',
  'rag',
  'tickets',
  'approvals',
  'runs',
  'runtime',
  'concurrency',
]);

const CORE_FORBIDDEN_SPECIFIERS = [
  { pattern: /^@nestjs(\/|$)/, reason: 'core must not import NestJS' },
  { pattern: /^ai(\/|$)/, reason: 'core must not import the AI SDK' },
  {
    pattern: /^@ai-sdk\//,
    reason: 'core must not import AI SDK provider packages',
  },
  {
    pattern: /^(better-sqlite3|sqlite3|sql\.js)$/,
    reason: 'core must not import database drivers',
  },
  {
    pattern: /^node:sqlite$/,
    reason: 'core must not import the SQLite runtime directly',
  },
  {
    pattern: /^node-llama-cpp(\/|$)/,
    reason: 'core must not import the local inference runtime',
  },
  {
    pattern: /^(express|fastify|koa)$/,
    reason: 'core must not import HTTP frameworks',
  },
  {
    pattern: /^node:(http|https|http2|net|tls)$/,
    reason: 'core must not import HTTP/network modules',
  },
  {
    pattern: /^(http|https|http2)$/,
    reason: 'core must not import HTTP modules',
  },
];

const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.cjs'];

function toPosix(relativePath) {
  return relativePath.split(path.sep).join('/');
}

function collectSourceFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory)) {
    const fullPath = path.join(directory, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
      continue;
    }
    if (!entry.endsWith('.ts') || entry.endsWith('.spec.ts')) {
      continue;
    }
    files.push(fullPath);
  }
  return files.sort();
}

function topModuleFor(relativePath) {
  const posix = toPosix(relativePath);
  const [first] = posix.split('/');
  if (posix.endsWith('.ts') && !posix.includes('/')) {
    return 'app';
  }
  return first;
}

function resolveRelativeImport(fromFile, specifier) {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    ...RESOLVE_EXTENSIONS.map((extension) => `${base}${extension}`),
    ...RESOLVE_EXTENSIONS.map((extension) =>
      path.join(base, `index${extension}`),
    ),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function collectModuleSpecifiers(sourceFile) {
  const specifiers = [];
  const visit = (node) => {
    if (
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node)
    ) {
      if (node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
        specifiers.push(node.moduleSpecifier.text);
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport =
        node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire =
        ts.isIdentifier(node.expression) && node.expression.text === 'require';
      const firstArgument = node.arguments[0];
      if (
        (isDynamicImport || isRequire) &&
        firstArgument &&
        ts.isStringLiteralLike(firstArgument)
      ) {
        specifiers.push(firstArgument.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers;
}

function findCycle(graph) {
  const state = new Map();
  const stack = [];
  const visit = (node) => {
    state.set(node, 'visiting');
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (state.get(next) === 'visiting') {
        const start = stack.indexOf(next);
        return [...stack.slice(start), next];
      }
      if (!state.has(next)) {
        const cycle = visit(next);
        if (cycle) {
          return cycle;
        }
      }
    }
    stack.pop();
    state.set(node, 'done');
    return null;
  };
  for (const node of graph.keys()) {
    if (!state.has(node)) {
      const cycle = visit(node);
      if (cycle) {
        return cycle;
      }
    }
  }
  return null;
}

const files = collectSourceFiles(srcRoot);
const violations = [];
const graph = new Map();
let edgeCount = 0;

for (const file of files) {
  const relativeFile = toPosix(path.relative(srcRoot, file));
  const sourceModule = topModuleFor(relativeFile);
  const isCore = CORE_MODULES.has(sourceModule);
  const isController = relativeFile.endsWith('.controller.ts');
  if (!graph.has(sourceModule)) {
    graph.set(sourceModule, new Set());
  }

  const text = readFileSync(file, 'utf8');
  const sourceFile = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const specifiers = collectModuleSpecifiers(sourceFile);

  for (const specifier of specifiers) {
    const location = `${relativeFile} -> ${specifier}`;

    if (isCore) {
      for (const rule of CORE_FORBIDDEN_SPECIFIERS) {
        if (rule.pattern.test(specifier)) {
          violations.push(`${location}: ${rule.reason}`);
        }
      }
    }

    if (!specifier.startsWith('.')) {
      continue;
    }

    const resolved = resolveRelativeImport(file, specifier);
    if (!resolved) {
      violations.push(`${location}: unresolved relative import`);
      continue;
    }

    const relativeTarget = toPosix(path.relative(projectRoot, resolved));
    if (
      resolved === evalsRoot ||
      resolved.startsWith(`${evalsRoot}${path.sep}`)
    ) {
      violations.push(`${location}: server must not depend on evals/`);
      continue;
    }

    const relativeToSrc = path.relative(srcRoot, resolved);
    if (relativeToSrc.startsWith('..')) {
      violations.push(`${location}: server/src must not import outside server/src`);
      continue;
    }

    const targetModule = topModuleFor(toPosix(relativeToSrc));

    if (
      isCore &&
      (targetModule === 'infra' ||
        targetModule === 'cli' ||
        targetModule === 'app')
    ) {
      violations.push(
        `${location}: core module "${sourceModule}" must not import ${targetModule}`,
      );
    }
    if (isController && targetModule === 'infra') {
      violations.push(
        `${location}: controllers must not import infra directly`,
      );
    }

    if (
      targetModule !== sourceModule &&
      !graph.get(sourceModule).has(targetModule)
    ) {
      graph.get(sourceModule).add(targetModule);
      edgeCount += 1;
    }
  }
}

const cycle = findCycle(graph);
if (cycle) {
  violations.push(`module dependency cycle detected: ${cycle.join(' -> ')}`);
}

if (violations.length > 0) {
  console.error(`Boundary check failed (${violations.length} violation(s)):`);
  for (const violation of violations) {
    console.error(`- ${violation}`);
  }
  process.exit(1);
}

console.log(
  `Boundary check passed: ${files.length} source files, ${graph.size} modules, ${edgeCount} module edges, 0 cycles.`,
);
