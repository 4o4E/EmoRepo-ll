import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { deleteEmoticon, deletePack, getRepositoryRevision, loadRepositorySnapshot, moveEmoticon, recordRecentUse,
  renamePack, reorderEmoticons, setEmoticonLabel, setPackIcon } from "../src/core/repository.mjs";
import { parseIndexJsonl, serializeIndexJsonl } from "../src/core/index-jsonl.mjs";
import { parseVersion } from "../src/core/version.mjs";
import { renameDevice } from "../src/core/history.mjs";
import { parseUsageJsonl, rankUsage, serializeUsageJsonl } from "../src/core/usage.mjs";

const now = Date.UTC(2026, 11, 31);
const row = (letter) => ({ name: `${letter}.png`, md5: letter.repeat(32), ext: "png", time: 10 });
const event = (time) => ({ type: "event", package: "p", name: "a.png", time });
const read = (root, path) => readFileSync(join(root, path), "utf8");
const put = (root, path, content) => writeFileSync(join(root, path), content);
const lines = (...rows) => rows.map((r) => JSON.stringify(r) + "\n").join("");
function fixture(t, version = 3) {
  const root = mkdtempSync(join(tmpdir(), "emorepo-protocol-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["p", "q", "__emorepo_usage", "__emorepo_recent"]) mkdirSync(join(root, dir));
  if (version) put(root, "__emorepo_version.json", lines({ version }));
  put(root, "index.jsonl", lines({ name: "p" }, { name: "q" }));
  put(root, "p/index.jsonl", lines(row("a"), row("b")));
  put(root, "q/index.jsonl", "");
  for (const name of ["a", "b"]) put(root, `p/${name}.png`, name);
  return root;
}

test("strict version gate stops cache, recovery, usage and mutation before touching newer data", (t) => {
  for (const value of ["\uFEFF{\"version\":2}\n", "{}\n", '{"version":2,"extra":0}\n', '{"version":2.0}\n', '{"version":0}\n', '{"version":2}']) {
    assert.throws(() => parseVersion(value), /version.json/);
  }
  assert.equal(parseVersion('{"version":3}\r\n'), 3);
  const root = fixture(t, 4);
  const pending = join(root, ".emorepo-pack-transaction.preparing");
  mkdirSync(pending);
  for (const operation of [() => getRepositoryRevision(root), () => loadRepositorySnapshot(root), () => deletePack(root, "p"),
    () => recordRecentUse(root, "dev", 10, "p", "a.png", now, true)]) assert.throws(operation, /请更新/);
  assert.ok(existsSync(pending));
  assert.equal(existsSync(join(root, "__emorepo_recent/dev.csv")), false);
  assert.equal(existsSync(join(root, "__emorepo_usage/dev.jsonl")), false);
});

test("implicit v1 restores both orders, publishes v3 only on write and is byte deterministic", (t) => {
  const root = fixture(t, 0);
  put(root, "index.jsonl", lines({ name: "q", order: 5, collapsed: true }, { name: "p", order: 5 }));
  put(root, "p/index.jsonl", lines({ ...row("b"), order: 1 }, { ...row("a"), order: 1, label: "名称" }));
  assert.deepEqual(loadRepositorySnapshot(root).packOrder, ["p", "q"]);
  assert.equal(existsSync(join(root, "__emorepo_version.json")), false);
  const first = loadRepositorySnapshot(root, { migrate: true });
  assert.equal(first.migrated, true);
  assert.equal(read(root, "__emorepo_version.json"), '{"version":3}\n');
  assert.equal(read(root, "index.jsonl"), lines({ name: "p" }, { name: "q", collapsed: true }));
  assert.equal(read(root, "p/index.jsonl"), lines({ ...row("a"), label: "名称" }, row("b")));
  assert.equal(loadRepositorySnapshot(root, { migrate: true }).migrated, false);
});

test("mixed legacy fields reject the whole migration before rewriting valid indexes", (t) => {
  const root = fixture(t, 0);
  const source = lines({ name: "q", order: 1 }, { name: "p", order: 2 });
  put(root, "index.jsonl", source);
  put(root, "p/index.jsonl", lines({ ...row("a"), order: 1 }, row("b")));
  assert.throws(() => loadRepositorySnapshot(root), /混用/);
  assert.equal(read(root, "index.jsonl"), source);
  assert.equal(existsSync(join(root, "__emorepo_version.json")), false);
  put(root, "index.jsonl", lines({ name: "p" }, { name: "q", order: 1 }));
  assert.throws(() => loadRepositorySnapshot(root), /混用/);
});

test("name edits preserve time, icon and missing lines through reorder and move", (t) => {
  const root = fixture(t);
  for (const label of [null, 123, "\na", "b\u0000", "x\u2028y", "字".repeat(65)]) {
    assert.throws(() => parseIndexJsonl(lines({ ...row("a"), label })), /label/);
  }
  const label = "𠀀".repeat(64);
  assert.equal(serializeIndexJsonl([{ ...row("a"), label: "  " }]), lines(row("a")));
  put(root, "p/index.jsonl", lines(row("a"), row("c"), row("b")));
  setEmoticonLabel(root, "p", "a.png", ` ${label} `);
  setPackIcon(root, "p", row("a").md5);
  reorderEmoticons(root, "p", [row("b").md5, row("a").md5]);
  assert.equal(read(root, "p/index.jsonl"), lines(row("b"), row("c"), { ...row("a"), icon: true, label }));
  moveEmoticon(root, "p", "a.png", "q", "dev");
  assert.equal(read(root, "q/index.jsonl"), lines({ ...row("a"), label }));
  setEmoticonLabel(root, "q", "a.png", "");
  assert.equal(read(root, "q/index.jsonl"), lines(row("a")));
});

test("recording is independent, rolls up only local, updates revision, skips stale images and combines bursts", (t) => {
  const root = fixture(t);
  assert.equal(recordRecentUse(root, "dev", 0, "p", "a.png", now).recorded, false);
  const remote = lines(event(1), event(now + 1), { ...event(now), name: "missing.png" });
  put(root, "__emorepo_usage/other.jsonl", remote);
  put(root, "__emorepo_usage/dev.jsonl", lines(event(1)));
  const revision = getRepositoryRevision(root);
  recordRecentUse(root, "dev", 0, "p", "a.png", now, true);
  assert.notEqual(getRepositoryRevision(root), revision);
  assert.equal(existsSync(join(root, "__emorepo_recent/dev.csv")), false);
  assert.equal(read(root, "__emorepo_usage/other.jsonl"), remote);
  const local = read(root, "__emorepo_usage/dev.jsonl");
  assert.equal(parseUsageJsonl(local)[0].month, "1970-01");
  recordRecentUse(root, "dev", 30, "p", "a.png", now + 2);
  assert.equal(read(root, "__emorepo_usage/dev.jsonl"), local);
  const snapshot = loadRepositorySnapshot(root, { includeUsage: true });
  assert.equal(snapshot.usage.some((r) => r.name === "missing.png"), false);
  assert.equal(rankUsage(snapshot.packs, snapshot.usage, 1, now).frequent[0].score, 1.875);
});

test("single operations update just this device, pack operations update all, bad history aborts safely", (t) => {
  const root = fixture(t);
  for (const device of ["phone", "desktop"]) recordRecentUse(root, device, 30, "p", "a.png", now, true);
  const phone = read(root, "__emorepo_usage/phone.jsonl");
  moveEmoticon(root, "p", "a.png", "q", "desktop");
  assert.equal(read(root, "__emorepo_usage/phone.jsonl"), phone);
  assert.equal(parseUsageJsonl(read(root, "__emorepo_usage/desktop.jsonl"))[0].package, "q");
  deleteEmoticon(root, "q", "a.png", "desktop");
  assert.equal(read(root, "__emorepo_usage/desktop.jsonl"), "");
  put(root, "__emorepo_usage/bad.jsonl", "invalid\n");
  assert.throws(() => renamePack(root, "p", "new"), /usage/);
  assert.equal(read(root, "__emorepo_usage/phone.jsonl"), phone);
  assert.ok(existsSync(join(root, "p/index.jsonl")));
  rmSync(join(root, "__emorepo_usage/bad.jsonl"));
  renamePack(root, "p", "new", "desktop");
  assert.equal(parseUsageJsonl(read(root, "__emorepo_usage/phone.jsonl"))[0].package, "new");
  deletePack(root, "new", "desktop");
  assert.equal(read(root, "__emorepo_usage/phone.jsonl"), "");
});

test("device rename merges both histories exactly once and rolls back if config cannot persist", (t) => {
  const root = fixture(t);
  const month = { type: "month", package: "p", name: "a.png", month: "2026-01", count: 4 };
  for (const device of ["a", "b"]) {
    put(root, `__emorepo_usage/${device}.jsonl`, lines(month, event(now)));
    recordRecentUse(root, device, 30, "p", "a.png", device === "a" ? 20 : 10);
  }
  assert.throws(() => renameDevice(root, "a", "b", 30, () => { throw new Error("config failed"); }, now), /config failed/);
  assert.equal(read(root, "__emorepo_usage/b.jsonl"), lines(month, event(now)));
  renameDevice(root, "a", "b", 30, undefined, now);
  assert.equal(read(root, "__emorepo_recent/b.csv"), "package,name,time\np,a.png,20\n");
  assert.equal(read(root, "__emorepo_usage/b.jsonl"), serializeUsageJsonl([{ ...month, count: 8 }, event(now)]));
  assert.equal(existsSync(join(root, "__emorepo_usage/a.jsonl")), false);
  assert.equal(existsSync(join(root, "__emorepo_recent/a.csv")), false);
});
