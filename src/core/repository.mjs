import {
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { atomicWriteText } from "./atomic-file.mjs";
import { ProtocolError, protocolFail } from "./errors.mjs";
import { parseIndexJsonl, serializeIndexJsonl } from "./index-jsonl.mjs";
import { detectImageExtension } from "./image.mjs";
import { compareUnicode, requireSafePackName, requireSafePathSegment } from "./path-segment.mjs";
import { mergeRecentRecords, parseRecentCsv, serializeRecentCsv } from "./recent-csv.mjs";
import { parseRootIndexJsonl, serializeRootIndexJsonl } from "./root-index-jsonl.mjs";

const ROOT_INDEX = "index.jsonl";
const RECENT_DIRECTORY = "recent";
const TRANSACTION_DIRECTORY = ".emorepo-pack-transaction";
const TRANSACTION_PREPARING_DIRECTORY = ".emorepo-pack-transaction.preparing";
const TRANSACTION_COMPLETED_DIRECTORY = ".emorepo-pack-transaction.completed";
const TRANSACTION_MANIFEST = "manifest.properties";
const TRANSACTION_ROOT_INDEX = "root-index.backup";
const TRANSACTION_RECENT_DIRECTORY = "recent-backup";
const TRANSACTION_PACK_DIRECTORY = "pack";
const TRANSACTION_PACK_INDEX = "pack-index.backup";
const TRANSACTION_DELETED_DIRECTORY = "deleted";

function readUtf8(path) {
  return readFileSync(path, "utf8");
}

function getPackDirectory(root, name) {
  requireSafePackName(name, "pack name");
  const path = resolve(root, name);
  if (resolve(path, "..") !== resolve(root)) protocolFail("pack path escapes repository");
  return path;
}

function getRootRecords(root) {
  const directoryNames = listPackDirectoryNames(root);
  const path = join(root, ROOT_INDEX);
  const records = existsSync(path) ? parseRootIndexJsonl(readUtf8(path)) : directoryNames.map((name) => ({ name }));
  assertRootMatchesDirectories(records, directoryNames);
  return records;
}

function writeRootRecords(root, records) {
  const path = join(root, ROOT_INDEX);
  atomicWriteText(path, serializeRootIndexJsonl(records));
  parseRootIndexJsonl(readUtf8(path));
}

function writePackRecords(packPath, records) {
  const path = join(packPath, ROOT_INDEX);
  atomicWriteText(path, serializeIndexJsonl(records));
  return parseIndexJsonl(readUtf8(path));
}

function recentFiles(root) {
  const directory = join(root, RECENT_DIRECTORY);
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".csv"))
    .map((entry) => join(directory, entry.name))
    .sort(compareUnicode);
}

function rewriteRecentFiles(root, transform) {
  for (const path of recentFiles(root)) {
    const current = parseRecentCsv(readUtf8(path));
    const updated = transform(current);
    const currentText = serializeRecentCsv(current);
    const updatedText = serializeRecentCsv(updated);
    if (updatedText !== currentText) atomicWriteText(path, updatedText);
  }
}

function escapeProperty(value) {
  let escaped = "";
  const text = String(value);
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    const code = text.charCodeAt(index);
    if (character === "\\") escaped += "\\\\";
    else if (character === " " && index === 0) escaped += "\\ ";
    else if (character === "\n") escaped += "\\n";
    else if (character === "\r") escaped += "\\r";
    else if (character === "\t") escaped += "\\t";
    else if (character === "=" || character === ":" || character === "#" || character === "!") escaped += `\\${character}`;
    else if (code < 0x20 || code > 0x7e) escaped += `\\u${code.toString(16).padStart(4, "0")}`;
    else escaped += character;
  }
  return escaped;
}

