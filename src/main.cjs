"use strict";

const { BrowserWindow, clipboard, dialog, ipcMain, nativeImage, shell } = require("electron");
const { randomBytes } = require("node:crypto");
const { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } = require("node:fs");
const { dirname, join } = require("node:path");

const CHANNEL = "EmoRepo.ll";
const pluginInfo = globalThis.LiteLoader?.plugins?.emorepo_ll;
if (!pluginInfo?.path?.data) throw new Error("LiteLoader plugin data path is unavailable for emorepo_ll");

const dataPath = pluginInfo.path.data;
const configPath = join(dataPath, "config.json");
const defaultConfig = Object.freeze({
  repositoryPath: "",
  deviceId: "",
  recentLimit: 30,
  columns: 4,
  gitSyncEnabled: false,
  gitSyncIntervalMinutes: 30,
  recentSyncDelayMinutes: 30,
  commitMessage: "Update local emoticons",
});

let config = loadConfig();
let lastSnapshot = null;
let periodicGitTimer = null;
let recentGitTimer = null;
let repositoryGitTimer = null;
let gitSyncState = {
  running: false,
  lastReason: "",
  lastStartedAt: 0,
  lastFinishedAt: 0,
  lastError: "",
  lastResult: null,
};

const coreReady = Promise.all([
  import("./core/path-segment.mjs"),
  import("./core/repository.mjs"),
  import("./core/git-sync.mjs"),
]).then(([pathSegment, repository, gitSync]) => ({ pathSegment, repository, gitSync }));

function ensureDataPath() {
  if (!existsSync(dataPath)) mkdirSync(dataPath, { recursive: true });
}

function atomicWriteJson(path, value) {
  ensureDataPath();
  const temporaryPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  if (existsSync(path)) unlinkSync(path);
  renameSync(temporaryPath, path);
}

function normalizeConfig(value) {
  return {
    repositoryPath: typeof value?.repositoryPath === "string" ? value.repositoryPath.trim() : "",
    deviceId: typeof value?.deviceId === "string" ? value.deviceId.trim() : "",
    recentLimit: Number.isSafeInteger(value?.recentLimit) && value.recentLimit >= 0 && value.recentLimit <= 1000
      ? value.recentLimit
      : defaultConfig.recentLimit,
    columns: Number.isSafeInteger(value?.columns) && value.columns >= 3 && value.columns <= 8
      ? value.columns
      : defaultConfig.columns,
    gitSyncEnabled: value?.gitSyncEnabled === true,
    gitSyncIntervalMinutes:
      Number.isSafeInteger(value?.gitSyncIntervalMinutes) && value.gitSyncIntervalMinutes >= 1 && value.gitSyncIntervalMinutes <= 1440
        ? value.gitSyncIntervalMinutes
        : defaultConfig.gitSyncIntervalMinutes,
    recentSyncDelayMinutes:
      Number.isSafeInteger(value?.recentSyncDelayMinutes) && value.recentSyncDelayMinutes >= 0 && value.recentSyncDelayMinutes <= 1440
        ? value.recentSyncDelayMinutes
        : defaultConfig.recentSyncDelayMinutes,
    commitMessage: typeof value?.commitMessage === "string" && value.commitMessage.trim()
      ? value.commitMessage.trim()
      : defaultConfig.commitMessage,
  };
}

function loadConfig() {
  if (!existsSync(configPath)) return { ...defaultConfig };
  try {
    return normalizeConfig(JSON.parse(readFileSync(configPath, "utf8")));
  } catch (error) {
    console.error("[EmoRepo-ll] failed to read config", error);
    return { ...defaultConfig };
  }
}

function getOrCreateDeviceId() {
  if (config.deviceId) return config.deviceId;
  config.deviceId = `desktop-${randomBytes(4).toString("hex")}`;
  atomicWriteJson(configPath, config);
  return config.deviceId;
}

