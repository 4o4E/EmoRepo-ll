import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { protocolFail } from "./errors.mjs";
import { parseRootIndexJsonl } from "./root-index-jsonl.mjs";

export const CURRENT_VERSION = 3;
export const VERSION_FILE = "__emorepo_version.json";
export const RECENT_DIRECTORY = "__emorepo_recent";
export const USAGE_DIRECTORY = "__emorepo_usage";
export const MIGRATION_FILE = ".emorepo-usage-migration.json";

export function parseVersion(content) {
  // A Windows Git checkout may convert the single LF to CRLF.
  const match = /^\{"version":([1-9][0-9]*)\}(?:\r?\n)?$/u.exec(content);
  if (match && Number(match[1]) > CURRENT_VERSION) protocolFail(`仓库协议 v${match[1]} 超出支持范围，请更新 EmoRepo 插件`);
  if (!match || !content.endsWith("\n") || Number(match[1]) !== CURRENT_VERSION) {
    protocolFail(`${VERSION_FILE} 格式错误，应为单行 v3 版本声明并以换行结束`);
  }
  return CURRENT_VERSION;
}

export function entryStat(root, name) {
  const stat = lstatSync(join(root, name), { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) protocolFail(`${name} 是符号链接，已保留原路径，请先确认其归属`);
  return stat;
}

export function hasV2Marker(root) {
  return Boolean(entryStat(root, "version.json")?.isFile() && /^\{"version":2\}\r?\n$/u.test(readFileSync(join(root, "version.json"), "utf8")));
}

export function readVersion(root) {
  const marker = entryStat(root, VERSION_FILE);
  if (!marker) return hasV2Marker(root) ? 2 : 1;
  if (!marker.isFile()) protocolFail(`${VERSION_FILE} 被其他目录占用，请先保留并移走同名表情包`);
  return parseVersion(readFileSync(join(root, VERSION_FILE), "utf8"));
}

export function hasLegacyPaths(root) {
  if (entryStat(root, "recent") || entryStat(root, MIGRATION_FILE) || hasV2Marker(root)) return true;
  if (!entryStat(root, "usage")) return false;
  const index = join(root, "index.jsonl");
  return legacyUsageDirectory(root, CURRENT_VERSION, existsSync(index) ? parseRootIndexJsonl(readFileSync(index, "utf8")) : null);
}

// A registered pack always wins. Without a root index, a pack's own index is evidence of ownership.
export function legacyUsageDirectory(root, version, rootRecords) {
  const stat = entryStat(root, "usage");
  if (!stat || rootRecords?.some(({ name }) => (process.platform === "win32" ? name.toLowerCase() : name) === "usage")) return false;
  if (!stat.isDirectory()) protocolFail("旧路径 usage 不是目录，请确认文件归属");
  if (!rootRecords && existsSync(join(root, "usage", "index.jsonl"))) return false;
  return version === 2 || Boolean(rootRecords) || version === 1;
}