function unescapeProperty(value) {
  return value.replace(/\\u([0-9a-fA-F]{4})|\\([nrt\\:=#! ])/gu, (_match, hex, simple) => {
    if (hex) return String.fromCharCode(Number.parseInt(hex, 16));
    return simple === "n" ? "\n" : simple === "r" ? "\r" : simple === "t" ? "\t" : simple;
  });
}

function parseProperties(content) {
  const result = {};
  for (const rawLine of content.split(/\r?\n/u)) {
    if (!rawLine || /^[#!]/u.test(rawLine)) continue;
    let split = -1;
    let escaped = false;
    for (let index = 0; index < rawLine.length; index++) {
      const character = rawLine[index];
      if (!escaped && (character === "=" || character === ":")) { split = index; break; }
      escaped = !escaped && character === "\\";
      if (character !== "\\") escaped = false;
    }
    const key = unescapeProperty(split < 0 ? rawLine : rawLine.slice(0, split));
    result[key] = unescapeProperty(split < 0 ? "" : rawLine.slice(split + 1));
  }
  return result;
}

function beginPackTransaction(root, operation, source, target = "") {
  recoverPackTransaction(root);
  const preparing = join(root, TRANSACTION_PREPARING_DIRECTORY);
  const transaction = join(root, TRANSACTION_DIRECTORY);
  rmSync(preparing, { recursive: true, force: true });
  mkdirSync(preparing);
  const rootIndex = join(root, ROOT_INDEX);
  if (existsSync(rootIndex)) copyFileSync(rootIndex, join(preparing, TRANSACTION_ROOT_INDEX));
  const recent = join(root, RECENT_DIRECTORY);
  if (existsSync(recent)) cpSync(recent, join(preparing, TRANSACTION_RECENT_DIRECTORY), { recursive: true });
  const values = { operation, source, rootExists: String(existsSync(rootIndex)), ...(target ? { target } : {}) };
  const manifest = `${Object.entries(values).map(([key, value]) => `${escapeProperty(key)}=${escapeProperty(value)}`).join("\n")}\n`;
  atomicWriteText(join(preparing, TRANSACTION_MANIFEST), manifest);
  renameSync(preparing, transaction);
  return transaction;
}

function completePackTransaction(root) {
  const transaction = join(root, TRANSACTION_DIRECTORY);
  const completed = join(root, TRANSACTION_COMPLETED_DIRECTORY);
  rmSync(completed, { recursive: true, force: true });
  renameSync(transaction, completed);
  try { rmSync(completed, { recursive: true, force: true }); } catch { /* 已越过原子提交点，下次加载再清理。 */ }
}

function restoreRecentDirectory(root, transaction) {
  const recent = join(root, RECENT_DIRECTORY);
  const backup = join(transaction, TRANSACTION_RECENT_DIRECTORY);
  rmSync(recent, { recursive: true, force: true });
  if (existsSync(backup)) cpSync(backup, recent, { recursive: true });
}

export function recoverPackTransaction(repositoryPath) {
  const root = resolve(repositoryPath);
  rmSync(join(root, TRANSACTION_PREPARING_DIRECTORY), { recursive: true, force: true });
  rmSync(join(root, TRANSACTION_COMPLETED_DIRECTORY), { recursive: true, force: true });
  const transaction = join(root, TRANSACTION_DIRECTORY);
  if (!existsSync(transaction)) return false;
  const manifestPath = join(transaction, TRANSACTION_MANIFEST);
  if (!existsSync(manifestPath)) protocolFail("pack transaction manifest is missing");
  const manifest = parseProperties(readUtf8(manifestPath));
  const source = getPackDirectory(root, manifest.source);
  if (manifest.operation === "RENAME") {
    const target = getPackDirectory(root, manifest.target);
    if (!existsSync(source) && existsSync(target)) renameSync(target, source);
  } else if (manifest.operation === "DELETE") {
    const staged = join(transaction, TRANSACTION_PACK_DIRECTORY);
    if (!existsSync(source) && existsSync(staged)) renameSync(staged, source);
  } else if (manifest.operation === "EDIT") {
    const deleted = join(transaction, TRANSACTION_DELETED_DIRECTORY);
    if (existsSync(deleted)) {
      for (const entry of readdirSync(deleted, { withFileTypes: true })) {
        if (entry.isFile() && !existsSync(join(source, entry.name))) renameSync(join(deleted, entry.name), join(source, entry.name));
      }
    }
    const packIndex = join(transaction, TRANSACTION_PACK_INDEX);
    if (existsSync(packIndex)) copyFileSync(packIndex, join(source, ROOT_INDEX));
  } else protocolFail(`unsupported pack transaction operation: ${manifest.operation || "missing"}`);
  const rootIndex = join(root, ROOT_INDEX);
  const rootBackup = join(transaction, TRANSACTION_ROOT_INDEX);
  if (manifest.rootExists === "true") {
    if (!existsSync(rootBackup)) protocolFail("pack transaction root index backup is missing");
    copyFileSync(rootBackup, rootIndex);
  } else rmSync(rootIndex, { force: true });
  restoreRecentDirectory(root, transaction);
  rmSync(transaction, { recursive: true, force: true });
  return true;
}

function listPackDirectoryNames(root) {
  const names = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === ".git" || entry.name === RECENT_DIRECTORY || entry.name.startsWith(".")) continue;
    names.push(requireSafePackName(entry.name, `repository directory ${entry.name}`));
  }
  return names.sort(compareUnicode);
}

function statRevision(path) {
  try {
    const value = statSync(path, { bigint: true });
    const type = value.isDirectory() ? "directory" : value.isFile() ? "file" : "other";
    const modified = value.mtimeNs ?? BigInt(Math.trunc(Number(value.mtimeMs) * 1_000_000));
    return `${type}:${value.size}:${modified}`;
  } catch (error) {
    if (error?.code === "ENOENT") return "missing";
    throw error;
  }
}

export function getRepositoryRevision(repositoryPath) {
  if (typeof repositoryPath !== "string" || !repositoryPath.trim()) protocolFail("repository path is not configured");
  const root = resolve(repositoryPath);
  let rootStat;
  try {
    rootStat = statSync(root);
  } catch (error) {
    throw new ProtocolError(`repository path is unavailable: ${root}`, { cause: error });
  }
  if (!rootStat.isDirectory()) protocolFail(`repository path is not a directory: ${root}`);

  const entries = readdirSync(root, { withFileTypes: true });
  const packNames = entries
    .filter((entry) => entry.isDirectory() && entry.name !== ".git" && entry.name !== RECENT_DIRECTORY && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort(compareUnicode);
  const recentPath = join(root, RECENT_DIRECTORY);
  const recentNames = existsSync(recentPath)
    ? readdirSync(recentPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".csv"))
      .map((entry) => entry.name)
      .sort(compareUnicode)
    : [];

  return JSON.stringify({
    rootIndex: statRevision(join(root, ROOT_INDEX)),
    transactions: [
      TRANSACTION_DIRECTORY,
      TRANSACTION_PREPARING_DIRECTORY,
      TRANSACTION_COMPLETED_DIRECTORY,
    ].map((name) => [name, statRevision(join(root, name))]),
    packs: packNames.map((name) => [
      name,
      statRevision(join(root, name)),
      statRevision(join(root, name, ROOT_INDEX)),
    ]),
    recentDirectory: statRevision(recentPath),
    recent: recentNames.map((name) => [name, statRevision(join(recentPath, name))]),
  });
}

function assertRootMatchesDirectories(rootRecords, directoryNames) {
  const indexed = new Set(rootRecords.map((record) => record.name));
  const actual = new Set(directoryNames);
  if (indexed.size !== actual.size || [...indexed].some((name) => !actual.has(name))) {
    const missingDirectories = [...indexed].filter((name) => !actual.has(name));
    const missingRecords = [...actual].filter((name) => !indexed.has(name));
    protocolFail(
      `root index.jsonl does not match pack directories; missing directories: ${missingDirectories.join(", ") || "none"}; missing records: ${missingRecords.join(", ") || "none"}`,
    );
  }
}

function loadPack(root, packRecord) {
  const directoryPath = join(root, packRecord.name);
  const indexPath = join(directoryPath, ROOT_INDEX);
  if (!existsSync(indexPath)) protocolFail(`emoticon pack has no index.jsonl: ${packRecord.name}`);
  const records = parseIndexJsonl(readUtf8(indexPath));
  const missingImages = [];
  const items = [];
  for (const record of records) {
    const path = join(directoryPath, record.name);
    let fileExists = false;
    try {
      fileExists = existsSync(path) && statSync(path).isFile();
    } catch {
      fileExists = false;
    }
    if (!fileExists) {
      missingImages.push(record.name);
      continue;
    }
    items.push({ ...record, path });
  }
  const explicitIcon = items.find((item) => item.icon === true);
  return {
    name: packRecord.name,
    collapsed: packRecord.collapsed === true,
    path: directoryPath,
    indexPath,
    icon: explicitIcon?.path || items[0]?.path || "",
    items,
    indexedCount: records.length,
    missingImages,
  };
}

function loadRecent(root, packs) {
  const directoryPath = join(root, RECENT_DIRECTORY);
  if (!existsSync(directoryPath)) return { records: [], items: [], files: [] };
  const files = readdirSync(directoryPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".csv"))
    .sort((left, right) => compareUnicode(left.name, right.name));
  const allRecords = [];
  const fileNames = [];
  for (const file of files) {
    const deviceId = file.name.slice(0, -4);
    requireSafePathSegment(deviceId, `recent device file ${file.name}`);
    allRecords.push(...parseRecentCsv(readUtf8(join(directoryPath, file.name))));
    fileNames.push(file.name);
  }
  const records = mergeRecentRecords(allRecords);
  const itemMap = new Map();
  for (const pack of packs) {
    for (const item of pack.items) itemMap.set(`${pack.name}\0${item.name}`, { ...item, package: pack.name });
  }
  const items = records.flatMap((record) => {
    const item = itemMap.get(`${record.package}\0${record.name}`);
    return item ? [{ ...item, usedAt: record.time }] : [];
  });
  return { records, items, files: fileNames };
}