async function validateAndSaveConfig(nextValue) {
  const { pathSegment } = await coreReady;
  if (Object.hasOwn(nextValue || {}, "recentLimit") && (!Number.isSafeInteger(nextValue.recentLimit) || nextValue.recentLimit < 0 || nextValue.recentLimit > 1000)) {
    throw new Error("recentLimit must be an integer between 0 and 1000");
  }
  if (Object.hasOwn(nextValue || {}, "columns") && (!Number.isSafeInteger(nextValue.columns) || nextValue.columns < 3 || nextValue.columns > 8)) {
    throw new Error("columns must be an integer between 3 and 8");
  }
  if (
    Object.hasOwn(nextValue || {}, "gitSyncIntervalMinutes") &&
    (!Number.isSafeInteger(nextValue.gitSyncIntervalMinutes) || nextValue.gitSyncIntervalMinutes < 1 || nextValue.gitSyncIntervalMinutes > 1440)
  ) {
    throw new Error("gitSyncIntervalMinutes must be an integer between 1 and 1440");
  }
  if (
    Object.hasOwn(nextValue || {}, "recentSyncDelayMinutes") &&
    (!Number.isSafeInteger(nextValue.recentSyncDelayMinutes) || nextValue.recentSyncDelayMinutes < 0 || nextValue.recentSyncDelayMinutes > 1440)
  ) {
    throw new Error("recentSyncDelayMinutes must be an integer between 0 and 1440");
  }
  if (Object.hasOwn(nextValue || {}, "commitMessage") && (typeof nextValue.commitMessage !== "string" || !nextValue.commitMessage.trim())) {
    throw new Error("commitMessage must not be empty");
  }
  const next = normalizeConfig({ ...config, ...nextValue });
  if (next.deviceId) pathSegment.requireSafePathSegment(next.deviceId, "device ID");
  config = next;
  getOrCreateDeviceId();
  atomicWriteJson(configPath, config);
  lastSnapshot = null;
  setupGitTimers();
  broadcast(`${CHANNEL}.configChanged`, toTransport(config));
  return toTransport(config);
}

function toTransport(value, seen = new WeakSet()) {
  if (typeof value === "bigint") {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
  }
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => toTransport(item, seen));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toTransport(item, seen)]));
}

function broadcast(channel, payload) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, payload);
  }
}

async function loadSnapshot() {
  const { repository } = await coreReady;
  lastSnapshot = repository.loadRepositorySnapshot(config.repositoryPath);
  return toTransport(lastSnapshot);
}

function getGitSyncState(extra = {}) {
  return toTransport({ ...gitSyncState, ...extra });
}

async function refreshGitStatus() {
  if (!config.repositoryPath) return getGitSyncState({ available: false });
  try {
    const { gitSync } = await coreReady;
    const status = await gitSync.getGitRepositoryStatus(config.repositoryPath);
    return getGitSyncState(status);
  } catch (error) {
    return getGitSyncState({ available: false, lastError: error?.message || String(error) });
  }
}

async function runGitSync(reason, { force = false } = {}) {
  if ((!config.gitSyncEnabled && !force) || !config.repositoryPath) {
    return getGitSyncState({ skipped: true, reason: "disabled-or-unconfigured" });
  }
  if (gitSyncState.running) return getGitSyncState({ skipped: true, reason: "already-running" });
  gitSyncState = {
    ...gitSyncState,
    running: true,
    lastReason: reason,
    lastStartedAt: Date.now(),
    lastError: "",
  };
  broadcast(`${CHANNEL}.gitStatus`, getGitSyncState());
  try {
    const { gitSync } = await coreReady;
    const result = await gitSync.syncGitRepository(config.repositoryPath, { commitMessage: config.commitMessage });
    gitSyncState = {
      ...gitSyncState,
      running: false,
      lastFinishedAt: Date.now(),
      lastError: "",
      lastResult: result,
    };
    if (recentGitTimer) {
      clearTimeout(recentGitTimer);
      recentGitTimer = null;
    }
    lastSnapshot = null;
    broadcast(`${CHANNEL}.repositoryChanged`, { reason: "git-sync" });
    return getGitSyncState({ success: true, ...result.status });
  } catch (error) {
    gitSyncState = {
      ...gitSyncState,
      running: false,
      lastFinishedAt: Date.now(),
      lastError: error?.message || String(error),
      lastResult: error?.details || null,
    };
    console.error("[EmoRepo-ll] Git sync failed", error);
    return getGitSyncState({ success: false });
  } finally {
    broadcast(`${CHANNEL}.gitStatus`, getGitSyncState());
  }
}

function setupGitTimers() {
  if (periodicGitTimer) clearInterval(periodicGitTimer);
  periodicGitTimer = null;
  if (!config.gitSyncEnabled || !config.repositoryPath) return;
  periodicGitTimer = setInterval(
    () => runGitSync("periodic"),
    config.gitSyncIntervalMinutes * 60 * 1000,
  );
  periodicGitTimer.unref?.();
}

