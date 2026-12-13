import { build } from 'esbuild';
import { parse } from 'acorn';
import globals from 'globals';
import { createRequire } from 'node:module';
import * as path from 'node:path/posix';
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping';

const require = createRequire(import.meta.url);
const eslintScope = require('eslint-scope') as {
  analyze(ast: unknown, options: Record<string, unknown>): {
    scopes: Array<{
      type: string;
      through: Array<{ identifier: { name: string; loc?: SourceLocation } }>;
    }>;
  };
};

export const DEFAULT_ENTRY = 'tick.mjs';
const BODY_LINE_OFFSET = 2;

export interface FilmSourceFile {
  path: string;
  source: string;
}

export interface FilmDiagnostic {
  code: string;
  message: string;
  severity: 'error' | 'warning';
  file?: string;
  line?: number;
  column?: number;
}

export interface CompileFilmOptions {
  entry?: string;
  /** Additional identifiers injected by an upper-layer kit, e.g. TT or FONTS. */
  hostGlobals?: readonly string[];
  /** Declared resources used to validate literal api.img/data/video names. */
  resources?: readonly { type: string; name: string; src?: string }[];
  sourcemap?: boolean;
}

export interface CompileFilmResult {
  ok: boolean;
  code: string;
  /** Source-map JSON when sourcemap is enabled. */
  sourceMap?: string;
  diagnostics: FilmDiagnostic[];
}

interface SourceLocation {
  start: { line: number; column: number };
}

interface AstNode {
  type: string;
  start?: number;
  end?: number;
  loc?: SourceLocation;
  [key: string]: unknown;
}

/**
 * Compiles ordinary ESM source files into one film factory body. Files are a
 * source-authoring concern only: the runtime still receives one `code` string.
 */
export async function compileFilm(files: readonly FilmSourceFile[], options: CompileFilmOptions = {}): Promise<CompileFilmResult> {
  const entry = normalizeId(options.entry ?? DEFAULT_ENTRY);
  const byPath = new Map<string, string>();
  const diagnostics: FilmDiagnostic[] = [];

  for (const file of files) {
    let id: string;
    try {
      id = normalizeId(file.path);
    } catch (error) {
      diagnostics.push({ code: 'FILM_FILE_PATH', message: errorMessage(error), severity: 'error', file: file.path });
      continue;
    }
    if (byPath.has(id)) {
      diagnostics.push({ code: 'FILM_DUP_FILE', message: `Duplicate source file: ${id}`, severity: 'error', file: id });
      continue;
    }
    byPath.set(id, file.source);
  }
  if (!byPath.has(entry)) {
    diagnostics.push({ code: 'FILM_NO_ENTRY', message: `Missing entry ${entry}`, severity: 'error', file: entry });
  }

  for (const [file, source] of byPath) {
    diagnostics.push(...scanSource(file, source, options));
  }

  if (!entryExportsTick(byPath.get(entry) ?? '')) {
    diagnostics.push({
      code: 'FILM_NO_TICK_EXPORT',
      message: `${entry} must export function tick(frame)`,
      severity: 'error',
      file: entry,
    });
  }

  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return { ok: false, code: '', diagnostics };
  }

  try {
    const result = await build({
      absWorkingDir: process.cwd(),
      entryPoints: [entry],
      outfile: 'ticktoon-film.js',
      bundle: true,
      write: false,
      format: 'iife',
      globalName: '__ticktoonFilm',
      platform: 'browser',
      target: 'es2022',
      sourcemap: options.sourcemap === false ? false : 'external',
      sourcesContent: true,
      legalComments: 'none',
      logLevel: 'silent',
      footer: { js: 'var tick = __ticktoonFilm.tick;' },
      plugins: [{
        name: 'ticktoon-virtual-film',
        setup(build) {
          build.onResolve({ filter: /.*/ }, (args) => {
            if (args.importer === '') {
              // esbuild resolves an entry that exists on disk relative to
              // absWorkingDir and reports './film.mjs', so compare normalized ids
              // rather than the raw string.
              if (sameEntry(args.path, entry)) return { path: entry, namespace: 'ticktoon-film' };
              return { errors: [{ text: `Unknown film entry: ${args.path}` }] };
            }
            if (!args.path.startsWith('.')) {
              return { errors: [{ text: `External npm imports are not allowed: ${args.path}` }] };
            }
            const resolved = resolveRelative(args.path, args.importer, byPath);
            if (!resolved) {
              return { errors: [{ text: `Unable to resolve "${args.path}" from ${args.importer}` }] };
            }
            return { path: resolved, namespace: 'ticktoon-film' };
          });
          build.onLoad({ filter: /.*/, namespace: 'ticktoon-film' }, (args) => {
            const source = byPath.get(args.path);
            if (source === undefined) return { errors: [{ text: `Unknown film file: ${args.path}` }] };
            return { contents: source, loader: 'js' };
          });
        },
      }],
    });

    const js = result.outputFiles.find((file) => file.path.endsWith('.js'));
    const map = result.outputFiles.find((file) => file.path.endsWith('.map'));
    if (!js) throw new Error('esbuild produced no JavaScript output');
    return {
      ok: true,
      code: js.text,
      ...(map ? { sourceMap: normalizeSourceMap(map.text) } : {}),
      diagnostics,
    };
  } catch (error) {
    diagnostics.push(...esbuildDiagnostics(error));
    return { ok: false, code: '', diagnostics };
  }
}