export function loadRepositoryRecent(repositoryPath, snapshot) {
  if (typeof repositoryPath !== "string" || !repositoryPath.trim()) protocolFail("repository path is not configured");
  if (!Array.isArray(snapshot?.packs)) protocolFail("repository snapshot packs are unavailable");
  return loadRecent(resolve(repositoryPath), snapshot.packs);
}

export function loadRepositorySnapshot(repositoryPath) {
  if (typeof repositoryPath !== "string" || !repositoryPath.trim()) protocolFail("repository path is not configured");
  const root = resolve(repositoryPath);
  let rootStat;
  try {
    rootStat = statSync(root);
  } catch (error) {
    throw new ProtocolError(`repository path is unavailable: ${root}`, { cause: error });
  }
  if (!rootStat.isDirectory()) protocolFail(`repository path is not a directory: ${root}`);
  recoverPackTransaction(root);

  const directoryNames = listPackDirectoryNames(root);
  const rootIndexPath = join(root, ROOT_INDEX);
  const rootIndexPresent = existsSync(rootIndexPath);
  const rootRecords = rootIndexPresent
    ? parseRootIndexJsonl(readUtf8(rootIndexPath))
    : directoryNames.map((name) => ({ name }));
  if (rootIndexPresent) assertRootMatchesDirectories(rootRecords, directoryNames);

  const orderedRecords = [
    ...rootRecords.filter((record) => record.collapsed !== true),
    ...rootRecords.filter((record) => record.collapsed === true),
  ];
  const packs = orderedRecords.map((record) => loadPack(root, record));
  const recent = loadRecent(root, packs);
  return {
    root,
    rootIndexPath,
    rootIndexPresent,
    packOrder: rootRecords.map((record) => record.name),
    packs,
    recent,
    counts: {
      packs: packs.length,
      emoticons: packs.reduce((sum, pack) => sum + pack.items.length, 0),
      missingImages: packs.reduce((sum, pack) => sum + pack.missingImages.length, 0),
      recentFiles: recent.files.length,
      recentRecords: recent.records.length,
    },
  };
}

