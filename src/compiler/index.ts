import { build, stop, transformSync } from 'esbuild';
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

export const DEFAULT_ENTRY = 'film.ts';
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
  /**
   * What to write instead, in the shape an author can paste.
   *
   * Callers surface this on its own line under the message: a rule an author
   * cannot act on is only half a diagnostic, and guessing the fix costs a full
   * capture round trip.
   */
  fix?: string;
}

const AUTHOR_SOURCE_EXTENSION = '.ts';

/** Type declarations describe the project but never contribute runtime code. */
function isDeclarationFile(file: string): boolean {
  return file.toLowerCase().endsWith('.d.ts');
}

/** Film sources are TypeScript only; the runtime still receives JavaScript. */
function isAuthorSource(file: string): boolean {
  return file.toLowerCase().endsWith(AUTHOR_SOURCE_EXTENSION) && !isDeclarationFile(file);
}

export interface CompileFilmOptions {
  entry?: string;
  /** Additional identifiers injected by an upper-layer kit, e.g. TT or FONTS. */
  hostGlobals?: readonly string[];
  /** Declared resources used to validate literal api.image/data/video names. */
  resources?: readonly { type: string; name: string; src?: string }[];
  /** Project asset paths (`assets/...`) used to validate literal api.model sources. */
  assets?: readonly string[];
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
 * Compiles TypeScript film sources into one film factory body. Sources are an
 * authoring concern only: the runtime still receives one JavaScript `code`
 * string. Type declarations (`*.d.ts`) are ignored rather than bundled.
 */
export function compileFilm(files: readonly FilmSourceFile[], options: CompileFilmOptions = {}): Promise<CompileFilmResult> {
  return serialized(() => compileFilmOnce(files, options));
}

/**
 * One compile at a time. The Studio compiles from several places at once (the
 * page loading, a project switch, `reload`, `shot`), and overlapping calls
 * fight over the same esbuild process: the losers report "The service is no
 * longer running" even though the sources are fine.
 */
let compileQueue: Promise<unknown> = Promise.resolve();

function serialized<T>(run: () => Promise<T>): Promise<T> {
  const next = compileQueue.then(run, run);
  compileQueue = next.then(() => undefined, () => undefined);
  return next;
}

async function compileFilmOnce(files: readonly FilmSourceFile[], options: CompileFilmOptions = {}): Promise<CompileFilmResult> {
  const entry = normalizeId(options.entry ?? DEFAULT_ENTRY);
  const byPath = new Map<string, string>();
  const diagnostics: FilmDiagnostic[] = [];
  const entryIsSource = isAuthorSource(entry);

  if (!entryIsSource) {
    diagnostics.push({
      code: 'FILM_ENTRY_NOT_TS',
      message: `Entry ${entry} must be a TypeScript source file`,
      severity: 'error',
      file: entry,
      fix: 'Rename the entry to film.ts (or another .ts file), then set "entry" in ticktoon.json to that name.',
    });
  }

  for (const file of files) {
    let id: string;
    try {
      id = normalizeId(file.path);
    } catch (error) {
      diagnostics.push({
        code: 'FILM_FILE_PATH',
        message: errorMessage(error),
        severity: 'error',
        file: file.path,
        fix: 'Source paths must be relative POSIX paths inside the project, e.g. "lib/shapes.ts".',
      });
      continue;
    }
    if (isDeclarationFile(id)) continue;
    if (id !== entry && !isAuthorSource(id)) {
      diagnostics.push({
        code: 'FILM_SOURCE_EXTENSION',
        message: `Film sources must be TypeScript: ${id}`,
        severity: 'error',
        file: id,
        fix: 'Rename it to .ts (for example film.js -> film.ts) and update every import that names it.',
      });
      continue;
    }
    if (byPath.has(id)) {
      diagnostics.push({
        code: 'FILM_DUP_FILE',
        message: `Duplicate source file: ${id}`,
        severity: 'error',
        file: id,
        fix: 'Two files resolve to the same path; rename one of them.',
      });
      continue;
    }
    byPath.set(id, file.source);
  }
  if (entryIsSource && !byPath.has(entry)) {
    diagnostics.push({
      code: 'FILM_NO_ENTRY',
      message: `Missing entry ${entry}`,
      severity: 'error',
      file: entry,
      fix: 'Run `npx ticktoon init`, or set "entry" in ticktoon.json to a file that exists.',
    });
  }

  for (const [file, source] of byPath) {
    diagnostics.push(...scanSource(file, source, options));
  }

  if (entryIsSource && byPath.has(entry) && !entryExportsTick(byPath.get(entry) ?? '', entry)) {
    diagnostics.push({
      code: 'FILM_NO_TICK_EXPORT',
      message: `${entry} must export function tick(frame)`,
      severity: 'error',
      file: entry,
      fix: 'export function tick(frame: number) {\n  ctx.fillRect(0, 0, api.W, api.H);\n}',
    });
  }

  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return { ok: false, code: '', diagnostics };
  }

