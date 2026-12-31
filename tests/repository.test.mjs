import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createPack as createRepositoryPack,
  createPackAndMoveEmoticons,
  deleteEmoticon,
  deletePack,
  importEmoticonFile,
  getRepositoryRevision,
  loadRepositoryHistory,
  loadRepositorySnapshot,
  moveEmoticon,
  recordRecentUse,
  renamePack,
  reorderEmoticons,
  reorderPacks,
  setPackCollapsed,
  setPackIcon,
} from "../src/core/repository.mjs";

function createRepository() {
  const root = mkdtempSync(join(tmpdir(), "emorepo-v3-"));
  writeFileSync(join(root, "__emorepo_version.json"), '{"version":3}\n');
  return root;
}

function createPack(root, name, records, existingFiles = []) {
  const path = join(root, name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "index.jsonl"), records, "utf8");
  existingFiles.forEach((file) => writeFileSync(join(path, file), "image"));
}

test("repository revision stays stable and changes for index, image and recent updates", () => {
  const root = createRepository();
  try {
    writeFileSync(join(root, "index.jsonl"), '{"name":"pack"}\n', "utf8");
    createPack(root, "pack", "", []);
    const initial = getRepositoryRevision(root);
    assert.equal(getRepositoryRevision(root), initial);

    writeFileSync(join(root, "pack", "index.jsonl"), '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":1}\n', "utf8");
    const afterIndex = getRepositoryRevision(root);
    assert.notEqual(afterIndex, initial);

    writeFileSync(join(root, "pack", "a.png"), "image", "utf8");
    const afterImage = getRepositoryRevision(root);
    assert.notEqual(afterImage, afterIndex);

    mkdirSync(join(root, "__emorepo_recent"));
    writeFileSync(join(root, "__emorepo_recent", "desktop.csv"), "package,name,time\npack,a.png,2\n", "utf8");
    const afterRecent = getRepositoryRevision(root);
    assert.notEqual(afterRecent, afterImage);

    mkdirSync(join(root, ".emorepo-pack-transaction"));
    assert.notEqual(getRepositoryRevision(root), afterRecent);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reloads only recent data against an existing repository snapshot", () => {
  const root = createRepository();
  try {
    writeFileSync(join(root, "index.jsonl"), '{"name":"pack"}\n', "utf8");
    createPack(root, "pack", '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":1}\n', ["a.png"]);
    const snapshot = loadRepositorySnapshot(root);
    assert.deepEqual(snapshot.recent.items, []);

    recordRecentUse(root, "desktop", 30, "pack", "a.png", 2);
    const { recent } = loadRepositoryHistory(root, snapshot);
    assert.deepEqual(recent.items.map((item) => [item.package, item.name, item.usedAt]), [["pack", "a.png", 2]]);
    assert.deepEqual(snapshot.recent.items, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("loads root order, collapsed group, missing images and merged recent files", () => {
  const root = createRepository();
  try {
    writeFileSync(join(root, "index.jsonl"), '{"name":"normal"}\n{"name":"low","collapsed":true}\n', "utf8");
    createPack(
      root,
      "normal",
      '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":10,"icon":true}\n' +
        '{"name":"missing.gif","md5":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","ext":"gif","time":9}\n',
      ["a.png"],
    );
    createPack(
      root,
      "low",
      '{"name":"b.gif","md5":"cccccccccccccccccccccccccccccccc","ext":"gif","time":8}\n',
      ["b.gif"],
    );
    mkdirSync(join(root, "__emorepo_recent"));
    writeFileSync(join(root, "__emorepo_recent", "desktop-a.csv"), "package,name,time\nnormal,a.png,20\n", "utf8");
    writeFileSync(join(root, "__emorepo_recent", "android-b.csv"), "package,name,time\nnormal,a.png,30\nlow,b.gif,25\n", "utf8");

    const snapshot = loadRepositorySnapshot(root);
    assert.deepEqual(snapshot.packs.map((pack) => [pack.name, pack.collapsed]), [
      ["normal", false],
      ["low", true],
    ]);
    assert.deepEqual(snapshot.packs[0].missingImages, ["missing.gif"]);
    assert.deepEqual(snapshot.recent.items.map((item) => [item.package, item.name, item.usedAt]), [
      ["normal", "a.png", 30],
      ["low", "b.gif", 25],
    ]);
    assert.equal(snapshot.counts.missingImages, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("missing root index uses deterministic temporary order without writing", () => {
  const root = createRepository();
  try {
    createPack(root, "b", "", []);
    createPack(root, "a", "", []);
    const snapshot = loadRepositorySnapshot(root);
    assert.equal(snapshot.rootIndexPresent, false);
    assert.deepEqual(snapshot.packs.map((pack) => pack.name), ["a", "b"]);
    assert.throws(() => readFileSync(join(root, "index.jsonl"), "utf8"), /ENOENT/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("existing root index must match actual directories", () => {
  const root = createRepository();
  try {
    writeFileSync(join(root, "index.jsonl"), '{"name":"missing"}\n', "utf8");
    assert.throws(() => loadRepositorySnapshot(root), /does not match pack directories/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("records use only in the selected device file and enforces the limit", () => {
  const root = createRepository();
  try {
    recordRecentUse(root, "desktop-main", 2, "pack", "a.png", 10);
    recordRecentUse(root, "desktop-main", 2, "pack", "b.png", 20);
    recordRecentUse(root, "desktop-main", 2, "pack", "c.png", 30);
    assert.equal(
      readFileSync(join(root, "__emorepo_recent", "desktop-main.csv"), "utf8"),
      "package,name,time\npack,c.png,30\npack,b.png,20\n",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("imports an image at the first index line and reports repeated content as duplicate", () => {
  const root = createRepository();
  try {
    writeFileSync(join(root, "index.jsonl"), '{"name":"pack"}\n', "utf8");
    createPack(root, "pack", "", []);
    const source = join(root, "source.bin");
    writeFileSync(source, Buffer.from("89504e470d0a1a0a00000000", "hex"));
    const imported = importEmoticonFile(root, source, "pack", 100);
    assert.equal(imported.duplicate, false);
    const index = readFileSync(join(root, "pack", "index.jsonl"), "utf8");
    assert.match(index, new RegExp(`^\\{\"name\":\"${imported.md5}\\.png\"`));
    const repeated = importEmoticonFile(root, source, "pack", 200);
    assert.equal(repeated.duplicate, true);
    assert.equal(readFileSync(join(root, "pack", "index.jsonl"), "utf8"), index);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("manages emoticons while preserving index and current-device recent semantics", () => {
  const root = createRepository();
  try {
    writeFileSync(join(root, "index.jsonl"), '{"name":"source"}\n{"name":"target"}\n', "utf8");
    createPack(root, "source", '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":10}\n', ["a.png"]);
    createPack(root, "target", "", []);
    mkdirSync(join(root, "__emorepo_recent"));
    writeFileSync(join(root, "__emorepo_recent", "desktop.csv"), "package,name,time\nsource,a.png,20\n", "utf8");
    writeFileSync(join(root, "__emorepo_recent", "android.csv"), "package,name,time\nsource,a.png,30\n", "utf8");

    createRepositoryPack(root, "new pack");
    assert.equal(readFileSync(join(root, "new pack", "index.jsonl"), "utf8"), "");
    assert.match(readFileSync(join(root, "index.jsonl"), "utf8"), /\{"name":"new pack"\}\n$/u);
    setPackIcon(root, "source", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    assert.match(readFileSync(join(root, "source", "index.jsonl"), "utf8"), /"icon":true/u);
    const moved = moveEmoticon(root, "source", "a.png", "target", "desktop");
    assert.equal(moved.to.package, "target");
    assert.equal(existsSync(join(root, "source", "a.png")), false);
    assert.equal(existsSync(join(root, "target", "a.png")), true);
    assert.match(readFileSync(join(root, "__emorepo_recent", "desktop.csv"), "utf8"), /target,a\.png,20/u);
    assert.match(readFileSync(join(root, "__emorepo_recent", "android.csv"), "utf8"), /source,a\.png,30/u);

    deleteEmoticon(root, "target", "a.png", "desktop");
    assert.equal(existsSync(join(root, "target", "a.png")), false);
    assert.equal(readFileSync(join(root, "__emorepo_recent", "desktop.csv"), "utf8"), "package,name,time\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("creates a pack for selected emoticons and keeps only successful partial moves", () => {
  const root = createRepository();
  try {
    writeFileSync(join(root, "index.jsonl"), '{"name":"one"}\n{"name":"two"}\n', "utf8");
    createPack(root, "one", '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":1}\n', ["a.png"]);
    createPack(root, "two", '{"name":"b.png","md5":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","ext":"png","time":2}\n', ["b.png"]);

    const moved = createPackAndMoveEmoticons(root, "selected", [
      { package: "one", name: "a.png" },
      { package: "two", name: "b.png" },
    ]);
    assert.equal(moved.succeeded, 2);
    assert.equal(moved.failed, 0);
    assert.deepEqual(loadRepositorySnapshot(root).packs.find((pack) => pack.name === "selected").items.map((item) => item.name), ["b.png", "a.png"]);

    const partial = createPackAndMoveEmoticons(root, "partial", [
      { package: "selected", name: "a.png" },
      { package: "one", name: "missing.png" },
    ]);
    assert.equal(partial.succeeded, 1);
    assert.equal(partial.failed, 1);
    assert.equal(existsSync(join(root, "partial", "a.png")), true);

    const failed = createPackAndMoveEmoticons(root, "unused", [{ package: "one", name: "missing.png" }]);
    assert.equal(failed.succeeded, 0);
    assert.equal(failed.rolledBack, true);
    assert.equal(existsSync(join(root, "unused")), false);
    assert.equal(readFileSync(join(root, "index.jsonl"), "utf8").includes('"name":"unused"'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reorders complete JSONL records by md5 without changing record fields", () => {
  const root = createRepository();
  try {
    writeFileSync(join(root, "index.jsonl"), '{"name":"pack"}\n', "utf8");
    const first = '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":9223372036854775807,"icon":true}';
    const second = '{"name":"b.gif","md5":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","ext":"gif","time":9}';
    const third = '{"name":"c.webp","md5":"cccccccccccccccccccccccccccccccc","ext":"webp","time":8}';
    createPack(root, "pack", `${first}\n${second}\n${third}\n`, ["a.png", "b.gif", "c.webp"]);

    const result = reorderEmoticons(root, "pack", [
      "cccccccccccccccccccccccccccccccc",
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    ]);

    assert.deepEqual(result.md5Order, [
      "cccccccccccccccccccccccccccccccc",
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    ]);
    assert.equal(readFileSync(join(root, "pack", "index.jsonl"), "utf8"), `${third}\n${first}\n${second}\n`);

    const stableIndex = readFileSync(join(root, "pack", "index.jsonl"), "utf8");
    assert.throws(
      () => reorderEmoticons(root, "pack", ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]),
      /must contain every emoticon exactly once/u,
    );
    assert.throws(
      () => reorderEmoticons(root, "pack", [
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "cccccccccccccccccccccccccccccccc",
      ]),
      /must contain every emoticon exactly once/u,
    );
    assert.throws(
      () => reorderEmoticons(root, "pack", [
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "dddddddddddddddddddddddddddddddd",
      ]),
      /must contain every emoticon exactly once/u,
    );
    assert.equal(readFileSync(join(root, "pack", "index.jsonl"), "utf8"), stableIndex);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reorders complete pack records and preserves collapsed fields", () => {
  const root = createRepository();
  try {
    createPack(root, "one", "");
    createPack(root, "two", "");
    createPack(root, "three", "");
    writeFileSync(
      join(root, "index.jsonl"),
      '{"name":"one"}\n{"name":"two","collapsed":true}\n{"name":"three"}\n',
      "utf8",
    );

    assert.deepEqual(reorderPacks(root, ["three", "two", "one"]).packOrder, ["three", "two", "one"]);
    assert.equal(
      readFileSync(join(root, "index.jsonl"), "utf8"),
      '{"name":"three"}\n{"name":"two","collapsed":true}\n{"name":"one"}\n',
    );
    assert.deepEqual(loadRepositorySnapshot(root).packOrder, ["three", "two", "one"]);
    const stableIndex = readFileSync(join(root, "index.jsonl"), "utf8");
    assert.throws(() => reorderPacks(root, ["three", "one"]), /every pack exactly once/u);
    assert.throws(() => reorderPacks(root, ["three", "one", "outside"]), /every pack exactly once/u);
    assert.throws(() => reorderPacks(root, ["three", "one", "one"]), /every pack exactly once/u);
    assert.equal(readFileSync(join(root, "index.jsonl"), "utf8"), stableIndex);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("renames, collapses and deletes packs with cross-device recent maintenance", () => {
  const root = createRepository();
  try {
    writeFileSync(join(root, "index.jsonl"), '{"name":"one"}\n{"name":"two"}\n', "utf8");
    createPack(root, "one", '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":10}\n', ["a.png"]);
    createPack(root, "two", "", []);
    mkdirSync(join(root, "__emorepo_recent"));
    writeFileSync(join(root, "__emorepo_recent", "desktop.csv"), "package,name,time\none,a.png,20\n", "utf8");
    writeFileSync(join(root, "__emorepo_recent", "android.csv"), "package,name,time\none,a.png,30\n", "utf8");

    renamePack(root, "one", "renamed pack");
    assert.equal(existsSync(join(root, "one")), false);
    assert.equal(existsSync(join(root, "renamed pack")), true);
    assert.match(readFileSync(join(root, "__emorepo_recent", "desktop.csv"), "utf8"), /renamed pack,a\.png,20/u);
    assert.match(readFileSync(join(root, "__emorepo_recent", "android.csv"), "utf8"), /renamed pack,a\.png,30/u);
    setPackCollapsed(root, "renamed pack", true);
    assert.equal(readFileSync(join(root, "index.jsonl"), "utf8"), '{"name":"renamed pack","collapsed":true}\n{"name":"two"}\n');

    const deleted = deletePack(root, "renamed pack");
    assert.equal(deleted.deletedItems, 1);
    assert.equal(existsSync(join(root, "renamed pack")), false);
    assert.equal(readFileSync(join(root, "__emorepo_recent", "desktop.csv"), "utf8"), "package,name,time\n");
    assert.equal(readFileSync(join(root, "__emorepo_recent", "android.csv"), "utf8"), "package,name,time\n");
    assert.equal(existsSync(join(root, ".emorepo-pack-transaction")), false);
    assert.deepEqual(loadRepositorySnapshot(root).packs.map((pack) => pack.name), ["two"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("recovers an Android-compatible interrupted pack transaction before loading", () => {
  const root = createRepository();
  try {
    const originalRoot = '{"name":"表情"}\n';
    const originalRecent = "package,name,time\n表情,a.png,20\n";
    writeFileSync(join(root, "index.jsonl"), originalRoot, "utf8");
    createPack(root, "表情", '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":10}\n', ["a.png"]);
    mkdirSync(join(root, "__emorepo_recent"));
    writeFileSync(join(root, "__emorepo_recent", "desktop.csv"), originalRecent, "utf8");
    const transaction = join(root, ".emorepo-pack-transaction");
    mkdirSync(transaction);
    writeFileSync(
      join(transaction, "manifest.properties"),
      "operation=RENAME\nsource=\\u8868\\u60c5\ntarget=renamed\nrootExists=true\n",
      "utf8",
    );
    writeFileSync(join(transaction, "root-index.backup"), originalRoot, "utf8");
    mkdirSync(join(transaction, "recent-backup"));
    writeFileSync(join(transaction, "recent-backup", "desktop.csv"), originalRecent, "utf8");
    renameSync(join(root, "表情"), join(root, "renamed"));
    writeFileSync(join(root, "index.jsonl"), '{"name":"renamed"}\n', "utf8");
    writeFileSync(join(root, "__emorepo_recent", "desktop.csv"), "package,name,time\nrenamed,a.png,20\n", "utf8");

    const snapshot = loadRepositorySnapshot(root);
    assert.deepEqual(snapshot.packs.map((pack) => pack.name), ["表情"]);
    assert.equal(existsSync(transaction), false);
    assert.equal(readFileSync(join(root, "index.jsonl"), "utf8"), originalRoot);
    assert.equal(readFileSync(join(root, "__emorepo_recent", "desktop.csv"), "utf8"), originalRecent);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