export function recordRecentUse(repositoryPath, deviceId, maximum, packageName, name, time = Date.now()) {
  const root = resolve(repositoryPath);
  requireSafePathSegment(deviceId, "device ID");
  requireSafePackName(packageName, "recent package");
  requireSafePathSegment(name, "recent name");
  if (!Number.isSafeInteger(maximum) || maximum < 0) protocolFail("recent maximum must be a non-negative integer");
  if (maximum === 0) return { recorded: false, records: [] };
  const directoryPath = join(root, RECENT_DIRECTORY);
  const path = join(directoryPath, `${deviceId}.csv`);
  const existing = existsSync(path) ? parseRecentCsv(readUtf8(path)) : [];
  const records = mergeRecentRecords([...existing, { package: packageName, name, time }]).slice(0, maximum);
  atomicWriteText(path, serializeRecentCsv(records));
  return { recorded: true, path, records };
}

export function getRelativeItemIdentity(snapshot, itemPath) {
  const normalized = resolve(itemPath);
  for (const pack of snapshot.packs) {
    const item = pack.items.find((candidate) => resolve(candidate.path) === normalized);
    if (item) return { package: pack.name, name: basename(item.path) };
  }
  return null;
}

export function importEmoticonFile(repositoryPath, sourcePath, targetPack, time = Date.now()) {
  const root = resolve(repositoryPath);
  requireSafePackName(targetPack, "target pack");
  const snapshot = loadRepositorySnapshot(root);
  const pack = snapshot.packs.find((candidate) => candidate.name === targetPack);
  if (!pack) protocolFail(`target pack is not present in root index: ${targetPack}`);
  const source = resolve(sourcePath || "");
  let bytes;
  try {
    const sourceStat = statSync(source);
    if (!sourceStat.isFile()) protocolFail(`source is not a file: ${source}`);
    if (sourceStat.size > 64 * 1024 * 1024) protocolFail("source image exceeds the 64 MiB import limit");
    bytes = readFileSync(source);
  } catch (error) {
    if (error instanceof ProtocolError) throw error;
    throw new ProtocolError(`source image is unavailable: ${source}`, { cause: error });
  }
  const ext = detectImageExtension(bytes);
  const md5 = createHash("md5").update(bytes).digest("hex");
  const name = `${md5}.${ext}`;
  const records = parseIndexJsonl(readUtf8(pack.indexPath));
  const duplicate = records.find((record) => record.md5 === md5);
  if (duplicate) return { success: true, duplicate: true, package: targetPack, name: duplicate.name, md5, ext };

  const destination = join(pack.path, name);
  let createdFile = false;
  if (existsSync(destination)) {
    const existingMd5 = createHash("md5").update(readFileSync(destination)).digest("hex");
    if (existingMd5 !== md5) protocolFail(`destination image bytes do not match its MD5 name: ${name}`);
  } else {
    const temporary = join(pack.path, `.${name}.${process.pid}.${Date.now()}.tmp`);
    let descriptor;
    try {
      descriptor = openSync(temporary, "wx");
      writeFileSync(descriptor, bytes);
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
      renameSync(temporary, destination);
      createdFile = true;
    } catch (error) {
      if (descriptor !== undefined) closeSync(descriptor);
      if (existsSync(temporary)) unlinkSync(temporary);
      throw error;
    }
  }
  try {
    atomicWriteText(pack.indexPath, serializeIndexJsonl([{ name, md5, ext, time }, ...records]));
  } catch (error) {
    if (createdFile && existsSync(destination)) unlinkSync(destination);
    throw error;
  }
  return { success: true, duplicate: false, package: targetPack, name, md5, ext, path: destination };
}

