import assert from "node:assert/strict";
import test from "node:test";
import { parseIndexJsonl, serializeIndexJsonl } from "../src/core/index-jsonl.mjs";
import { parseRecentCsv, serializeRecentCsv } from "../src/core/recent-csv.mjs";
import { parseRootIndexJsonl, serializeRootIndexJsonl } from "../src/core/root-index-jsonl.mjs";

test("root index round trips collapsed records with fixed fields", () => {
  const source = '{"name":"normal"}\n{"name":"低频","collapsed":true}\n';
  const records = parseRootIndexJsonl(source);
  assert.deepEqual(records, [{ name: "normal" }, { name: "低频", collapsed: true }]);
  assert.equal(serializeRootIndexJsonl(records), source);
});
test("root index rejects unknown fields, false collapsed and reserved names", () => {
  assert.throws(() => parseRootIndexJsonl('{"name":"x","other":1}\n'), /unknown fields/);
  for (const name of ["__emorepo_usage", "__emorepo_recent", "__emorepo_version.json", "index.jsonl", ".git", ".hidden"]) {
    assert.throws(() => parseRootIndexJsonl(JSON.stringify({ name })), /保留路径/);
  }
  assert.throws(() => parseRootIndexJsonl('{"name":"x","collapsed":false}\n'), /true or omitted/);
  assert.throws(() => parseRootIndexJsonl('{"name":"recent"}\n'), /保留路径/);
});

test("pack index preserves line order and int64 tokens", () => {
  const source =
    '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":1773665447555,"icon":true}\n' +
    '{"name":"b.gif","md5":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","ext":"gif","time":9223372036854775807}\n';
  const records = parseIndexJsonl(source);
  assert.equal(records[0].name, "a.png");
  assert.equal(records[1].time, 9223372036854775807n);
  assert.equal(serializeIndexJsonl(records), source);
});

test("pack index rejects invalid records as a whole", () => {
  assert.throws(
    () => parseIndexJsonl('{"name":"a.png","md5":"ABC","ext":"png","time":1}\n'),
    /32 lowercase hexadecimal/,
  );
  assert.throws(
    () =>
      parseIndexJsonl(
        '{"name":"a.png","md5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ext":"png","time":1,"icon":false}\n',
      ),
    /true or omitted/,
  );
});

test("recent CSV follows RFC 4180, merges and stably sorts", () => {
  const source = 'package,name,time\n"pack,one","a""b.png",10\npack2,c.gif,20\npack2,c.gif,15\n';
  const records = parseRecentCsv(source);
  assert.deepEqual(records, [
    { package: "pack2", name: "c.gif", time: 20 },
    { package: "pack,one", name: 'a"b.png', time: 10 },
  ]);
  assert.equal(serializeRecentCsv(records), 'package,name,time\npack2,c.gif,20\n"pack,one","a""b.png",10\n');
});

test("all protocol documents reject a UTF-8 BOM", () => {
  assert.throws(() => parseRootIndexJsonl('\uFEFF{"name":"x"}\n'), /BOM/);
  assert.throws(() => parseIndexJsonl("\uFEFF"), /BOM/);
  assert.throws(() => parseRecentCsv("\uFEFFpackage,name,time\n"), /BOM/);
});