/** Maps a new Function stack frame back to the original source file and line. */
export function locateFilmError(sourceMap: string | object, error: unknown): { file: string; line: number | null; column: number | null } | null {
  const trace = new TraceMap(sourceMap as any);
  let current: unknown = error;
  for (let depth = 0; current && depth < 8; depth += 1) {
    const stack = current instanceof Error ? current.stack : '';
    for (const match of String(stack ?? '').matchAll(/<anonymous>:(\d+):(\d+)/g)) {
      const reportedLine = Number(match[1]);
      const reportedColumn = Number(match[2]);
      const original = originalPositionFor(trace, {
        line: reportedLine - BODY_LINE_OFFSET,
        column: Math.max(0, reportedColumn - 1),
      });
      if (original.source) {
        return {
          file: original.source,
          line: original.line ?? null,
          column: original.column === null ? null : original.column + 1,
        };
      }
    }
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

function scanSource(file: string, source: string, options: CompileFilmOptions): FilmDiagnostic[] {
  const diagnostics: FilmDiagnostic[] = [];
  let ast: AstNode;
  try {
    ast = parse(source, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      locations: true,
      ranges: true,
    }) as unknown as AstNode;
  } catch (error) {
    const location = (error as { loc?: SourceLocation }).loc?.start;
    diagnostics.push({
      code: 'FILM_SYNTAX_ERROR',
      message: errorMessage(error),
      severity: 'error',
      file,
      ...(location ? { line: location.line, column: location.column + 1 } : {}),
    });
    return diagnostics;
  }

  const allowedGlobals = new Set([
    ...Object.keys((globals as any).es2022 ?? {}),
    ...Object.keys((globals as any).browser ?? {}),
    'ctx', 'api', 'audio',
    ...(options.hostGlobals ?? []),
  ]);
  const scopeManager = eslintScope.analyze(ast, {
    ecmaVersion: 2022,
    sourceType: 'module',
    optimistic: false,
  });
  // `through` on nested scopes includes legitimate outer-module bindings;
  // only the global scope's unresolved references are truly undefined.
  const globalScope = scopeManager.scopes.find((scope) => scope.type === 'global')
    ?? scopeManager.scopes[scopeManager.scopes.length - 1];
  for (const reference of globalScope?.through ?? []) {
    const name = reference.identifier.name;
    if (!name || allowedGlobals.has(name)) continue;
    diagnostics.push(atNode('FILM_UNDEFINED_IDENTIFIER', `Unknown identifier "${name}"`, reference.identifier, file));
  }

  const resources = new Map((options.resources ?? []).map((resource) => [`${resource.type}:${resource.name}`, resource]));
  walk(ast, (node, functionDepth) => {
    if (node.type === 'VariableDeclaration' && node.kind !== 'const' && functionDepth === 0) {
      diagnostics.push(atNode(
        'FILM_MUTABLE_MODULE_STATE',
        'Top-level film state must be const; use per-frame locals for changing values',
        node,
        file,
      ));
    }

    const forbidden = forbiddenApi(node);
    if (forbidden) diagnostics.push(atNode('FILM_FORBIDDEN_API', `${forbidden} breaks deterministic frame rendering`, node, file));

    if (functionDepth === 0 && isFrameScopedApi(node)) {
      diagnostics.push(atNode(
        'FILM_FRAME_API_IN_MODULE_SCOPE',
        'frame/t/rng/img/data/video and audio.sfx are only available while tick(frame) is running',
        node,
        file,
      ));
    }

    const resource = literalResourceCall(node);
    if (resource) {
      const [type, name] = resource;
      if (!resources.has(`${type}:${name}`)) {
        const method = type === 'image' ? 'img' : type;
        diagnostics.push(atNode(
          'FILM_RESOURCE_MISSING',
          `api.${method}("${name}") has no matching declared ${type} resource`,
          node,
          file,
        ));
      }
    }
  });

  return diagnostics;
}

function walk(node: AstNode, visit: (node: AstNode, functionDepth: number) => void, functionDepth = 0): void {
  if (!node || typeof node.type !== 'string') return;
  visit(node, functionDepth);
  const nextDepth = isFunction(node) ? functionDepth + 1 : functionDepth;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'range' || key === 'start' || key === 'end') continue;
    if (Array.isArray(value)) {
      for (const child of value) if (isNode(child)) walk(child, visit, nextDepth);
    } else if (isNode(value)) {
      walk(value, visit, nextDepth);
    }
  }
}

