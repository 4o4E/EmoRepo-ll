import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    writeFileSync(join(first, "version.json"), '{"version":2}\n');
    mkdirSync(join(first, "p"));
    writeFileSync(join(first, "p", "index.jsonl"), '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":1}\n');
    writeFileSync(join(first, "p", "a.png"), "image");
    git(first, ["add", "."]);
    git(first, ["commit", "-m", "seed"]);
    git(first, ["push", "-u", "origin", "HEAD"]);
    git(root, ["clone", bare, second]);
    configureAuthor(second);

    writeFileSync(join(first, "remote.txt"), "remote\n");
    git(first, ["add", "."]);
    mkdirSync(join(first, "recent"));
    writeFileSync(join(first, "recent", "phone.csv"), "package,name,time\np,a.png,300\n");
    git(first, ["add", "recent"]);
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

    assert.equal(readFileSync(join(second, "__emorepo_version.json"), "utf8"), '{"version":3}\n');
    assert.equal(git(bare, ["show", "HEAD:__emorepo_usage/phone.jsonl"]), '{"type":"event","package":"p","name":"a.png","time":300}\n');
    assert.equal(git(bare, ["ls-tree", "--name-only", "HEAD", "recent", "version.json"]), "");
    writeFileSync(join(second, "__emorepo_usage", "dev.jsonl"), '{"type":"event","package":"p","name":"a.png","time":1}\n');
    const delayed = await syncGitRepository(second, { deferUsage: true });
    assert.equal(delayed.deferred, true);
    assert.equal(delayed.status.dirty, true);
    assert.equal((await syncGitRepository(second)).committed, true);

    git(first, ["pull", "--ff-only"]);
    writeFileSync(join(first, "__emorepo_version.json"), '{"version":4}\n');
    git(first, ["commit", "-am", "future version"]);
    git(first, ["push"]);
    const original = git(second, ["rev-parse", "HEAD"]);
    writeFileSync(join(second, "unsaved.txt"), "local\n");
    await assert.rejects(syncGitRepository(second), /请更新/);
    assert.equal(git(second, ["rev-parse", "HEAD"]), original);
    assert.equal(git(second, ["status", "--porcelain"]).trim(), "?? unsaved.txt");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