export function setPackIcon(repositoryPath, packageName, md5 = null) {
  const root = resolve(repositoryPath);
  const snapshot = loadRepositorySnapshot(root);
  const pack = snapshot.packs.find((candidate) => candidate.name === requireSafePackName(packageName, "pack name"));
  if (!pack) protocolFail(`emoticon pack does not exist: ${packageName}`);
  const records = parseIndexJsonl(readUtf8(pack.indexPath));
  if (md5 !== null && !records.some((record) => record.md5 === md5)) protocolFail(`emoticon does not exist: ${md5}`);
  const updated = records.map(({ icon: _icon, ...record }) => record.md5 === md5 ? { ...record, icon: true } : record);
  writePackRecords(pack.path, updated);
  return { success: true, package: pack.name, md5 };
}

export function setPackCollapsed(repositoryPath, packageName, collapsed) {
  const root = resolve(repositoryPath);
  loadRepositorySnapshot(root);
  const safeName = requireSafePackName(packageName, "pack name");
  const records = getRootRecords(root);
  if (!records.some((record) => record.name === safeName)) protocolFail(`emoticon pack does not exist: ${safeName}`);
  const updated = records.map((record) => record.name === safeName
    ? { name: record.name, ...(collapsed === true ? { collapsed: true } : {}) }
    : record);
  writeRootRecords(root, updated);
  return { success: true, package: safeName, collapsed: collapsed === true };
}