function isNode(value: unknown): value is AstNode {
  return Boolean(value && typeof value === 'object' && typeof (value as AstNode).type === 'string');
}

function isFunction(node: AstNode): boolean {
  return node.type === 'FunctionDeclaration'
    || node.type === 'FunctionExpression'
    || node.type === 'ArrowFunctionExpression';
}

function forbiddenApi(node: AstNode): string | null {
  if (node.type === 'ImportExpression') return 'import()';
  if (node.type === 'NewExpression' && calleeName(node.callee) === 'Function') return 'new Function';
  if (node.type === 'NewExpression' && calleeName(node.callee) === 'Date') return 'new Date';
  if (node.type !== 'CallExpression' && node.type !== 'MemberExpression') return null;

  const name = memberPath(node);
  const forbidden = new Map([
    ['Math.random', 'Math.random'],
    ['Date.now', 'Date.now'],
    ['performance.now', 'performance.now'],
    ['fetch', 'fetch'],
    ['window.fetch', 'window.fetch'],
    ['document.fetch', 'document.fetch'],
    ['eval', 'eval'],
    ['require', 'require'],
    ['setTimeout', 'setTimeout'],
    ['setInterval', 'setInterval'],
    ['document.', 'document'],
    ['window.', 'window'],
    ['localStorage.', 'localStorage'],
    ['XMLHttpRequest.', 'XMLHttpRequest'],
    ['WebSocket.', 'WebSocket'],
  ]);
  for (const [prefix, label] of forbidden) {
    if (prefix.endsWith('.')) {
      if (name.startsWith(prefix)) return label;
    } else if (name === prefix) {
      return label;
    }
  }
  return null;
}

function isFrameScopedApi(node: AstNode): boolean {
  if (node.type !== 'MemberExpression') {
    if (node.type === 'CallExpression') return isFrameScopedApi(node.callee as AstNode);
    return false;
  }
  const name = memberPath(node);
  return /^api\.(frame|t|rng|img|data|video)$/.test(name) || name === 'audio.sfx';
}

