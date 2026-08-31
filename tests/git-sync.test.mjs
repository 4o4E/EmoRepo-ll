import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getGitRepositoryStatus, parseStatusPaths, syncGitRepository } from "../src/core/git-sync.mjs";

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
}

function configureAuthor(cwd) {
  git(cwd, ["config", "user.name", "EmoRepo Test"]);
  git(cwd, ["config", "user.email", "emorepo-test@example.invalid"]);
}

test("parses NUL-separated status without breaking spaces and arrows", () => {
  assert.deepEqual(parseStatusPaths(" M pack/a b.png\0?? pack/x -> y.gif\0"), [
    { status: "M", path: "pack/a b.png" },
    { status: "??", path: "pack/x -> y.gif" },
  ]);
});

test("commits local changes, fetches, rebases and pushes through a real bare repository", async () => {
  const root = mkdtempSync(join(tmpdir(), "emorepo-git-"));
  const bare = join(root, "remote.git");
  const first = join(root, "first");
  const second = join(root, "second");
  try {
    git(root, ["init", "--bare", bare]);
    git(root, ["clone", bare, first]);
    configureAuthor(first);
    writeFileSync(join(first, "seed.txt"), "seed\n");
    git(first, ["add", "."]);
    git(first, ["commit", "-m", "seed"]);
    git(first, ["push", "-u", "origin", "HEAD"]);
    git(root, ["clone", bare, second]);
    configureAuthor(second);

    writeFileSync(join(first, "remote.txt"), "remote\n");
    git(first, ["add", "."]);
    git(first, ["commit", "-m", "remote"]);
    git(first, ["push"]);
    writeFileSync(join(second, "local file ok.txt"), "local\n");

    const result = await syncGitRepository(second, { commitMessage: "Update local emoticons" });
    assert.equal(result.committed, true);
    assert.equal(result.rebased, true);
    assert.equal(result.pushed, true);
    assert.equal(readFileSync(join(second, "remote.txt"), "utf8").replaceAll("\r\n", "\n"), "remote\n");
    const status = await getGitRepositoryStatus(second);
    assert.equal(status.dirty, false);
    assert.equal(status.incoming, 0);
    assert.equal(status.outgoing, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