export function reorderEmoticons(repositoryPath, packageName, md5Order) {
  const root = resolve(repositoryPath);
  const snapshot = loadRepositorySnapshot(root);
  const safeName = requireSafePackName(packageName, "pack name");
  const pack = snapshot.packs.find((candidate) => candidate.name === safeName);
  if (!pack) protocolFail(`emoticon pack does not exist: ${safeName}`);
  const records = parseIndexJsonl(readUtf8(pack.indexPath));
  if (!Array.isArray(md5Order)) protocolFail("reorder list must be an array");
  const uniqueOrder = new Set(md5Order);
  const currentMd5s = new Set(records.map((record) => record.md5));
  const exactOrder = md5Order.length === records.length
    && uniqueOrder.size === md5Order.length
    && md5Order.every((md5) => typeof md5 === "string" && currentMd5s.has(md5));
  if (!exactOrder) protocolFail("reorder list must contain every emoticon exactly once");
  const byMd5 = new Map(records.map((record) => [record.md5, record]));
  writePackRecords(pack.path, md5Order.map((md5) => byMd5.get(md5)));
  return { success: true, package: pack.name, md5Order: [...md5Order] };
}

export function reorderPacks(repositoryPath, packOrder) {
  const root = resolve(repositoryPath);
  loadRepositorySnapshot(root);
  const records = getRootRecords(root);
  if (!Array.isArray(packOrder)) protocolFail("pack reorder list must be an array");
  const safeOrder = packOrder.map((name, index) => requireSafePackName(name, `pack reorder item ${index + 1}`));
  const uniqueOrder = new Set(safeOrder);
  const currentNames = new Set(records.map((record) => record.name));
  const exactOrder = safeOrder.length === records.length
    && uniqueOrder.size === safeOrder.length
    && safeOrder.every((name) => currentNames.has(name));
  if (!exactOrder) protocolFail("pack reorder list must contain every pack exactly once");
  const byName = new Map(records.map((record) => [record.name, record]));
  writeRootRecords(root, safeOrder.map((name) => byName.get(name)));
  return { success: true, packOrder: [...safeOrder] };
}

export function createPack(repositoryPath, packageName) {
  const root = resolve(repositoryPath);
  loadRepositorySnapshot(root);
  const safeName = requireSafePackName(packageName, "pack name");
  const target = getPackDirectory(root, safeName);
  if (existsSync(target)) protocolFail(`emoticon pack already exists: ${safeName}`);
  const rootIndex = join(root, ROOT_INDEX);
  const rootExisted = existsSync(rootIndex);
  const previousRoot = rootExisted ? readUtf8(rootIndex) : null;
  const records = getRootRecords(root);
  mkdirSync(target);
  try {
    writePackRecords(target, []);
    writeRootRecords(root, [...records, { name: safeName }]);
    return { success: true, package: safeName };
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    if (rootExisted) atomicWriteText(rootIndex, previousRoot);
    else rmSync(rootIndex, { force: true });
    throw error;
  }
}

