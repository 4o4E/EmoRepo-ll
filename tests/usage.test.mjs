import assert from "node:assert/strict";
import test from "node:test";
import { parseUsageJsonl, rankUsage, serializeUsageJsonl } from "../src/core/usage.mjs";

const day = 86_400_000;
const now = Date.UTC(2026, 2, 31);
const event = (time, name = "a.png", pack = "p") => ({ type: "event", package: pack, name, time });
const month = (count, value = "2026-02") => ({ type: "month", package: "p", name: "a.png", month: value, count });
const pack = (name, ...names) => ({ name, items: names.map((name) => ({ name })) });

test("usage validates the complete file, including dates, count, time and unexpected fields", () => {
  for (const bad of [month(0), month(1.1), month(1, "2026-13"), month(1, "2026-00"), month(1, "2026-1"),
    event(0), event(1.5), event(1, "../a.png"), { ...event(1), count: 1 }, { ...month(1), time: 1 }, { type: "other" }]) {
    assert.throws(() => parseUsageJsonl(`${JSON.stringify(event(now))}\n${JSON.stringify(bad)}\n`), /usage/);
  }
  assert.throws(() => parseUsageJsonl("\uFEFF"), /BOM/);
  assert.throws(() => parseUsageJsonl("{\n"), /not valid JSON/);
});

test("write rolls up only strictly older events in UTC, deduplicates first and stabilizes bytes", () => {
  const cutoff = now - 30 * day;
  const old = event(cutoff - 1);
  const records = [event(now, "b.png"), old, month(2), event(cutoff), month(4), old, event(now), event(now, "a.png", "a"), event(1)];
  const text = serializeUsageJsonl(records, now);
  const expected = [month(1, "1970-01"), month(7), event(cutoff), event(now, "a.png", "a"), event(now), event(now, "b.png")];
  assert.equal(text, expected.map((row) => JSON.stringify(row) + "\n").join(""));
  assert.equal(serializeUsageJsonl(parseUsageJsonl(text), now), text);
  assert.equal(serializeUsageJsonl(records.reverse(), now), text);
  assert.deepEqual(parseUsageJsonl(serializeUsageJsonl([old, old])), [old]);
});

test("the anchored burst includes five minutes exactly and resets one millisecond later", () => {
  const records = [300_000, 0, 10, 70, 299_999, 20].map((offset) => event(now + offset));
  const rank = rankUsage([pack("p", "a.png")], records, 10, now);
  assert.equal(rank.frequent[0].score, 1.5 * (1 + 0.25 + 0.25));
  assert.equal(rank.frequent[0].latest, now + 300_000);
  const next = rankUsage([pack("p", "a.png")], [...records, event(now + 300_001)], 10, now);
  assert.equal(next.frequent[0].score, rank.frequent[0].score + 1.5);
});

test("both half-lives apply per event and per UTC month midpoint with count", () => {
  const time = Date.UTC(2026, 1, 15, 12);
  const rank = rankUsage([pack("p", "a.png")], [month(3), event(now - 7 * day)], 1, now);
  const age = (now - time) / day;
  const expected = 3 * (2 ** (-age / 7) + 0.5 * 2 ** (-age / 90)) + 0.5 + 0.5 * 2 ** (-7 / 90);
  assert.ok(Math.abs(rank.frequent[0].score - expected) < 1e-12);
});

test("ties keep pack order, but top uses recency then identity, skips missing and zero, respects cap", () => {
  const packs = [pack("p", "z", "b", "a", "untouched"), pack("q", "a")];
  const records = [event(now, "a"), event(now, "b"), event(now + 1, "a", "q"), event(now + 10, "gone")];
  const rank = rankUsage(packs, records, 3, now);
  assert.deepEqual(rank.ordered.get("p").map((item) => item.name), ["b", "a", "z", "untouched"]);
  assert.deepEqual(packs[0].items.map((item) => item.name), ["z", "b", "a", "untouched"]);
  assert.deepEqual(rank.frequent.map((item) => item.package + item.name), ["qa", "pa", "pb"]);
  assert.deepEqual(rankUsage(packs, records, 1, now).frequent.map((item) => item.package), ["q"]);
  assert.deepEqual(rankUsage(packs, records, 0, now).frequent, []);
});
