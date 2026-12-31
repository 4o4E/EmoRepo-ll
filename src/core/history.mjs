import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteText } from "./atomic-file.mjs";
import { compareUnicode, requireSafePathSegment } from "./path-segment.mjs";
import { mergeRecentRecords, parseRecentCsv, serializeRecentCsv } from "./recent-csv.mjs";
import { parseUsageJsonl, serializeUsageJsonl } from "./usage.mjs";
import { protocolFail } from "./errors.mjs";
import { entryStat, readVersion, RECENT_DIRECTORY, USAGE_DIRECTORY } from "./version.mjs";

const formats = [
  { directory: RECENT_DIRECTORY, extension: ".csv", parse: parseRecentCsv, serialize: serializeRecentCsv },
  { directory: USAGE_DIRECTORY, extension: ".jsonl", parse: parseUsageJsonl, serialize: serializeUsageJsonl },
];

export function deviceFiles(root, directory, extension) {
  const stat = entryStat(root, directory);
  if (!stat) return [];
  if (!stat.isDirectory()) protocolFail(`${directory} 被文件占用，无法读取设备记录`);
  const files = [];
  for (const file of readdirSync(join(root, directory), { withFileTypes: true })) {
    if (file.isSymbolicLink()) protocolFail(`${directory}/${file.name} 是符号链接，已保留原路径`);
    if (!file.isFile() || !file.name.endsWith(extension)) {
      protocolFail(`${directory}/${file.name} 不是可识别的设备记录，已保留原路径，请检查同名表情包或其他文件`);
    }
    files.push(file.name);
  }
  return files.sort(compareUnicode);
}

// Prepare all data before the first replacement. Restore prior bytes if a later operation fails.
export function applyChanges(changes, finish) {
  const applied = [];
  try {
    for (const change of changes) {
      if (change.after === null) rmSync(change.path);
      else atomicWriteText(change.path, change.after);
      applied.push(change);
    }
    finish?.();
  } catch (error) {
    for (const { path, before } of applied.reverse()) {
      if (before === null) rmSync(path, { force: true });
      else atomicWriteText(path, before);
    }
    throw error;
  }
}

export function recordHistory(root, device, limit, item, recordUsage) {
  const changes = [];
  let records = [];
  for (const { directory, extension, parse, serialize } of formats) {
    if (directory === RECENT_DIRECTORY ? !limit : !recordUsage) continue;
    entryStat(root, directory);
    const path = join(root, directory, device + extension);
    const before = entryStat(root, join(directory, device + extension)) ? readFileSync(path, "utf8") : null;
    const current = before === null ? [] : parse(before);
    let after;
    if (directory === RECENT_DIRECTORY) {
      current.push(item);
      records = mergeRecentRecords(current).slice(0, limit);
      after = serialize(records);
    } else {
      current.push({ type: "event", ...item });
      after = serialize(current, item.time);
    }
    if (before !== after) changes.push({ path, before, after });
  }
  applyChanges(changes);
  return { recorded: changes.length > 0, records };
}

export function historyChanges(root, source, target, device, now = Date.now()) {
  const changes = [];
  if (source.name && !device) return changes;
  if (device) requireSafePathSegment(device, "device ID");
  for (const { directory, extension, parse, serialize } of formats) {
    const files = source.name ? [device + extension] : deviceFiles(root, directory, extension);
    for (const file of files) {
      const path = join(root, directory, file);
      if (!existsSync(path)) continue;
      const before = readFileSync(path, "utf8");
      const records = parse(before);
      const matches = (row) => row.package === source.package && (!source.name || row.name === source.name);
      if (!records.some(matches)) continue;
      const updated = target ? records.map((row) => matches(row) ? { ...row, ...target } : row) : records.filter((row) => !matches(row));
      const after = serialize(updated, file === device + extension ? now : undefined);
      changes.push({ path, before, after });
    }
  }
  return changes;
}

export function renameDevice(root, from, to, limit, saveConfig, now = Date.now()) {
  readVersion(root);
  requireSafePathSegment(from, "old device ID");
  requireSafePathSegment(to, "new device ID");
  const writes = [];
  const removals = [];
  for (const { directory, extension, parse, serialize } of formats) {
    const oldPath = join(root, directory, from + extension);
    const path = join(root, directory, to + extension);
    if (!existsSync(oldPath) || oldPath === path) continue;
    const old = readFileSync(oldPath, "utf8");
    const before = existsSync(path) ? readFileSync(path, "utf8") : null;
    // A case-only ID change on a case-insensitive volume names the very same file.
    if (before !== null && statSync(oldPath, { bigint: true }).ino === statSync(path, { bigint: true }).ino) {
      writes.push({ path, before, after: old });
      continue;
    }
    const combined = parse(old).concat(before === null ? [] : parse(before));
    const after = directory === RECENT_DIRECTORY && limit ? serialize(mergeRecentRecords(combined).slice(0, limit)) : serialize(combined, now);
    writes.push({ path, before, after });
    removals.push({ path: oldPath, before: old, after: null });
  }
  applyChanges([...writes, ...removals], saveConfig);
  return writes.length > 0;
}
