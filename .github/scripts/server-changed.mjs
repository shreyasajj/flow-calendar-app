// Does the server commit the nightly CI run tested differ from the one the latest release was
// built from? Prints "true" or "false". Used by ci.yml (release-when-server-changed).
//
//   node .github/scripts/server-changed.mjs <server commit> <owner/repo>
//
// Reads the latest release through `gh api` (GH_TOKEN). A release that cannot be read fails with
// a non-zero exit instead of guessing either way.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** The "flow-server: <commit>" line of release notes, or null. */
export function serverOf(body) {
  const m = /^flow-server: ([0-9a-f]{40})\r?$/m.exec(String(body ?? ''));
  return m ? m[1] : null;
}

/**
 * Should a build be cut? `release` is the GitHub API's latest release. True when its notes name
 * another server commit, or none (every release from before the line).
 */
export function serverChanged(release, serverSha) {
  if (!/^[0-9a-f]{40}$/.test(String(serverSha ?? ''))) throw new Error(`Not a commit: ${serverSha}`);
  if (!release || typeof release !== 'object' || typeof release.tag_name !== 'string') {
    throw new Error('Could not read the latest release');
  }
  return serverOf(release.body) !== serverSha;
}

/** Read the latest release of `repo` with gh. */
export function latestRelease(repo, run = execFileSync) {
  const out = run('gh', ['api', `repos/${repo}/releases/latest`], { encoding: 'utf8' });
  try {
    return JSON.parse(out);
  } catch {
    throw new Error('Could not read the latest release');
  }
}

/** The command line: prints the answer, or the reason and exit code 1. */
export function main([serverSha, repo], { read = latestRelease, log = console.log, fail = console.error } = {}) {
  try {
    if (!/^[0-9a-f]{40}$/.test(String(serverSha ?? ''))) throw new Error(`Not a commit: ${serverSha}`);
    log(String(serverChanged(read(repo), serverSha)));
    return 0;
  } catch (e) {
    fail(`::error::${e.message}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
