/**
 * The authoring contract, and the one file in a project that carries it.
 *
 * The long contract ships with the engine (`docs/AGENTS.md`), so it always
 * describes the version that is actually installed. A project keeps only a short
 * README that points at it, which means the README is fully derived and
 * identical in every project — no project name, no version stamp.
 *
 * Because it is derived it is calibrated rather than written once: re-running
 * `init` is not part of the upgrade path, but compiling is, so every compile
 * compares the file and rewrites it only when the engine's text changed.
 */
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const PROJECT_README = 'README.md';

/** Scaffolded by an older engine, which copied the long contract into the project. */
const LEGACY_CONTRACT = 'AGENTS.md';
const LEGACY_ARCHIVE = '.ticktoon/AGENTS.legacy.md';

let cached: string | null = null;

/** The short contract shipped with this engine. Identical for every project. */
export function projectReadme(): string {
  cached ??= readFileSync(new URL('../../templates/shared/README.md', import.meta.url), 'utf8');
  return cached;
}

export interface ContractSync {
  /** README.md was created or refreshed. */
  readme: boolean;
  /** Project-relative path the old in-project contract was moved to, if it was. */
  archived: string | null;
}

/**
 * Keeps the project's contract in step with the installed engine.
 *
 * Cheap enough to run on every compile: one small read and a string compare.
 * Callers should not fail a build over it — a read-only project folder must
 * still compile.
 */
export async function syncProjectContract(dir: string): Promise<ContractSync> {
  const archived = await retireLegacyContract(dir);
  return { readme: await syncReadme(dir), archived };
}

async function syncReadme(dir: string): Promise<boolean> {
  const file = path.join(dir, PROJECT_README);
  const desired = projectReadme();
  try {
    if ((await readFile(file, 'utf8')) === desired) return false;
  } catch {
    // Not there yet: fall through and write it.
  }
  await writeFile(file, desired, 'utf8');
  return true;
}

/**
 * Moves a copy of the long contract out of the project root.
 *
 * Older engines wrote `AGENTS.md` into the project, where it froze at whatever
 * version scaffolded it and kept being auto-loaded by editors. It is no longer
 * part of the project, so it is archived instead of deleted: if someone had
 * edited it, the text is still in `.ticktoon/`.
 */
async function retireLegacyContract(dir: string): Promise<string | null> {
  const file = path.join(dir, LEGACY_CONTRACT);
  if (!(await exists(file))) return null;
  const target = path.join(dir, LEGACY_ARCHIVE);
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await rename(file, target);
    return LEGACY_ARCHIVE;
  } catch {
    // An archive from an earlier run is already there. Leave the project as it
    // is rather than deleting anything; the README still routes readers to the
    // engine's copy, so a leftover file is noise, not a hazard.
    return null;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