  try {
    const result = await withEsbuildService(() => build({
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
              // esbuild resolves the entry relative to absWorkingDir and may
              // report it with a './' prefix; compare normalized ids.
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
            // Every author source is TypeScript, so esbuild always erases types.
            return { contents: source, loader: 'ts' };
          });
        },
      }],
    }));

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

interface StrippedSource {
  code: string;
  map: TraceMap | null;
  error?: { message: string; line?: number; column?: number };
  /** The esbuild process failed, so the file itself was never checked. */
  toolchain?: boolean;
}

/**
 * The esbuild child process can be killed from outside (the OS, antivirus, a
 * temp cleanup). The JS API keeps the dead channel, so every later call fails
 * with the same message and a long-lived Studio stays broken until restart.
 * `stop()` drops that channel; the retry then spawns a fresh service.
 */
const SERVICE_FAILURE = /service (?:was stopped|is no longer running)/i;

function isServiceFailure(error: unknown): boolean {
  const failures = (error as { errors?: unknown }).errors;
  if (Array.isArray(failures) && failures.length > 0) return false;
  return SERVICE_FAILURE.test(errorMessage(error));
}

async function withEsbuildService<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isServiceFailure(error)) throw error;
    await stop().catch(() => undefined);
    return await run();
  }
}

/**
 * Erases TypeScript annotations ahead of the QA pass, which parses with acorn.
 *
 * Authoring in TypeScript is worth the extra step: a `ticktoon/film` type error
 * lands while the file is being written, whereas a JavaScript mistake only
 * surfaces after a capture round trip. Annotations are not free for analysis
 * though — acorn rejects them — so every source is downlevelled here and a
 * source map carries each diagnostic back to the authored line.
 */
function stripTypes(file: string, source: string): StrippedSource {
  const options = {
    loader: 'ts' as const,
    format: 'esm' as const,
    target: 'es2022' as const,
    sourcefile: file,
    sourcemap: true,
    logLevel: 'silent' as const,
  };
  for (let attempt = 0; ; attempt += 1) {
    try {
      const result = transformSync(source, options);
      return { code: result.code, map: result.map ? new TraceMap(result.map) : null };
    } catch (error) {
      // A dead service says nothing about the file: try once more in a fresh
      // process before blaming the author's syntax.
      if (attempt === 0 && isServiceFailure(error)) continue;
      if (isServiceFailure(error)) {
        return {
          code: '',
          map: null,
          toolchain: true,
          error: { message: `esbuild 不可用：${errorMessage(error)}` },
        };
      }
      const first = (error as { errors?: Array<{ text: string; location?: { line: number; column: number } }> }).errors?.[0];
      return {
        code: '',
        map: null,
        error: {
          message: first?.text ?? errorMessage(error),
          ...(first?.location ? { line: first.location.line, column: first.location.column + 1 } : {}),
        },
      };
    }
  }
}

/** The replacement for a banned call, phrased as something the author can paste. */
function forbiddenFix(label: string): string {
  const fixes: Record<string, string> = {
    'Math.random': 'Use api.random() — a deterministic Math.random: no arguments, a new value each call, replayable per frame.',
    'Date.now': 'Read time from api.t (seconds) or api.frame instead of the wall clock.',
    'performance.now': 'Read time from api.t (seconds) or api.frame instead of the wall clock.',
    fetch: "Declare the file in ticktoon.json, then read it with api.image('name') or api.data('name').",
    'window.fetch': "Declare the file in ticktoon.json, then read it with api.image('name') or api.data('name').",
    'document.fetch': "Declare the file in ticktoon.json, then read it with api.image('name') or api.data('name').",
    eval: 'Remove it: film code is analysed before it runs, so it must be statically readable.',
    require: "Use a relative module instead: import { helper } from './helper.ts'",
    setTimeout: 'Compute the value from api.t on the frame where it applies.',
    setInterval: 'Compute the value from api.t on the frame where it applies.',
    document: 'Film code paints into ctx; the DOM is not part of a frame.',
    window: 'Film code paints into ctx; the DOM is not part of a frame.',
    localStorage: 'Put film-wide values in module-scope consts; they live for the whole run.',
    XMLHttpRequest: "Declare the file in ticktoon.json, then read it with api.data('name').",
    WebSocket: 'A frame cannot reach the network; declare an asset instead.',
  };
  return fixes[label] ?? 'Derive this from frame alone: no clock, no randomness, no I/O.';
}