function scheduleRecentGitSync() {
  if (!config.gitSyncEnabled || !config.repositoryPath || recentGitTimer) return;
  recentGitTimer = setTimeout(() => {
    recentGitTimer = null;
    runGitSync("recent-use");
  }, config.recentSyncDelayMinutes * 60 * 1000);
  recentGitTimer.unref?.();
}

function scheduleRepositoryGitSync() {
  if (!config.gitSyncEnabled || !config.repositoryPath) return;
  if (repositoryGitTimer) clearTimeout(repositoryGitTimer);
  repositoryGitTimer = setTimeout(() => {
    repositoryGitTimer = null;
    runGitSync("repository-change");
  }, 3000);
  repositoryGitTimer.unref?.();
}

function repositoryMutationCompleted(reason, result) {
  lastSnapshot = null;
  scheduleRepositoryGitSync();
  broadcast(`${CHANNEL}.repositoryChanged`, { reason, result: toTransport(result) });
  return toTransport(result);
}

ipcMain.handle(`${CHANNEL}.getConfig`, async () => {
  getOrCreateDeviceId();
  return toTransport(config);
});

ipcMain.handle(`${CHANNEL}.updateConfig`, async (_event, value) => validateAndSaveConfig(value));

ipcMain.handle(`${CHANNEL}.selectRepository`, async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(owner || undefined, {
    title: "选择 EmoRepo 仓库",
    properties: ["openDirectory"],
    defaultPath: config.repositoryPath || undefined,
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true, path: config.repositoryPath };
  await validateAndSaveConfig({ repositoryPath: result.filePaths[0] });
  return { canceled: false, path: config.repositoryPath };
});

ipcMain.handle(`${CHANNEL}.loadRepository`, async () => loadSnapshot());

ipcMain.handle(`${CHANNEL}.getGitStatus`, async () => refreshGitStatus());

ipcMain.handle(`${CHANNEL}.syncGit`, async () => runGitSync("manual", { force: true }));

ipcMain.handle(`${CHANNEL}.importFile`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const result = repository.importEmoticonFile(
    config.repositoryPath,
    request?.sourcePath,
    request?.targetPack,
    Date.now(),
  );
  return repositoryMutationCompleted("import", result);
});

ipcMain.handle(`${CHANNEL}.copyImage`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const current = repository.loadRepositorySnapshot(config.repositoryPath);
  const pack = current.packs.find((candidate) => candidate.name === request?.package);
  const path = pack?.items.find((item) => item.name === request?.name)?.path;
  if (!path) throw new Error("表情不存在");
  const image = nativeImage.createFromPath(path);
  if (image.isEmpty()) throw new Error("无法读取表情图片");
  clipboard.writeImage(image);
  return { success: true };
});

ipcMain.handle(`${CHANNEL}.openPath`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const current = repository.loadRepositorySnapshot(config.repositoryPath);
  const pack = current.packs.find((candidate) => candidate.name === request?.package);
  if (!pack) throw new Error("表情包不存在");
  const target = request?.name ? pack.items.find((item) => item.name === request.name)?.path : pack.path;
  if (!target) throw new Error("表情不存在");
  if (request?.name) shell.showItemInFolder(target);
  else {
    const error = await shell.openPath(target);
    if (error) throw new Error(error);
  }
  return { success: true };
});

ipcMain.handle(`${CHANNEL}.setPackIcon`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "set-pack-icon",
    repository.setPackIcon(config.repositoryPath, request?.package, request?.md5 ?? null),
  );
});

ipcMain.handle(`${CHANNEL}.setPackCollapsed`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "set-pack-collapsed",
    repository.setPackCollapsed(config.repositoryPath, request?.package, request?.collapsed === true),
  );
});

ipcMain.handle(`${CHANNEL}.createPackAndMove`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  repository.createPack(config.repositoryPath, request?.targetPackage);
  let result;
  try {
    result = repository.moveEmoticon(
      config.repositoryPath,
      request?.sourcePackage,
      request?.name,
      request?.targetPackage,
      getOrCreateDeviceId(),
    );
  } catch (error) {
    try { repository.deletePack(config.repositoryPath, request?.targetPackage); } catch (rollbackError) {
      console.error("[EmoRepo-ll] failed to roll back newly created pack", rollbackError);
    }
    throw error;
  }
  return repositoryMutationCompleted("create-pack-and-move", result);
});

