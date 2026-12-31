import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readVersion } from "../src/core/version.mjs";
import { deleteEmoticon, getRepositoryRevision, loadRepositorySnapshot, recordRecentUse, setEmoticonLabel } from "../src/core/repository.mjs";

const lines = (...rows) => rows.map((row) => JSON.stringify(row) + "\n").join("");
const csv = (...rows) => `package,name,time\n${rows.map(([name, time]) => `p,${name},${time}\n`).join("")}`;
const month = (count) => ({ type: "month", package: "p", name: "a.png", month: "2025-10", count });
const event = (time, name = "b.png") => ({ type: "event", package: "p", name, time });
const packIndex = lines(...["a", "b", "c", "d"].map((key) => ({ name: `${key}.png`, md5: key.repeat(32), ext: "png", time: 1 })));
function repo(t, version) {
  const root = mkdtempSync(join(tmpdir(), "emorepo-v3-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = (name) => mkdirSync(join(root, name), { recursive: true });
  const put = (path, text) => { dir(join(path, "..")); writeFileSync(join(root, path), text); };
  const read = (name) => readFileSync(join(root, name), "utf8");
  const exists = (name) => existsSync(join(root, name));
  const load = (migrate = false) => loadRepositorySnapshot(root, { includeUsage: true, migrate });
  if (version === 3) put("__emorepo_version.json", lines({ version }));
  if (version === 2) put("version.json", lines({ version }));
  put("index.jsonl", lines({ name: "p" }));
  put("p/index.jsonl", packIndex);
  for (const key of ["a", "b", "c", "d"]) put(`p/${key}.png`, "bytes");
  return { root, dir, read, put, exists, load };
}

test("v2: merge both device namespaces, use only old CSV for missing scores and never roll up at migration", (t) => {
  const { root, read, put, exists, load } = repo(t, 2);
  assert.equal(readVersion(root), 2);
  put("usage/phone.jsonl", lines(month(4), event(5)));
  put("__emorepo_usage/phone.jsonl", lines(month(3), event(5), event(7)));
  put("recent/phone.csv", csv(["a.png", 200], ["b.png", 210], ["c.png", 60], ["missing.png", 80], ["d.png", 0]));
  put("recent/z.csv", csv(["c.png", 90]));
  put("recent/alpha.csv", csv(["c.png", 90]));
  put("__emorepo_recent/phone.csv", csv(["a.png", 220], ["c.png", 50], ["d.png", 100]));
  const initial = getRepositoryRevision(root);
  const offline = load();
  assert.equal(offline.migrated, false);
  assert.equal(getRepositoryRevision(root), initial);
  assert.ok(exists("recent/phone.csv"));
  assert.equal(exists("__emorepo_version.json"), false);
  assert.deepEqual(offline.recent.items.map((item) => item.usedAt), [220, 210, 100, 90]);
  assert.deepEqual(offline.usage, [month(7), event(5), event(7), event(90, "c.png")]);
  setEmoticonLabel(root, "p", "a.png", "名称");
  assert.equal(read("__emorepo_version.json"), '{"version":3}\n');
  assert.equal(read("__emorepo_recent/phone.csv"), csv(["a.png", 220], ["b.png", 210], ["d.png", 100], ["missing.png", 80], ["c.png", 60]));
  assert.equal(read("__emorepo_usage/phone.jsonl"), lines(month(7), event(5), event(7)));
  assert.equal(read("__emorepo_usage/alpha.jsonl"), lines(event(90, "c.png")));
  for (const path of ["__emorepo_usage/z.jsonl", "recent", "usage", "version.json"]) assert.equal(exists(path), false);
  const done = getRepositoryRevision(root);
  assert.equal(load(true).migrated, false);
  assert.equal(getRepositoryRevision(root), done);
});

test("v1: unmarked statistics and invalid event times; first use writes only prefixed data", (t) => {
  const { root, put, read, exists, load } = repo(t, 1);
  put("usage/offline.jsonl", lines(event(10)));
  put("recent/offline.csv", csv(["a.png", "9223372036854775807"], ["c.png", 0], ["b.png", 42], ["d.png", 60]));
  assert.deepEqual(load().usage, [event(10), event(60, "d.png")]);
  recordRecentUse(root, "me", 30, "p", "b.png", 80);
  assert.equal(read("__emorepo_recent/me.csv"), csv(["b.png", 80]));
  assert.equal(read("__emorepo_usage/offline.jsonl"), lines(event(10), event(60, "d.png")));
  assert.equal(exists("__emorepo_usage/me.jsonl"), false);
  assert.equal(readVersion(root), 3);
});

test("v3: late CSV backfills once, existing cross-device counts win, empty and valid residual usage are cleaned", (t) => {
  const { root, dir, exists, read, put, load } = repo(t, 3);
  dir("usage");
  assert.deepEqual(load().packOrder, ["p"]);
  assert.equal(exists("usage"), true);
  load(true);
  assert.equal(exists("usage"), false);
  put("__emorepo_usage/other.jsonl", lines(month(2)));
  put("usage/old.jsonl", lines(event(8)));
  const oldRevision = getRepositoryRevision(root);
  put("usage/old.jsonl", lines(event(8), event(9)));
  assert.notEqual(getRepositoryRevision(root), oldRevision);
  put("recent/late.csv", csv(["a.png", 500], ["b.png", 600], ["c.png", 700]));
  load(true);
  assert.equal(read("__emorepo_usage/late.jsonl"), lines(event(700, "c.png")));
  assert.equal(read("__emorepo_usage/old.jsonl"), lines(event(8), event(9)));
  assert.equal(read("__emorepo_usage/other.jsonl"), lines(month(2)));
  put("recent/late.csv", csv(["c.png", 900]));
  load(true);
  assert.equal(read("__emorepo_usage/late.jsonl"), lines(event(700, "c.png")));
  assert.equal(read("__emorepo_recent/late.csv"), csv(["c.png", 900], ["b.png", 600], ["a.png", 500]));
});

test("registered usage and version.json directories remain packs, including when a legacy reader wrote recent", (t) => {
  const { put, read, load } = repo(t, 3);
  put("index.jsonl", lines({ name: "p" }, { name: "usage" }, { name: "version.json" }));
  for (const pack of ["usage", "version.json"]) put(`${pack}/index.jsonl`, packIndex);
  put("recent/old.csv", csv(["a.png", 90]));
  assert.deepEqual(load(true).packOrder, ["p", "usage", "version.json"]);
  for (const pack of ["usage", "version.json"]) assert.equal(read(`${pack}/index.jsonl`), packIndex);
});

test("registered Usage is a pack even when the filesystem resolves usage to the same directory", (t) => {
  const { put, read, load } = repo(t, 3);
  put("index.jsonl", lines({ name: "p" }, { name: "Usage" }));
  put("Usage/index.jsonl", packIndex);
  assert.deepEqual(load(true).packOrder, ["p", "Usage"]);
  assert.equal(read("Usage/index.jsonl"), packIndex);
});

test("empty index device history is valid in v3 but an ambiguous migration target is preserved", (t) => {
  const { root, load, read } = repo(t, 3);
  recordRecentUse(root, "index", 0, "p", "b.png", 100, true);
  deleteEmoticon(root, "p", "b.png", "index");
  assert.equal(read("__emorepo_usage/index.jsonl"), "");
  assert.deepEqual(load().usage, []);
  assert.equal(loadRepositorySnapshot(root).packs[0].items.length, 3);
  recordRecentUse(root, "index", 0, "p", "c.png", 200, true);
  assert.deepEqual(load().usage, [event(200, "c.png")]);

  const old = repo(t, 2);
  old.put("__emorepo_usage/index.jsonl", "");
  old.put("usage/index.jsonl", lines(event(9)));
  assert.throws(() => old.load(true), /空索引/);
  assert.equal(old.read("__emorepo_usage/index.jsonl"), "");
  assert.equal(old.read("usage/index.jsonl"), lines(event(9)));
  assert.equal(readVersion(old.root), 2);
});

test("only the exact old version marker belongs to EmoRepo", (t) => {
  for (const text of ['{"version":2}', '{"version":3}\n', '{"version": 2}\n', 'unrelated']) {
    const { root, put, read, load } = repo(t, 1);
    put("version.json", text);
    assert.equal(readVersion(root), 1);
    load(true);
    assert.equal(read("version.json"), text);
  }
});

test("ambiguous residual files, symlinks and occupied migration targets are preserved before any changes", (t) => {
  for (const name of ["usage/note.txt", "usage/bad.jsonl", "usage/index.jsonl", "__emorepo_recent/index.jsonl", "__emorepo_usage/index.jsonl", "__emorepo_version.json/index.jsonl"]) {
    const { put, read, load, exists } = repo(t, name.startsWith("usage/") ? 3 : 2);
    put(name, name.endsWith("index.jsonl") ? packIndex : "not statistics");
    put("recent/old.csv", csv(["a.png", 90]));
    assert.throws(() => load(true), /保留|占用|无法识别/);
    assert.ok(read(name));
    assert.equal(read("recent/old.csv"), csv(["a.png", 90]));
    assert.equal(exists("__emorepo_recent/old.csv"), false);
  }
  const { root, put, read, load } = repo(t, 3);
  put(".outside/saved.jsonl", lines(event(7)));
  symlinkSync(join(root, ".outside"), join(root, "usage"), process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => load(true), /符号链接/);
  assert.equal(read("usage/saved.jsonl"), lines(event(7)));
});

test("interrupted monthly migration resumes without applying the same source twice", (t) => {
  const { put, read, load, exists } = repo(t, 2);
  const source = lines(month(2)), before = lines(month(4)), after = lines(month(6));
  put("usage/pc.jsonl", source);
  put("__emorepo_usage/pc.jsonl", after);
  put(".emorepo-usage-migration.json", JSON.stringify([["pc", { source, before, after }]]));
  assert.deepEqual(load().usage, [month(6)]);
  load(true);
  assert.equal(read("__emorepo_usage/pc.jsonl"), after);
  assert.equal(exists(".emorepo-usage-migration.json"), false);
  assert.equal(exists("usage"), false);
});