export function createPackAndMoveEmoticons(repositoryPath, packageName, items, deviceId = "") {
  createPack(repositoryPath, packageName);
  const results = [];
  for (const item of items) {
    try {
      moveEmoticon(repositoryPath, item.package, item.name, packageName, deviceId);
      results.push({ ...item, success: true });
    } catch (error) {
      results.push({ ...item, success: false, error: error?.message || String(error) });
    }
  }
  const succeeded = results.filter((item) => item.success).length;
  const result = { success: succeeded === results.length, succeeded, failed: results.length - succeeded, results, targetPackage: packageName };
  if (!succeeded) {
    deletePack(repositoryPath, packageName);
    return { ...result, rolledBack: true };
  }
  return result;
}

function findItem(root, packageName, itemName) {
  const snapshot = loadRepositorySnapshot(root);
  const safePackage = requireSafePackName(packageName, "pack name");
  const safeName = requireSafePathSegment(itemName, "emoticon name");
  const pack = snapshot.packs.find((candidate) => candidate.name === safePackage);
  const item = pack?.items.find((candidate) => candidate.name === safeName);
  if (!pack || !item) protocolFail(`emoticon does not exist: ${safePackage}/${safeName}`);
  return { pack, item };
}

export function deleteEmoticon(repositoryPath, packageName, itemName, deviceId = "") {
  const root = resolve(repositoryPath);
  const { pack, item } = findItem(root, packageName, itemName);
  const records = parseIndexJsonl(readUtf8(pack.indexPath));
  writePackRecords(pack.path, records.filter((record) => record.name !== item.name));
  try {
    unlinkSync(item.path);
  } catch (error) {
    writePackRecords(pack.path, records);
    throw error;
  }
  let recentWarning = "";
  try {
    if (deviceId) {
      requireSafePathSegment(deviceId, "device ID");
      const recentPath = join(root, RECENT_DIRECTORY, `${deviceId}.csv`);
      if (existsSync(recentPath)) {
        const recent = parseRecentCsv(readUtf8(recentPath));
        atomicWriteText(recentPath, serializeRecentCsv(recent.filter((record) => record.package !== pack.name || record.name !== item.name)));
      }
    }
  } catch (error) { recentWarning = error?.message || String(error); }
  return { success: true, package: pack.name, name: item.name, md5: item.md5, ...(recentWarning ? { recentWarning } : {}) };
}

