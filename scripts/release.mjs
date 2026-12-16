#!/usr/bin/env node
/**
 * Publishes with the dist-tag that the version number implies.
 *
 * `latest` must keep pointing at 2.x: a plain `npm install ticktoon` has to
 * stay on the stable engine, because 3.0 is a breaking rewrite. So nothing here
 * moves `latest` unless the version is a final 3.x *and* the caller asked for it
 * with --stable. A 3.x prerelease, and a 3.x final by default, go to `next`,
 * which `npm install ticktoon@next` picks up and `npm install ticktoon` ignores.
 *
 *   npm run release                 # 3.0.0-beta.1 → next
 *   npm run release -- --dry-run    # print and pack, publish nothing
 *   npm run release -- --stable     # 3.0.0 final → latest
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const flags = new Set(process.argv.slice(2));
const { version } = pkg;
const major = Number(version.split('.')[0]);
const prerelease = version.includes('-');

if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`release: version "${version}" is not semver`);
  process.exit(1);
}

const stable = flags.has('--stable');
const dryRun = flags.has('--dry-run');

let tag = 'latest';
if (prerelease) tag = 'next';
else if (major >= 3) tag = stable ? 'latest' : 'next';
else if (stable) {
  console.error(`release: --stable is meaningless for ${version}; 2.x is already the default`);
  process.exit(1);
}

try {
  const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim();
  if (dirty) console.log('release: working tree has uncommitted changes; they will be published');
} catch {
  // Not a git checkout, or git is unavailable; publishing does not depend on it.
}

console.log(`release: ${pkg.name}@${version} -> --tag ${tag}`);
if (tag === 'next' && !prerelease) {
  console.log('release: a final 3.x goes to next by default; pass --stable to make it the default version');
}

execFileSync(`npm publish --tag ${tag}${dryRun ? ' --dry-run' : ''}`, {
  stdio: 'inherit',
  shell: true,
});