function literalResourceCall(node: AstNode): [string, string] | null {
  if (node.type !== 'CallExpression') return null;
  const callee = node.callee as AstNode | undefined;
  const name = callee ? memberPath(callee) : '';
  const match = /^api\.(img|data|video)$/.exec(name);
  if (!match) return null;
  const first = (node.arguments as AstNode[] | undefined)?.[0];
  if (!first || first.type !== 'Literal' || typeof first.value !== 'string') return null;
  // `api.img` reads an `image` resource; the method name is an authoring detail,
  // while the declared type is what the runtime looks up.
  return [match[1] === 'img' ? 'image' : match[1]!, first.value];
}

function memberPath(node: AstNode | undefined): string {
  if (!node) return '';
  if (node.type === 'Identifier') return String(node.name ?? '');
  if (node.type === 'Literal') return String(node.value ?? '');
  if (node.type === 'MemberExpression') {
    const object = memberPath(node.object as AstNode);
    const property = node.computed
      ? `[${memberPath(node.property as AstNode)}]`
      : memberPath(node.property as AstNode);
    return property.startsWith('[') ? `${object}${property}` : `${object}.${property}`;
  }
  return '';
}

function calleeName(node: unknown): string {
  return memberPath(node as AstNode);
}

function atNode(code: string, message: string, node: AstNode | { loc?: SourceLocation }, file: string): FilmDiagnostic {
  const location = node.loc?.start;
  return {
    code,
    message,
    severity: 'error',
    file,
    ...(location ? { line: location.line, column: location.column + 1 } : {}),
  };
}

function entryExportsTick(source: string): boolean {
  if (!source.trim()) return false;
  try {
    const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }) as unknown as AstNode;
    for (const child of ast.body as AstNode[]) {
      if (child.type === 'ExportNamedDeclaration') {
        const declaration = child.declaration as AstNode | undefined;
        if (declaration?.type === 'FunctionDeclaration' && (declaration.id as AstNode | undefined)?.name === 'tick') return true;
        for (const specifier of (child.specifiers as AstNode[] | undefined) ?? []) {
          const exported = specifier.exported as AstNode | undefined;
          if (exported?.name === 'tick' || exported?.value === 'tick') return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

function resolveRelative(specifier: string, importer: string, files: Map<string, string>): string | null {
  const base = path.dirname(importer);
  const candidate = normalizeId(path.join(base, specifier));
  const variants = [candidate, `${candidate}.mjs`, `${candidate}.js`, path.join(candidate, 'index.mjs'), path.join(candidate, 'index.js')];
  return variants.find((variant) => files.has(variant)) ?? null;
}

function sameEntry(candidate: string, entry: string): boolean {
  try {
    return normalizeId(candidate) === entry;
  } catch {
    return false;
  }
}

function normalizeId(id: string): string {
  const normalized = path.normalize(String(id).replace(/\\/g, '/')).replace(/^\.\//, '');
  if (normalized.startsWith('../') || normalized === '..' || normalized.startsWith('/')) {
    throw new Error(`Source path must stay inside the film directory: ${id}`);
  }
  return normalized;
}

function esbuildDiagnostics(error: unknown): FilmDiagnostic[] {
  const failures = (error as { errors?: Array<{ text: string; location?: { file: string; line: number; column: number } }> }).errors;
  if (!Array.isArray(failures)) {
    return [{ code: 'FILM_BUNDLE_FAILED', message: errorMessage(error), severity: 'error' }];
  }
  return failures.map((failure) => ({
    code: 'FILM_BUNDLE_FAILED',
    message: failure.text,
    severity: 'error',
    ...(failure.location ? {
      file: failure.location.file,
      line: failure.location.line,
      column: failure.location.column + 1,
    } : {}),
  }));
}

function normalizeSourceMap(text: string): string {
  const map = JSON.parse(text) as { sources?: string[] };
  if (Array.isArray(map.sources)) {
    map.sources = map.sources.map((source) => source.replace(/^ticktoon-film:/, ''));
  }
  return JSON.stringify(map);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