/** The literal source of a static import/export, when it has one. */
function importSourceLiteral(node: AstNode): AstNode | null {
  if (node.type !== 'ImportDeclaration' && node.type !== 'ExportAllDeclaration' && node.type !== 'ExportNamedDeclaration') {
    return null;
  }
  const source = node.source as AstNode | undefined;
  if (!source || source.type !== 'Literal' || typeof source.value !== 'string') return null;
  return source;
}

function scanSource(file: string, source: string, options: CompileFilmOptions): FilmDiagnostic[] {
  const diagnostics: FilmDiagnostic[] = [];
  const stripped = stripTypes(file, source);
  if (stripped.error) {
    diagnostics.push({
      code: stripped.toolchain ? 'FILM_TOOLCHAIN_FAILED' : 'FILM_SYNTAX_ERROR',
      message: stripped.error.message,
      severity: 'error',
      file,
      ...(stripped.error.line !== undefined ? { line: stripped.error.line, column: stripped.error.column } : {}),
      fix: stripped.toolchain
        ? 'The compiler process died before this file was checked. Re-run the command; if it persists, run `npx ticktoon close` and start the workbench again.'
        : 'Annotations are erased with esbuild before the film runs, so fix the syntax above; JSX is not supported.',
    });
    return diagnostics;
  }
  const sourceMap = stripped.map;
  let ast: AstNode;
  try {
    ast = parse(stripped.code, {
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
      fix: 'Annotations are erased with esbuild before the film runs, so fix the syntax above; JSX is not supported.',
    });
    return diagnostics;
  }

  /** Same as atNode, but pulls the position back through the type-erasure map. */
  const at = (code: string, message: string, node: AstNode | { loc?: SourceLocation }, fix?: string): FilmDiagnostic => {
    const diagnostic = atNode(code, message, node, file, fix);
    if (sourceMap && diagnostic.line !== undefined) {
      const original = originalPositionFor(sourceMap, {
        line: diagnostic.line,
        column: Math.max(0, (diagnostic.column ?? 1) - 1),
      });
      if (original.line !== null && original.column !== null) {
        diagnostic.line = original.line;
        diagnostic.column = original.column + 1;
      }
    }
    return diagnostic;
  };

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
    diagnostics.push(at(
      'FILM_UNDEFINED_IDENTIFIER',
      `Unknown identifier "${name}"`,
      reference.identifier,
      "Only ctx, api, audio and this file's own declarations are in scope; move shared helpers into a local module and import it.",
    ));
  }

  const resources = new Map((options.resources ?? []).map((resource) => [`${resource.type}:${resource.name}`, resource]));
  const assets = options.assets ? new Set(options.assets) : null;
  walk(ast, (node, functionDepth) => {
    const importSource = importSourceLiteral(node);
    if (importSource && typeof importSource.value === 'string') {
      const specifier = importSource.value;
      if (/\.(mts|mjs|cjs|js)$/i.test(specifier)) {
        diagnostics.push(at(
          'FILM_SOURCE_EXTENSION',
          `Local imports must use TypeScript: "${specifier}"`,
          importSource,
          `Change it to "${specifier.replace(/\.(mts|mjs|cjs|js)$/i, '.ts')}" or drop the extension.`,
        ));
      }
    }

    if (node.type === 'VariableDeclaration' && node.kind !== 'const' && functionDepth === 0) {
      diagnostics.push(at(
        'FILM_MUTABLE_MODULE_STATE',
        'Top-level film state must be const; use per-frame locals for changing values',
        node,
        'Change it to const and compute the changing value inside tick(frame) from api.t, so no frame inherits another frame\'s state.',
      ));
    }

    const forbidden = forbiddenApi(node);
    if (forbidden) {
      diagnostics.push(at(
        'FILM_FORBIDDEN_API',
        `${forbidden} breaks deterministic frame rendering`,
        node,
        forbiddenFix(forbidden),
      ));
    }

    if (node.type === 'MemberExpression' && memberPath(node) === 'api.rng') {
      diagnostics.push(at(
        'FILM_REMOVED_API',
        'api.rng(id) was removed in 3.0',
        node,
        'Use api.random() — no arguments, returns [0, 1) each call, replayable per frame. Drop the old id and the trailing ().',
      ));
    }

    if (node.type === 'CallExpression'
      && memberPath(node.callee as AstNode) === 'api.random'
      && (node.arguments as AstNode[]).length > 0) {
      diagnostics.push(at(
        'FILM_RANDOM_ARGS',
        'api.random() takes no arguments',
        node,
        'Call api.random() with no arguments. The nth call in a frame is the value; ids and indexes are not supported.',
      ));
    }

    if (functionDepth === 0 && isFrameScopedApi(node)) {
      diagnostics.push(at(
        'FILM_FRAME_API_IN_MODULE_SCOPE',
        'frame/t/random/image/data/video/model and audio.sfx are only available while tick(frame) is running',
        node,
        'Move this call inside tick(frame): module scope runs once before any frame exists, so these values have nothing to read.',
      ));
    }

    const resource = literalResourceCall(node);
    if (resource) {
      const [type, name] = resource;
      if (!resources.has(`${type}:${name}`)) {
        diagnostics.push(at(
          'FILM_RESOURCE_MISSING',
          `api.${type}("${name}") has no matching declared ${type} resource`,
          node,
          `Add it to ticktoon.json:\n  "resources": [{ "type": "${type}", "name": "${name}", "src": "assets/${name}" }]`,
        ));
      }
    }

    const modelSrc = literalModelCall(node);
    if (modelSrc && assets) {
      const source = String(modelSrc.value);
      if (!/^[a-z][a-z0-9+.-]*:/i.test(source)) {
        if (!source.replace(/^\.?\//, '').startsWith('assets/')) {
          diagnostics.push(at(
            'FILM_MODEL_MISSING',
            `api.model("${source}") must use an assets/ path`,
            modelSrc,
            `Move it into the project: api.model('assets/${path.basename(source)}')`,
          ));
        } else {
          const normalized = source.replace(/^\.?\//, '').replace(/\\/g, '/');
          if (!assets.has(normalized)) {
            diagnostics.push(at(
              'FILM_MODEL_MISSING',
              `api.model("${source}") has no matching project asset`,
              modelSrc,
              `Put the model at ${normalized}, or change api.model("${source}") to an existing assets/ file`,
            ));
          }
        }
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
  return /^api\.(frame|t|random|image|data|video|model)$/.test(name) || name === 'audio.sfx';
}

function literalResourceCall(node: AstNode): [string, string] | null {
  if (node.type !== 'CallExpression') return null;
  const callee = node.callee as AstNode | undefined;
  const name = callee ? memberPath(callee) : '';
  const match = /^api\.(image|data|video)$/.exec(name);
  if (!match) return null;
  const first = (node.arguments as AstNode[] | undefined)?.[0];
  if (!first || first.type !== 'Literal' || typeof first.value !== 'string') return null;
  return [match[1]!, first.value];
}

function literalModelCall(node: AstNode): AstNode | null {
  if (node.type !== 'CallExpression') return null;
  const callee = node.callee as AstNode | undefined;
  if (!callee || memberPath(callee) !== 'api.model') return null;
  const first = (node.arguments as AstNode[] | undefined)?.[0];
  if (!first || first.type !== 'Literal' || typeof first.value !== 'string') return null;
  return first;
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

function atNode(code: string, message: string, node: AstNode | { loc?: SourceLocation }, file: string, fix?: string): FilmDiagnostic {
  const location = node.loc?.start;
  return {
    code,
    message,
    severity: 'error',
    file,
    ...(location ? { line: location.line, column: location.column + 1 } : {}),
    ...(fix ? { fix } : {}),
  };
}

function entryExportsTick(source: string, file = DEFAULT_ENTRY): boolean {
  if (!source.trim()) return false;
  const stripped = stripTypes(file, source);
  if (stripped.error) return true; // The syntax diagnostic is the useful one; do not stack a second error.
  try {
    const ast = parse(stripped.code, { ecmaVersion: 'latest', sourceType: 'module' }) as unknown as AstNode;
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
  // Bare specifiers are tried with each extension in turn, so an author can
  // write './scenes/scene1' or './scenes/scene1.ts' and get the same module.
  const variants = [
    candidate,
    `${candidate}.ts`,
    path.join(candidate, 'index.ts'),
  ];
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
    return [{
      code: 'FILM_BUNDLE_FAILED',
      message: errorMessage(error),
      severity: 'error',
      fix: 'Check the import path and the syntax; only relative imports inside the project are allowed.',
    }];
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
    fix: 'Check the import path and the syntax at the reported line; only relative imports inside the project are allowed.',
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
