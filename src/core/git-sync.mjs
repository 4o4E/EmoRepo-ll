import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { CURRENT_VERSION, hasLegacyPaths, MIGRATION_FILE, parseVersion, readVersion, RECENT_DIRECTORY, USAGE_DIRECTORY, VERSION_FILE } from "./version.mjs";
import { loadRepositorySnapshot } from "./repository.mjs";

export class GitSyncError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "GitSyncError";
    this.details = details;
  }
}
function runGit(root, args, { allowedExitCodes = [0], timeoutMs = 120_000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      "git",
      ["-c", "core.quotepath=false", ...args],
      {
        cwd: root,
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          LANG: "C.UTF-8",
          LC_ALL: "C.UTF-8",
        },
      },
      (error, stdout, stderr) => {
        const exitCode = error?.code ?? 0;
        if (error && !allowedExitCodes.includes(exitCode)) {
          rejectPromise(
            new GitSyncError(`git ${args[0]} failed`, {
              args,
              exitCode,
              stdout,
              stderr,
              message: error.message,
            }),
          );
          return;
        }
        resolvePromise({ exitCode, stdout, stderr });
      },
    );
  });
}

function parseStatusPaths(stdout = "") {
  const fields = stdout.split("\0");
  const paths = [];
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index];
    if (!field) continue;
    const status = field.slice(0, 2);
    const path = field.slice(3);
    if (path) paths.push({ status: status.trim(), path });
    if (status.includes("R") || status.includes("C")) index++;
  }
  return paths;
}

async function countCommits(root, range) {
  const result = await runGit(root, ["rev-list", "--count", range]);
  return Number(result.stdout.trim() || 0);
}

export async function getGitRepositoryStatus(repositoryPath) {
  const root = resolve(repositoryPath || ".");
  if (!existsSync(join(root, ".git"))) {
    return { available: false, root, dirty: false, entries: [], incoming: 0, outgoing: 0, upstream: "" };
  }
  await runGit(root, ["rev-parse", "--is-inside-work-tree"]);
  const status = await runGit(root, ["status", "--porcelain", "-z"]);
  let upstream = "";
  try {
    upstream = (await runGit(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])).stdout.trim();
  } catch {
    // A repository without an upstream is still readable, but automatic synchronization cannot push safely.
  }
  let incoming = 0;
  let outgoing = 0;
  if (upstream) {
    incoming = await countCommits(root, `HEAD..${upstream}`).catch(() => 0);
    outgoing = await countCommits(root, `${upstream}..HEAD`).catch(() => 0);
  }
  const entries = parseStatusPaths(status.stdout);
  return { available: true, root, dirty: entries.length > 0, entries, incoming, outgoing, upstream };
}

async function commitChanges(root, message) {
  await runGit(root, ["add", "-A"]);
  const staged = await runGit(root, ["diff", "--cached", "--quiet"], { allowedExitCodes: [0, 1] });
  if (staged.exitCode === 0) return false;
  await runGit(root, ["commit", "-m", message]);
  return true;
}

export async function syncGitRepository(repositoryPath, options = {}) {
  const root = resolve(repositoryPath || ".");
  const commitMessage = String(options.commitMessage || "Update local emoticons").trim();
  if (!commitMessage) throw new GitSyncError("git commit message must not be empty");
  if (!existsSync(join(root, ".git"))) throw new GitSyncError("EmoRepo path is not a Git working tree", { root });

  readVersion(root);
  const upstream = (await runGit(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])).stdout.trim();
  if (!upstream) throw new GitSyncError("Git upstream is not configured", { root });
  await runGit(root, ["fetch", "--prune"]);
  const incomingBeforeRebase = await countCommits(root, `HEAD..${upstream}`);
  if (incomingBeforeRebase && (await runGit(root, ["ls-tree", "--name-only", upstream, "--", VERSION_FILE])).stdout) {
    parseVersion((await runGit(root, ["show", `${upstream}:${VERSION_FILE}`])).stdout);
  }
  const version = readVersion(root);
  if (options.deferUsage && version === CURRENT_VERSION && !hasLegacyPaths(root)) {
    const changes = parseStatusPaths((await runGit(root, ["status", "--porcelain", "-z", "-uall"])).stdout);
    if (changes.length && changes.every(({ path }) => path.startsWith(`${RECENT_DIRECTORY}/`) || path.startsWith(`${USAGE_DIRECTORY}/`))) {
      return { success: true, deferred: true, incomingBeforeRebase, status: await getGitRepositoryStatus(root) };
    }
  }
  // Never stage a journal from an interrupted conversion. Otherwise migrate after the remote is applied.
  if (existsSync(join(root, MIGRATION_FILE)) || (!incomingBeforeRebase && (version < CURRENT_VERSION || hasLegacyPaths(root)))) {
    loadRepositorySnapshot(root, { migrate: true });
  }
  let committed = await commitChanges(root, commitMessage);
  let rebased = false;
  if (incomingBeforeRebase > 0) {
    try {
      await runGit(root, ["rebase", upstream]);
      rebased = true;
    } catch (error) {
      const conflicts = parseStatusPaths((await runGit(root, ["status", "--porcelain", "-z"])).stdout)
        .filter((entry) => entry.status.includes("U") || entry.status === "AA" || entry.status === "DD");
      await runGit(root, ["rebase", "--abort"]).catch(() => null);
      throw new GitSyncError("Git rebase has conflicts; automatic merge is not implemented yet", {
        upstream,
        conflicts,
        cause: error.details || error.message,
        rebaseAborted: true,
      });
    }
  }
  readVersion(root);
  if (rebased && loadRepositorySnapshot(root, { migrate: true }).migrated) {
    committed = await commitChanges(root, commitMessage) || committed;
  }
  await runGit(root, ["push"]);
  const status = await getGitRepositoryStatus(root);
  return {
    success: true,
    committed,
    rebased,
    pushed: true,
    incomingBeforeRebase,
    status,
  };
}

export { parseStatusPaths };
