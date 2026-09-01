import test from "node:test";
import assert from "node:assert/strict";
import { selectRecentlyAddedItems } from "../src/core/recently-added.mjs";

test("builds a stable read-only recently-added view from the complete snapshot", () => {
  const snapshot = {
    recent: {
      items: [{ package: "normal", name: "used.png" }],
    },
    packs: [
      {
        name: "normal",
        collapsed: false,
        items: [
          { name: "used.png", md5: "used", time: 999, path: "normal/used.png" },
          { name: "older.png", md5: "older", time: 20, path: "normal/older.png" },
          { name: "same-b.png", md5: "same-b", time: "9223372036854775806", path: "normal/same-b.png" },
        ],
      },
      {
        name: "collapsed",
        collapsed: true,
        items: [
          { name: "newest.png", md5: "newest", time: "9223372036854775807", path: "collapsed/newest.png" },
          { name: "same-a.png", md5: "same-a", time: "9223372036854775806", path: "collapsed/same-a.png" },
        ],
      },
    ],
  };

  const selected = selectRecentlyAddedItems(snapshot, 3);

  assert.deepEqual(selected.map((item) => `${item.package}/${item.name}`), [
    "collapsed/newest.png",
    "collapsed/same-a.png",
    "normal/same-b.png",
  ]);
  assert.equal(selected.some((item) => item.name === "used.png"), false);
  assert.equal(snapshot.packs[1].items[0].package, undefined);
});

test("validates the recently-added limit and handles empty snapshots", () => {
  assert.deepEqual(selectRecentlyAddedItems(null), []);
  assert.deepEqual(selectRecentlyAddedItems({ packs: [], recent: { items: [] } }, 0), []);
  assert.throws(() => selectRecentlyAddedItems({ packs: [] }, -1), /non-negative integer/u);
});

test("uses a fixed default maximum of twenty items", () => {
  const snapshot = {
    recent: { items: [] },
    packs: [{
      name: "pack",
      items: Array.from({ length: 25 }, (_value, index) => ({
        name: `${index}.png`,
        md5: String(index),
        time: index,
        path: `pack/${index}.png`,
      })),
    }],
  };

  const selected = selectRecentlyAddedItems(snapshot);

  assert.equal(selected.length, 20);
  assert.equal(selected[0].name, "24.png");
  assert.equal(selected.at(-1).name, "5.png");
});

test("uses the shared Unicode code-point order for equal timestamps", () => {
  const snapshot = {
    recent: { items: [] },
    packs: [
      { name: "\u{10000}", items: [{ name: "same.png", md5: "later-code-point", time: 1, path: "later" }] },
      { name: "\uE000", items: [{ name: "same.png", md5: "earlier-code-point", time: 1, path: "earlier" }] },
    ],
  };

  assert.deepEqual(selectRecentlyAddedItems(snapshot).map((item) => item.md5), ["earlier-code-point", "later-code-point"]);
});