ipcMain.handle(`${CHANNEL}.deleteEmoticon`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "delete-emoticon",
    repository.deleteEmoticon(config.repositoryPath, request?.package, request?.name, getOrCreateDeviceId()),
  );
});

ipcMain.handle(`${CHANNEL}.moveEmoticon`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "move-emoticon",
    repository.moveEmoticon(
      config.repositoryPath,
      request?.sourcePackage,
      request?.name,
      request?.targetPackage,
      getOrCreateDeviceId(),
    ),
  );
});

ipcMain.handle(`${CHANNEL}.reorderEmoticons`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "reorder-emoticons",
    repository.reorderEmoticons(config.repositoryPath, request?.package, request?.md5Order),
  );
});

ipcMain.handle(`${CHANNEL}.reorderPacks`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "reorder-packs",
    repository.reorderPacks(config.repositoryPath, request?.packOrder),
  );
});

function normalizeBatchItems(items) {
  if (!Array.isArray(items) || items.length === 0) throw new Error("没有选择表情");
  if (items.length > 1000) throw new Error("单次批量操作最多支持 1000 个表情");
  const unique = new Map();
  items.forEach((item) => {
    const packageName = typeof item?.package === "string" ? item.package : "";
    const name = typeof item?.name === "string" ? item.name : "";
    if (!packageName || !name) throw new Error("批量操作包含无效的表情标识");
    unique.set(`${packageName}\u0000${name}`, { package: packageName, name });
  });
  return Array.from(unique.values());
}

ipcMain.handle(`${CHANNEL}.deleteEmoticonsBatch`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const items = normalizeBatchItems(request?.items);
  const deviceId = getOrCreateDeviceId();
  const results = [];
  for (const item of items) {
    try {
      repository.deleteEmoticon(config.repositoryPath, item.package, item.name, deviceId);
      results.push({ ...item, success: true });
    } catch (error) {
      results.push({ ...item, success: false, error: error?.message || String(error) });
    }
  }
  const result = {
    success: results.every((item) => item.success),
    succeeded: results.filter((item) => item.success).length,
    failed: results.filter((item) => !item.success).length,
    results,
  };
  return result.succeeded
    ? repositoryMutationCompleted("delete-emoticons-batch", result)
    : toTransport(result);
});

ipcMain.handle(`${CHANNEL}.moveEmoticonsBatch`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const items = normalizeBatchItems(request?.items);
  const targetPackage = request?.targetPackage;
  const deviceId = getOrCreateDeviceId();
  const results = [];
  for (const item of items) {
    if (item.package === targetPackage) {
      results.push({ ...item, success: true, skipped: true });
      continue;
    }
    try {
      repository.moveEmoticon(config.repositoryPath, item.package, item.name, targetPackage, deviceId);
      results.push({ ...item, success: true, skipped: false });
    } catch (error) {
      results.push({ ...item, success: false, skipped: false, error: error?.message || String(error) });
    }
  }
  const result = {
    success: results.every((item) => item.success),
    succeeded: results.filter((item) => item.success && !item.skipped).length,
    skipped: results.filter((item) => item.skipped).length,
    failed: results.filter((item) => !item.success).length,
    results,
  };
  return result.succeeded
    ? repositoryMutationCompleted("move-emoticons-batch", result)
    : toTransport(result);
});

ipcMain.handle(`${CHANNEL}.renamePack`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted(
    "rename-pack",
    repository.renamePack(config.repositoryPath, request?.oldName, request?.newName),
  );
});

ipcMain.handle(`${CHANNEL}.deletePack`, async (_event, request) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  return repositoryMutationCompleted("delete-pack", repository.deletePack(config.repositoryPath, request?.package));
});

ipcMain.handle(`${CHANNEL}.recordUse`, async (_event, identity) => {
  const { repository } = await coreReady;
  if (!config.repositoryPath) throw new Error("repository path is not configured");
  const result = repository.recordRecentUse(
    config.repositoryPath,
    getOrCreateDeviceId(),
    config.recentLimit,
    identity?.package,
    identity?.name,
    Date.now(),
  );
  lastSnapshot = null;
  scheduleRecentGitSync();
  broadcast(`${CHANNEL}.repositoryChanged`, { reason: "recent-use", identity: toTransport(identity) });
  return toTransport(result);
});

console.log("[EmoRepo-ll] main process initialized", { dataPath, configPath });

setupGitTimers();
setTimeout(() => runGitSync("startup"), 2000).unref?.();

module.exports = {};
