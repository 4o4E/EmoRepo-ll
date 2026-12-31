import { existsSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteText } from "./atomic-file.mjs";
import { protocolFail } from "./errors.mjs";
import { deviceFiles } from "./history.mjs";
import { compareUnicode, requireSafePathSegment } from "./path-segment.mjs";
import { mergeRecentRecords, parseRecentCsv, serializeRecentCsv } from "./recent-csv.mjs";
import { parseUsageJsonl, serializeUsageJsonl } from "./usage.mjs";
import { CURRENT_VERSION, entryStat, hasV2Marker, MIGRATION_FILE, RECENT_DIRECTORY, USAGE_DIRECTORY, VERSION_FILE } from "./version.mjs";

function readDevices(root, directory, extension, parse, { indexOnly = false, allowEmptyIndex = false } = {}) {
  const result = new Map();
  for (const file of deviceFiles(root, directory, extension)) {
    if (indexOnly && file !== "index.jsonl") continue;
    const device = file.slice(0, -extension.length);
    const path = join(root, directory, file);
    try {
      requireSafePathSegment(device, "设备 ID");
      const text = readFileSync(path, "utf8");
      if (!allowEmptyIndex && file === "index.jsonl" && !text.trim()) protocolFail("空索引可能属于同名表情包");
      result.set(device, { path, text, rows: parse(text) });
    } catch (cause) {
      protocolFail(`无法识别 ${directory}/${file}，已保留原文件：${cause.message}`, { cause });
    }
  }
  return result;
}

const keyOf = (row) => `${row.package}\0${row.name}`;

function backfill(oldRecent, usage, valid) {
  const known = new Set();
  for (const { rows } of usage.values()) for (const row of rows) known.add(keyOf(row));
  const latest = new Map();
  for (const [device, { rows }] of oldRecent) {
    for (const row of rows) {
      const key = keyOf(row);
      if (!valid.has(key) || known.has(key) || !Number.isSafeInteger(row.time) || row.time <= 0) continue;
      const previous = latest.get(key);
      if (!previous || row.time > previous.row.time || (row.time === previous.row.time && compareUnicode(device, previous.device) < 0)) {
        latest.set(key, { row, device });
      }
    }
  }
  for (const { row, device } of latest.values()) {
    if (!usage.has(device)) usage.set(device, { rows: [] });
    const file = usage.get(device);
    file.rows.push({ type: "event", ...row });
    file.changed = true;
  }
}

// The same plan powers offline display and migration. No wall-clock rollup during conversion.
export function readHistories(root, packs, { version, legacyUsage, includeUsage, migrate, indexes }) {
  const legacyRecent = Boolean(entryStat(root, "recent"));
  const marker = version === 2 || (version === CURRENT_VERSION && hasV2Marker(root));
  const journal = join(root, MIGRATION_FILE);
  const pending = entryStat(root, MIGRATION_FILE) ? new Map(JSON.parse(readFileSync(journal, "utf8"))) : null;
  const upgrade = version !== CURRENT_VERSION || marker || legacyUsage || legacyRecent || Boolean(pending);
  const recent = readDevices(root, RECENT_DIRECTORY, ".csv", parseRecentCsv);
  const oldRecent = legacyRecent ? readDevices(root, "recent", ".csv", parseRecentCsv) : new Map();
  const oldUsage = legacyUsage ? readDevices(root, "usage", ".jsonl", parseUsageJsonl) : new Map();
  if (!marker) {
    for (const [device, file] of oldUsage) {
      if (!file.rows.length) protocolFail(`usage/${device}.jsonl 没有可识别的统计记录，已保留原文件`);
    }
  }
  const usage = readDevices(root, USAGE_DIRECTORY, ".jsonl", parseUsageJsonl, {
    indexOnly: !includeUsage && !upgrade,
    // v3 已明确占用统计目录，设备 index 删除最后一条记录后会留下空文件。
    allowEmptyIndex: version === CURRENT_VERSION,
  });
  const items = new Map();
  if (recent.size || oldRecent.size || (includeUsage && (usage.size || oldUsage.size))) {
    for (const pack of packs) for (const item of pack.items) items.set(`${pack.name}\0${item.name}`, item);
  }
  for (const [device, { rows }] of oldRecent) {
    const current = recent.get(device);
    recent.set(device, { ...current, changed: true, rows: mergeRecentRecords(rows.concat(current?.rows ?? [])) });
  }
  for (const [device, old] of oldUsage) {
    const current = usage.get(device);
    // After interruption, a published monthly sum must not absorb the same source twice.
    const saved = pending?.get(device);
    if (saved && current?.text === saved.after && old.text === saved.source) continue;
    if (saved && (current?.text !== saved.before || old.text !== saved.source)) {
      protocolFail(`上次迁移后 usage/${device}.jsonl 已变化，请先确认两份统计`);
    }
    const rows = current ? parseUsageJsonl(serializeUsageJsonl(current.rows.concat(old.rows))) : old.rows;
    usage.set(device, { ...current, rows, changed: true });
  }
  if (oldRecent.size) backfill(oldRecent, usage, items);

  const files = [...recent.keys()].sort(compareUnicode).map((id) => `${id}.csv`);
  const records = mergeRecentRecords([...recent.values()].flatMap((file) => file.rows));
  const visible = [];
  for (const row of records) {
    const item = items.get(keyOf(row));
    if (item) visible.push({ ...item, package: row.package, usedAt: row.time });
  }
  const stats = [];
  if (includeUsage) for (const { rows } of usage.values()) for (const row of rows) if (items.has(keyOf(row))) stats.push(row);

  if (migrate && upgrade) {
    const writes = new Map();
    const progress = new Map(pending);
    function planWrite(file, directory, name, text) {
      const path = file.path ?? join(root, directory, name);
      const key = process.platform === "win32" ? path.toLowerCase() : path;
      if (writes.has(key) || (!file.path && existsSync(path))) {
        protocolFail(`目标 ${directory}/${name} 存在同名冲突，已停止迁移`);
      }
      writes.set(key, { path, text });
    }
    for (const [device, file] of recent) {
      if (file.changed) planWrite(file, RECENT_DIRECTORY, `${device}.csv`, serializeRecentCsv(file.rows));
    }
    for (const [device, file] of usage) {
      if (!file.changed) continue;
      const after = serializeUsageJsonl(file.rows);
      planWrite(file, USAGE_DIRECTORY, `${device}.jsonl`, after);
      const old = oldUsage.get(device);
      if (old) progress.set(device, { before: file.text, after, source: old.text });
    }
    if (progress.size) atomicWriteText(journal, JSON.stringify([...progress]));
    for (const { path, text } of writes.values()) atomicWriteText(path, text);
    for (const { path } of oldRecent.values()) unlinkSync(path);
    for (const { path } of oldUsage.values()) unlinkSync(path);
    if (legacyRecent) rmdirSync(join(root, "recent"));
    if (legacyUsage) rmdirSync(join(root, "usage"));
    if (marker) unlinkSync(join(root, "version.json"));
    if (existsSync(journal)) unlinkSync(journal);
  }
  for (const [path, text] of indexes) atomicWriteText(join(root, path), text);
  if (migrate && version !== CURRENT_VERSION) atomicWriteText(join(root, VERSION_FILE), `{"version":${CURRENT_VERSION}}\n`);
  return { recent: { files, records, items: visible }, usage: stats, migrated: Boolean(indexes.size || (migrate && upgrade)) };
}