export function moveEmoticon(repositoryPath, sourcePackage, itemName, targetPackage, deviceId = "") {
  const root = resolve(repositoryPath);
  const { pack: source, item } = findItem(root, sourcePackage, itemName);
  const targetName = requireSafePackName(targetPackage, "target pack");
  if (source.name === targetName) protocolFail("source and target pack are the same");
  const snapshot = loadRepositorySnapshot(root);
  const target = snapshot.packs.find((candidate) => candidate.name === targetName);
  if (!target) protocolFail(`target pack does not exist: ${targetName}`);
  const sourceRecords = parseIndexJsonl(readUtf8(source.indexPath));
  const targetRecords = parseIndexJsonl(readUtf8(target.indexPath));
  const existing = targetRecords.find((record) => record.md5 === item.md5);
  const targetPath = existing ? join(target.path, existing.name) : join(target.path, item.name);
  if (existsSync(targetPath)) {
    const sourceMd5 = createHash("md5").update(readFileSync(item.path)).digest("hex");
    const targetMd5 = createHash("md5").update(readFileSync(targetPath)).digest("hex");
    if (sourceMd5 !== targetMd5) protocolFail("target image path contains different bytes");
  }
  const createdTarget = !existsSync(targetPath);
  if (createdTarget) copyFileSync(item.path, targetPath);
  const targetRecord = existing || Object.fromEntries(Object.entries(item).filter(([key]) => !["path", "icon"].includes(key)));
  try {
    if (!existing) writePackRecords(target.path, [targetRecord, ...targetRecords]);
    writePackRecords(source.path, sourceRecords.filter((record) => record.name !== item.name));
    unlinkSync(item.path);
  } catch (error) {
    writePackRecords(source.path, sourceRecords);
    writePackRecords(target.path, targetRecords);
    if (createdTarget && existsSync(targetPath)) unlinkSync(targetPath);
    throw error;
  }
  let recentWarning = "";
  try {
    if (deviceId) {
      requireSafePathSegment(deviceId, "device ID");
      const recentPath = join(root, RECENT_DIRECTORY, `${deviceId}.csv`);
      if (existsSync(recentPath)) {
        const current = parseRecentCsv(readUtf8(recentPath));
        const sourceRecent = current.find((record) => record.package === source.name && record.name === item.name);
        if (sourceRecent) {
          const updated = current.filter((record) => record !== sourceRecent);
          updated.push({ ...sourceRecent, package: target.name, name: targetRecord.name });
          atomicWriteText(recentPath, serializeRecentCsv(updated));
        }
      }
    }
  } catch (error) { recentWarning = error?.message || String(error); }
  return {
    success: true,
    from: { package: source.name, name: item.name },
    to: { package: target.name, name: targetRecord.name },
    deduplicated: Boolean(existing),
    ...(recentWarning ? { recentWarning } : {}),
  };
}

export function renamePack(repositoryPath, oldName, newName) {
  const root = resolve(repositoryPath);
  loadRepositorySnapshot(root);
  const sourceName = requireSafePackName(oldName, "source pack name");
  const targetName = requireSafePackName(newName, "target pack name");
  if (sourceName === targetName) return { success: true, oldName: sourceName, newName: targetName, unchanged: true };
  const source = getPackDirectory(root, sourceName);
  const target = getPackDirectory(root, targetName);
  if (!existsSync(source)) protocolFail(`emoticon pack does not exist: ${sourceName}`);
  if (existsSync(target)) protocolFail(`emoticon pack already exists: ${targetName}`);
  const records = getRootRecords(root);
  const transaction = beginPackTransaction(root, "RENAME", sourceName, targetName);
  try {
    renameSync(source, target);
    writeRootRecords(root, records.map((record) => record.name === sourceName ? { ...record, name: targetName } : record));
    rewriteRecentFiles(root, (items) => items.map((item) => item.package === sourceName ? { ...item, package: targetName } : item));
    completePackTransaction(root);
    return { success: true, oldName: sourceName, newName: targetName };
  } catch (error) {
    if (existsSync(transaction)) recoverPackTransaction(root);
    throw error;
  }
}

export function deletePack(repositoryPath, packageName) {
  const root = resolve(repositoryPath);
  loadRepositorySnapshot(root);
  const safeName = requireSafePackName(packageName, "pack name");
  const source = getPackDirectory(root, safeName);
  if (!existsSync(source)) protocolFail(`emoticon pack does not exist: ${safeName}`);
  const records = getRootRecords(root);
  const pack = loadPack(root, records.find((record) => record.name === safeName));
  const transaction = beginPackTransaction(root, "DELETE", safeName);
  try {
    renameSync(source, join(transaction, TRANSACTION_PACK_DIRECTORY));
    writeRootRecords(root, records.filter((record) => record.name !== safeName));
    rewriteRecentFiles(root, (items) => items.filter((item) => item.package !== safeName));
    completePackTransaction(root);
    return { success: true, package: safeName, deletedItems: pack.items.length };
  } catch (error) {
    if (existsSync(transaction)) recoverPackTransaction(root);
    throw error;
  }
}
